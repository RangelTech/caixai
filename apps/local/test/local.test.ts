import { PGlite } from "@electric-sql/pglite";
import { criarApp, type AppCaixai } from "@caixai/api";
import { abrirSqliteNode, criarArmazem, gerarDdl, kyselyPglite, type Armazem } from "@caixai/db";
import { JANELA_MS } from "@caixai/sync";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { configEmMemoria, criarServidorLocal, type GuardaConfig } from "../src/index.js";

let agora = 1_764_000_000_000;
const relogioTeste = () => agora;
const passar = (ms: number) => (agora += ms);

let nuvemArm: Armazem;
let nuvem: AppCaixai;
let localArm: Armazem;
let config: GuardaConfig;
let local: ReturnType<typeof criarServidorLocal>;
let online = true;
let dono: { token: string; tenantId: string; usuarioId: string; lojaId: string };

const fetchNuvem = (async (url: string, init?: RequestInit) => {
  if (!online) throw new TypeError("fetch failed");
  return nuvem.request(url.replace("http://nuvem.test", ""), init);
}) as unknown as typeof fetch;

const chamar = async (app: { request: AppCaixai["request"] }, metodo: string, caminho: string, corpo?: unknown, token?: string) => {
  const r = await app.request(caminho, {
    method: metodo,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}),
  });
  const t = await r.text();
  return { status: r.status, json: t ? JSON.parse(t) : null };
};
const naNuvem = (m: string, c: string, b?: unknown, t?: string) => chamar(nuvem, m, c, b, t);
const noLocal = (m: string, c: string, b?: unknown, t?: string) => chamar(local.app as never, m, c, b, t);
const sincronizar = async () => {
  passar(JANELA_MS + 1);
  return local.sincronizador.executar();
};

beforeAll(async () => {
  const pgl = new PGlite();
  for (const s of gerarDdl("postgres")) await pgl.exec(s);
  nuvemArm = criarArmazem("postgres", kyselyPglite(pgl), { no: "nuvem", agora: relogioTeste });
  nuvem = criarApp(nuvemArm, { permiteCadastro: true });
  dono = (await naNuvem("POST", "/v1/empresas", { empresa: "Padaria Pão Quente", nome: "Joana", email: "joana@pao.com", senha: "senha-forte-1" })).json;

  localArm = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "caixa1", agora: relogioTeste });
  config = configEmMemoria();
  local = criarServidorLocal({ armazem: localArm, config, fetch: fetchNuvem, tempoLoginNuvemMs: 1000 });
});
afterAll(async () => {
  local.sincronizador.parar();
  await Promise.all([nuvemArm.fechar(), localArm.fechar()]);
});

