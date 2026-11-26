import { PGlite } from "@electric-sql/pglite";
import { abrirSqliteNode, criarArmazem, gerarDdl, kyselyPglite, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

let agora = Date.UTC(2026, 10, 25, 15, 0); // 25/11/2026 12:00 em Brasília
const bancos: Record<string, () => Promise<Armazem>> = {
  SQLite: async () => criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "t1", agora: () => agora }),
  Postgres: async () => {
    const pgl = new PGlite();
    for (const s of gerarDdl("postgres")) await pgl.exec(s);
    return criarArmazem("postgres", kyselyPglite(pgl), { no: "nuvem", agora: () => agora });
  },
};

for (const [nome, fabrica] of Object.entries(bancos)) {
  describe(`orçamento → pedido → venda (${nome})`, () => {
    let a: Armazem;
    let app: AppCaixai;
    let tk: string;
    let vendedor: string;
    let cimento: string;
    let areia: string;
    let cliente: string;

    const req = async (m: string, c: string, corpo?: unknown, token = tk) => {
      const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
      const t = await r.text();
      return { status: r.status, json: t ? JSON.parse(t) : null };
    };

    beforeAll(async () => {
      agora = Date.UTC(2026, 10, 25, 15, 0);
      a = await fabrica();
      app = criarApp(a, { permiteCadastro: true });
      const r = await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Depósito Forte", nome: "Ana", email: "ana@df.com", senha: "senha-forte-1" }) });
      const d = await r.json();
      tk = d.token;
      const perfis = (await req("GET", "/v1/perfis")).json as { id: string; nome: string }[];
      await req("POST", "/v1/usuarios", { nome: "Beto Vendedor", email: "beto@df.com", senha: "senha-do-beto", perfis: [perfis.find((p) => p.nome === "Vendedor")!.id], lojas: [d.lojaId] });
      vendedor = (await (await app.request("/v1/sessoes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "beto@df.com", senha: "senha-do-beto" }) })).json()).token;
      cimento = (await req("POST", "/v1/produtos", { descricao: "Cimento 50kg", preco: 3990 })).json.id;
      areia = (await req("POST", "/v1/produtos", { descricao: "Areia m³", unidade: "M3", preco: 15000 })).json.id;
      await req("POST", "/v1/estoque/movimentos", { tipo: "entrada", itens: [{ produto_id: cimento, quantidade: 100000 }, { produto_id: areia, quantidade: 10000 }] });
      cliente = (await req("POST", "/v1/clientes", { nome: "Construtora Lima", limite_credito: 500000 })).json.id;
    });
    afterAll(async () => a.fechar());

    let orc: string;
    it("vendedor faz o orçamento com o preço do cadastro e validade", async () => {
      const r = await req("POST", "/v1/orcamentos", { cliente_id: cliente, itens: [{ produto_id: cimento, quantidade: 20000 }, { produto_id: areia, quantidade: 2000 }], desconto: 1980 }, vendedor);
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      expect(r.json).toMatchObject({ numero: 1, status: "aberto", validade: "2026-12-02", subtotal: 109800, total: 107820, vendedor: "Beto Vendedor" });
      orc = r.json.id;
      // desconto acima de 10% pede autorização
      expect((await req("POST", "/v1/orcamentos", { itens: [{ produto_id: cimento, quantidade: 1000 }], desconto: 500 }, vendedor)).json.erro).toBe("autorizacao_necessaria");
    });

    it("preço do produto sobe, mas o orçamento aprovado mantém o preço combinado", async () => {
      await req("PATCH", `/v1/produtos/${cimento}`, { preco: 4490 });
      const r = await req("POST", `/v1/orcamentos/${orc}/aprovar`, { entrega: true, endereco: "Rua A, 10", previsto_para: "2026-11-27" }, vendedor);
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      expect(r.json).toMatchObject({ numero: 1, status: "aberto", orcamento_id: orc, total: 107820, entrega: true });
      expect(r.json.itens[0].preco_unitario).toBe(3990);
      expect((await req("POST", `/v1/orcamentos/${orc}/aprovar`, {}, vendedor)).json.erro).toBe("orcamento_fechado");
    });

    it("pedido em andamento reserva estoque (disponível = saldo − reservado)", async () => {
      const est = (await req("GET", "/v1/estoque")).json as { descricao: string; saldo: number; reservado: number; disponivel: number }[];
      expect(est.find((p) => p.descricao === "Cimento 50kg")).toMatchObject({ saldo: 100000, reservado: 20000, disponivel: 80000 });
    });

    let pedido: string;
    it("status só anda por transição válida", async () => {
      pedido = (await req("GET", "/v1/pedidos")).json[0].id;
      expect((await req("POST", `/v1/pedidos/${pedido}/status`, { para: "entregue" })).json.erro).toBe("transicao_invalida");
      expect((await req("POST", `/v1/pedidos/${pedido}/status`, { para: "em_separacao" })).status).toBe(200);
      expect((await req("POST", `/v1/pedidos/${pedido}/status`, { para: "pronto" })).status).toBe(200);
      expect((await req("POST", `/v1/pedidos/${pedido}/status`, { para: "cancelado" })).json.erro).toBe("motivo");
    });

    it("faturar gera a venda com os preços do pedido e baixa o estoque; dinheiro exige caixa", async () => {
      expect((await req("POST", `/v1/pedidos/${pedido}/faturar`, { pagamentos: [{ forma: "dinheiro", valor: 107820 }] })).json.erro).toBe("caixa_fechado");
      const r = await req("POST", `/v1/pedidos/${pedido}/faturar`, { pagamentos: [{ forma: "crediario", valor: 107820 }], crediario: { parcelas: 2, primeiro_vencimento: "2026-12-25" } });
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      expect(r.json).toMatchObject({ total: 107820, status: "concluida" });
      expect(r.json.titulos).toHaveLength(2);
      const p = (await req("GET", `/v1/pedidos/${pedido}`)).json;
      expect(p).toMatchObject({ status: "faturado", venda_id: r.json.id });
      expect(p.historico.map((h: { para: string }) => h.para)).toEqual(["aberto", "em_separacao", "pronto", "faturado"]);
      const est = (await req("GET", "/v1/estoque")).json as { descricao: string; saldo: number; reservado: number }[];
      expect(est.find((x) => x.descricao === "Cimento 50kg")).toMatchObject({ saldo: 80000, reservado: 0 });
      expect((await req("POST", `/v1/pedidos/${pedido}/faturar`, { pagamentos: [{ forma: "pix", valor: 1 }] })).json.erro).toBe("transicao_invalida");
      expect((await req("POST", `/v1/pedidos/${pedido}/status`, { para: "entregue" })).status).toBe(200);
    });

    it("orçamento vencido não vira pedido; aparece como vencido na lista", async () => {
      const o = (await req("POST", "/v1/orcamentos", { itens: [{ produto_id: areia, quantidade: 1000 }], validade_dias: 3 })).json;
      agora += 5 * 86_400_000;
      expect((await req("POST", `/v1/orcamentos/${o.id}/aprovar`, {})).json.erro).toBe("orcamento_vencido");
      expect((await req("GET", "/v1/orcamentos")).json.find((x: { id: string }) => x.id === o.id).status).toBe("vencido");
    });

    it("catálogo do vendedor e reenvio idempotente (sinal fraco)", async () => {
      const cat = (await req("GET", "/v1/pedidos/catalogo?q=cimento", undefined, vendedor)).json;
      expect(cat[0]).toMatchObject({ descricao: "Cimento 50kg", preco: 4490 });
      expect(typeof cat[0].disponivel).toBe("number");
      const id = "01a2b3c4-0000-7000-8000-000000000001";
      const p1 = await req("POST", "/v1/pedidos", { id, itens: [{ produto_id: areia, quantidade: 1000 }] }, vendedor);
      const p2 = await req("POST", "/v1/pedidos", { id, itens: [{ produto_id: areia, quantidade: 1000 }] }, vendedor);
      expect(p1.status).toBe(201);
      expect(p2.json.numero).toBe(p1.json.numero);
      expect(((await req("GET", "/v1/pedidos")).json as { id: string }[]).filter((x) => x.id === id)).toHaveLength(1);
      await req("POST", `/v1/pedidos/${id}/status`, { para: "cancelado", motivo: "teste" });
    });

    it("pedido direto, cancelado com motivo libera a reserva", async () => {
      const p = (await req("POST", "/v1/pedidos", { itens: [{ produto_id: areia, quantidade: 3000 }] })).json;
      expect((await req("GET", "/v1/estoque/reservas")).json[areia]).toBe(3000);
      expect((await req("POST", `/v1/pedidos/${p.id}/status`, { para: "cancelado", motivo: "cliente desistiu" })).status).toBe(200);
      expect((await req("GET", "/v1/estoque/reservas")).json[areia]).toBeUndefined();
      expect((await req("POST", "/v1/pedidos", { itens: [{ produto_id: areia, quantidade: 1000 }], entrega: true })).json.erro).toBe("endereco");
    });
  });
}
