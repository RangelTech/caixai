import { PGlite } from "@electric-sql/pglite";
import { uuidv7 } from "@caixai/core";
import { abrirSqliteNode, criarArmazem, gerarDdl, kyselyPglite, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

// 25/11/2026 12:00 em Brasília
const AGORA = Date.UTC(2026, 10, 25, 15, 0);

const bancos: Record<string, () => Promise<Armazem>> = {
  SQLite: async () => criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "t1", agora: () => AGORA }),
  Postgres: async () => {
    const pgl = new PGlite();
    for (const s of gerarDdl("postgres")) await pgl.exec(s);
    return criarArmazem("postgres", kyselyPglite(pgl), { no: "nuvem", agora: () => AGORA });
  },
};

for (const [nome, fabrica] of Object.entries(bancos)) {
  describe(`contas a receber (${nome})`, () => {
    let a: Armazem;
    let app: AppCaixai;
    let tk: string;
    let joao: string;
    let refri: string;

    const req = async (m: string, c: string, corpo?: unknown) => {
      const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
      const t = await r.text();
      return { status: r.status, json: t ? JSON.parse(t) : null };
    };

    beforeAll(async () => {
      a = await fabrica();
      app = criarApp(a, { permiteCadastro: true });
      const r = await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Mercadinho", nome: "Rita", email: "rita@m.com", senha: "senha-forte-1" }) });
      tk = (await r.json()).token;
      refri = (await req("POST", "/v1/produtos", { descricao: "Refri", preco: 10000 })).json.id; // R$ 100
      joao = (await req("POST", "/v1/clientes", { nome: "João Silva", limite_credito: 50000 })).json.id;
      await req("POST", "/v1/caixa/abrir", { valor_abertura: 0 });
      // R$ 300 em 3 parcelas: venceu 10/10 e 10/11, vence 10/12
      const v = await req("POST", "/v1/vendas", { id: uuidv7(), cliente_id: joao, itens: [{ produto_id: refri, quantidade: 3000 }], pagamentos: [{ forma: "crediario", valor: 30000 }], crediario: { parcelas: 3, primeiro_vencimento: "2026-10-10" } });
      expect(v.status, JSON.stringify(v.json)).toBe(201);
    });
    afterAll(async () => a.fechar());

    it("parcelas por data (spec 81 item 34): vencidos, período livre, totais do filtro", async () => {
      const v = (await req("GET", "/v1/receber/parcelas?atalho=vencidos")).json;
      expect(v.parcelas.map((p: { vencimento: string }) => p.vencimento)).toEqual(["2026-10-10", "2026-11-10"]);
      expect(v.filtro).toMatchObject({ quantidade: 2, valor: 20000, recebido: 0, aberto: 20000 });
      expect(v.parcelas[0]).toMatchObject({ cliente: "João Silva", forma: "crediario", situacao: "vencido" });
      const dez = (await req("GET", "/v1/receber/parcelas?situacao=todos&campo=vencimento&de=2026-12-01&ate=2026-12-31")).json;
      expect(dez.parcelas.map((p: { vencimento: string }) => p.vencimento)).toEqual(["2026-12-10"]);
      expect((await req("GET", "/v1/receber/parcelas?situacao=todos&campo=pagamento&atalho=hoje")).json.filtro.quantidade).toBe(0);
      expect((await req("GET", "/v1/receber/parcelas?q=maria")).json.parcelas).toEqual([]);
    });

    it("fluxo como extrato (spec 81 item 35): saldo de partida, atrasado entra hoje, saldo dia a dia", async () => {
      expect((await req("GET", "/v1/financeiro/extrato?de=2026-11-25&ate=2026-12-31")).json.sem_partida).toBe(true);
      expect((await req("PUT", "/v1/financeiro/extrato/config", { saldo_partida: 100000, saldo_partida_em: "2026-11-01" })).status).toBe(200);
      const e = (await req("GET", "/v1/financeiro/extrato?de=2026-11-25&ate=2026-12-31")).json;
      expect(e).toMatchObject({ sem_partida: false, saldo_inicial: 100000 });
      expect(e.dias.map((d: { dia: string; saldo: number }) => [d.dia, d.saldo])).toEqual([
        ["2026-11-25", 120000],
        ["2026-12-10", 130000],
      ]);
      expect(e.dias[0].lancamentos.every((l: { previsto: boolean; descricao: string }) => l.previsto && l.descricao.startsWith("Atrasado: João Silva"))).toBe(true);
      expect(e.totais).toMatchObject({ entra: 0, entra_previsto: 30000, saldo_final: 130000 });
      expect((await req("GET", "/v1/financeiro/extrato?de=2026-11-25&ate=2026-12-31&tipo=realizado")).json.dias).toEqual([]);
      expect((await req("GET", "/v1/financeiro/extrato/config")).json).toMatchObject({ saldo_partida: 100000, cartao_credito_dias: 30, cartao_debito_dias: 1 });
    });

    it("visão por cliente: em aberto, vencido e atraso", async () => {
      const r = (await req("GET", "/v1/receber/clientes")).json;
      expect(r.total).toBe(30000);
      expect(r.vencido).toBe(20000);
      expect(r.clientes[0]).toMatchObject({ nome: "João Silva", em_aberto: 30000, vencido: 20000, proximo: "2026-12-10", atraso: 46 });
      expect((await req("GET", "/v1/receber/clientes?situacao=vencido&q=joao")).json.clientes).toHaveLength(1);
    });

    it("parcelas com situação e encargos do dia", async () => {
      const t = (await req("GET", `/v1/receber/titulos?cliente_id=${joao}`)).json;
      expect(t.map((x: { situacao: string }) => x.situacao)).toEqual(["vencido", "vencido", "aberto"]);
      // R$ 100 com 46 dias: multa 2,00 + juros 1,53
      expect(t[0]).toMatchObject({ atraso: 46, multa: 200, juros: 153, saldo: 10000 });
      expect(t[1]).toMatchObject({ atraso: 15, multa: 200, juros: 50 });
    });

    it("recusa valor maior que o devido e pagamento em crediário", async () => {
      expect((await req("POST", "/v1/receber/recebimentos", { cliente_id: joao, valor: 999999, forma: "dinheiro" })).json.erro).toBe("valor_maior");
      expect((await req("POST", "/v1/receber/recebimentos", { cliente_id: joao, valor: 1000, forma: "crediario" })).status).toBe(422);
    });

    it("recebe R$ 150 com encargos: quita a mais antiga e abate parte da segunda", async () => {
      const r = await req("POST", "/v1/receber/recebimentos", { cliente_id: joao, valor: 15000, forma: "dinheiro" });
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      expect(r.json.baixas[0]).toMatchObject({ parcela: 1, valor: 10000, multa: 200, juros: 153, quitou: true });
      expect(r.json.baixas[1]).toMatchObject({ parcela: 2, quitou: false });
      const b2 = r.json.baixas[1];
      expect(b2.valor + b2.multa + b2.juros).toBe(15000 - 10353);
      expect(r.json.no_caixa).toBe(true);
      expect(r.json.saldo_restante).toBe(30000 - 10000 - b2.valor);
    });

    it("sem encargos e o limite volta a ficar disponível", async () => {
      const antes = (await req("GET", "/v1/pdv/clientes?q=joao")).json[0].disponivel;
      const r = await req("POST", "/v1/receber/recebimentos", { cliente_id: joao, valor: 5000, forma: "pix", cobrar_encargos: false });
      expect(r.json.baixas[0]).toMatchObject({ multa: 0, juros: 0, valor: 5000 });
      expect((await req("GET", "/v1/pdv/clientes?q=joao")).json[0].disponivel).toBe(antes + 5000);
    });

    it("o dinheiro recebido entra no fechamento do caixa", async () => {
      const r = await req("POST", "/v1/caixa/fechar", { declarado: { dinheiro: 15000, pix: 5000 } });
      expect(r.json.esperado.dinheiro).toBe(15000);
      expect(r.json.esperado.pix).toBe(5000);
      expect(r.json.diferenca).toBe(0);
    });

    it("resumo de vendas do período", async () => {
      const r = (await req("GET", `/v1/vendas/resumo?de=0`)).json;
      expect(r).toMatchObject({ quantidade: 1, total: 30000, ticket_medio: 30000, canceladas: 0, por_forma: { crediario: 30000 } });
    });

    it("lojas: renomeia, não desativa a última", async () => {
      const lojas = (await req("GET", "/v1/lojas")).json;
      expect((await req("PATCH", `/v1/lojas/${lojas[0].id}`, { nome: "Loja Centro", telefone: "1133334444" })).status).toBe(200);
      expect((await req("GET", "/v1/lojas")).json[0]).toMatchObject({ nome: "Loja Centro", telefone: "1133334444" });
      expect((await req("PATCH", `/v1/lojas/${lojas[0].id}`, { ativa: false })).json.erro).toBe("ultima_loja");
    });
  });
}
