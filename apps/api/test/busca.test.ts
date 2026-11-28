import { uuidv7 } from "@caixai/core";
import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

describe("busca nas listas por produto, código, cliente e número", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  const req = async (m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const t = await r.text();
    return { status: r.status, json: t ? JSON.parse(t) : null };
  };
  let arroz: string;
  let feijao: string;
  let joao: string;
  let maria: string;

  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem" });
    app = criarApp(a, { permiteCadastro: true });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Atacado", nome: "Lia", email: "lia@a.com", senha: "senha-forte-1" }) })).json()).token;
    arroz = (await req("POST", "/v1/produtos", { descricao: "Arroz Tipo 1 5kg", preco: 2500, codigo: "7891234567890", controla_estoque: false })).json.id;
    feijao = (await req("POST", "/v1/produtos", { descricao: "Feijão Carioca", preco: 900, codigo: "FJ-22", controla_estoque: false })).json.id;
    joao = (await req("POST", "/v1/clientes", { nome: "João da Padaria" })).json.id;
    maria = (await req("POST", "/v1/clientes", { nome: "Maria Mercearia" })).json.id;
    await req("POST", "/v1/pedidos", { cliente_id: joao, itens: [{ produto_id: arroz, quantidade: 2000 }] });
    await req("POST", "/v1/pedidos", { cliente_id: maria, itens: [{ produto_id: feijao, quantidade: 1000 }] });
    await req("POST", "/v1/orcamentos", { cliente_id: maria, itens: [{ produto_id: arroz, quantidade: 1000 }, { produto_id: feijao, quantidade: 1000 }] });
    await req("POST", "/v1/orcamentos", { cliente_id: joao, itens: [{ produto_id: feijao, quantidade: 3000 }] });
    await req("POST", "/v1/caixa/abrir", { valor_abertura: 0 });
    await req("POST", "/v1/vendas", { id: uuidv7(), cliente_id: joao, itens: [{ produto_id: arroz, quantidade: 1000 }], pagamentos: [{ forma: "pix", valor: 2500 }] });
    await req("POST", "/v1/vendas", { id: uuidv7(), itens: [{ produto_id: feijao, quantidade: 1000 }], pagamentos: [{ forma: "pix", valor: 900 }] });
  });
  afterAll(async () => a.fechar());

  const clientes = (l: { cliente: string | null }[]) => l.map((x) => x.cliente ?? "-").sort();

  it("pedidos: nome do produto (sem acento), código de barras, código com letras, cliente e número", async () => {
    expect(clientes((await req("GET", "/v1/pedidos?q=arroz")).json)).toEqual(["João da Padaria"]);
    expect(clientes((await req("GET", "/v1/pedidos?q=feijao")).json)).toEqual(["Maria Mercearia"]);
    expect(clientes((await req("GET", "/v1/pedidos?q=7891234567890")).json)).toEqual(["João da Padaria"]);
    expect(clientes((await req("GET", "/v1/pedidos?q=fj-22")).json)).toEqual(["Maria Mercearia"]);
    expect(clientes((await req("GET", "/v1/pedidos?q=joao")).json)).toEqual(["João da Padaria"]);
    expect(clientes((await req("GET", "/v1/pedidos?q=2")).json)).toEqual(["Maria Mercearia"]); // pedido nº 2
    expect((await req("GET", "/v1/pedidos?q=cafe")).json).toEqual([]);
    expect((await req("GET", "/v1/pedidos")).json).toHaveLength(2);
  });

  it("orçamentos e vendas: palavras combinadas (produto e cliente)", async () => {
    expect(clientes((await req("GET", "/v1/orcamentos?q=feijao")).json)).toEqual(["João da Padaria", "Maria Mercearia"]);
    expect(clientes((await req("GET", "/v1/orcamentos?q=feijao maria")).json)).toEqual(["Maria Mercearia"]);
    expect(clientes((await req("GET", "/v1/orcamentos?q=arroz joao")).json)).toEqual([]);
    expect(clientes((await req("GET", "/v1/vendas?q=arroz")).json)).toEqual(["João da Padaria"]);
    expect(clientes((await req("GET", "/v1/vendas?q=carioca")).json)).toEqual(["-"]);
  });

  it("busca com caractere de SQL não quebra nem vaza", async () => {
    for (const q of ["%", "_", "' or 1=1 --", "\\"]) expect((await req("GET", `/v1/pedidos?q=${encodeURIComponent(q)}`)).status).toBe(200);
    expect((await req("GET", `/v1/pedidos?q=${encodeURIComponent("' or 1=1 --")}`)).json).toEqual([]);
  });
});
