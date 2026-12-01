import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

describe("relatório por vendedor: o pedido faturado no escritório conta para quem vendeu", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  let tkV: string;
  const req = async (m: string, c: string, corpo?: unknown, t = tk) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${t}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    return { status: r.status, json: await r.json().catch(() => null) };
  };
  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => Date.UTC(2026, 11, 1, 15) });
    app = criarApp(a, { permiteCadastro: true });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Distrib", nome: "Dono", email: "dono@d.com", senha: "senha-forte-1" }) })).json()).token;
    const perfis = (await req("GET", "/v1/perfis")).json as { id: string; nome: string }[];
    const lojas = (await req("GET", "/v1/eu")).json.lojas;
    await req("POST", "/v1/usuarios", { nome: "Carlos Vendedor", email: "carlos@d.com", senha: "senha-forte-2", perfis: [perfis.find((p) => p.nome === "Vendedor")!.id], lojas });
    tkV = (await (await app.request("/v1/sessoes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "carlos@d.com", senha: "senha-forte-2" }) })).json()).token;
  });
  afterAll(async () => a.fechar());

  it("vendedor lança, o dono fatura, o relatório e a comissão mostram o vendedor", async () => {
    const prod = (await req("POST", "/v1/produtos", { descricao: "Arroz 5kg", preco: 2500 })).json.id;
    const cli = (await req("POST", "/v1/clientes", { nome: "Mercado Bom" })).json.id;
    const p = (await req("POST", "/v1/pedidos", { cliente_id: cli, itens: [{ produto_id: prod, quantidade: 10000 }] }, tkV)).json;
    expect((await req("POST", `/v1/pedidos/${p.id}/faturar`, { pagamentos: [{ forma: "pix", valor: p.total }] })).status).toBe(201);
    const de = Date.UTC(2026, 10, 1);
    const ate = Date.UTC(2026, 11, 31);
    const rel = (await req("GET", `/v1/relatorios/vendas?de=${de}&ate=${ate}&agrupar=operador`)).json;
    expect(JSON.stringify(rel)).toContain("Carlos Vendedor");
    expect(JSON.stringify(rel)).not.toContain("\"Dono\"");
    const com = (await req("GET", `/v1/relatorios/comissao?de=${de}&ate=${ate}`)).json.linhas as { nome: string; total: number }[];
    expect(com).toEqual([expect.objectContaining({ nome: "Carlos Vendedor", total: 25000 })]);
  });
});
