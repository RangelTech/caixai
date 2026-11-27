import { uuidv7 } from "@caixai/core";
import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

describe("tela Início: resumo de hoje e primeiros passos", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  const req = async (m: string, c: string, corpo?: unknown, t = tk) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${t}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const x = await r.text();
    return { status: r.status, json: x ? JSON.parse(x) : null };
  };
  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem" });
    app = criarApp(a, { permiteCadastro: true });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Loja Nova", nome: "Bia", email: "bia@n.com", senha: "senha-forte-1" }) })).json()).token;
  });
  afterAll(async () => a.fechar());

  it("empresa nova: nada feito; depois de cadastrar e vender, os passos marcam e o hoje soma", async () => {
    const r0 = (await req("GET", "/v1/inicio")).json;
    expect(r0.hoje).toEqual({ vendas: 0, total: 0, ticket: 0 });
    expect(r0.passos.every((p: { feito: boolean }) => !p.feito)).toBe(true);
    expect(r0.passos.map((p: { id: string }) => p.id)).toContain("delivery");
    const p = (await req("POST", "/v1/produtos", { descricao: "Café", preco: 500 })).json.id;
    await req("POST", "/v1/caixa/abrir", { valor_abertura: 0 });
    await req("POST", "/v1/vendas", { id: uuidv7(), itens: [{ produto_id: p, quantidade: 2000 }], pagamentos: [{ forma: "dinheiro", valor: 1000 }] });
    const r1 = (await req("GET", "/v1/inicio")).json;
    expect(r1.hoje).toEqual({ vendas: 1, total: 1000, ticket: 1000 });
    const feitos = r1.passos.filter((x: { feito: boolean }) => x.feito).map((x: { id: string }) => x.id);
    expect(feitos.sort()).toEqual(["produtos", "venda"]);
  });

  it("quem não é dono não vê os passos", async () => {
    const perfil = (await req("POST", "/v1/perfis", { nome: "Só caixa", telas: ["pdv"] })).json.id;
    const lojas = (await req("GET", "/v1/eu")).json.lojas;
    const u = await req("POST", "/v1/usuarios", { nome: "Rui", email: "rui@n.com", senha: "senha-forte-2", perfis: [perfil], lojas });
    expect(u.status, JSON.stringify(u.json)).toBe(201);
    const tk2 = (await (await app.request("/v1/sessoes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "rui@n.com", senha: "senha-forte-2" }) })).json()).token;
    const r = (await req("GET", "/v1/inicio", undefined, tk2)).json;
    expect(r.passos).toEqual([]);
  });
});
