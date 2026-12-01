import { uuidv7 } from "@caixai/core";
import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

describe("produto que consome outro produto (spec 73 §9.3)", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  const req = async (m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    return { status: r.status, json: await r.json().catch(() => null) };
  };
  const saldo = async (id: string) => ((await req("GET", "/v1/estoque")).json as { id: string; saldo: number }[]).find((p) => p.id === id)?.saldo;
  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => Date.UTC(2026, 11, 1, 15) });
    app = criarApp(a, { permiteCadastro: true });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Burger", nome: "Dono", email: "dono@b.com", senha: "senha-forte-1" }) })).json()).token;
  });
  afterAll(async () => a.fechar());

  it("receita: vender o X-burguer baixa pão, carne (com quebra) e queijo; cancelar devolve", async () => {
    const pao = (await req("POST", "/v1/produtos", { descricao: "Pão brioche", preco: 0, custo: 80 })).json.id;
    const carne = (await req("POST", "/v1/produtos", { descricao: "Blend bovino", preco: 0, custo: 4000, unidade: "KG", por_peso: true })).json.id;
    const queijo = (await req("POST", "/v1/produtos", { descricao: "Cheddar", preco: 0, custo: 5000, unidade: "KG", por_peso: true })).json.id;
    const burger = (await req("POST", "/v1/produtos", { descricao: "X-burguer", preco: 3200, controla_estoque: false })).json.id;
    await req("POST", "/v1/estoque/movimentos", { tipo: "entrada", itens: [{ produto_id: pao, quantidade: 50_000 }, { produto_id: carne, quantidade: 10_000 }, { produto_id: queijo, quantidade: 2_000 }] });
    const put = await req("PUT", `/v1/produtos/${burger}/composicao`, { receita: [{ insumo_id: pao, quantidade: 1000 }, { insumo_id: carne, quantidade: 150, perda_bp: 1000 }, { insumo_id: queijo, quantidade: 20 }] });
    expect(put.status).toBe(200);
    const comp = (await req("GET", `/v1/produtos/${burger}/composicao`)).json;
    expect(comp.receita).toHaveLength(3);
    expect(comp.custo_receita).toBe(80 + 660 + 100);
    // vende 2
    await req("POST", "/v1/caixa/abrir", { valor_abertura: 0 });
    const vid = uuidv7();
    const v = await req("POST", "/v1/vendas", { id: vid, itens: [{ produto_id: burger, quantidade: 2000 }], pagamentos: [{ forma: "dinheiro", valor: 6400 }] });
    expect(v.status).toBe(201);
    expect(await saldo(pao)).toBe(48_000);
    expect(await saldo(carne)).toBe(10_000 - 330);
    expect(await saldo(queijo)).toBe(2_000 - 40);
    expect((await req("POST", `/v1/vendas/${vid}/cancelar`, { motivo: "Cliente desistiu do pedido" })).status).toBe(200);
    expect(await saldo(carne)).toBe(10_000);
  });

  it("não aceita o produto como insumo dele mesmo nem receita dentro de receita", async () => {
    const x = (await req("POST", "/v1/produtos", { descricao: "Combo", preco: 1000 })).json.id;
    const y = (await req("POST", "/v1/produtos", { descricao: "Molho da casa", preco: 0 })).json.id;
    const z = (await req("POST", "/v1/produtos", { descricao: "Maionese", preco: 0 })).json.id;
    expect((await req("PUT", `/v1/produtos/${x}/composicao`, { receita: [{ insumo_id: x, quantidade: 1000 }] })).status).toBe(422);
    expect((await req("PUT", `/v1/produtos/${y}/composicao`, { receita: [{ insumo_id: z, quantidade: 100 }] })).status).toBe(200);
    expect((await req("PUT", `/v1/produtos/${x}/composicao`, { receita: [{ insumo_id: y, quantidade: 50 }] })).json.codigo ?? "").toBeDefined();
    expect((await req("PUT", `/v1/produtos/${x}/composicao`, { receita: [{ insumo_id: y, quantidade: 50 }] })).status).toBe(422);
  });

  it("desmontagem do traseiro: cortes entram com o custo rateado e a perda fica registrada", async () => {
    const traseiro = (await req("POST", "/v1/produtos", { descricao: "Quarto traseiro", preco: 0, custo: 2000, unidade: "KG", por_peso: true })).json.id;
    const picanha = (await req("POST", "/v1/produtos", { descricao: "Picanha", preco: 8990, unidade: "KG", por_peso: true })).json.id;
    const moida = (await req("POST", "/v1/produtos", { descricao: "Carne moída", preco: 3290, unidade: "KG", por_peso: true })).json.id;
    await req("POST", "/v1/estoque/movimentos", { tipo: "entrada", itens: [{ produto_id: traseiro, quantidade: 100_000, custo_unitario: 2000 }] });
    expect((await req("PUT", `/v1/produtos/${traseiro}/composicao`, { rendimento: [{ produto_id: picanha, rendimento_bp: 250, fator_bp: 30_000 }, { produto_id: moida, rendimento_bp: 6000 }] })).status).toBe(200);
    const t = await req("POST", "/v1/estoque/transformacoes", { origem_id: traseiro, quantidade: 100_000, destinos: [{ produto_id: picanha, quantidade: 2_400 }, { produto_id: moida, quantidade: 70_000 }], perda_motivo: "osso e sebo" });
    expect(t.status).toBe(201);
    expect(t.json.perda).toBe(27_600);
    expect(t.json.destinos.find((d: { descricao: string }) => d.descricao === "Picanha").rendimento_esperado_bp).toBe(250);
    expect(await saldo(traseiro)).toBe(0);
    expect(await saldo(picanha)).toBe(2_400);
    const lista = (await req("GET", "/v1/estoque/transformacoes")).json;
    expect(lista[0]).toMatchObject({ origem: "Quarto traseiro", perda: 27_600, perda_motivo: "osso e sebo" });
    // o custo do corte foi atualizado pela desmontagem
    const prod = ((await req("GET", "/v1/produtos?q=picanha")).json as { custo: number }[])[0]!;
    expect(prod.custo).toBeGreaterThan(2000);
    expect((await req("POST", "/v1/estoque/transformacoes", { origem_id: traseiro, quantidade: 1_000, destinos: [{ produto_id: moida, quantidade: 2_000 }] })).status).toBe(422);
  });
});
