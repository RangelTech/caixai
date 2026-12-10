import { OFERTAS_TESTE_CARTAO } from "@caixai/core";
import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

const PRO = "c536ddb0-bd44-4acf-8d56-75303dc1a2c2";
const DIA = 86_400_000;
let agora = Date.UTC(2026, 11, 10, 15, 0);

describe("teste grátis com cartão (spec 89 §2.1)", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk = "";
  const codigos = new Map<string, string>();
  const emails: { para: string; assunto: string; linhas: string[] }[] = [];
  const req = async (m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", "x-forwarded-for": "10.1.1.1", ...(tk ? { authorization: `Bearer ${tk}` } : {}) }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const t = await r.text();
    return { status: r.status, json: t ? JSON.parse(t) : null };
  };
  const cakto = (event: string, o: { pagas: number; proxima: number; valor?: number }) =>
    app.request("/v1/webhooks/cakto", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ secret: "seg", event, data: { id: "ped-cartao", amount: o.valor ?? 0, product: { id: PRO }, offer: { name: "Gesthor Pro - Mensal 3 dias grátis" }, customer: { email: "bia.lima@gmail.com", name: "Bia Lima" }, subscription: { id: "sub-1", trial_days: 3, paid_payments_quantity: o.pagas, next_payment_date: new Date(o.proxima).toISOString() } } }),
    });
  const assinatura = () => a.semTenant((tx) => tx.selectFrom("assinatura").selectAll().where("email", "=", "bia.lima@gmail.com").execute());

  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => agora });
    app = criarApp(a, {
      permiteCadastro: true,
      cobranca: true,
      caktoSegredo: "seg",
      correio: { enviar: async (m) => void emails.push(m as never) },
      canais: { gateway: null, chave: Buffer.alloc(32, 7), urlPublica: "https://caixai.test" },
      testeGratis: { segredo: "s", aoEnviarCodigo: (e, c) => codigos.set(e, c) },
    });
    // começa sem cartão
    const base = { empresa: "Doceria da Bia", nome: "Bia Lima", email: "bia.lima@gmail.com", senha: "senha-forte-1", telefone: "(62) 99999-1234", documento: "529.982.247-25", aceite_termos: true };
    await req("POST", "/v1/teste-gratis/codigo", { email: base.email, telefone: base.telefone, documento: base.documento });
    const r = await req("POST", "/v1/teste-gratis", { ...base, codigo: codigos.get(base.email) });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    tk = r.json.token;
  });
  afterAll(async () => {
    OFERTAS_TESTE_CARTAO.pro = "6cthk3k";
    await a.fechar();
  });

  it("sem a oferta criada na Cakto, o botão avisa que não está disponível", async () => {
    OFERTAS_TESTE_CARTAO.pro = null;
    expect((await req("GET", "/v1/assinatura/teste-cartao?plano=pro")).json.erro).toBe("teste_cartao_indisponivel");
  });

  it("link do checkout com teste: e-mail e nome preenchidos, valor e data da cobrança", async () => {
    OFERTAS_TESTE_CARTAO.pro = "oferta3dias";
    const r = (await req("GET", "/v1/assinatura/teste-cartao?plano=pro")).json;
    expect(r.link).toBe("https://pay.cakto.com.br/oferta3dias?email=bia.lima%40gmail.com&name=Bia+Lima");
    expect(r).toMatchObject({ plano: "Pro", valor: 34990, cobra_em: agora + 3 * DIA });
  });

  it("sem cartão a conta fica travada; com o cartão confirmado na Cakto começa o teste", async () => {
    expect((await req("GET", "/v1/eu")).json.assinatura).toMatchObject({ situacao: "sem_assinatura", liberado: false });
    expect((await cakto("subscription_created", { pagas: 0, proxima: agora + 3 * DIA })).status).toBe(200);
    const s = await assinatura();
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ plano: "pro", status: "teste", origem: "teste_cartao", cakto_assinatura: "sub-1" });
    // vale até a cobrança da Cakto + 12 h
    expect(s[0]!.valido_ate).toBe(agora + 3 * DIA + 12 * 3_600_000);
    const eu = (await req("GET", "/v1/eu")).json;
    expect(eu.assinatura).toMatchObject({ situacao: "teste", liberado: true });
    expect((await req("GET", "/v1/assinatura/teste-cartao?plano=pro")).json.erro).toBe("ja_tem_cartao");
  });

  it("aviso por e-mail 24 h antes da cobrança, uma vez só", async () => {
    expect(await app.avisarCobrancaTeste()).toBe(0); // ainda longe
    agora += 2 * DIA + 1; // véspera da cobrança
    expect(await app.avisarCobrancaTeste()).toBe(1);
    const m = emails.at(-1)!;
    expect(m.para).toBe("bia.lima@gmail.com");
    expect(m.assunto).toContain("cobrado");
    expect(m.linhas.join(" ")).toContain("R$ 349,90");
    expect(m.linhas.join(" ")).toContain("Empresa > Assinatura");
    expect(await app.avisarCobrancaTeste()).toBe(0);
  });

  it("4º dia: a Cakto cobra e a assinatura fica ativa, sem parar", async () => {
    agora += DIA;
    await cakto("purchase_approved", { pagas: 1, proxima: agora + 30 * DIA, valor: 349.9 });
    const s = await assinatura();
    expect(s[0]).toMatchObject({ plano: "pro", status: "ativa" });
    expect((await req("GET", "/v1/eu")).json.assinatura).toMatchObject({ situacao: "ativa" });
  });
});

