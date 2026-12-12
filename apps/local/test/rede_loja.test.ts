// Spec 97 prova 5: aparelho pareado com o servidor da loja (QR) continua sincronizando com os outros sem internet.
import { PGlite } from "@electric-sql/pglite";
import { criarApp, type AppCaixai } from "@caixai/api";
import { abrirSqliteNode, criarArmazem, gerarDdl, kyselyPglite, type Armazem } from "@caixai/db";
import { JANELA_MS } from "@caixai/sync";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { aparelhosEmMemoria, redeLojaEmMemoria } from "../src/config.js";
import { configEmMemoria, criarServidorLocal } from "../src/index.js";

let agora = 1_767_000_000_000;
const passar = (ms: number) => (agora += ms);
let nuvemArm: Armazem, lojaArm: Armazem, celArm: Armazem;
let nuvem: AppCaixai;
let loja: ReturnType<typeof criarServidorLocal>;
let cel: ReturnType<typeof criarServidorLocal>;
let internet = true;
let wifiDaLoja = true;
let tenantId = "";

const fetchNuvem = (async (url: string, init?: RequestInit) => {
  if (!internet) throw new TypeError("fetch failed");
  return nuvem.request(url.replace("http://nuvem.test", ""), init);
}) as unknown as typeof fetch;
/** O aparelho: nuvem pela internet; o computador da loja pelo Wi-Fi da loja. */
const fetchCel = (async (url: string, init?: RequestInit) => {
  if (url.startsWith("http://loja.test")) {
    if (!wifiDaLoja) throw new TypeError("fetch failed");
    return loja.app.request(url.replace("http://loja.test", ""), init);
  }
  return fetchNuvem(url, init);
}) as unknown as typeof fetch;
const req = async (app: { request: AppCaixai["request"] }, m: string, c: string, b?: unknown, t?: string) => {
  const r = await app.request(c, { method: m, headers: { "content-type": "application/json", ...(t ? { authorization: `Bearer ${t}` } : {}) }, ...(b !== undefined ? { body: JSON.stringify(b) } : {}) });
  const x = await r.text();
  return { status: r.status, json: x ? JSON.parse(x) : null };
};
const produto = (a: Armazem, id: string) => a.emTenant(tenantId, (tx) => tx.selectFrom("produto").select(["descricao", "sinc"]).where("id", "=", id).executeTakeFirst());
let tkCel = "";

beforeAll(async () => {
  const pgl = new PGlite();
  for (const s of gerarDdl("postgres")) await pgl.exec(s);
  nuvemArm = criarArmazem("postgres", kyselyPglite(pgl), { no: "nuvem", agora: () => agora });
  nuvem = criarApp(nuvemArm, { permiteCadastro: true });
  tenantId = (await req(nuvem, "POST", "/v1/empresas", { empresa: "Bar do Zé", nome: "Zé", email: "ze@bar.com", senha: "senha-forte-1" })).json.tenantId;
  lojaArm = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "loja", agora: () => agora });
  celArm = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "cel", agora: () => agora });
  loja = criarServidorLocal({ armazem: lojaArm, config: configEmMemoria(), fetch: fetchNuvem, tempoLoginNuvemMs: 1000, aparelhos: aparelhosEmMemoria() });
  cel = criarServidorLocal({ armazem: celArm, config: configEmMemoria(), fetch: fetchCel, tempoLoginNuvemMs: 1000, redeLoja: redeLojaEmMemoria() });
  passar(JANELA_MS + 1);
  for (const [app, nome] of [[loja, "Computador da loja"], [cel, "Celular do garçom"]] as const) {
    const r = await req(app.app as never, "POST", "/local/ativar", { nuvem_url: "http://nuvem.test", email: "ze@bar.com", senha: "senha-forte-1", nome_terminal: nome });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
  }
  tkCel = (await req(cel.app as never, "POST", "/v1/sessoes", { email: "ze@bar.com", senha: "senha-forte-1" })).json.token;
});
afterAll(async () => {
  loja.sincronizador.parar();
  cel.sincronizador.parar();
  await Promise.all([nuvemArm.fechar(), lojaArm.fechar(), celArm.fechar()]);
});

describe("aparelho na rede da loja (prova 5)", () => {
  it("endereço errado é recusado com explicação; o QR certo pareia (com internet)", async () => {
    expect((await req(cel.app as never, "POST", "/local/rede-loja", { url: "isso não é endereço" }, tkCel)).json.erro).toBe("endereco_invalido");
    wifiDaLoja = false;
    expect((await req(cel.app as never, "POST", "/local/rede-loja", { url: "http://loja.test" }, tkCel)).json.erro).toBe("loja_nao_respondeu");
    wifiDaLoja = true;
    passar(JANELA_MS + 1);
    const r = await req(cel.app as never, "POST", "/local/rede-loja", { url: "http://loja.test/" }, tkCel);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect((await req(cel.app as never, "GET", "/local/rede-loja")).json).toMatchObject({ url: "http://loja.test", usando_agora: false });
  });

  it("internet cai: o celular cadastra e sincroniza pela loja; a internet volta e a loja sobe para a nuvem", async () => {
    internet = false;
    const p = await req(cel.app as never, "POST", "/v1/produtos", { descricao: "Porção de fritas", preco: 3200, controla_estoque: false }, tkCel);
    expect(p.status, JSON.stringify(p.json)).toBe(201);
    passar(JANELA_MS + 1);
    const e = await cel.sincronizador.executar();
    expect(e).toMatchObject({ online: false, viaLoja: true });
    expect(e.ultimoErro).toContain("rede da loja");
    expect((await produto(celArm, p.json.id))?.sinc).toBe("loja");
    expect((await produto(lojaArm, p.json.id))?.descricao).toBe("Porção de fritas");
    expect(await produto(nuvemArm, p.json.id)).toBeUndefined();
    internet = true;
    passar(JANELA_MS + 1);
    await loja.sincronizador.executar();
    expect((await produto(nuvemArm, p.json.id))?.descricao).toBe("Porção de fritas");
    passar(JANELA_MS + 1);
    expect(await cel.sincronizador.executar()).toMatchObject({ online: true, viaLoja: false });
  });
  it("CORS do servidor da loja só para a origem do app", async () => {
    const pre = await loja.app.request("/v1/sync/mudancas", { method: "OPTIONS", headers: { origin: "https://localhost", "access-control-request-headers": "authorization" } });
    expect(pre.status).toBe(204);
    expect(pre.headers.get("access-control-allow-origin")).toBe("https://localhost");
    const site = await loja.app.request("/v1/sync/mudancas", { method: "OPTIONS", headers: { origin: "https://site-qualquer.com" } });
    expect(site.headers.get("access-control-allow-origin")).toBeNull();
  });
});
