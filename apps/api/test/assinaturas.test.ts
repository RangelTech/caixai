import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

const NEGOCIO = "c536ddb0-bd44-4acf-8d56-75303dc1a2c2";

describe("assinatura pela Cakto", () => {
  let a: Armazem;
  let app: AppCaixai;
  const aviso = (event: string, email: string, produto = NEGOCIO, secret = "seg-cakto", oferta = "Caixaí Negócio - Mensal") =>
    app.request("/v1/webhooks/cakto", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ secret, event, data: { id: "ped-1", product: { id: produto }, offer: { name: oferta }, customer: { email, name: "Ana" } } }) });
  const plano = async (email: string, senha = "senha-forte-1") => {
    const tk = (await (await app.request("/v1/sessoes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, senha }) })).json()).token;
    return (await (await app.request("/v1/eu", { headers: { authorization: `Bearer ${tk}` } })).json()).empresa.plano as string;
  };
  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem" });
    app = criarApp(a, { permiteCadastro: true, caktoSegredo: "seg-cakto" });
  });
  afterAll(async () => a.fechar());

  it("segredo errado é recusado", async () => {
    expect((await aviso("purchase_approved", "x@y.com", NEGOCIO, "errado")).status).toBe(401);
  });

  it("comprou antes de criar a empresa: o plano vale quando a empresa é criada com o mesmo e-mail", async () => {
    expect((await (await aviso("purchase_approved", "Ana@Loja.com")).json()).aplicados).toBe(1);
    await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Loja da Ana", nome: "Ana", email: "ana@loja.com", senha: "senha-forte-1" }) });
    expect(await plano("ana@loja.com")).toBe("negocio");
  });

  it("empresa já existe: compra ativa na hora; reembolso volta para teste", async () => {
    await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Bar do Beto", nome: "Beto", email: "beto@bar.com", senha: "senha-forte-1" }) });
    expect(await plano("beto@bar.com")).toBe("teste");
    await aviso("purchase_approved", "beto@bar.com", "d834a0e7-6fe9-4956-97c6-1202739a07e7", "seg-cakto", "Caixaí Empresa - Anual");
    expect(await plano("beto@bar.com")).toBe("empresa");
    const ass = await a.semTenant((tx) => tx.selectFrom("assinatura").selectAll().where("email", "=", "beto@bar.com").executeTakeFirstOrThrow());
    expect(ass).toMatchObject({ plano: "empresa", periodo: "anual", status: "ativa" });
    await aviso("refund", "beto@bar.com", "d834a0e7-6fe9-4956-97c6-1202739a07e7");
    expect(await plano("beto@bar.com")).toBe("teste");
  });

  it("produto que não é do Caixaí é ignorado", async () => {
    expect((await (await aviso("purchase_approved", "z@z.com", "outro-produto")).json()).aplicados).toBe(0);
  });

  it("limite do plano: Essencial vale 1 loja e 1 caixa; teste é livre", async () => {
    const r = await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Mei da Cris", nome: "Cris", email: "cris@mei.com", senha: "senha-forte-1" }) })).json();
    const h = { "content-type": "application/json", authorization: `Bearer ${r.token}` };
    const eu = await (await app.request("/v1/eu", { headers: h })).json();
    const loja = eu.lojas?.[0]?.id ?? r.lojaId;
    const terminal = (nome: string) => app.request("/v1/terminais", { method: "POST", headers: h, body: JSON.stringify({ nome, loja_id: loja, chave_publica: "x".repeat(44) }) });
    // em teste: pode tudo
    expect((await terminal("Caixa 1")).status).toBe(201);
    expect((await terminal("Caixa 2")).status).toBe(201);
    await aviso("purchase_approved", "cris@mei.com", "80a4af66-d213-41e9-89c8-abe58fa59fb1", "seg-cakto", "Caixaí Essencial - Mensal");
    const t3 = await terminal("Caixa 3");
    expect(t3.status).toBe(403);
    expect((await t3.json()).mensagem).toContain("Essencial vale para 1 caixa");
    const l2 = await app.request("/v1/lojas", { method: "POST", headers: h, body: JSON.stringify({ nome: "Filial" }) });
    expect(l2.status).toBe(403);
    // Negócio: 1 loja, caixas à vontade
    await aviso("purchase_approved", "cris@mei.com", NEGOCIO, "seg-cakto", "Caixaí Negócio - Mensal");
    for (const n of ["Caixa 3", "Caixa 4", "Caixa 5"]) expect((await terminal(n)).status).toBe(201);
    expect((await app.request("/v1/lojas", { method: "POST", headers: h, body: JSON.stringify({ nome: "Filial" }) })).status).toBe(403);
    // Empresa: sem limite
    await aviso("purchase_approved", "cris@mei.com", "d834a0e7-6fe9-4956-97c6-1202739a07e7", "seg-cakto", "Caixaí Empresa - Mensal");
    expect((await app.request("/v1/lojas", { method: "POST", headers: h, body: JSON.stringify({ nome: "Filial" }) })).status).toBe(201);
  });
});

