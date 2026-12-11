import { PGlite } from "@electric-sql/pglite";
import { abrirSqliteNode, criarArmazem, gerarDdl, kyselyPglite, type Armazem } from "@caixai/db";
import { gerarNota, type DadosNota } from "@caixai/fiscal";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

const AGORA = Date.UTC(2026, 10, 26, 19, 0);
const bancos: Record<string, () => Promise<Armazem>> = {
  SQLite: async () => criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "t1", agora: () => AGORA }),
  Postgres: async () => {
    const pgl = new PGlite();
    for (const s of gerarDdl("postgres")) await pgl.exec(s);
    return criarArmazem("postgres", kyselyPglite(pgl), { no: "nuvem", agora: () => AGORA });
  },
};

const end = { logradouro: "Rua 9", numero: "1", bairro: "Centro", cMun: "5208707", municipio: "Goiania", uf: "GO", cep: "74000000" };
/** XML de compra (fornecedor → nós), com duplicatas. */
function notaDeCompra(numero: number, destinoCnpj = "65505647000110", itens?: DadosNota["itens"]) {
  const { xml } = gerarNota({
    ambiente: 2, modelo: 55, serie: 1, numero, cNF: 1234, dhEmi: "2026-11-20T10:00:00-03:00",
    emitente: { cnpj: "11222333000181", razao: "Distribuidora Bebidas e Cia Ltda", fantasia: "Bebidas Cia", ie: "101112223", regime: "presumido", endereco: end },
    destinatario: { cnpj: destinoCnpj, nome: "Mercadinho", indIEDest: 1, ie: "101234567", endereco: end },
    itens: itens ?? [
      { codigo: "CX-COCA", descricao: "Refrigerante lata 350ml cx c/12", gtin: "7894900011517", unidade: "CX", entrada: { ncm: "22021000", cest: "0300700", origem: 0, quantidade: 10000, valor_unitario: 3600, desconto: 1000, perfil: { icms: "st_anterior", pis_cofins: "monofasico" } } },
      { codigo: "ARZ5", descricao: "Arroz tipo 1 5kg", unidade: "UN", entrada: { ncm: "10063021", origem: 0, quantidade: 20000, valor_unitario: 2290, perfil: { icms: "tributado", aliq_icms_bp: 1200, pis_cofins: "aliquota_zero" } } },
    ],
    pagamentos: [{ tPag: "15", valor: 80800 }],
  });
  return xml.replace("<pag>", "<cobr><dup><nDup>001</nDup><dVenc>2026-12-20</dVenc><vDup>404.00</vDup></dup><dup><nDup>002</nDup><dVenc>2027-01-19</dVenc><vDup>404.00</vDup></dup></cobr><pag>");
}

