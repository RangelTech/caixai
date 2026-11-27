import { uuidv7 } from "@caixai/core";
import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

describe("combo e adicionais na frente de caixa", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  const req = async (m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const t = await r.text();
    return { status: r.status, json: t ? JSON.parse(t) : null };
  };
  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "caixa" });
    app = criarApp(a, { permiteCadastro: true });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Café da Praça", nome: "Rui", email: "rui@c.com", senha: "senha-forte-1" }) })).json()).token;
    await req("POST", "/v1/caixa/abrir", { valor_abertura: 0 });
  });
  afterAll(async () => a.fechar());

  it("produto lido traz os adicionais; escolha soma no preço e no nome; grupo errado é recusado; sem escolha vende pelo preço base", async () => {
    const combo = (await req("POST", "/v1/produtos", { descricao: "Combo Café", preco: 1000, controla_estoque: false })).json;
    await req("PUT", `/v1/produtos/${combo.id}/adicionais`, { adicionais: [{ nome: "Pão de queijo", preco: 0, grupo: "Acompanha" }, { nome: "Bolo", preco: 200, grupo: "Acompanha" }, { nome: "Leite vegetal", preco: 150 }] });
    const lido = (await req("GET", `/v1/pdv/produto?codigo=${combo.codigo}`)).json;
    expect(lido.adicionais.map((x: { nome: string }) => x.nome)).toEqual(["Pão de queijo", "Bolo", "Leite vegetal"]);
    const id = (n: string) => lido.adicionais.find((x: { nome: string }) => x.nome === n).id;
    const venda = (itens: unknown[], valor: number) => req("POST", "/v1/vendas", { id: uuidv7(), itens, pagamentos: [{ forma: "dinheiro", valor }] });
    expect((await venda([{ produto_id: combo.id, quantidade: 1000, adicionais: [id("Pão de queijo"), id("Bolo")] }], 5000)).json.erro).toBe("escolha_obrigatoria");
    const ok = await venda([{ produto_id: combo.id, quantidade: 2000, adicionais: [id("Bolo"), id("Leite vegetal")] }], 2700);
    expect(ok.status, JSON.stringify(ok.json)).toBe(201);
    const det = (await req("GET", `/v1/vendas/${ok.json.id}`)).json;
    expect(det.itens[0]).toMatchObject({ descricao: "Combo Café + Bolo, Leite vegetal", total: 2700 });
    expect((await venda([{ produto_id: combo.id, quantidade: 1000 }], 1000)).status).toBe(201);
  });
});
