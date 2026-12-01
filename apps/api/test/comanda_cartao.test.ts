import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

describe("comanda de cartão (padaria, self-service; spec 73 §9.5)", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  const req = async (m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    return { status: r.status, json: await r.json().catch(() => null) };
  };
  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => Date.UTC(2026, 11, 1, 15) });
    app = criarApp(a, { permiteCadastro: true });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Padaria", nome: "Dono", email: "dono@p.com", senha: "senha-forte-1" }) })).json()).token;
  });
  afterAll(async () => a.fechar());

  it("lança pelo número do cartão, junta na mesma comanda, fecha sem 10% e libera o cartão", async () => {
    const pao = (await req("POST", "/v1/produtos", { descricao: "Pão francês", preco: 1990, unidade: "KG", por_peso: true })).json.id;
    const cafe = (await req("POST", "/v1/produtos", { descricao: "Café", preco: 500 })).json.id;
    const r1 = await req("POST", "/v1/comandas/cartao/0105/itens", { itens: [{ produto_id: pao, quantidade: 500 }] });
    expect(r1.status).toBe(201);
    expect(r1.json).toMatchObject({ cartao: "105", canal: "cartao", subtotal: 995, taxa_servico: 0 });
    const r2 = await req("POST", "/v1/comandas/cartao/105/itens", { itens: [{ produto_id: cafe, quantidade: 2000 }] });
    expect(r2.json.id).toBe(r1.json.id);
    expect(r2.json.total_com_taxa).toBe(1995);
    // outro cartão é outra comanda
    const r3 = await req("POST", "/v1/comandas/cartao/7/itens", { itens: [{ produto_id: cafe, quantidade: 1000 }] });
    expect(r3.json.id).not.toBe(r1.json.id);
    // o caixa puxa pelo número e fecha
    const puxada = await req("GET", "/v1/comandas/cartao/105");
    expect(puxada.json.id).toBe(r1.json.id);
    expect((await req("POST", `/v1/comandas/${r1.json.id}/fechar`, { pagamentos: [{ forma: "pix", valor: 1995 }] })).status).toBe(201);
    expect((await req("GET", "/v1/comandas/cartao/105")).status).toBe(404);
    // o cartão volta a ser usado por outro cliente: comanda nova
    const r4 = await req("POST", "/v1/comandas/cartao/105/itens", { itens: [{ produto_id: cafe, quantidade: 1000 }] });
    expect(r4.json.id).not.toBe(r1.json.id);
    expect((await req("POST", "/v1/comandas/cartao/abc/itens", { itens: [{ produto_id: cafe, quantidade: 1000 }] })).status).toBe(422);
  });
});
