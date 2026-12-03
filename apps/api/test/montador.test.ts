import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";
import { Consulta, executarConsulta, rotuloData, type CampoFonte } from "../src/servicos/montador.js";

const CAMPOS: CampoFonte[] = [
  { id: "data", nome: "Data", tipo: "data" },
  { id: "vendedor", nome: "Vendedor", tipo: "texto" },
  { id: "total", nome: "Total", tipo: "dinheiro" },
  { id: "qtd", nome: "Quantidade", tipo: "quantidade" },
];
const D = (dia: number, h = 12) => Date.UTC(2026, 11, dia, h + 3);
const LINHAS = [
  { data: D(1), vendedor: "Ana", total: 1000, qtd: 2000 },
  { data: D(1), vendedor: "Bia", total: 3000, qtd: 1000 },
  { data: D(2), vendedor: "Ana", total: 500, qtd: 500 },
  { data: D(8), vendedor: null, total: 2000, qtd: 1000 },
];

describe("montador de relatórios (spec 79 §2)", () => {
  it("agrupa por vendedor com soma e média; total geral recalculado", () => {
    const r = executarConsulta(LINHAS, CAMPOS, Consulta.parse({ fonte: "x", agrupar: [{ campo: "vendedor" }], medidas: [{ agregacao: "soma", campo: "total" }, { agregacao: "media", campo: "total" }, { agregacao: "contar" }] }));
    expect(r.colunas.map((c) => c.nome)).toEqual(["Vendedor", "Soma de total", "Média de total", "Quantidade"]);
    expect(r.linhas).toEqual([
      ["Bia", 30, 30, 1],
      ["(sem)", 20, 20, 1],
      ["Ana", 15, 7.5, 2],
    ]);
    expect(r.totais).toEqual([null, 65, 16.25, 4]);
  });
  it("data por dia em ordem cronológica e por mês; filtro em reais", () => {
    const r = executarConsulta(LINHAS, CAMPOS, Consulta.parse({ fonte: "x", agrupar: [{ campo: "data", grao: "dia" }], medidas: [{ agregacao: "soma", campo: "total" }], filtros: [{ campo: "total", op: "maior", valor: 6 }] }));
    expect(r.linhas).toEqual([
      ["01/12/2026", 40],
      ["08/12/2026", 20],
    ]);
    expect(rotuloData(D(3), "mes").rotulo).toBe("dez/2026");
    expect(rotuloData(D(3), "dia_semana").rotulo).toBe("Quinta");
  });
  it("lista crua com colunas escolhidas, ordenação, limite e filtros de texto sem acento", () => {
    const r = executarConsulta(LINHAS, CAMPOS, Consulta.parse({ fonte: "x", colunas: ["vendedor", "total"], filtros: [{ campo: "vendedor", op: "contem", valor: "ANA" }], ordenar: { coluna: 1, desc: true }, limite: 1 }));
    expect(r.linhas).toEqual([["Ana", 10]]);
    expect(r.total_linhas).toBe(2);
    expect(r.truncado).toBe(true);
    expect(() => executarConsulta(LINHAS, CAMPOS, Consulta.parse({ fonte: "x", colunas: ["senha_hash"] }))).toThrow(/campo_desconhecido/);
  });

  describe("pela API", () => {
    let a: Armazem;
    let app: AppCaixai;
    let dono: string;
    const req = async (m: string, c: string, corpo?: unknown, tk = dono) => {
      const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
      const x = await r.text();
      return { status: r.status, json: x ? JSON.parse(x) : null };
    };
    const AGORA = Date.UTC(2026, 11, 3, 15);
    beforeAll(async () => {
      a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => AGORA });
      app = criarApp(a, { permiteCadastro: true });
      dono = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Loja Montador", nome: "Dona", email: "dona@m.com", senha: "senha-forte-1" }) })).json()).token;
      const cat = (await req("POST", "/v1/categorias", { nome: "Bebidas" })).json.id;
      const p1 = (await req("POST", "/v1/produtos", { descricao: "Suco", preco: 800, custo: 300, categoria_id: cat, controla_estoque: false })).json.id;
      const p2 = (await req("POST", "/v1/produtos", { descricao: "Pão", preco: 100, controla_estoque: false })).json.id;
      await req("POST", "/v1/caixa/abrir", { valor_abertura: 0 });
      expect((await req("POST", "/v1/vendas", { id: crypto.randomUUID(), itens: [{ produto_id: p1, quantidade: 2000 }, { produto_id: p2, quantidade: 5000 }], pagamentos: [{ forma: "pix", valor: 2100 }] })).status).toBe(201);
      expect((await req("POST", "/v1/vendas", { id: crypto.randomUUID(), itens: [{ produto_id: p1, quantidade: 1000 }], pagamentos: [{ forma: "dinheiro", valor: 800 }] })).status).toBe(201);
    });
    afterAll(async () => a.fechar());

    it("lista as fontes que o perfil enxerga, com exemplos", async () => {
      const f = (await req("GET", "/v1/montador/fontes")).json;
      expect(f.map((x: { id: string }) => x.id)).toEqual(expect.arrayContaining(["vendas", "itens", "pagamentos", "receber", "pagar", "estoque", "clientes", "os", "agenda"]));
      expect(f[0].exemplos.length).toBeGreaterThan(0);
      expect(f[0].carregar).toBeUndefined();
    });
    it("itens vendidos por categoria com margem; formas de pagamento", async () => {
      const r = (await req("POST", "/v1/montador/consulta", { fonte: "itens", de: AGORA - 86_400_000, ate: AGORA + 1, agrupar: [{ campo: "categoria" }], medidas: [{ agregacao: "soma", campo: "total" }, { agregacao: "soma", campo: "margem" }] })).json;
      expect(r.linhas).toEqual([
        ["Bebidas", 24, 15],
        ["(sem)", 5, null],
      ]);
      const f = (await req("POST", "/v1/montador/consulta", { fonte: "pagamentos", de: AGORA - 86_400_000, ate: AGORA + 1, agrupar: [{ campo: "forma" }], medidas: [{ agregacao: "soma", campo: "valor" }] })).json;
      expect(f.linhas).toEqual([
        ["Pix", 21],
        ["Dinheiro", 8],
      ]);
      expect((await req("POST", "/v1/montador/consulta", { fonte: "senhas" })).status).toBe(404);
    });
    it("salva, lista, altera e apaga um relatório montado", async () => {
      const def = { fonte: "vendas", agrupar: [{ campo: "data", grao: "dia" }], medidas: [{ agregacao: "soma", campo: "total" }] };
      const id = (await req("POST", "/v1/montador/salvos", { nome: "Vendas por dia", definicao: def, visual: "linhas" })).json.id;
      let l = (await req("GET", "/v1/montador/salvos")).json;
      expect(l[0]).toMatchObject({ id, nome: "Vendas por dia", visual: "linhas", meu: true });
      expect((await req("PUT", `/v1/montador/salvos/${id}`, { nome: "Faturamento diário", definicao: def, visual: "barras", compartilhado: true })).status).toBe(200);
      l = (await req("GET", "/v1/montador/salvos")).json;
      expect(l[0]).toMatchObject({ nome: "Faturamento diário", visual: "barras", compartilhado: true });
      expect((await req("DELETE", `/v1/montador/salvos/${id}`)).status).toBe(200);
      expect((await req("GET", "/v1/montador/salvos")).json).toEqual([]);
    });
  });
});
