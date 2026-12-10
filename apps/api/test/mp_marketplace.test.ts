import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

const SELLER = "APP_USR-seller-0000000000000000-112826-aaaaaaaaaaaaaaaaaaaaaaaaaaaa-111";
let agora = Date.UTC(2026, 10, 28, 15, 0);

/** Mercado Pago de mentira: OAuth do marketplace, conta do vendedor e criação de Pix/link. */
function mpFalso() {
  const chamadas: { url: string; corpo: any; auth: string | null }[] = [];
  let refresh = 0;
  const f = (async (url: string, init?: RequestInit) => {
    const h = new Headers(init?.headers);
    const corpo = init?.body ? JSON.parse(String(init.body)) : null;
    chamadas.push({ url, corpo, auth: h.get("authorization") });
    const resp = (s: number, j: unknown) => new Response(JSON.stringify(j), { status: s, headers: { "content-type": "application/json" } });
    const u = new URL(url);
    if (u.pathname === "/oauth/token") {
      if (corpo.client_secret !== "segredo-app") return resp(401, { message: "invalid client" });
      if (corpo.grant_type === "authorization_code" && corpo.code !== "COD-OK-123") return resp(400, { message: "invalid_grant" });
      if (corpo.grant_type === "refresh_token") refresh++;
      return resp(200, { access_token: SELLER, refresh_token: `TG-refresh-${refresh}`, expires_in: 15_552_000, user_id: 4242 });
    }
    if (h.get("authorization") !== `Bearer ${SELLER}`) return resp(401, { message: "invalid token" });
    if (u.pathname === "/users/me") return resp(200, { nickname: "LOJADACRIS" });
    if (u.pathname === "/v1/payments") return resp(201, { id: 9001, point_of_interaction: { transaction_data: { qr_code: "000201PIX", qr_code_base64: "aGk=" } } });
    if (u.pathname === "/checkout/preferences") return resp(201, { id: "pref-1", init_point: "https://mp.test/pagar" });
    return resp(404, {});
  }) as unknown as typeof fetch;
  return { f, chamadas, refreshes: () => refresh };
}

