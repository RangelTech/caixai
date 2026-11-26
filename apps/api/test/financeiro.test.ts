import { PGlite } from "@electric-sql/pglite";
import { uuidv7 } from "@caixai/core";
import { abrirSqliteNode, criarArmazem, gerarDdl, kyselyPglite, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

const AGORA = Date.UTC(2026, 10, 25, 15, 0); // 25/11/2026 12:00 em Brasília
const bancos: Record<string, () => Promise<Armazem>> = {
  SQLite: async () => criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "t1", agora: () => AGORA }),
  Postgres: async () => {
    const pgl = new PGlite();
    for (const s of gerarDdl("postgres")) await pgl.exec(s);
    return criarArmazem("postgres", kyselyPglite(pgl), { no: "nuvem", agora: () => AGORA });
  },
};

for (const [nome, fabrica] of Object.entries(bancos)) {
  describe(`contas a pagar e fluxo de caixa (${nome})`, () => {
    let a: Armazem;
    let app: AppCaixai;
    let tk: string;
    let fornecedor: string;

    const req = async (m: string, c: string, corpo?: unknown) => {
      const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
      const t = await r.text();
      return { status: r.status, json: t ? JSON.parse(t) : null };
    };

    beforeAll(async () => {
      a = await fabrica();
      app = criarApp(a, { permiteCadastro: true });
      const r = await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Padaria", nome: "Rita", email: "rita@p.com", senha: "senha-forte-1" }) });
      tk = (await r.json()).token;
      fornecedor = (await req("POST", "/v1/fornecedores", { nome: "Moinho Sul" })).json.id;
    });
    afterAll(async () => a.fechar());

    let farinha: string[];
    it("lança compra parcelada e conta que se repete todo mês", async () => {
      const cat = (await req("POST", "/v1/financeiro/categorias", { nome: "Matéria-prima" })).json.id;
      const r = await req("POST", "/v1/pagar", { descricao: "Farinha", fornecedor_id: fornecedor, categoria_id: cat, valor: 100000, vencimento: "2026-11-20", parcelas: 3, documento: "NF 1234" });
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      farinha = r.json.ids;
      expect(farinha).toHaveLength(3);
      expect((await req("POST", "/v1/pagar", { descricao: "Aluguel", valor: 250000, vencimento: "2026-12-05", repetir_meses: 12 })).json.ids).toHaveLength(12);
      expect((await req("POST", "/v1/pagar", { descricao: "X", valor: 1, vencimento: "2026-12-05", repetir_meses: 2, parcelas: 2 })).status).toBe(422);
    });

    it("lista com situação, totais e busca", async () => {
      const r = (await req("GET", "/v1/pagar")).json;
      const f = r.contas.filter((c: { descricao: string }) => c.descricao === "Farinha");
      expect(f.map((c: { valor: number; situacao: string }) => [c.valor, c.situacao])).toEqual([
        [33334, "vencido"],
        [33333, "aberto"],
        [33333, "aberto"],
      ]);
      expect(r.vencido).toBe(33334);
      expect(r.vence_7_dias).toBe(0);
      expect(r.total_aberto).toBe(100000 + 12 * 250000);
      expect((await req("GET", "/v1/pagar?q=moinho")).json.contas).toHaveLength(3);
    });

    it("paga com juros e parcial; cancelar conta com pagamento é bloqueado", async () => {
      const p1 = await req("POST", `/v1/pagar/${farinha[0]}/pagar`, { forma: "pix", juros: 500 });
      expect(p1.json).toMatchObject({ quitou: true, saldo_restante: 0, saiu_do_caixa: false });
      expect((await req("POST", `/v1/pagar/${farinha[0]}/pagar`, { forma: "pix" })).json.erro).toBe("ja_paga");
      const p2 = await req("POST", `/v1/pagar/${farinha[1]}/pagar`, { forma: "pix", valor: 10000 });
      expect(p2.json).toMatchObject({ quitou: false, saldo_restante: 23333 });
      expect((await req("POST", `/v1/pagar/${farinha[1]}/cancelar`, {})).json.erro).toBe("tem_pagamento");
      expect((await req("POST", `/v1/pagar/${farinha[2]}/cancelar`, {})).status).toBe(200);
      expect((await req("GET", "/v1/pagar?situacao=pago")).json.contas).toHaveLength(1);
    });

    it("conta paga em dinheiro com o caixa aberto sai da gaveta no fechamento", async () => {
      await req("POST", "/v1/caixa/abrir", { valor_abertura: 20000 });
      const conta = (await req("POST", "/v1/pagar", { descricao: "Gás", valor: 12000, vencimento: "2026-11-25" })).json.ids[0];
      expect((await req("POST", `/v1/pagar/${conta}/pagar`, { forma: "dinheiro" })).json.saiu_do_caixa).toBe(true);
      const f = (await req("POST", "/v1/caixa/fechar", { declarado: { dinheiro: 8000 } })).json;
      expect(f.esperado.dinheiro).toBe(8000);
      expect(f.diferenca).toBe(0);
    });

    it("fluxo de caixa: realizado, previsto e saldo acumulado", async () => {
      // uma venda à vista hoje para ter entrada
      await req("POST", "/v1/caixa/abrir", { valor_abertura: 0 });
      const p = (await req("POST", "/v1/produtos", { descricao: "Bolo", preco: 5000 })).json.id;
      await req("POST", "/v1/vendas", { id: uuidv7(), itens: [{ produto_id: p }], pagamentos: [{ forma: "pix", valor: 5000 }] });
      const r = (await req("GET", "/v1/financeiro/fluxo?de=2026-11-25&ate=2026-12-31")).json;
      const hoje = r.dias.find((d: { dia: string }) => d.dia === "2026-11-25");
      // hoje: entrou 50,00 (venda) e saiu 333,34 + 5,00 de juros + 100,00 + 120,00
      expect(hoje).toMatchObject({ entrou: 5000, saiu: 33334 + 500 + 10000 + 12000 });
      const dez = r.dias.find((d: { dia: string }) => d.dia === "2026-12-05");
      expect(dez.a_pagar).toBe(250000);
      expect(r.totais.resultado).toBe(r.dias.at(-1).saldo_acumulado);
      // conta vencida e não paga entra no primeiro dia do período, marcada como atrasada
      const venc = (await req("POST", "/v1/pagar", { descricao: "Água atrasada", valor: 7000, vencimento: "2026-11-10" })).json.ids[0];
      const r2 = (await req("GET", "/v1/financeiro/fluxo?de=2026-11-25&ate=2026-11-30")).json;
      expect(r2.dias[0]).toMatchObject({ dia: "2026-11-25", atrasado_pagar: 7000 });
      expect(r2.dias[0].a_pagar).toBeGreaterThanOrEqual(7000);
      // período no futuro não puxa o atrasado
      expect((await req("GET", "/v1/financeiro/fluxo?de=2026-12-01&ate=2026-12-31")).json.dias.some((d: { atrasado_pagar: number }) => d.atrasado_pagar > 0)).toBe(false);
      await req("POST", `/v1/pagar/${venc}/cancelar`, {});
      expect((await req("GET", "/v1/financeiro/fluxo?de=2026-12-31&ate=2026-12-01")).status).toBe(422);
    });
  });
}
