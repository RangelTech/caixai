import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

// Spec 77: o dono esconde do menu o que o negócio não usa; o acesso continua.
describe("módulos no menu", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  const req = async (m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", ...(tk ? { authorization: `Bearer ${tk}` } : {}) }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    return { status: r.status, json: await r.json().catch(() => null) };
  };
  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem" });
    app = criarApp(a, { permiteCadastro: true });
    tk = (await req("POST", "/v1/empresas", { empresa: "Academia Menu", nome: "Dono", email: "dono@menu.com", senha: "senha-forte-1" })).json.token;
  });
  afterAll(async () => a.fechar());

  it("esconde e mostra de novo; Empresa e lojas nunca some; tela inválida é recusada", async () => {
    expect((await req("GET", "/v1/eu")).json.ocultas).toEqual([]);
    expect((await req("PATCH", "/v1/empresa", { telas_ocultas: ["mesas_comandas", "cozinha", "delivery", "empresa_lojas"] })).status).toBe(200);
    const eu = (await req("GET", "/v1/eu")).json;
    expect(eu.ocultas).toEqual(["mesas_comandas", "cozinha", "delivery"]);
    expect(eu.telas).toContain("cozinha"); // acesso continua
    expect(eu.empresa.nome).toBe("Academia Menu");
    expect((await req("PATCH", "/v1/empresa", { telas_ocultas: ["nao_existe"] })).status).toBe(422);
    await req("PATCH", "/v1/empresa", { telas_ocultas: [] });
    expect((await req("GET", "/v1/eu")).json.ocultas).toEqual([]);
  });
});
