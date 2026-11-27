import { PGlite } from "@electric-sql/pglite";
import { uuidv7 } from "@caixai/core";
import { abrirSqliteNode, criarArmazem, gerarDdl, kyselyPglite, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";
import { comissoes, curvaAbc } from "../src/rotas/relatorios.js";

describe("cálculos dos relatórios", () => {
  it("curva ABC: A até 80% acumulado, B até 95%, C o resto; margem quando há custo", () => {
    const r = curvaAbc([
      { produto_id: "a", descricao: "A", quantidade: 1000, total: 7000, custo: 4000 },
      { produto_id: "b", descricao: "B", quantidade: 1000, total: 2000, custo: null },
      { produto_id: "a", descricao: "A", quantidade: 1000, total: 1000, custo: 4000 },
      { produto_id: "c", descricao: "C", quantidade: 1000, total: 600, custo: 100 },
      { produto_id: "d", descricao: "D", quantidade: 1000, total: 400, custo: 100 },
    ]);
    expect(r.map((x) => [x.produto_id, x.classe, x.percentual, x.acumulado])).toEqual([
      ["a", "A", 72.73, 72.73],
      ["b", "A", 18.18, 90.91],
      ["c", "B", 5.45, 96.36],
      ["d", "C", 3.64, 100],
    ]);
    expect(r[0]).toMatchObject({ quantidade: 2000, faturamento: 8000, custo: 8000, margem: 0 });
    expect(r[1]!.margem).toBeNull();
  });
  it("comissão por operador", () => {
    expect(comissoes([{ operador: "x", total: 10000 }, { operador: "y", total: 5000 }, { operador: "x", total: 2000 }], 300)).toEqual([
      { operador: "x", vendas: 2, total: 12000, comissao: 360 },
      { operador: "y", vendas: 1, total: 5000, comissao: 150 },
    ]);
  });
});

const AGORA = Date.UTC(2026, 10, 27, 15, 0);
const bancos: Record<string, () => Promise<Armazem>> = {
  SQLite: async () => criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => AGORA }),
  Postgres: async () => {
    const pgl = new PGlite();
    for (const s of gerarDdl("postgres")) await pgl.exec(s);
    return criarArmazem("postgres", kyselyPglite(pgl), { no: "nuvem", agora: () => AGORA });
  },
};

for (const [nome, fabrica] of Object.entries(bancos)) {
  describe(`relatórios pela API (${nome})`, () => {
    let a: Armazem;
    let app: AppCaixai;
    let tk: string;
    let arroz: string;
    let parado: string;
    const req = async (m: string, c: string, corpo?: unknown) => {
      const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
      const t = await r.text();
      return { status: r.status, json: t ? JSON.parse(t) : null };
    };
    beforeAll(async () => {
      a = await fabrica();
      app = criarApp(a, { permiteCadastro: true });
      tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Mercadinho", nome: "Ana", email: "a@m.com", senha: "senha-forte-1" }) })).json()).token;
      arroz = (await req("POST", "/v1/produtos", { descricao: "Arroz 5kg", preco: 2990, custo: 2100, controla_estoque: false })).json.id;
      const feijao = (await req("POST", "/v1/produtos", { descricao: "Feijão 1kg", preco: 899, custo: 600, controla_estoque: false })).json.id;
      parado = (await req("POST", "/v1/produtos", { descricao: "Panela velha", preco: 9900, custo: 5000 })).json.id;
      await req("POST", "/v1/estoque/movimentos", { tipo: "entrada", itens: [{ produto_id: parado, quantidade: 3000 }] });
      await req("POST", "/v1/caixa/abrir", { valor_abertura: 0 });
      await req("POST", "/v1/vendas", { id: uuidv7(), itens: [{ produto_id: arroz, quantidade: 2000 }, { produto_id: feijao }], pagamentos: [{ forma: "pix", valor: 6879 }] });
      await req("POST", "/v1/vendas", { id: uuidv7(), itens: [{ produto_id: arroz }], pagamentos: [{ forma: "dinheiro", valor: 2990 }] });
    });
    afterAll(async () => a.fechar());

    it("vendas: resumo e agrupamentos por produto, forma, operador e hora", async () => {
      const d = (await req("GET", `/v1/relatorios/vendas?de=${AGORA - 86_400_000}&ate=${AGORA}&agrupar=produto`)).json;
      expect(d.resumo).toMatchObject({ total: 9869, vendas: 2, ticket_medio: 4935 });
      expect(d.linhas[0]).toMatchObject({ nome: "Arroz 5kg", quantidade: 3000, total: 8970 });
      const f = (await req("GET", `/v1/relatorios/vendas?de=${AGORA - 30 * 86_400_000}&ate=${AGORA}&agrupar=forma`)).json.linhas;
      expect(f).toEqual([{ chave: "pix", nome: "pix", total: 6879 }, { chave: "dinheiro", nome: "dinheiro", total: 2990 }]);
      expect((await req("GET", `/v1/relatorios/vendas?de=${AGORA - 30 * 86_400_000}&ate=${AGORA}&agrupar=operador`)).json.linhas[0]).toMatchObject({ nome: "Ana", vendas: 2, total: 9869 });
      expect((await req("GET", `/v1/relatorios/vendas?de=${AGORA - 30 * 86_400_000}&ate=${AGORA}&agrupar=hora`)).json.linhas).toEqual([{ chave: "12", nome: "12h", vendas: 2, total: 9869 }]);
      expect((await req("GET", `/v1/relatorios/vendas?de=${AGORA}&ate=1`)).status).toBe(422);
    });

    it("curva ABC com margem, estoque parado e comissão", async () => {
      const abc = (await req("GET", `/v1/relatorios/abc?de=${AGORA - 30 * 86_400_000}&ate=${AGORA}`)).json;
      expect(abc[0]).toMatchObject({ descricao: "Arroz 5kg", classe: "A", faturamento: 8970, custo: 6300, margem: 2670 });
      const p = (await req("GET", "/v1/relatorios/estoque-parado?dias=30")).json;
      expect(p.itens).toEqual([expect.objectContaining({ produto_id: parado, saldo: 3000, valor_custo: 15000, valor_venda: 29700, ultima_venda: null })]);
      expect((await req("GET", `/v1/relatorios/comissao?de=${AGORA - 30 * 86_400_000}&ate=${AGORA}&percentual_bp=500`)).json.linhas).toEqual([expect.objectContaining({ nome: "Ana", total: 9869, comissao: 493 })]);
      expect((await req("GET", "/v1/relatorios/inadimplencia")).json).toEqual([]);
    });
  });
}
