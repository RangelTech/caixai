// Spec 97 B3: o Gesthor instalado como servidor da loja. Um "celular" (aparelho com terminal próprio) sincroniza pelo
// computador da loja; a internet da loja cai e volta.
import { PGlite } from "@electric-sql/pglite";
import { criarApp, type AppCaixai } from "@caixai/api";
import { uuidv7 } from "@caixai/core";
import { abrirSqliteNode, criarArmazem, gerarDdl, kyselyPglite, type Armazem } from "@caixai/db";
import { JANELA_MS, sincronizar, transporteHttp } from "@caixai/sync";
import { generateKeyPairSync } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { aparelhosEmMemoria } from "../src/config.js";
import { configEmMemoria, criarServidorLocal } from "../src/index.js";

let agora = 1_766_000_000_000;
const passar = (ms: number) => (agora += ms);
let nuvemArm: Armazem, lojaArm: Armazem, celArm: Armazem;
let nuvem: AppCaixai;
let loja: ReturnType<typeof criarServidorLocal>;
let internet = true;
let tenantId = "";
let tokenCel = "";
let celId = "";

const fetchNuvem = (async (url: string, init?: RequestInit) => {
  if (!internet) throw new TypeError("fetch failed");
  return nuvem.request(url.replace("http://nuvem.test", ""), init);
}) as unknown as typeof fetch;
const fetchLoja = (async (url: string, init?: RequestInit) => loja.app.request(url.replace("http://loja.test", ""), init)) as unknown as typeof fetch;
const syncCel = async (token = tokenCel) => {
  passar(JANELA_MS + 1);
  return sincronizar(celArm, tenantId, celId, transporteHttp({ base: "http://loja.test", token, fetch: fetchLoja }));
};
const perfil = (a: Armazem, id: string) => a.emTenant(tenantId, (tx) => tx.selectFrom("perfil").select(["nome", "sinc"]).where("id", "=", id).executeTakeFirst());
const criarPerfil = (a: Armazem, nome: string) => {
  const id = uuidv7();
  return a.emTenant(tenantId, (tx) => tx.insertInto("perfil").values({ id, tenant_id: tenantId, nome, padrao: 0, ...a.controle() }).execute()).then(() => id);
};
const req = async (app: { request: AppCaixai["request"] }, m: string, c: string, b?: unknown, t?: string) => {
  const r = await app.request(c, { method: m, headers: { "content-type": "application/json", ...(t ? { authorization: `Bearer ${t}` } : {}) }, ...(b !== undefined ? { body: JSON.stringify(b) } : {}) });
  const x = await r.text();
  return { status: r.status, json: x ? JSON.parse(x) : null };
};

beforeAll(async () => {
  const pgl = new PGlite();
  for (const s of gerarDdl("postgres")) await pgl.exec(s);
  nuvemArm = criarArmazem("postgres", kyselyPglite(pgl), { no: "nuvem", agora: () => agora });
  nuvem = criarApp(nuvemArm, { permiteCadastro: true });
  const dono = (await req(nuvem, "POST", "/v1/empresas", { empresa: "Bar do Zé", nome: "Zé", email: "ze@bar.com", senha: "senha-forte-1" })).json;
  tenantId = dono.tenantId;
  lojaArm = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "loja", agora: () => agora });
  celArm = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "cel", agora: () => agora });
  loja = criarServidorLocal({ armazem: lojaArm, config: configEmMemoria(), fetch: fetchNuvem, tempoLoginNuvemMs: 1000, aparelhos: aparelhosEmMemoria() });
  passar(JANELA_MS + 1);
  const at = await req(loja.app as never, "POST", "/local/ativar", { nuvem_url: "http://nuvem.test", email: "ze@bar.com", senha: "senha-forte-1", nome_terminal: "Computador da cozinha" });
  expect(at.status, JSON.stringify(at.json)).toBe(201);
  // o celular do garçom vira um terminal próprio na nuvem (como o app vai fazer no primeiro login)
  const t = await req(nuvem, "POST", "/v1/terminais", { nome: "Celular do garçom", loja_id: dono.lojaId, chave_publica: generateKeyPairSync("ed25519").publicKey.export({ type: "spki", format: "pem" }).toString(), sistema: "android", versao_app: "teste" }, dono.token);
  expect(t.status, JSON.stringify(t.json)).toBe(201);
  tokenCel = t.json.token;
  celId = t.json.id;
});
afterAll(async () => {
  loja.sincronizador.parar();
  await Promise.all([nuvemArm.fechar(), lojaArm.fechar(), celArm.fechar()]);
});

