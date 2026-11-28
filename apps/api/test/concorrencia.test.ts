import { PGlite } from "@electric-sql/pglite";
import { abrirSqliteNode, criarArmazem, gerarDdl, kyselyPglite, type Armazem } from "@caixai/db";
import { uuidv7 } from "@caixai/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

// Vários caixas e garçons ao mesmo tempo: nada de número repetido nem erro de chave duplicada.
const AGORA = Date.UTC(2026, 10, 28, 20, 0);
const bancos: Record<string, () => Promise<Armazem>> = {
  SQLite: async () => criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => AGORA }),
  Postgres: async () => {
    const pgl = new PGlite();
    for (const s of gerarDdl("postgres")) await pgl.exec(s);
    return criarArmazem("postgres", kyselyPglite(pgl), { no: "nuvem", agora: () => AGORA });
  },
};

for (const [nome, fabrica] of Object.entries(bancos)) {
  describe(`Concorrência: mesas, orçamentos e vendas em paralelo (${nome})`, () => {
    let a: Armazem;
    let app: AppCaixai;
    let tk: string;
    let burger: string;
    const req = async (m: string, c: string, corpo?: unknown) => {
      const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
      const txt = await r.text();
      return { status: r.status, json: txt ? JSON.parse(txt) : null };
    };

    beforeAll(async () => {
      a = await fabrica();
      app = criarApp(a, { permiteCadastro: true });
      tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Burger do Léo", nome: "Léo", email: "leo@burger.com", senha: "senha-forte-1" }) })).json()).token;
      burger = (await req("POST", "/v1/produtos", { descricao: "X-Burguer", preco: 3000, controla_estoque: false, setor: "cozinha" })).json.id;
    });
    afterAll(async () => a.fechar());

    it("6 mesas abrem e fecham a conta ao mesmo tempo, com taxa de serviço", async () => {
      expect((await req("POST", "/v1/mesas", { de: 1, ate: 6 })).json).toEqual({ criadas: 6 });
      const mesas: { id: string }[] = (await req("GET", "/v1/mesas")).json;
      const abertas = await Promise.all(mesas.map((m) => req("POST", `/v1/mesas/${m.id}/itens`, { itens: [{ produto_id: burger }] })));
      expect(abertas.map((r) => r.status)).toEqual(Array(6).fill(201));
      expect(new Set(abertas.map((r) => r.json.numero)).size).toBe(6);
      const fechadas = await Promise.all(abertas.map((r) => req("POST", `/v1/comandas/${r.json.id}/fechar`, { pagamentos: [{ forma: "pix", valor: 3300 }] })));
      expect(fechadas.map((r) => r.status), JSON.stringify(fechadas.map((r) => r.json))).toEqual(Array(6).fill(201));
      const taxas = await a.db.selectFrom("produto").select("id").where("codigo", "=", "TAXA-SERVICO").execute();
      expect(taxas).toHaveLength(1);
    });

    it("8 orçamentos e 8 vendas em paralelo recebem números distintos", async () => {
      const orc = await Promise.all(Array.from({ length: 8 }, () => req("POST", "/v1/orcamentos", { itens: [{ produto_id: burger, quantidade: 1000 }] })));
      expect(orc.map((r) => r.status), JSON.stringify(orc[0]!.json)).toEqual(Array(8).fill(201));
      expect(new Set(orc.map((r) => r.json.numero)).size).toBe(8);
      expect((await req("POST", "/v1/caixa/abrir", { valor_abertura: 0 })).status).toBe(201);
      const vendas = await Promise.all(Array.from({ length: 8 }, () => req("POST", "/v1/vendas", { id: uuidv7(), itens: [{ produto_id: burger, quantidade: 1000 }], pagamentos: [{ forma: "pix", valor: 3000 }] })));
      expect(vendas.map((r) => r.status), JSON.stringify(vendas.map((r) => r.json))).toEqual(Array(8).fill(201));
      expect(new Set(vendas.map((r) => r.json.numero)).size).toBe(8);
    });
  });
}