describe("Conectar Mercado Pago (marketplace): conta do cliente com um clique e comissão em cada pagamento", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  let tkCaixa: string;
  const mp = mpFalso();
  const emails: { para: string; assunto: string; linhas: string[]; botao?: { url: string } | null }[] = [];
  const req = async (m: string, c: string, corpo?: unknown, t = tk) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${t}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const txt = await r.text();
    return { status: r.status, json: txt ? JSON.parse(txt) : null, r };
  };

  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => agora });
    app = criarApp(a, {
      permiteCadastro: true,
      correio: { enviar: async (m) => void emails.push(m) },
      pagamentos: {
        chave: Buffer.alloc(32, 9),
        urlPublica: "https://caixai.test",
        fetch: mp.f,
        marketplace: { clientId: "2005889449626586", clientSecret: "segredo-app", retorno: "https://caixai.test/v1/pagamentos/mp/retorno", comissaoCentavos: 2, comissaoBp: 0 },
      },
    });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Loja da Cris", nome: "Cris", email: "cris@l.com", senha: "senha-forte-1" }) })).json()).token;
    const rp = await req("POST", "/v1/perfis", { nome: "Caixa com Pix", telas: ["pdv", "config_pagamentos"] });
    expect(rp.status, JSON.stringify(rp.json)).toBe(201);
    const perfil = rp.json.id;
    const lojas = (await req("GET", "/v1/eu")).json.lojas;
    const ru = await req("POST", "/v1/usuarios", { nome: "Beto", email: "beto@l.com", senha: "senha-forte-2", perfis: [perfil], lojas });
    expect(ru.status, JSON.stringify(ru.json)).toBe(201);
    tkCaixa = (await (await app.request("/v1/sessoes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "beto@l.com", senha: "senha-forte-2" }) })).json()).token;
  });
  afterAll(async () => a.fechar());

  it("só o dono conecta; o link leva ao login do Mercado Pago com a aplicação do Gesthor", async () => {
    expect((await req("POST", "/v1/pagamentos/mp/conectar", {}, tkCaixa)).status).toBe(403);
    const r = await req("POST", "/v1/pagamentos/mp/conectar", {});
    const u = new URL(r.json.url);
    expect(u.origin).toBe("https://auth.mercadopago.com.br");
    expect(u.searchParams.get("client_id")).toBe("2005889449626586");
    expect(u.searchParams.get("redirect_uri")).toBe("https://caixai.test/v1/pagamentos/mp/retorno");
    expect(u.searchParams.get("state")).toBeTruthy();
    expect((await req("GET", "/v1/pagamentos/config")).json).toMatchObject({ pode_conectar: true, conectada: false, modo: "simulado" });
  });

  it("retorno: state forjado ou código ruim não conecta; o certo conecta e volta para a tela", async () => {
    const state = new URL((await req("POST", "/v1/pagamentos/mp/conectar", {})).json.url).searchParams.get("state")!;
    const forjado = await app.request(`/v1/pagamentos/mp/retorno?code=COD-OK-123&state=${state.slice(0, -3)}abc`);
    expect(forjado.headers.get("location")).toBe("https://caixai.test/#/pagamentos?mp=invalido");
    const ruim = await app.request(`/v1/pagamentos/mp/retorno?code=COD-RUIM-999&state=${state}`);
    expect(ruim.headers.get("location")).toBe("https://caixai.test/#/pagamentos?mp=recusado");
    const ok = await app.request(`/v1/pagamentos/mp/retorno?code=COD-OK-123&state=${state}`);
    expect(ok.status).toBe(302);
    expect(ok.headers.get("location")).toBe("https://caixai.test/#/pagamentos?mp=conectado");
    expect((await req("GET", "/v1/pagamentos/config")).json).toMatchObject({ modo: "mercadopago", conectada: true, conta: "LOJADACRIS" });
    // o token do cliente fica cifrado no banco
    const cf = await a.semTenant((tx) => tx.selectFrom("config_pagamento").select(["token_cifrado", "refresh_cifrado"]).executeTakeFirstOrThrow());
    expect(cf.token_cifrado).not.toContain("APP_USR");
    expect(cf.refresh_cifrado).not.toContain("TG-");
  });

  it("Pix e link saem na conta do cliente, com a comissão do Gesthor", async () => {
    const pix = await req("POST", "/v1/cobrancas", { tipo: "pix", valor: 5000, descricao: "Venda balcão", origem_tipo: "avulsa" });
    expect(pix.status, JSON.stringify(pix.json)).toBe(201);
    const cp = mp.chamadas.find((c) => c.url.endsWith("/v1/payments"))!;
    expect(cp.auth).toBe(`Bearer ${SELLER}`);
    expect(cp.corpo).toMatchObject({ transaction_amount: 50, application_fee: 0.02 });
    await req("POST", "/v1/cobrancas", { tipo: "link", valor: 12000, descricao: "Pedido 7", origem_tipo: "avulsa" });
    const cl = mp.chamadas.find((c) => c.url.endsWith("/checkout/preferences"))!;
    expect(cl.corpo).toMatchObject({ marketplace_fee: 0.02 });
  });

  it("o acesso renova sozinho perto dos 6 meses", async () => {
    agora += 170 * 86_400_000;
    tk = (await (await app.request("/v1/sessoes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "cris@l.com", senha: "senha-forte-1" }) })).json()).token;
    await req("POST", "/v1/cobrancas", { tipo: "pix", valor: 1000, descricao: "Café", origem_tipo: "avulsa" });
    expect(mp.refreshes()).toBe(1);
  });

  it("a própria conta dona do marketplace conectada cobra sem comissão (o Mercado Pago recusaria)", async () => {
    const b = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => agora });
    const m2 = mpFalso();
    const app2 = criarApp(b, { permiteCadastro: true, pagamentos: { chave: Buffer.alloc(32, 9), urlPublica: "https://caixai.test", fetch: m2.f, marketplace: { clientId: "1", clientSecret: "segredo-app", retorno: "https://caixai.test/v1/pagamentos/mp/retorno", comissaoCentavos: 2, comissaoBp: 0, donoId: "4242" } } });
    const t2 = (await (await app2.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Rangel Tech", nome: "Lucas", email: "l@rt.com", senha: "senha-forte-1" }) })).json()).token;
    const h = { "content-type": "application/json", authorization: `Bearer ${t2}` };
    const url = (await (await app2.request("/v1/pagamentos/mp/conectar", { method: "POST", headers: h, body: "{}" })).json()).url;
    await app2.request(`/v1/pagamentos/mp/retorno?code=COD-OK-123&state=${new URL(url).searchParams.get("state")}`);
    expect((await app2.request("/v1/cobrancas", { method: "POST", headers: h, body: JSON.stringify({ tipo: "pix", valor: 100, descricao: "Teste", origem_tipo: "avulsa" }) })).status).toBe(201);
    expect(m2.chamadas.find((c) => c.url.endsWith("/v1/payments"))!.corpo.application_fee).toBeUndefined();
    await b.fechar();
  });

  it("e-mail automático: só para cliente com e-mail; link de pagamento e parcelas do crediário", async () => {
    const comEmail = (await req("POST", "/v1/clientes", { nome: "Ana Souza", email: "ana@cliente.com", limite_credito: 100000 })).json.id;
    const semEmail = (await req("POST", "/v1/clientes", { nome: "Beto Sem Email", limite_credito: 100000 })).json.id;
    const antes = emails.length;
    await req("POST", "/v1/cobrancas", { tipo: "link", valor: 3000, descricao: "Pedido 9", origem_tipo: "avulsa", cliente_id: semEmail });
    await new Promise((r) => setTimeout(r, 30));
    expect(emails.length).toBe(antes);
    await req("POST", "/v1/cobrancas", { tipo: "link", valor: 3000, descricao: "Pedido 10", origem_tipo: "avulsa", cliente_id: comEmail });
    await new Promise((r) => setTimeout(r, 30));
    const link = emails.at(-1)!;
    expect(link).toMatchObject({ para: "ana@cliente.com", botao: { url: "https://mp.test/pagar" } });
    expect(link.assunto).toContain("Link de pagamento de R$");
    // crediário no caixa: parcelas por e-mail
    const prod = (await req("POST", "/v1/produtos", { descricao: "Panela", preco: 9000, controla_estoque: false })).json.id;
    await req("POST", "/v1/caixa/abrir", { valor_abertura: 0 });
    const venda = await req("POST", "/v1/vendas", { id: "01a22300-0000-7000-8000-0000000000aa", cliente_id: comEmail, itens: [{ produto_id: prod, quantidade: 1000 }], pagamentos: [{ forma: "crediario", valor: 9000 }], crediario: { parcelas: 3, primeiro_vencimento: "2026-12-28" } });
    expect(venda.status, JSON.stringify(venda.json)).toBe(201);
    await new Promise((r) => setTimeout(r, 50));
    const cred = emails.at(-1)!;
    expect(cred.assunto).toContain("crediário");
    expect(cred.linhas.filter((l) => l.startsWith("Parcela ")).length).toBeGreaterThanOrEqual(1);
  });
});
