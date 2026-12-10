import { uuidv7 } from "@caixai/core";
import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

const SELLER = "APP_USR-cartao-0000000000000000-1-cccccccccccccccccccccccccccc-9";

/** Mercado Pago falso: OAuth com public_key; /v1/payments aprova, recusa por limite ou deixa em análise conforme o token do cartão. */
function mpFalso() {
  const pagamentos: any[] = [];
  const f = (async (url: string, init?: RequestInit) => {
    const h = new Headers(init?.headers);
    const corpo = init?.body ? JSON.parse(String(init.body)) : null;
    const resp = (s: number, j: unknown) => new Response(JSON.stringify(j), { status: s, headers: { "content-type": "application/json" } });
    const u = new URL(url);
    if (u.pathname === "/oauth/token") return resp(200, { access_token: SELLER, refresh_token: "r", expires_in: 15_552_000, user_id: 9, public_key: "APP_USR-pk-123" });
    if (h.get("authorization") !== `Bearer ${SELLER}`) return resp(401, {});
    if (u.pathname === "/users/me") return resp(200, { nickname: "LOJACARTAO" });
    if (u.pathname === "/v1/payments") {
      pagamentos.push(corpo);
      if (corpo.token === "tok-sem-limite-000") return resp(201, { id: 3, status: "rejected", status_detail: "cc_rejected_insufficient_amount", payment_type_id: "credit_card" });
      if (corpo.token === "tok-analise-00000") return resp(201, { id: 4, status: "in_process", status_detail: "pending_contingency", payment_type_id: "credit_card" });
      return resp(201, { id: 2, status: "approved", status_detail: "accredited", payment_type_id: corpo.payment_method_id === "debvisa" ? "debit_card" : "credit_card" });
    }
    return resp(404, {});
  }) as unknown as typeof fetch;
  return { f, pagamentos };
}

describe("cartão digitado (formulário do Mercado Pago; o Gesthor só recebe o token)", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  const mp = mpFalso();
  const req = async (m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const t = await r.text();
    return { status: r.status, json: t ? JSON.parse(t) : null };
  };
  const cartao = (token: string, extra: Record<string, unknown> = {}) => ({ token, payment_method_id: "visa", issuer_id: "25", installments: 1, email: "cliente@x.com", ...extra });

  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem" });
    app = criarApp(a, { permiteCadastro: true, pagamentos: { chave: Buffer.alloc(32, 6), urlPublica: "https://caixai.test", fetch: mp.f, marketplace: { clientId: "1", clientSecret: "s", retorno: "https://caixai.test/v1/pagamentos/mp/retorno", comissaoCentavos: 2, comissaoBp: 0 } } });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Loja Cartão", nome: "Rosa", email: "rosa@c.com", senha: "senha-forte-1" }) })).json()).token;
  });
  afterAll(async () => a.fechar());

  it("sem conta conectada não tem cartão digitado", async () => {
    expect((await req("GET", "/v1/pagamentos/status")).json.cartao).toBeNull();
    const x = await req("POST", "/v1/cobrancas/cartao", { valor: 1000, descricao: "Teste", cartao: cartao("tok-ok-0000000000") });
    expect(x.status, JSON.stringify(x.json)).toBe(409);
  });

  it("conectada: o status entrega a chave pública e o cartão aprovado vira cobrança paga, com a comissão", async () => {
    const state = new URL((await req("POST", "/v1/pagamentos/mp/conectar", {})).json.url).searchParams.get("state");
    await app.request(`/v1/pagamentos/mp/retorno?code=COD-123456&state=${state}`);
    expect((await req("GET", "/v1/pagamentos/status")).json.cartao).toEqual({ public_key: "APP_USR-pk-123" });
    const r = await req("POST", "/v1/cobrancas/cartao", { valor: 12000, descricao: "Venda no caixa", origem_tipo: "venda", cartao: cartao("tok-ok-0000000000", { installments: 3 }) });
    expect(r.status).toBe(201);
    expect(r.json).toMatchObject({ status: "pago", forma: "cartao_credito" });
    expect(mp.pagamentos.at(-1)).toMatchObject({ transaction_amount: 120, token: "tok-ok-0000000000", installments: 3, application_fee: 0.02, payer: { email: "cliente@x.com" } });
    expect((await req("GET", `/v1/cobrancas/${r.json.id}`)).json.status).toBe("pago");
  });

  it("recusado explica o motivo em português; em análise fica pendente", async () => {
    const n = await req("POST", "/v1/cobrancas/cartao", { valor: 5000, descricao: "Venda", cartao: cartao("tok-sem-limite-000") });
    expect(n.json).toMatchObject({ status: "recusado", motivo: "Cartão sem limite. Tente outro cartão ou outra forma." });
    expect((await req("GET", `/v1/cobrancas/${n.json.id}`)).json.status).toBe("cancelado");
    const p = await req("POST", "/v1/cobrancas/cartao", { valor: 5000, descricao: "Venda", cartao: cartao("tok-analise-00000") });
    expect(p.json.status).toBe("em_analise");
  });

  it("nas contas a receber: cartão aprovado baixa a parcela do crediário", async () => {
    const cli = (await req("POST", "/v1/clientes", { nome: "Joana", limite_credito: 100000 })).json.id;
    const prod = (await req("POST", "/v1/produtos", { descricao: "Panela", preco: 8000, controla_estoque: false })).json.id;
    await req("POST", "/v1/caixa/abrir", { valor_abertura: 0 });
    await req("POST", "/v1/vendas", { id: uuidv7(), cliente_id: cli, itens: [{ produto_id: prod, quantidade: 1000 }], pagamentos: [{ forma: "crediario", valor: 8000 }], crediario: { parcelas: 1, primeiro_vencimento: "2026-12-28" } });
    const r = await req("POST", "/v1/cobrancas/cartao", { valor: 8000, descricao: "Parcelas de Joana", origem_tipo: "titulo", cliente_id: cli, cartao: cartao("tok-ok-0000000000") });
    expect(r.json.status).toBe("pago");
    const tits = (await req("GET", `/v1/receber/titulos?cliente_id=${cli}`)).json;
    expect(tits.every((t: { status: string }) => t.status === "pago")).toBe(true);
  });
});
