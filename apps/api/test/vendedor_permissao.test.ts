import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

// Vendedor externo só vê e mexe no que é dele; faturar é do escritório (pedido do Lucas, 29/11).
describe("força de vendas: cada vendedor só no que é dele", () => {
  let a: Armazem;
  let app: AppCaixai;
  let dono: string;
  const tk: Record<string, string> = {};
  const id: Record<string, string> = {};
  let arroz: string;
  let cliente: string;
  const req = async (t: string, m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${t}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const x = await r.text();
    return { status: r.status, json: x ? JSON.parse(x) : null };
  };
  const pedido = (t: string) => req(t, "POST", "/v1/pedidos", { cliente_id: cliente, itens: [{ produto_id: arroz, quantidade: 2000 }] });

  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem" });
    app = criarApp(a, { permiteCadastro: true });
    dono = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Distribuidora", nome: "Vera", email: "vera@d.com", senha: "senha-forte-1" }) })).json()).token;
    const perfis = (await req(dono, "GET", "/v1/perfis")).json as { id: string; nome: string }[];
    const loja = (await req(dono, "GET", "/v1/lojas")).json[0].id;
    for (const [k, perfil] of [["carlos", "Vendedor"], ["bia", "Vendedor"], ["gerente", "Gerente"]] as const) {
      await req(dono, "POST", "/v1/usuarios", { nome: k, email: `${k}@d.com`, senha: "senha-forte-1", perfis: [perfis.find((p) => p.nome === perfil)!.id], lojas: [loja] });
      tk[k] = (await (await app.request("/v1/sessoes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: `${k}@d.com`, senha: "senha-forte-1" }) })).json()).token;
    }
    arroz = (await req(dono, "POST", "/v1/produtos", { descricao: "Arroz 5kg", preco: 2500, controla_estoque: false })).json.id;
    cliente = (await req(dono, "POST", "/v1/clientes", { nome: "Mercado Bom" })).json.id;
    id.carlos = (await pedido(tk.carlos!)).json.id;
    id.bia = (await pedido(tk.bia!)).json.id;
  });
  afterAll(async () => a.fechar());

  it("o vendedor só lista e abre os pedidos dele", async () => {
    const lista = (await req(tk.carlos!, "GET", "/v1/pedidos")).json as { id: string }[];
    expect(lista.map((p) => p.id)).toEqual([id.carlos]);
    expect((await req(tk.carlos!, "GET", `/v1/pedidos/${id.bia}`)).status).toBe(404);
    expect((await req(tk.carlos!, "GET", `/v1/pedidos/${id.carlos}`)).status).toBe(200);
  });

  it("o vendedor não fatura nem anda com o pedido; só cancela o dele", async () => {
    expect((await req(tk.carlos!, "POST", `/v1/pedidos/${id.carlos}/faturar`, { pagamentos: [{ forma: "pix", valor: 5000 }] })).status).toBe(403);
    expect((await req(tk.carlos!, "POST", `/v1/pedidos/${id.carlos}/status`, { para: "em_separacao" })).status).toBe(403);
    expect((await req(tk.carlos!, "POST", `/v1/pedidos/${id.bia}/status`, { para: "cancelado", motivo: "x" })).status).toBe(404);
    const extra = (await pedido(tk.carlos!)).json.id;
    expect((await req(tk.carlos!, "POST", `/v1/pedidos/${extra}/status`, { para: "cancelado", motivo: "cliente desistiu" })).status).toBe(200);
  });

  it("orçamento: mesma regra", async () => {
    const o = (await req(tk.bia!, "POST", "/v1/orcamentos", { cliente_id: cliente, itens: [{ produto_id: arroz, quantidade: 1000 }] })).json.id;
    expect(((await req(tk.carlos!, "GET", "/v1/orcamentos")).json as { id: string }[]).some((x) => x.id === o)).toBe(false);
    expect((await req(tk.carlos!, "GET", `/v1/orcamentos/${o}`)).status).toBe(404);
    expect((await req(tk.carlos!, "POST", `/v1/orcamentos/${o}/aprovar`, {})).status).toBe(404);
  });

  it("gerente e dono veem e faturam os pedidos de todos", async () => {
    const lista = (await req(tk.gerente!, "GET", "/v1/pedidos")).json as { id: string }[];
    expect(lista.map((p) => p.id)).toEqual(expect.arrayContaining([id.carlos, id.bia]));
    await req(dono, "POST", "/v1/caixa/abrir", { valor_abertura: 0 });
    expect((await req(tk.gerente!, "POST", `/v1/pedidos/${id.bia}/faturar`, { pagamentos: [{ forma: "pix", valor: 5000 }] })).status).toBe(201);
    expect(((await req(dono, "GET", "/v1/pedidos")).json as unknown[]).length).toBe(3);
  });

  it("o catálogo do vendedor traz a foto do produto", async () => {
    const JPEG = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==";
    expect((await req(dono, "PUT", `/v1/produtos/${arroz}/foto`, { imagem: JPEG })).status).toBe(204);
    const cat = (await req(tk.carlos!, "GET", "/v1/pedidos/catalogo")).json as { id: string; foto: string | null }[];
    expect(cat.find((p) => p.id === arroz)!.foto).toMatch(/^\/v1\/publico\/fotos\/.+\.jpg$/);
  });
});