describe("cancelar durante o teste com cartão", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk = "";
  const codigos = new Map<string, string>();
  const emails: unknown[] = [];
  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => agora });
    app = criarApp(a, { permiteCadastro: true, cobranca: true, caktoSegredo: "seg", correio: { enviar: async (m) => void emails.push(m) }, testeGratis: { segredo: "s", aoEnviarCodigo: (e, c) => codigos.set(e, c) } });
    const base = { empresa: "Pet do Leo", nome: "Leo", email: "leo.pet@gmail.com", senha: "senha-forte-1", telefone: "(62) 98888-1234", documento: "11.222.333/0001-81", aceite_termos: true };
    const r1 = await app.request("/v1/teste-gratis/codigo", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": "10.2.2.2" }, body: JSON.stringify({ email: base.email, telefone: base.telefone, documento: base.documento }) });
    expect(r1.status).toBe(200);
    const r = await (await app.request("/v1/teste-gratis", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": "10.2.2.2" }, body: JSON.stringify({ ...base, codigo: codigos.get(base.email) }) })).json();
    tk = r.token;
  });
  afterAll(async () => a.fechar());
  const cakto = (event: string, pagas: number) =>
    app.request("/v1/webhooks/cakto", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ secret: "seg", event, data: { id: "ped-leo", amount: 0, product: { id: "80a4af66-d213-41e9-89c8-abe58fa59fb1" }, offer: { name: "Essencial 3 dias" }, customer: { email: "leo.pet@gmail.com", name: "Leo" }, subscription: { id: "sub-leo", trial_days: 3, paid_payments_quantity: pagas, next_payment_date: new Date(agora + 3 * DIA).toISOString() } } }) });

  it("cancelou antes do 4º dia: nada é cobrado, usa até o fim do teste e não recebe o aviso", async () => {
    await cakto("subscription_created", 0);
    await cakto("subscription_canceled", 0);
    const s = await a.semTenant((tx) => tx.selectFrom("assinatura").selectAll().where("email", "=", "leo.pet@gmail.com").executeTakeFirstOrThrow());
    expect(s).toMatchObject({ status: "teste", origem: "teste_cancelado" });
    const eu = await (await app.request("/v1/eu", { headers: { authorization: `Bearer ${tk}` } })).json();
    expect(eu.assinatura).toMatchObject({ situacao: "teste", liberado: true });
    agora += 2 * DIA + 1;
    expect(await app.avisarCobrancaTeste()).toBe(0);
    agora += 2 * DIA; // passou o fim do teste
    const depois = await (await app.request("/v1/eu", { headers: { authorization: `Bearer ${tk}` } })).json();
    expect(depois.assinatura.liberado).toBe(false);
  });
});
