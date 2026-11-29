import { uuidv7 } from "@caixai/core";
import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";
import { executarFerramenta } from "../src/servicos/ferramentas.js";

// "Como foi o dia: mesas, delivery e totem?" (teste da noite de 29/11)
describe("relatório de vendas por canal", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  const req = async (m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const t = await r.text();
    return { status: r.status, json: t ? JSON.parse(t) : null };
  };
  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem" });
    app = criarApp(a, { permiteCadastro: true });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Burger", nome: "Léo", email: "leo@b.com", senha: "senha-forte-1" }) })).json()).token;
  });
  afterAll(async () => a.fechar());

  it("separa mesas, totem, delivery e balcão", async () => {
    const x = (await req("POST", "/v1/produtos", { descricao: "X-Burger", preco: 3000, controla_estoque: false })).json.id;
    await req("POST", "/v1/caixa/abrir", { valor_abertura: 0 });
    await req("POST", "/v1/mesas", { de: 1, ate: 1 });
    const mesa = (await req("GET", "/v1/mesas")).json[0];
    const cm = (await req("POST", `/v1/mesas/${mesa.id}/itens`, { itens: [{ produto_id: x, quantidade: 2000 }] })).json.id;
    expect((await req("POST", `/v1/comandas/${cm}/fechar`, { pagamentos: [{ forma: "pix", valor: 6000 }], taxa_servico: false })).status).toBe(201);
    const t = (await req("POST", "/v1/totem/pedido", { itens: [{ produto_id: x }], nome: "Bia" })).json;
    const tc = (await req("GET", "/v1/comandas")).json.find((c: { numero: number }) => c.numero === t.senha);
    if (tc) await req("POST", `/v1/comandas/${tc.id}/fechar`, { pagamentos: [{ forma: "pix", valor: 3000 }], taxa_servico: false });
    await req("PUT", "/v1/delivery/bairros", { bairros: [{ bairro: "Centro", taxa: 500 }] });
    const d = (await req("POST", "/v1/delivery", { nome: "Ana", telefone: "62999990000", endereco: "Rua 1", bairro: "Centro", itens: [{ produto_id: x, quantidade: 1000 }], forma_prevista: "pix" })).json;
    expect(d.pedido_id, JSON.stringify(d)).toBeTruthy();
    for (let i = 0; i < 2; i++) await req("POST", `/v1/delivery/${d.pedido_id}/avancar`);
    const ent = (await req("POST", "/v1/entregadores", { nome: "Rui", comissao_tipo: "fixa", comissao_valor: 300 })).json.id;
    await req("POST", "/v1/delivery/saida", { entregador_id: ent, pedidos: [d.pedido_id] });
    expect((await req("POST", `/v1/delivery/${d.pedido_id}/entregue`, { forma: "pix" })).status).toBe(200);
    await req("POST", "/v1/vendas", { id: uuidv7(), itens: [{ produto_id: x, quantidade: 1000 }], pagamentos: [{ forma: "dinheiro", valor: 3000 }] });
    const r = (await req("GET", `/v1/relatorios/vendas?de=${Date.now() - 86_400_000}&ate=${Date.now() + 1000}&agrupar=canal`)).json;
    const por = Object.fromEntries(r.linhas.map((l: { chave: string; total: number }) => [l.chave, l.total]));
    expect(por.mesa).toBe(6000);
    expect(por.delivery).toBe(3500);
    expect(por.balcao).toBe(3000);
    if (tc) expect(por.totem).toBe(3000);
    // a IA pede o mesmo agrupamento
    const vistos: string[] = [];
    await executarFerramenta("consultar_vendas", JSON.stringify({ de: "2026-11-29", ate: "2026-11-29", agrupar: "canal" }), (async (c: string) => (vistos.push(c), { status: 200, json: {} })) as never);
    expect(vistos[0]).toContain("agrupar=canal");
  });
});