describe("servidor da loja: celular ↔ computador da loja ↔ nuvem", () => {
  it("com internet: o celular sobe pela loja, chega na nuvem e já está na loja", async () => {
    const id = await criarPerfil(celArm, "Teste B3 online");
    const r = await syncCel();
    expect(r.aceitas).toBe(1);
    expect((await perfil(nuvemArm, id))?.nome).toBe("Teste B3 online");
    expect((await perfil(lojaArm, id))?.nome).toBe("Teste B3 online");
  });

  it("sem internet: a loja guarda; o celular não reenvia; a loja sobe quando a internet volta", async () => {
    internet = false;
    const id = await criarPerfil(celArm, "Comanda sem internet");
    expect((await syncCel()).aceitas).toBe(1);
    expect((await perfil(celArm, id))?.sinc).toBe("loja");
    expect(await perfil(nuvemArm, id)).toBeUndefined();
    expect((await perfil(lojaArm, id))?.sinc).toBeNull();
    internet = true;
    passar(JANELA_MS + 1);
    await loja.sincronizador.executar();
    expect((await perfil(nuvemArm, id))?.nome).toBe("Comanda sem internet");
    await syncCel();
    expect((await perfil(celArm, id))?.sinc).not.toBe("loja");
  });

  it("sem internet, aparelho que a nuvem nunca conferiu é recusado (e nada é gravado)", async () => {
    internet = false;
    const r = await fetchLoja("http://loja.test/v1/sync/linhas", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer token-inventado" }, body: JSON.stringify({ linhas: [{ tabela: "perfil", dados: { id: uuidv7(), tenant_id: tenantId, nome: "Intruso" } }] }) });
    expect(r.status).toBe(401);
    expect(((await r.json()) as { erro: string }).erro).toBe("aparelho_desconhecido");
    const intrusos = await lojaArm.emTenant(tenantId, (tx) => tx.selectFrom("perfil").select("id").where("nome", "=", "Intruso").execute());
    expect(intrusos).toHaveLength(0);
    internet = true;
  });

  it("tela Aparelhos: ver e ligar o servidor da loja (só quem tem Computadores; vale ao reiniciar)", async () => {
    const st = await req(loja.app as never, "GET", "/local/servidor-loja");
    expect(st.json).toMatchObject({ ligado: false, ativo_agora: false });
    expect((await req(loja.app as never, "POST", "/local/servidor-loja", { ligado: true })).status).toBe(401);
    const s = await req(loja.app as never, "POST", "/v1/sessoes", { email: "ze@bar.com", senha: "senha-forte-1" });
    expect(s.status).toBe(201);
    const r = await req(loja.app as never, "POST", "/local/servidor-loja", { ligado: true }, s.json.token);
    expect(r.json).toEqual({ ligado: true, reiniciar: true });
    expect((await req(loja.app as never, "GET", "/local/servidor-loja")).json.ligado).toBe(true);
  });

  it("com internet, token inválido é recusado pela nuvem", async () => {
    const r = await fetchLoja("http://loja.test/v1/sync/mudancas?desde=0", { headers: { authorization: "Bearer token-inventado" } });
    expect(r.status).toBe(401);
  });
});
