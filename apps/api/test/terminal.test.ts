import { PGlite } from "@electric-sql/pglite";
import { uuidv7 } from "@caixai/core";
import { abrirSqliteNode, criarArmazem, gerarDdl, kyselyPglite, type Armazem } from "@caixai/db";
import { ErroTransporte, JANELA_MS, sincronizar, transporteHttp } from "@caixai/sync";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

let agora = 1_764_000_000_000;
const relogioTeste = () => agora;
const passar = (ms: number) => (agora += ms);

let nuvem: Armazem;
let local: Armazem;
let app: AppCaixai;
let dono: { token: string; tenantId: string; lojaId: string; usuarioId: string };

const req = async (metodo: string, caminho: string, corpo?: unknown, token?: string) => {
  const r = await app.request(caminho, {
    method: metodo,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}),
  });
  const t = await r.text();
  return { status: r.status, json: t ? JSON.parse(t) : null };
};

// o "fetch" do terminal cai direto no app da nuvem
const fetchNaNuvem = ((url: string, init?: RequestInit) => app.request(url, init)) as unknown as typeof fetch;

beforeAll(async () => {
  const pgl = new PGlite();
  for (const s of gerarDdl("postgres")) await pgl.exec(s);
  nuvem = criarArmazem("postgres", kyselyPglite(pgl), { no: "nuvem", agora: relogioTeste });
  app = criarApp(nuvem, { permiteCadastro: true });
  local = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "caixa1", agora: relogioTeste });
  const r = await req("POST", "/v1/empresas", { empresa: "Mercadinho Sol", nome: "Rita", email: "rita@sol.com", senha: "senha-forte-1" });
  dono = r.json;
});
afterAll(async () => {
  await Promise.all([nuvem.fechar(), local.fechar()]);
});

describe("terminal instalado sincronizando com a nuvem por HTTP", () => {
  let terminal: { id: string; token: string };

  it("dono registra o computador do caixa e recebe o token do terminal", async () => {
    const r = await req("POST", "/v1/terminais", { nome: "Caixa 1", loja_id: dono.lojaId, chave_publica: "x".repeat(44), sistema: "windows", versao_app: "0.1.0" }, dono.token);
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    terminal = r.json;
    const lista = await req("GET", "/v1/terminais", undefined, dono.token);
    expect(lista.json.map((t: { nome: string }) => t.nome)).toEqual(["Caixa 1"]);
  });

  it("primeira sincronização traz perfis, telas, lojas e usuários (sem senha)", async () => {
    passar(JANELA_MS + 1);
    let diferenca = Number.NaN;
    const t = transporteHttp({ base: "http://nuvem", token: terminal.token, fetch: fetchNaNuvem, aoMedirRelogio: (d) => (diferenca = d) });
    const r = await sincronizar(local, dono.tenantId, terminal.id, t);
    expect(r.recebidas).toBeGreaterThan(8);
    expect(Number.isFinite(diferenca)).toBe(true);
    const perfis = await local.emTenant(dono.tenantId, (tx) => tx.selectFrom("perfil").select("nome").execute());
    expect(perfis).toHaveLength(14);
    const u = await local.emTenant(dono.tenantId, (tx) => tx.selectFrom("usuario").selectAll().executeTakeFirstOrThrow());
    expect(u.email).toBe("rita@sol.com");
    expect(u.senha_hash).toBeNull();
    const terminais = await local.emTenant(dono.tenantId, (tx) => tx.selectFrom("terminal").select("nome").execute());
    expect(terminais.map((x) => x.nome)).toEqual(["Caixa 1"]);
  });

  it("perfil criado offline no caixa aparece na web depois da sincronização", async () => {
    const id = uuidv7();
    await local.emTenant(dono.tenantId, async (tx) => {
      await tx.insertInto("perfil").values({ id, tenant_id: dono.tenantId, nome: "Repositor", padrao: 0, ...local.controle() }).execute();
      await tx.insertInto("perfil_tela").values({ id: uuidv7(), tenant_id: dono.tenantId, perfil_id: id, tela: "estoque", ...local.controle() }).execute();
    });
    passar(JANELA_MS + 1);
    const r = await sincronizar(local, dono.tenantId, terminal.id, transporteHttp({ base: "http://nuvem", token: terminal.token, fetch: fetchNaNuvem }));
    expect(r.aceitas).toBe(2);
    const naWeb = await req("GET", "/v1/perfis", undefined, dono.token);
    expect(naWeb.json.find((p: { nome: string }) => p.nome === "Repositor")?.telas).toEqual(["estoque"]);
  });

  it("token de navegador não sincroniza", async () => {
    expect((await req("GET", "/v1/sync/mudancas?desde=0", undefined, dono.token)).status).toBe(403);
  });

  it("caixa não registra terminal", async () => {
    const perfis = (await req("GET", "/v1/perfis", undefined, dono.token)).json as { id: string; nome: string }[];
    await req("POST", "/v1/usuarios", { nome: "Leo", email: "leo@sol.com", senha: "senha-do-leo", perfis: [perfis.find((p) => p.nome === "Caixa")!.id], lojas: [dono.lojaId] }, dono.token);
    const leo = (await req("POST", "/v1/sessoes", { email: "leo@sol.com", senha: "senha-do-leo" })).json.token;
    expect((await req("POST", "/v1/terminais", { nome: "Pirata", loja_id: dono.lojaId, chave_publica: "y".repeat(44) }, leo)).status).toBe(403);
  });

  it("terminal desativado perde o acesso na hora", async () => {
    expect((await req("PATCH", `/v1/terminais/${terminal.id}`, { ativo: false }, dono.token)).status).toBe(200);
    const t = transporteHttp({ base: "http://nuvem", token: terminal.token, fetch: fetchNaNuvem });
    await expect(sincronizar(local, dono.tenantId, terminal.id, t)).rejects.toThrow(ErroTransporte);
  });
});