for (const [nome, fabrica] of Object.entries(bancos)) {
  describe(`entrada pelo XML do fornecedor (${nome})`, () => {
    let a: Armazem;
    let app: AppCaixai;
    let tk: string;
    let tenant: string;
    let refri: string;
    let entradaId: string;
    const req = async (m: string, c: string, corpo?: unknown) => {
      const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
      const t = await r.text();
      return { status: r.status, json: t ? JSON.parse(t) : null };
    };

    beforeAll(async () => {
      a = await fabrica();
      app = criarApp(a, { permiteCadastro: true, fiscal: { chave: Buffer.alloc(32, 1) } });
      const r = await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Mercadinho", nome: "Ana", email: "ana@m.com", senha: "senha-forte-1" }) })).json();
      tk = r.token;
      tenant = r.tenantId ?? (await a.semTenant((tx) => tx.selectFrom("tenant").select("id").executeTakeFirstOrThrow())).id;
      await req("PUT", "/v1/fiscal/config", { cnpj: "65505647000110", ie: "101234567", regime: "simples", razao_social: "Mercadinho Ltda", endereco: { ...end, cep: "74000-000" } });
      refri = (await req("POST", "/v1/produtos", { descricao: "Refrigerante lata", preco: 550, codigo: "7894900011517" })).json.id;
    });
    afterAll(async () => a.fechar());

    it("importa o XML: cadastra o fornecedor e sugere o produto pelo código de barras", async () => {
      const r = await req("POST", "/v1/entradas/xml", { xml: notaDeCompra(8812) });
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      entradaId = r.json.id;
      expect(r.json).toMatchObject({ numero: 8812, total: 80800, fornecedor: { nome: "Bebidas Cia", novo: true } });
      expect(r.json.duplicatas).toHaveLength(2);
      expect(r.json.itens[0]).toMatchObject({ n: 1, codigo: "CX-COCA", como: "codigo_barras", produto: { id: refri }, total: 35000 });
      expect(r.json.itens[1]).toMatchObject({ n: 2, como: null, produto: null });
      // importar de novo antes de lançar devolve a mesma entrada
      expect((await req("POST", "/v1/entradas/xml", { xml: notaDeCompra(8812) })).json.id).toBe(entradaId);
      expect((await req("GET", "/v1/fornecedores")).json).toHaveLength(1);
    });

    it("não lança com item sem produto", async () => {
      const r = await req("POST", `/v1/entradas/${entradaId}/lancar`, { itens: [{ n: 1, produto_id: refri, fator: 12000 }] });
      expect(r.json.erro).toBe("itens_sem_produto");
      expect(r.json.mensagem).toContain("Arroz tipo 1 5kg");
    });

    it("lança: estoque na nossa unidade, custo real, produto novo e contas pelas duplicatas", async () => {
      const r = await req("POST", `/v1/entradas/${entradaId}/lancar`, { itens: [{ n: 1, produto_id: refri, fator: 12000 }, { n: 2, novo: { descricao: "Arroz Tipo 1 5kg", preco: 2990 } }] });
      expect(r.status, JSON.stringify(r.json)).toBe(200);
      expect(r.json).toMatchObject({ itens_lancados: 2, contas_a_pagar: 2 });
      const movs = await a.emTenant(tenant, (tx) => tx.selectFrom("estoque_mov as m").innerJoin("produto as p", "p.id", "m.produto_id").select(["p.descricao", "p.custo", "p.ncm", "p.codigo", "m.quantidade", "m.custo_unitario", "m.origem_tipo"]).orderBy("p.descricao").execute());
      expect(movs).toEqual([
        { descricao: "Arroz Tipo 1 5kg", custo: 2290, ncm: "10063021", codigo: "FARZ5", quantidade: 20000, custo_unitario: 2290, origem_tipo: "entrada_nota" },
        { descricao: "Refrigerante lata", custo: 292, ncm: "22021000", codigo: "7894900011517", quantidade: 120000, custo_unitario: 292, origem_tipo: "entrada_nota" },
      ]);
      const contas = (await req("GET", "/v1/pagar")).json.contas;
      expect(contas.map((c: { valor: number; vencimento: string; documento: string; fornecedor: string }) => [c.valor, c.vencimento, c.documento, c.fornecedor])).toEqual([
        [40400, "2026-12-20", "NF 8812/001", "Bebidas Cia"],
        [40400, "2027-01-19", "NF 8812/002", "Bebidas Cia"],
      ]);
      expect((await req("POST", "/v1/entradas/xml", { xml: notaDeCompra(8812) })).json.erro).toBe("ja_lancada");
      expect((await req("GET", "/v1/entradas")).json[0]).toMatchObject({ numero: 8812, status: "lancada", fornecedor: "Bebidas Cia" });
      const pdf = await app.request(`/v1/entradas/${entradaId}?pdf=1`, { headers: { authorization: `Bearer ${tk}` } });
      expect(pdf.headers.get("content-type")).toBe("application/pdf");
      expect(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString()).toBe("%PDF-");
    });

    it("a próxima nota do mesmo fornecedor já vem casada (com o fator)", async () => {
      const r = await req("POST", "/v1/entradas/xml", { xml: notaDeCompra(8900) });
      expect(r.json.fornecedor.novo).toBe(false);
      expect(r.json.itens[0]).toMatchObject({ como: "lembrado", fator: 12000, produto: { id: refri } });
      expect(r.json.itens[1]).toMatchObject({ como: "lembrado", produto: { descricao: "Arroz Tipo 1 5kg" } });
      const sem = await req("POST", `/v1/entradas/${r.json.id}/lancar`, { itens: r.json.itens.map((i: { n: number; produto: { id: string }; fator: number }) => ({ n: i.n, produto_id: i.produto.id, fator: i.fator })), contas: "nenhuma" });
      expect(sem.json.contas_a_pagar).toBe(0);
    });

    it("recusa nota de outra empresa e arquivo que não é NF-e", async () => {
      expect((await req("POST", "/v1/entradas/xml", { xml: notaDeCompra(9000, "99888777000166") })).json.erro).toBe("nota_de_outra_empresa");
      expect((await req("POST", "/v1/entradas/xml", { xml: "<html>" + "x".repeat(300) + "</html>" })).json.erro).toBe("xml_invalido");
    });

    it("compara fornecedores pelo crédito de ICMS (Simples não usa; regime normal usa)", async () => {
      const arroz = (n: number, cnpj: string, nome: string, regime: "presumido" | "simples", preco: number, perfil: object) =>
        gerarNota({ ambiente: 2, modelo: 55, serie: 1, numero: n, cNF: 4321, dhEmi: "2026-11-21T10:00:00-03:00", emitente: { cnpj, razao: nome, fantasia: nome, ie: "101112224", regime, endereco: end }, destinatario: { cnpj: "65505647000110", nome: "Mercadinho", indIEDest: 1, ie: "101234567", endereco: end }, itens: [{ codigo: "A5", descricao: "Arroz tipo 1 5kg", unidade: "UN", entrada: { ncm: "10063021", origem: 0, quantidade: 140000, valor_unitario: preco, perfil } as never }], pagamentos: [{ tPag: "15", valor: preco * 140 }] }).xml;
      expect((await req("POST", "/v1/entradas/xml", { xml: arroz(9001, "22333444000181", "Atacadista Goias", "presumido", 2290, { icms: "tributado", aliq_icms_bp: 1200, pis_cofins: "aliquota_zero" }) })).status).toBe(201);
      expect((await req("POST", "/v1/entradas/xml", { xml: arroz(9002, "33444555000181", "Arroz do Vale ME", "simples", 2250, { icms: "tributado", aliq_icms_bp: 0, pis_cofins: "tributado" }) })).status).toBe(201);
      let r = await req("GET", "/v1/entradas/comparar?q=arroz");
      expect(r.json.aproveita_credito).toBe(false);
      expect(r.json.melhor.fornecedor).toBe("Arroz do Vale ME");
      await req("PUT", "/v1/fiscal/config", { cnpj: "65505647000110", ie: "101234567", regime: "presumido", razao_social: "Mercadinho Ltda", endereco: { ...end, cep: "74000-000" } });
      r = await req("GET", "/v1/entradas/comparar?q=arroz");
      const ata = r.json.fornecedores.find((x: { fornecedor: string }) => x.fornecedor === "Atacadista Goias");
      expect([ata.custo, ata.credito, ata.custo_real, ata.aliq]).toEqual([2290, 275, 2015, 1200]);
      expect(r.json.melhor.fornecedor).toBe("Atacadista Goias");
      // a nota ensinou a base de nomes: "arroz tipo" acha o NCM que o fornecedor declarou, antes da tabela oficial
      await new Promise((ok) => setTimeout(ok, 50));
      const ncm = await req("GET", "/v1/fiscal/ncm?q=arroz tipo");
      expect(ncm.json.itens[0]).toMatchObject({ codigo: "10063021", apelido: "arroz tipo" });
      await req("PUT", "/v1/fiscal/config", { cnpj: "65505647000110", ie: "101234567", regime: "simples", razao_social: "Mercadinho Ltda", endereco: { ...end, cep: "74000-000" } });
    });
  });
}
