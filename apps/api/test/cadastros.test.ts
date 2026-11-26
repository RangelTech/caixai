import { PGlite } from "@electric-sql/pglite";
import { abrirSqliteNode, criarArmazem, gerarDdl, kyselyPglite, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

const bancos: Record<string, () => Promise<Armazem>> = {
  SQLite: async () => criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "t1" }),
  Postgres: async () => {
    const pgl = new PGlite();
    for (const s of gerarDdl("postgres")) await pgl.exec(s);
    return criarArmazem("postgres", kyselyPglite(pgl), { no: "nuvem" });
  },
};

for (const [nome, fabrica] of Object.entries(bancos)) {
  describe(`cadastros e estoque (${nome})`, () => {
    let a: Armazem;
    let app: AppCaixai;
    let dono: { token: string; lojaId: string; tenantId: string };
    let caixaToken: string;

    const req = async (metodo: string, caminho: string, corpo?: unknown, token = dono.token) => {
      const r = await app.request(caminho, { method: metodo, headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
      const t = await r.text();
      return { status: r.status, json: t ? JSON.parse(t) : null };
    };

    beforeAll(async () => {
      a = await fabrica();
      app = criarApp(a, { permiteCadastro: true });
      const r = await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Mercadinho Bom Preço", nome: "Rosa", email: "rosa@bp.com", senha: "senha-forte-1" }) });
      dono = await r.json();
      const perfis = (await req("GET", "/v1/perfis")).json as { id: string; nome: string }[];
      await req("POST", "/v1/usuarios", { nome: "Caio", email: "caio@bp.com", senha: "senha-do-caio", perfis: [perfis.find((p) => p.nome === "Caixa")!.id], lojas: [dono.lojaId] });
      const login = await app.request("/v1/sessoes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "caio@bp.com", senha: "senha-do-caio" }) });
      caixaToken = (await login.json()).token;
    });
    afterAll(async () => a.fechar());

    let pao: string;
    let refri: string;

    it("categorias", async () => {
      expect((await req("POST", "/v1/categorias", { nome: "Padaria" })).status).toBe(201);
      expect((await req("POST", "/v1/categorias", { nome: "Padaria" })).status).toBe(409);
      expect((await req("GET", "/v1/categorias")).json.map((c: { nome: string }) => c.nome)).toEqual(["Padaria"]);
    });

    it("produto com código automático, por peso, e com EAN", async () => {
      const cat = (await req("GET", "/v1/categorias")).json[0].id;
      const r1 = await req("POST", "/v1/produtos", { descricao: "Pão Francês", unidade: "KG", por_peso: true, preco: 1990, custo: 800, categoria_id: cat, ncm: "19052090" });
      expect(r1.status, JSON.stringify(r1.json)).toBe(201);
      expect(r1.json.codigo).toBe("1");
      pao = r1.json.id;
      const r2 = await req("POST", "/v1/produtos", { descricao: "Refrigerante Cola 2L", preco: 899, custo: 520, codigos: ["7894900011517"], estoque_minimo: 12000 });
      expect(r2.json.codigo).toBe("2");
      refri = r2.json.id;
    });

    it("recusa EAN de outro produto, EAN com dígito errado e venda por peso em unidade", async () => {
      expect((await req("POST", "/v1/produtos", { descricao: "Cola Zero", preco: 899, codigos: ["7894900011517"] })).status).toBe(409);
      expect((await req("POST", "/v1/produtos", { descricao: "Errado", preco: 100, codigos: ["7894900011518"] })).status).toBe(422);
      expect((await req("POST", "/v1/produtos", { descricao: "Errado", preco: 100, por_peso: true, unidade: "UN" })).status).toBe(422);
      expect((await req("POST", "/v1/produtos", { descricao: "Errado", preco: 100, codigo: "1" })).status).toBe(409);
    });

    it("busca sem acento, por EAN e por código interno", async () => {
      const nomes = async (q: string) => ((await req("GET", `/v1/produtos?q=${encodeURIComponent(q)}`)).json as { descricao: string }[]).map((p) => p.descricao);
      expect(await nomes("pao frances")).toEqual(["Pão Francês"]);
      expect(await nomes("COLA 2l")).toEqual(["Refrigerante Cola 2L"]);
      expect(await nomes("7894900011517")).toEqual(["Refrigerante Cola 2L"]);
      expect(await nomes("1")).toContain("Pão Francês");
      expect(await nomes("50%")).toEqual([]);
    });

    it("altera preço e códigos; detalhe traz os códigos", async () => {
      expect((await req("PATCH", `/v1/produtos/${refri}`, { preco: 949, codigos: ["7894900011517", "96385074"] })).status).toBe(200);
      const d = (await req("GET", `/v1/produtos/${refri}`)).json;
      expect(d.preco).toBe(949);
      expect(d.codigos).toEqual(["7894900011517", "96385074"]);
      expect(d.busca).toBeUndefined();
    });

    it("caixa não mexe em produto nem em estoque", async () => {
      expect((await req("GET", "/v1/produtos", undefined, caixaToken)).status).toBe(403);
      expect((await req("POST", "/v1/estoque/movimentos", { tipo: "entrada", itens: [{ produto_id: pao, quantidade: 1 }] }, caixaToken)).status).toBe(403);
    });

    it("estoque: entrada atualiza custo, ajuste exige motivo, saldo é a soma", async () => {
      expect((await req("POST", "/v1/estoque/movimentos", { tipo: "entrada", itens: [{ produto_id: refri, quantidade: 24000, custo_unitario: 540 }, { produto_id: pao, quantidade: 5500 }] })).status).toBe(201);
      expect((await req("GET", `/v1/produtos/${refri}`)).json.custo).toBe(540);
      expect((await req("POST", "/v1/estoque/movimentos", { tipo: "ajuste", itens: [{ produto_id: refri, quantidade: -2000 }] })).status).toBe(422);
      expect((await req("POST", "/v1/estoque/movimentos", { tipo: "ajuste", motivo: "2 garrafas quebradas", itens: [{ produto_id: refri, quantidade: -2000 }] })).status).toBe(201);
      expect((await req("POST", "/v1/estoque/movimentos", { tipo: "entrada", itens: [{ produto_id: refri, quantidade: -1 }] })).status).toBe(422);
      const est = (await req("GET", "/v1/estoque")).json as { descricao: string; saldo: number; abaixo_minimo: boolean }[];
      expect(est.find((p) => p.descricao.startsWith("Refri"))).toMatchObject({ saldo: 22000, abaixo_minimo: false });
      expect(est.find((p) => p.descricao.startsWith("Pão"))?.saldo).toBe(5500);
    });

    it("inventário lança só a diferença", async () => {
      const r = await req("POST", "/v1/estoque/inventario", { itens: [{ produto_id: refri, contado: 10000 }, { produto_id: pao, contado: 5500 }] });
      expect(r.status).toBe(201);
      expect(r.json.ajustados).toEqual([{ produto_id: refri, antes: 22000, contado: 10000, diferenca: -12000 }]);
      const abaixo = (await req("GET", "/v1/estoque?abaixo_minimo=1")).json as { descricao: string }[];
      expect(abaixo.map((p) => p.descricao)).toEqual(["Refrigerante Cola 2L"]);
      const mov = (await req("GET", `/v1/estoque/movimentos?produto_id=${refri}`)).json as { tipo: string; usuario: string }[];
      expect(mov.map((m) => m.tipo)).toEqual(["inventario", "ajuste", "entrada"]);
      expect(mov[0]!.usuario).toBe("Rosa");
    });

    it("clientes: CPF validado, documento único, busca e limite", async () => {
      expect((await req("POST", "/v1/clientes", { nome: "João Silva", documento: "529.982.247-24" })).status).toBe(422);
      const r = await req("POST", "/v1/clientes", { nome: "João Silva", documento: "529.982.247-25", telefone: "(11) 98765-4321", limite_credito: 50000 });
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      expect((await req("POST", "/v1/clientes", { nome: "Outro", documento: "52998224725" })).status).toBe(409);
      const lista = (await req("GET", "/v1/clientes?q=joao")).json;
      expect(lista).toHaveLength(1);
      expect(lista[0]).toMatchObject({ documento: "52998224725", telefone: "11987654321", limite_credito: 50000, bloqueado: false });
      expect((await req("PATCH", `/v1/clientes/${r.json.id}`, { bloqueado: true, limite_credito: 0 })).status).toBe(200);
      expect((await req("GET", "/v1/clientes?q=joao")).json[0]).toMatchObject({ bloqueado: true, limite_credito: 0, nome: "João Silva" });
    });

    it("fornecedores", async () => {
      expect((await req("POST", "/v1/fornecedores", { nome: "Distribuidora Sul", documento: "11.222.333/0001-81" })).status).toBe(201);
      expect((await req("GET", "/v1/fornecedores?q=sul")).json[0].documento).toBe("11222333000181");
    });
  });
}
