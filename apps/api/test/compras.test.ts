import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

describe("pedido de compra ao fornecedor", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  const req = async (m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const t = await r.text();
    return { status: r.status, json: t ? JSON.parse(t) : null };
  };
  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem" });
    app = criarApp(a, { permiteCadastro: true });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Mercadinho", nome: "Leo", email: "leo@m.com", senha: "senha-forte-1" }) })).json()).token;
  });
  afterAll(async () => a.fechar());

  it("sugere pelo mínimo (com o último fornecedor e a caixa), cria, envia e recebe virando entrada", async () => {
    const f = (await req("POST", "/v1/fornecedores", { nome: "Atacadão Bebidas" })).json.id;
    const refri = (await req("POST", "/v1/produtos", { descricao: "Refri 2L", preco: 900, controla_estoque: true, estoque_minimo: 10000, embalagem_qtd: 6 })).json.id;
    // primeira compra (manual) cria o histórico do fornecedor; depois vende e fica abaixo do mínimo
    await req("POST", "/v1/entradas/manual", { fornecedor_id: f, numero: 1, emissao: "2026-11-01", itens: [{ produto_id: refri, quantidade: 12000, custo_unitario: 500 }] });
    await req("POST", "/v1/estoque/movimentos", { tipo: "ajuste", motivo: "venda simulada", itens: [{ produto_id: refri, quantidade: -9000 }] });
    const sug = (await req("GET", "/v1/compras/sugestao")).json;
    expect(sug[0]).toMatchObject({ descricao: "Refri 2L", saldo: 3000, fornecedor: "Atacadão Bebidas", custo_unitario: 500 });
    expect(sug[0].quantidade).toBe(18000); // faltam 17 para 2x o mínimo -> 3 caixas de 6
    const c = await req("POST", "/v1/compras", { fornecedor_id: f, itens: [{ produto_id: refri, quantidade: 18000, custo_unitario: 500 }] });
    expect(c.status, JSON.stringify(c.json)).toBe(201);
    expect(c.json).toMatchObject({ numero: 1, status: "aberto", total: 9000, fornecedor: "Atacadão Bebidas" });
    expect((await req("POST", `/v1/compras/${c.json.id}/status`, { para: "enviado" })).json.status).toBe("enviado");
    const r = await req("POST", `/v1/compras/${c.json.id}/receber`, { numero: 77, emissao: "2026-11-28", itens: [{ produto_id: refri, quantidade: 18000, custo_unitario: 520 }], parcelas: [{ vencimento: "2026-12-28", valor: 9360 }] });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    expect(r.json.compra).toMatchObject({ status: "recebido" });
    expect((await req("GET", "/v1/produtos?q=refri")).json[0]).toMatchObject({ saldo: 21000, custo: 520 });
    expect((await req("GET", "/v1/compras/sugestao")).json).toEqual([]);
    expect((await req("POST", `/v1/compras/${c.json.id}/receber`, { numero: 78, emissao: "2026-11-28", itens: [{ produto_id: refri, quantidade: 1000, custo_unitario: 1 }] })).json.erro).toBe("fechado");
  });
});
