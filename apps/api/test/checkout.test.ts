import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

describe("checkout transparente (Cakto pela API, na nossa página)", () => {
  let a: Armazem;
  let app: AppCaixai;
  const enviados: { url: string; corpo: Record<string, unknown> | null; ua: string | null }[] = [];
  const cakto: typeof fetch = async (url, init) => {
    const u = String(url);
    const corpo = typeof init?.body === "string" && init.body.startsWith("{") ? (JSON.parse(init.body) as Record<string, unknown>) : null;
    enviados.push({ url: u, corpo, ua: new Headers(init?.headers).get("user-agent") });
    if (u.endsWith("/token/")) return new Response(JSON.stringify({ access_token: "tk", expires_in: 36000 }), { status: 200 });
    if (u.endsWith("/payments/")) {
      if (corpo?.paymentMethod === "pix") return new Response(JSON.stringify({ id: "0b8f6f2e-3c9a-4d6e-9a37-2f1c5b7d8e90", status: "waiting_payment", pix: { qrCode: "00020126PIXCOPIAECOLA", expirationDate: "2026-12-01T16:00:00Z" } }), { status: 201 });
      return new Response(JSON.stringify({ id: "1c9f6f2e-3c9a-4d6e-9a37-2f1c5b7d8e91", status: "paid" }), { status: 201 });
    }
    if (u.includes("/orders/")) return new Response(JSON.stringify({ status: "paid" }), { status: 200 });
    return new Response("{}", { status: 404 });
  };
  const pagar = (corpo: unknown, plano = "pro") => app.request(`/v1/checkout/${plano}/pagar`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": "200.1.2.3" }, body: JSON.stringify(corpo) });
  const cliente = { nome: "Ana Paula Souza", email: "Ana@Loja.com", whatsapp: "(62) 99876-5432", documento: "529.982.247-25" };

  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => Date.UTC(2026, 11, 1, 15) });
    app = criarApp(a, { permiteCadastro: true, checkout: { clientId: "cid-publico", clientSecret: "segredo", fetch: cakto } });
  });
  afterAll(async () => a.fechar());

  it("mostra o plano e a chave pública do SDK (nunca o segredo)", async () => {
    const r = await (await app.request("/v1/checkout/pro")).json();
    expect(r).toMatchObject({ plano: { id: "pro", mensal: 34990 }, sdk_client_id: "cid-publico", ativo: true });
    expect(JSON.stringify(r)).not.toContain("segredo");
    expect((await app.request("/v1/checkout/inexistente")).status).toBe(404);
  });

  it("Pix: cria na Cakto com a oferta certa e devolve o copia e cola", async () => {
    const r = await pagar({ periodo: "anual", metodo: "pix", cliente, fingerprint: "fp-12345678" });
    expect(r.status).toBe(200);
    const j = await r.json();
    expect(j).toMatchObject({ pago: false, pix: { copia_e_cola: "00020126PIXCOPIAECOLA" } });
    const p = enviados.find((e) => e.url.endsWith("/payments/"))!;
    expect(p.ua).toBe("curl/8.5.0");
    expect(p.corpo).toMatchObject({ paymentMethod: "pix", items: [{ offerId: "hatkgov", quantity: 1 }], customer: { email: "ana@loja.com", phone: "5562998765432", docType: "cpf", docNumber: "52998224725", ip: "200.1.2.3" } });
    expect((await (await app.request(`/v1/checkout/status/${j.id}`)).json()).pago).toBe(true);
  });

  it("cartão: só com o token do SDK e o antifraude; CNPJ vira docType cnpj", async () => {
    expect((await pagar({ metodo: "credit_card", cliente, fingerprint: "fp-12345678" })).status).toBe(422);
    const r = await pagar({ periodo: "mensal", metodo: "credit_card", cliente: { ...cliente, documento: "11.222.333/0001-81" }, fingerprint: "fp-12345678", card_token: "tok_cartao", antifraude: "af-1" }, "essencial");
    expect(await r.json()).toMatchObject({ pago: true });
    const p = enviados.filter((e) => e.url.endsWith("/payments/")).at(-1)!;
    expect(p.corpo).toMatchObject({ items: [{ offerId: "copquj9" }], card: { token: "tok_cartao" }, customer: { docType: "cnpj" }, installments: 1 });
  });

  it("sem período escolhido vale o anual; com servidor exclusivo usa a oferta do plano com servidor (mensal ou anual)", async () => {
    const oferta = () => (enviados.filter((e) => e.url.endsWith("/payments/")).at(-1)!.corpo as { items: { offerId: string }[] }).items[0]!.offerId;
    await pagar({ metodo: "pix", cliente, fingerprint: "fp-12345678" }, "essencial");
    expect(oferta()).toBe("is27evt");
    expect((await pagar({ metodo: "pix", servidor: true, cliente, fingerprint: "fp-12345678" }, "essencial")).status).toBe(422); // sem o nome da loja
    await pagar({ metodo: "pix", servidor: true, loja: "Mercado Bom Preço", cliente, fingerprint: "fp-12345678" }, "essencial");
    expect(oferta()).toBe("h9bhunf");
    await pagar({ periodo: "mensal", metodo: "pix", servidor: true, loja: "Mercado Bom Preço", cliente, fingerprint: "fp-12345678" }, "pro");
    expect(oferta()).toBe("8mwmcum");
    const info = await (await app.request("/v1/checkout/pro")).json();
    expect(info.plano).toMatchObject({ exclusivo: 59990, exclusivo_anual: 599900, servidor: 25000 });
  });

  it("dados errados voltam em português e sem chamar a Cakto", async () => {
    const antes = enviados.length;
    const r = await pagar({ metodo: "pix", cliente: { ...cliente, documento: "111.111.111-11" }, fingerprint: "fp-12345678" });
    expect(r.status).toBe(422);
    expect(enviados.length).toBe(antes);
  });
});
