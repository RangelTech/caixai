import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

describe("Shape para os alunos da academia (spec 75 §2.1)", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  const req = async (m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    return { status: r.status, json: await r.json().catch(() => null) };
  };
  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => Date.UTC(2026, 11, 2, 15) });
    app = criarApp(a, { permiteCadastro: true });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Academia Forte", nome: "Dono", email: "dono@a.com", senha: "senha-forte-1" }) })).json()).token;
    for (const [n, d] of [["Ana", "529.982.247-25"], ["Bia", "111.444.777-35"]]) {
      const id = (await req("POST", "/v1/clientes", { nome: n, documento: d })).json.id;
      await req("POST", "/v1/recorrencias", { cliente_id: id, descricao: "Plano", valor: 9900, dia_vencimento: 10, inicio: "2026-12-01", forma: "boleto" });
    }
  });
  afterAll(async () => a.fechar());

  it("mostra o link, o preço pela quantidade (mínimo 20) e liga/desliga", async () => {
    const r = (await req("GET", "/v1/academia/shape")).json;
    expect(r).toMatchObject({ ativo: false, alunos: 2, por_aluno: 1990, alunos_cobrados: 20, total: 39800 });
    expect(r.link).toMatch(/^https:\/\/shape\.rangeltech\.net\/\?academia=/);
    expect((await req("PUT", "/v1/academia/shape", { ativo: true })).status).toBe(200);
    expect((await req("GET", "/v1/academia/shape")).json.ativo).toBe(true);
  });
});
