import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

describe("relatórios de clientes, financeiro e fiscal (spec 73 §8.3)", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  let agora = Date.UTC(2026, 9, 1, 15);
  const req = async (m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    return { status: r.status, json: await r.json().catch(() => null) };
  };
  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => agora });
    app = criarApp(a, { permiteCadastro: true });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Loja", nome: "Dono", email: "dono@l.com", senha: "senha-forte-1" }) })).json()).token;
  });
  afterAll(async () => a.fechar());

  it("melhores clientes no período e quem sumiu", async () => {
    const prod = (await req("POST", "/v1/produtos", { descricao: "Arroz", preco: 1000 })).json.id;
    const ana = (await req("POST", "/v1/clientes", { nome: "Ana" })).json.id;
    const beto = (await req("POST", "/v1/clientes", { nome: "Beto" })).json.id;
    const vender = async (cliente: string, qtd: number) => {
      const p = (await req("POST", "/v1/pedidos", { cliente_id: cliente, itens: [{ produto_id: prod, quantidade: qtd * 1000 }] })).json;
      expect((await req("POST", `/v1/pedidos/${p.id}/faturar`, { pagamentos: [{ forma: "pix", valor: p.total }] })).status).toBe(201);
    };
    await vender(beto, 2); // 01/10: Beto compra e some
    agora = Date.UTC(2026, 11, 1, 15); // 01/12 (a sessão de 2 meses atrás venceu: entra de novo)
    tk = (await (await app.request("/v1/sessoes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "dono@l.com", senha: "senha-forte-1" }) })).json()).token;
    await vender(ana, 5);
    await vender(ana, 1);
    const de = Date.UTC(2026, 10, 15);
    const r = (await req("GET", `/v1/relatorios/clientes?de=${de}&ate=${agora}&dias_sumido=30`)).json;
    expect(r.melhores.map((x: { nome: string; total: number; compras: number }) => [x.nome, x.total, x.compras])).toEqual([["Ana", 6000, 2]]);
    expect(r.sumidos.map((x: { nome: string; dias_sem_comprar: number }) => [x.nome, x.dias_sem_comprar])).toEqual([["Beto", 61]]);
  });

  it("financeiro: entradas por forma, saídas por categoria e previsto", async () => {
    const cats = (await req("GET", "/v1/financeiro/categorias")).json as { id: string; nome: string }[];
    const conta = await req("POST", "/v1/pagar", { descricao: "Energia", valor: 30000, vencimento: "2026-12-01", categoria_id: cats[0]?.id });
    expect(conta.status).toBe(201);
    const id = (conta.json.ids?.[0] ?? conta.json.id) as string;
    expect((await req("POST", `/v1/pagar/${id}/pagar`, { forma: "pix" })).status).toBeLessThan(300);
    await req("POST", "/v1/pagar", { descricao: "Aluguel", valor: 100000, vencimento: "2026-12-20" });
    const de = Date.UTC(2026, 10, 15);
    const f = (await req("GET", `/v1/relatorios/financeiro?de=${de}&ate=${agora + 3_600_000}`)).json;
    expect(f.entradas).toEqual([{ origem: "Vendas: pix", total: 6000 }]);
    expect(f.saidas.reduce((t: number, x: { total: number }) => t + x.total, 0)).toBe(30000);
    expect(f.resumo.saldo).toBe(6000 - 30000);
    expect(f.previsto.pagar_30_dias).toBe(100000);
  });

  it("fiscal: período sem notas responde zerado", async () => {
    const r = (await req("GET", `/v1/relatorios/fiscal?de=${Date.UTC(2026, 10, 1)}&ate=${agora}`)).json;
    expect(r.resumo).toEqual({ notas: 0, autorizadas: 0, valor_autorizado: 0, canceladas: 0, rejeitadas: 0 });
  });
});
