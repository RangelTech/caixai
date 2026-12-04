import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

const AGORA = Date.UTC(2026, 11, 3, 14, 0);
const CHAVE = "ctef_teste_chave";
const CNPJ = "65505647000110";
const SEGREDO = "segredo-cakto";

/** ConnectTEF de mentira, só o que o pareamento usa. */
function ctefFalsa() {
  const clientes = new Set<string>();
  const pos: Record<string, { smartposId: string; adquirente: string }[]> = {};
  const f = (async (url: string, init?: RequestInit) => {
    const caminho = new URL(url).pathname;
    const corpo = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    const resp = (s: number, j: unknown) => new Response(JSON.stringify(j), { status: s, headers: { "content-type": "application/json" } });
    if (caminho === "/v1/customers" && init?.method === "POST") return clientes.add(String(corpo!.documentoCliente)), resp(201, {});
    const m = /^\/v1\/customers\/(\d+)\/smartpos$/.exec(caminho);
    if (m) return clientes.has(m[1]!) ? resp(200, { smartpos: pos[m[1]!] ?? [] }) : resp(400, { erro: { codigo: "DOCUMENTO_CLIENTE_INVALIDO", mensagem: "?" } });
    if (caminho === "/qrcode") return resp(200, { qrCode: "QR-CTEF", expiresAt: null });
    return resp(404, {});
  }) as typeof fetch;
  return { f, pos };
}

describe("cobrança da Smart POS: R$ 45/mês por maquininha na Cakto (spec 81 itens 18 a 23)", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  const ct = ctefFalsa();
  const canceladas: string[] = [];
  const req = async (m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const t = await r.text();
    return { status: r.status, json: t ? JSON.parse(t) : null };
  };
  const cakto = (event: string, pedido: string, assinatura: string) =>
    app.request("/v1/webhooks/cakto", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ secret: SEGREDO, event, data: { id: pedido, amount: 45, product: { id: "prod-smartpos" }, customer: { email: "ana@m.com" }, subscription: { id: assinatura, next_payment_date: "2027-01-03T12:00:00Z" } } }) });

  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => AGORA });
    app = criarApp(a, {
      permiteCadastro: true,
      caktoSegredo: SEGREDO,
      connecttef: { apiKey: CHAVE, webhookToken: "wh", fetch: ct.f },
      smartposCakto: { produto: "prod-smartpos", oferta: "ofsp45", cancelar: async (id) => void canceladas.push(id) },
    });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Mercado", nome: "Ana", email: "ana@m.com", senha: "senha-forte-1" }) })).json()).token;
    await a.semTenant((tx) => tx.updateTable("tenant").set({ documento: CNPJ }).execute());
    await req("POST", "/v1/pagamentos/smartpos/conectar", {});
  });
  afterAll(async () => a.fechar());

  it("sem assinatura paga não pareia; a tela mostra o link de R$ 45 com o e-mail do dono", async () => {
    const s = (await req("GET", "/v1/pagamentos/smartpos")).json;
    expect(s.cobranca).toMatchObject({ ligada: true, pagas: 0, em_uso: 0, preco: 4500, link: "https://pay.cakto.com.br/ofsp45?email=ana%40m.com" });
    const q = await req("POST", "/v1/pagamentos/smartpos/qrcode", {});
    expect(q.status).toBe(409);
    expect(q.json.erro).toBe("smartpos_sem_assinatura");
  });

  it("pagou pela Cakto: libera parear uma; a segunda pede outra assinatura", async () => {
    expect((await cakto("purchase_approved", "ped-1", "sub-1")).status).toBe(200);
    expect((await req("GET", "/v1/pagamentos/smartpos")).json.cobranca).toMatchObject({ pagas: 1 });
    expect((await req("POST", "/v1/pagamentos/smartpos/qrcode", {})).json.qr_code).toBe("QR-CTEF");
    // a maquininha pareou (a ConnectTEF passa a listar)
    ct.pos[CNPJ] = [{ smartposId: "POS-1", adquirente: "STONE" }];
    expect((await req("GET", "/v1/pagamentos/smartpos")).json.cobranca).toMatchObject({ pagas: 1, em_uso: 1 });
    expect((await req("POST", "/v1/pagamentos/smartpos/qrcode", {})).json.erro).toBe("smartpos_sem_assinatura");
  });

  it("tirar a maquininha cancela a assinatura na Cakto; cancelamento pelo webhook desliga", async () => {
    ct.pos[CNPJ] = [];
    expect((await req("DELETE", "/v1/pagamentos/maquininhas/ctef_POS-1")).status).toBe(204);
    expect(canceladas).toEqual(["sub-1"]);
    expect((await req("GET", "/v1/pagamentos/smartpos")).json.cobranca).toMatchObject({ pagas: 0, em_uso: 0 });
    expect((await cakto("subscription_canceled", "ped-1", "sub-1")).status).toBe(200);
    const linha = await a.semTenant((tx) => tx.selectFrom("smartpos_assinatura").selectAll().executeTakeFirstOrThrow());
    expect(linha).toMatchObject({ status: "cancelada", assinatura: "sub-1" });
  });
});