describe("teste grátis de 7 dias: IA e nota param depois, o resto continua", () => {
  let agora = Date.UTC(2026, 10, 28, 12, 0);
  const DIA = 86_400_000;
  it("bloqueia IA e emissão com o teste vencido e libera com a assinatura", async () => {
    const a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => agora });
    const ia = { async *responder() { yield "oi"; } };
    const app = criarApp(a, { permiteCadastro: true, caktoSegredo: "seg", ia, fiscal: { chave: Buffer.alloc(32, 1) } });
    await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Loja Nova", nome: "Rita", email: "rita@n.com", senha: "senha-forte-1" }) });
    const h: Record<string, string> = { "content-type": "application/json" };
    const logar = async () => (h.authorization = `Bearer ${(await (await app.request("/v1/sessoes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "rita@n.com", senha: "senha-forte-1" }) })).json()).token}`);
    await logar();
    const perguntar = () => app.request("/v1/ia/perguntar", { method: "POST", headers: h, body: JSON.stringify({ mensagem: "oi" }) });
    const eu = async () => (await (await app.request("/v1/eu", { headers: h })).json()).assinatura;
    expect(await eu()).toMatchObject({ situacao: "teste", dias_restantes: 7 });
    expect((await perguntar()).status).toBe(200);
    agora += 8 * DIA;
    await logar();
    expect(await eu()).toMatchObject({ situacao: "vencida", plano: "teste" });
    const r = await perguntar();
    expect(r.status).toBe(403);
    expect((await r.json()).mensagem).toContain("teste grátis acabou");
    // emissão de nota também (antes mesmo de olhar a venda)
    const n = await app.request(`/v1/vendas/${"0".repeat(8)}-0000-7000-8000-000000000000/nfce`, { method: "POST", headers: h });
    expect((await n.json()).erro).toBe("assinatura_necessaria");
    // o resto segue: cadastro de produto funciona
    expect((await app.request("/v1/produtos", { method: "POST", headers: h, body: JSON.stringify({ descricao: "Bala", preco: 50 }) })).status).toBe(201);
    // assinou na Cakto: volta tudo
    await app.request("/v1/webhooks/cakto", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ secret: "seg", event: "purchase_approved", data: { id: "x", product: { id: "80a4af66-d213-41e9-89c8-abe58fa59fb1" }, offer: { name: "Essencial - Mensal" }, customer: { email: "rita@n.com" } } }) });
    expect(await eu()).toMatchObject({ situacao: "ativa", plano: "essencial" });
    expect((await perguntar()).status).toBe(200);
    // sem renovação, 31 dias + 5 de folga depois para de novo
    agora += 37 * DIA;
    await logar();
    expect((await perguntar()).status).toBe(403);
    await a.fechar();
  });
});
