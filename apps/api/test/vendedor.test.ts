import { uuidv7 } from "@caixai/core";
import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";
import type { MensagemModelo, ModeloIa } from "../src/servicos/ia.js";
import { parouDeComprar } from "../src/rotas/vendedor.js";

const DIA = 86_400_000;
let agora = Date.UTC(2026, 10, 27, 15, 0);

describe("parou de comprar", () => {
  it("só o que comprava 2+ vezes e sumiu há mais de 45 dias", () => {
    const r = parouDeComprar(
      [
        { produto_id: "a", descricao: "Arroz", momento: agora - 100 * DIA, quantidade: 1000 },
        { produto_id: "a", descricao: "Arroz", momento: agora - 70 * DIA, quantidade: 1000 },
        { produto_id: "b", descricao: "Feijão", momento: agora - 80 * DIA, quantidade: 1000 },
        { produto_id: "c", descricao: "Café", momento: agora - 90 * DIA, quantidade: 1000 },
        { produto_id: "c", descricao: "Café", momento: agora - 5 * DIA, quantidade: 1000 },
      ],
      agora,
    );
    expect(r).toEqual([{ produto_id: "a", descricao: "Arroz", vezes: 2, dias_sem_comprar: 70 }]);
  });
});

describe("força de vendas", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  let eu: { usuario: { id: string } };
  let arroz: string;
  let cafe: string;
  let mercadinho: string;
  let padaria: string;
  const recebidos: MensagemModelo[][] = [];
  const ia: ModeloIa = {
    async *responder(msgs) {
      recebidos.push(msgs);
      yield "1) Abordagem. 2) Ofereça Arroz. 3) Atenção.";
    },
  };
  const req = async (m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const t = await r.text();
    return { status: r.status, json: t ? JSON.parse(t) : null };
  };
  const vender = (cliente: string, itens: { produto_id: string; quantidade: number }[], valor: number) => req("POST", "/v1/vendas", { id: uuidv7(), cliente_id: cliente, itens, pagamentos: [{ forma: "pix", valor }] });

  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => agora });
    app = criarApp(a, { permiteCadastro: true, ia });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Distribuidora", nome: "Vera", email: "vera@d.com", senha: "senha-forte-1" }) })).json()).token;
    eu = (await req("GET", "/v1/eu")).json;
    arroz = (await req("POST", "/v1/produtos", { descricao: "Arroz 5kg", preco: 2500, controla_estoque: false })).json.id;
    cafe = (await req("POST", "/v1/produtos", { descricao: "Café 500g", preco: 1800, controla_estoque: false })).json.id;
    mercadinho = (await req("POST", "/v1/clientes", { nome: "Mercadinho Bom Preço", telefone: "62999990000" })).json.id;
    padaria = (await req("POST", "/v1/clientes", { nome: "Padaria Central" })).json.id;
    await req("POST", "/v1/caixa/abrir", { valor_abertura: 0 });
    // mercadinho comprou arroz e café há 100 e 70 dias; depois só café
    agora -= 100 * DIA;
    await vender(mercadinho, [{ produto_id: arroz, quantidade: 2000 }, { produto_id: cafe, quantidade: 1000 }], 6800);
    agora += 30 * DIA;
    await vender(mercadinho, [{ produto_id: arroz, quantidade: 1000 }, { produto_id: cafe, quantidade: 1000 }], 4300);
    agora += 65 * DIA;
    await vender(mercadinho, [{ produto_id: cafe, quantidade: 3000 }], 5400);
    agora += 5 * DIA;
    // pedido do vendedor para a padaria, faturado
    const p = (await req("POST", "/v1/pedidos", { cliente_id: padaria, itens: [{ produto_id: arroz, quantidade: 4000 }] })).json;
    await req("POST", `/v1/pedidos/${p.id}/status`, { para: "em_separacao" });
    await req("POST", `/v1/pedidos/${p.id}/status`, { para: "pronto" });
    expect((await req("POST", `/v1/pedidos/${p.id}/faturar`, { pagamentos: [{ forma: "pix", valor: 10000 }] })).status).toBe(201);
  });
  afterAll(async () => a.fechar());

  it("carteira: todos os clientes ou só os meus, quem está há mais tempo sem comprar primeiro", async () => {
    const todos = (await req("GET", "/v1/vendedor/carteira?todos=1")).json;
    expect(todos.map((c: { nome: string }) => c.nome)).toEqual(["Mercadinho Bom Preço", "Padaria Central"]);
    expect(todos[0]).toMatchObject({ compras: 3, dias_sem_comprar: 5 });
    const meus = (await req("GET", "/v1/vendedor/carteira")).json;
    expect(meus.map((c: { nome: string }) => c.nome)).toEqual(["Padaria Central"]);
    expect((await req("GET", "/v1/vendedor/carteira?todos=1&q=padaria")).json).toHaveLength(1);
  });

  it("resumo do cliente: mais comprados, o que parou de comprar e o último pedido para repetir", async () => {
    const r = (await req("GET", `/v1/vendedor/clientes/${mercadinho}`)).json;
    expect(r).toMatchObject({ compras: 3, dias_sem_comprar: 5, ticket_medio: Math.round((6800 + 4300 + 5400) / 3) });
    expect(r.mais_comprados[0]).toMatchObject({ descricao: "Café 500g", vezes: 3 });
    expect(r.parou_de_comprar).toEqual([{ produto_id: arroz, descricao: "Arroz 5kg", vezes: 2, dias_sem_comprar: 70 }]);
    expect(r.ultimo_pedido).toEqual([{ produto_id: cafe, descricao: "Café 500g", quantidade: 3000 }]);
  });

  it("meu mês com meta e comissão", async () => {
    expect((await req("GET", "/v1/vendedor/meu-mes")).json).toMatchObject({ vendido: 10000, pedidos: 1, clientes_atendidos: 1, meta: null, comissao: null });
    await req("PUT", "/v1/vendedor/metas", { usuario_id: eu.usuario.id, valor: 50000, comissao_bp: 300 });
    expect((await req("GET", "/v1/vendedor/meu-mes")).json).toMatchObject({ meta: 50000, comissao_bp: 300, comissao: 300 });
  });

  it("IA sugere com os dados reais do cliente", async () => {
    const r = (await req("POST", `/v1/vendedor/clientes/${mercadinho}/sugestao`)).json;
    expect(r.texto).toContain("Arroz");
    const dados = recebidos.at(-1)!.at(-1)!.content as string;
    expect(dados).toContain("Parou de comprar: Arroz 5kg (comprava 2x, sem comprar há 70 dias)");
  });
});