describe("servidor local do instalado", () => {
  it("antes de ativar: status diz que não está ativado e ninguém entra", async () => {
    expect((await noLocal("GET", "/local/status")).json.ativado).toBe(false);
    expect((await noLocal("POST", "/v1/sessoes", { email: "joana@pao.com", senha: "senha-forte-1" })).status).toBe(401);
  });

  it("ativação sem internet é recusada com mensagem clara", async () => {
    online = false;
    const r = await noLocal("POST", "/local/ativar", { nuvem_url: "http://nuvem.test", email: "joana@pao.com", senha: "senha-forte-1", nome_terminal: "Caixa 1" });
    expect(r.status).toBe(409);
    expect(r.json.erro).toBe("sem_internet");
    online = true;
  });

  it("senha errada não ativa", async () => {
    const r = await noLocal("POST", "/local/ativar", { nuvem_url: "http://nuvem.test", email: "joana@pao.com", senha: "errada-123", nome_terminal: "Caixa 1" });
    expect(r.status).toBe(401);
    expect(config.ler()).toBeNull();
  });

  it("ativa o computador: registra o terminal e traz os cadastros", async () => {
    passar(JANELA_MS + 1);
    const r = await noLocal("POST", "/local/ativar", { nuvem_url: "http://nuvem.test", email: "joana@pao.com", senha: "senha-forte-1", nome_terminal: "Caixa 1" });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    expect(r.json.empresa).toBe("Padaria Pão Quente");
    const c = config.ler()!;
    expect(c.loja_id).toBe(dono.lojaId);
    expect(c.chave_privada).toContain("PRIVATE KEY");
    const naWeb = await naNuvem("GET", "/v1/terminais", undefined, dono.token);
    expect(naWeb.json.map((t: { nome: string; sistema: string }) => t.nome)).toEqual(["Caixa 1"]);
    const perfis = await localArm.emTenant(dono.tenantId, (tx) => tx.selectFrom("perfil").select("id").execute());
    expect(perfis).toHaveLength(8);
    expect((await noLocal("POST", "/local/ativar", { nuvem_url: "http://nuvem.test", email: "joana@pao.com", senha: "senha-forte-1" })).status).toBe(409);
  });

  it("entra com internet e sem internet; senha errada nunca", async () => {
    const on = await noLocal("POST", "/v1/sessoes", { email: "joana@pao.com", senha: "senha-forte-1" });
    expect(on.status).toBe(201);
    expect((await noLocal("GET", "/v1/eu", undefined, on.json.token)).json.usuario.email).toBe("joana@pao.com");
    online = false;
    const off = await noLocal("POST", "/v1/sessoes", { email: "joana@pao.com", senha: "senha-forte-1" });
    expect(off.status).toBe(201);
    expect((await noLocal("POST", "/v1/sessoes", { email: "joana@pao.com", senha: "chute-qualquer" })).status).toBe(401);
    online = true;
  });

  it("senha trocada na nuvem: a antiga deixa de valer no caixa, inclusive offline", async () => {
    expect((await naNuvem("PATCH", `/v1/usuarios/${dono.usuarioId}`, { senha: "senha-nova-22" }, dono.token)).status).toBe(200);
    const tokenNovo = (await naNuvem("POST", "/v1/sessoes", { email: "joana@pao.com", senha: "senha-nova-22" })).json.token;
    dono.token = tokenNovo;
    expect((await noLocal("POST", "/v1/sessoes", { email: "joana@pao.com", senha: "senha-forte-1" })).status).toBe(401);
    online = false;
    expect((await noLocal("POST", "/v1/sessoes", { email: "joana@pao.com", senha: "senha-forte-1" })).status).toBe(401);
    online = true;
    expect((await noLocal("POST", "/v1/sessoes", { email: "joana@pao.com", senha: "senha-nova-22" })).status).toBe(201);
  });

  it("PIN definido no caixa sobe e vale também na nuvem", async () => {
    const tk = (await noLocal("POST", "/v1/sessoes", { email: "joana@pao.com", senha: "senha-nova-22" })).json.token;
    expect((await noLocal("PUT", "/v1/eu/pin", { pin: "1234" }, tk)).status).toBe(422);
    expect((await noLocal("PUT", "/v1/eu/pin", { pin: "4826" }, tk)).status).toBe(204);
    await sincronizar();
    const r = await naNuvem("POST", "/v1/sessoes/pin", { tenant_id: dono.tenantId, usuario_id: dono.usuarioId, pin: "4826" });
    expect(r.status).toBe(201);
    // PIN errado 5 vezes trava
    for (let i = 0; i < 5; i++) expect((await noLocal("POST", "/v1/sessoes/pin", { tenant_id: dono.tenantId, usuario_id: dono.usuarioId, pin: "0000" })).status).toBe(401);
    expect((await noLocal("POST", "/v1/sessoes/pin", { tenant_id: dono.tenantId, usuario_id: dono.usuarioId, pin: "4826" })).status).toBe(429);
  });

  it("cadastro pela API local, offline, sobe quando a internet volta", async () => {
    const tk = (await noLocal("POST", "/v1/sessoes", { email: "joana@pao.com", senha: "senha-nova-22" })).json.token;
    online = false;
    const r = await noLocal("POST", "/v1/perfis", { nome: "Balconista", telas: ["pdv", "clientes"] }, tk);
    expect(r.status).toBe(201);
    const est = await sincronizar();
    expect(est.online).toBe(false);
    expect(est.pendentes).toBeGreaterThan(0);
    expect(est.ultimoErro).toContain("Sem internet");
    online = true;
    const est2 = await sincronizar();
    expect(est2.online).toBe(true);
    expect(est2.pendentes).toBe(0);
    const naWeb = await naNuvem("GET", "/v1/perfis", undefined, dono.token);
    expect(naWeb.json.find((p: { nome: string }) => p.nome === "Balconista")?.telas).toEqual(["clientes", "pdv"]);
    const status = (await noLocal("GET", "/local/status")).json;
    expect(status).toMatchObject({ ativado: true, online: true, pendentes: 0, empresa: "Padaria Pão Quente" });
  });

  it("o instalado não cadastra empresa nova", async () => {
    expect((await noLocal("POST", "/v1/empresas", { empresa: "X", nome: "X", email: "x@x.com", senha: "senha-forte-1" })).status).toBe(403);
  });
});

describe("telas servidas pelo servidor local", async () => {
  const { mkdtempSync, writeFileSync, mkdirSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const { servirEstaticos } = await import("../src/estaticos.js");
  const pasta = mkdtempSync(join(tmpdir(), "caixai-web-"));
  mkdirSync(join(pasta, "assets"));
  writeFileSync(join(pasta, "index.html"), "<html>caixai</html>");
  writeFileSync(join(pasta, "assets", "a.js"), "console.log(1)");
  const servir = servirEstaticos(pasta);

  it("serve arquivo e index, com cache certo", async () => {
    const js = servir("/assets/a.js")!;
    expect(js.headers.get("content-type")).toContain("javascript");
    expect(js.headers.get("cache-control")).toContain("immutable");
    const idx = servir("/")!;
    expect(await idx.text()).toBe("<html>caixai</html>");
    expect(idx.headers.get("cache-control")).toBe("no-cache");
    expect(await servir("/qualquer/coisa")!.text()).toBe("<html>caixai</html>");
  });
  it("não sai da pasta", () => {
    expect(servir("/../../etc/passwd")!.status).toBe(404);
    expect(servir("/%2e%2e/%2e%2e/segredo")!.status).toBe(404);
  });
});
