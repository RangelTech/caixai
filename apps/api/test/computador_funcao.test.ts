import { PGlite } from "@electric-sql/pglite";
import { gerarDdl, criarArmazem, kyselyPglite, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

let agora = 1_764_000_000_000;
let nuvem: Armazem;
let app: AppCaixai;
let dono: { token: string; tenantId: string; lojaId: string; usuarioId: string };
let terminal: { id: string; token: string };

const req = async (metodo: string, caminho: string, corpo?: unknown, token?: string) => {
  const r = await app.request(caminho, {
    method: metodo,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}),
  });
  const t = await r.text();
  return { status: r.status, json: t ? JSON.parse(t) : null };
};

beforeAll(async () => {
  const pgl = new PGlite();
  for (const s of gerarDdl("postgres")) await pgl.exec(s);
  nuvem = criarArmazem("postgres", kyselyPglite(pgl), { no: "nuvem", agora: () => agora });
  app = criarApp(nuvem, { permiteCadastro: true });
  dono = (await req("POST", "/v1/empresas", { empresa: "Lanche Bom", nome: "Rita", email: "rita@lanche.com", senha: "senha-forte-1" })).json;
  expect((await req("PUT", "/v1/eu/pin", { pin: "7319", senha: "senha-forte-1" }, dono.token)).status).toBeLessThan(300);
});
afterAll(async () => {
  await nuvem.fechar();
});

describe("função do computador (spec 81 itens 12-13)", () => {
  it("registra o computador já com a função escolhida na ativação", async () => {
    const r = await req("POST", "/v1/terminais", { nome: "Totem 1", loja_id: dono.lojaId, chave_publica: "x".repeat(44), sistema: "windows", versao_app: "0.2.0", funcao: "totem" }, dono.token);
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    terminal = r.json;
    const lista = await req("GET", "/v1/terminais", undefined, dono.token);
    expect(lista.json[0]).toMatchObject({ nome: "Totem 1", funcao: "totem", setor: null });
  });

  it("sem função informada fica livre; função inválida é recusada", async () => {
    const r = await req("POST", "/v1/terminais", { nome: "Gerência", loja_id: dono.lojaId, chave_publica: "y".repeat(44) }, dono.token);
    expect(r.status).toBe(201);
    const lista = await req("GET", "/v1/terminais", undefined, dono.token);
    expect(lista.json.find((t: { nome: string }) => t.nome === "Gerência").funcao).toBe("livre");
    expect((await req("PATCH", `/v1/terminais/${r.json.id}`, { funcao: "foguete" }, dono.token)).status).toBe(422);
  });

  it("o dono troca a função de longe; setor só vale para cozinha", async () => {
    expect((await req("PATCH", `/v1/terminais/${terminal.id}`, { funcao: "cozinha", setor: "Chapa" }, dono.token)).status).toBe(200);
    let t = (await req("GET", "/v1/terminais", undefined, dono.token)).json.find((x: { id: string }) => x.id === terminal.id);
    expect(t).toMatchObject({ funcao: "cozinha", setor: "Chapa" });
    expect((await req("PATCH", `/v1/terminais/${terminal.id}`, { funcao: "caixa" }, dono.token)).status).toBe(200);
    t = (await req("GET", "/v1/terminais", undefined, dono.token)).json.find((x: { id: string }) => x.id === terminal.id);
    expect(t).toMatchObject({ funcao: "caixa", setor: null });
  });

  it("tablet de mesa (spec 97): guarda o QR da mesa; trocar de função apaga", async () => {
    expect((await req("PATCH", `/v1/terminais/${terminal.id}`, { funcao: "mesa", setor: "qr-da-mesa-4-xxxxxxxxxxxx" }, dono.token)).status).toBe(200);
    let t = (await req("GET", "/v1/terminais", undefined, dono.token)).json.find((x: { id: string }) => x.id === terminal.id);
    expect(t).toMatchObject({ funcao: "mesa", setor: "qr-da-mesa-4-xxxxxxxxxxxx" });
    expect((await req("PATCH", `/v1/terminais/${terminal.id}`, { funcao: "garcom" }, dono.token)).status).toBe(200);
    t = (await req("GET", "/v1/terminais", undefined, dono.token)).json.find((x: { id: string }) => x.id === terminal.id);
    expect(t).toMatchObject({ funcao: "garcom", setor: null });
    await req("PATCH", `/v1/terminais/${terminal.id}`, { funcao: "caixa" }, dono.token);
  });

  it("o próprio computador vê a função dele; navegador comum vê livre", async () => {
    expect((await req("GET", "/v1/computador/funcao", undefined, terminal.token)).json).toMatchObject({ terminal_id: terminal.id, funcao: "caixa" });
    expect((await req("GET", "/v1/computador/funcao", undefined, dono.token)).json).toMatchObject({ terminal_id: null, funcao: "livre" });
  });

  it("lista quem pode liberar (gerente com PIN)", async () => {
    const r = await req("GET", `/v1/computador/autorizadores?terminal=${terminal.id}`, undefined, terminal.token);
    expect(r.json.map((u: { id: string }) => u.id)).toEqual([dono.usuarioId]);
  });

  it("PIN certo libera; 5 PINs errados travam o computador por 5 minutos", async () => {
    expect((await req("POST", "/v1/computador/liberar", { usuario_id: dono.usuarioId, pin: "7319" }, terminal.token)).status).toBe(200);
    for (let i = 0; i < 5; i++) expect((await req("POST", "/v1/computador/liberar", { usuario_id: dono.usuarioId, pin: "0000" }, terminal.token)).status).toBe(403);
    const travado = await req("POST", "/v1/computador/liberar", { usuario_id: dono.usuarioId, pin: "7319" }, terminal.token);
    expect(travado.status).toBe(429);
    expect(travado.json.mensagem).toContain("5 min");
    agora += 5 * 60_000 + 1;
    expect((await req("POST", "/v1/computador/liberar", { usuario_id: dono.usuarioId, pin: "7319" }, terminal.token)).status).toBe(200);
  });

  it("a liberação fica na auditoria", async () => {
    const rows = await nuvem.semTenant((tx) => tx.selectFrom("auditoria").select(["acao"]).where("acao", "=", "liberar_funcao").execute());
    expect(rows.length).toBeGreaterThanOrEqual(2);
  });
});
