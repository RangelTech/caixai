import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

describe("delivery: quem tem só a tela Delivery entrega e fatura", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  let tkOp: string;
  const req = async (m: string, c: string, corpo?: unknown, t = tk) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${t}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    return { status: r.status, json: await r.json().catch(() => null) };
  };
  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => Date.UTC(2026, 11, 1, 22) });
    app = criarApp(a, { permiteCadastro: true });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Burger", nome: "Dono", email: "dono@b.com", senha: "senha-forte-1" }) })).json()).token;
    const perfil = (await req("POST", "/v1/perfis", { nome: "Expedição", telas: ["delivery", "pdv", "caixa_sessao"] })).json.id;
    const lojas = (await req("GET", "/v1/eu")).json.lojas;
    await req("POST", "/v1/usuarios", { nome: "Bruno", email: "bruno@b.com", senha: "senha-forte-2", perfis: [perfil], lojas });
    tkOp = (await (await app.request("/v1/sessoes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "bruno@b.com", senha: "senha-forte-2" }) })).json()).token;
  });
  afterAll(async () => a.fechar());

  it("lança, despacha e marca entregue: vira venda", async () => {
    const prod = (await req("POST", "/v1/produtos", { descricao: "X-Burger", preco: 2990 })).json.id;
    const ent = (await req("POST", "/v1/entregadores", { nome: "Moto Rui", telefone: "62999990001", comissao_tipo: "fixa", comissao_valor: 400 })).json.id;
    await req("PUT", "/v1/delivery/bairros", { bairros: [{ bairro: "Centro", taxa: 500 }] });
    await req("POST", "/v1/caixa/abrir", { valor_abertura: 0 }, tkOp);
    const d = await req("POST", "/v1/delivery", { nome: "Lia", telefone: "62988887777", endereco: "Rua 5, 12", bairro: "Centro", itens: [{ produto_id: prod, quantidade: 1000 }], forma_prevista: "dinheiro" }, tkOp);
    expect(d.status, JSON.stringify(d.json)).toBe(201);
    const id = d.json.pedido_id;
    await req("POST", `/v1/delivery/${id}/avancar`, undefined, tkOp);
    await req("POST", `/v1/delivery/${id}/avancar`, undefined, tkOp);
    const sd = await req("POST", "/v1/delivery/saida", { entregador_id: ent, pedidos: [id] }, tkOp);
    expect(sd.status, JSON.stringify(sd.json)).toBe(200);
    const r = await req("POST", `/v1/delivery/${id}/entregue`, { forma: "dinheiro" }, tkOp);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const vendas = (await req("GET", "/v1/vendas")).json;
    expect((Array.isArray(vendas) ? vendas : vendas.vendas).length).toBe(1);
  });
});
