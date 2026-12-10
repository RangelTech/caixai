import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

const ESSENCIAL = "80a4af66-d213-41e9-89c8-abe58fa59fb1";
const NEGOCIO = "c536ddb0-bd44-4acf-8d56-75303dc1a2c2";
const EMPRESA = "d834a0e7-6fe9-4956-97c6-1202739a07e7";
const DIA = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();
/** CPF válido a partir de 9 dígitos. */
function cpf(base: string) {
  const n = base.split("").map(Number);
  const dv = (arr: number[]) => {
    const s = arr.reduce((t, x, i) => t + x * (arr.length + 1 - i), 0) % 11;
    return s < 2 ? 0 : 11 - s;
  };
  const d1 = dv(n);
  const d2 = dv([...n, d1]);
  return [...n, d1, d2].join("");
}
let seq = 100000000;
const novoCpf = () => cpf(String(seq++));

const emails: { para: string; botao?: { url: string } | null; assunto: string }[] = [];
describe("assinatura pela Cakto (sem teste grátis sem cartão)", () => {
  let a: Armazem;
  let app: AppCaixai;
  let agora = Date.UTC(2026, 10, 28, 12, 0);
  const ia = {
    async *responder() {
      yield "oi";
    },
  };
  /** Evento da Cakto. pagas = cobranças já feitas na assinatura; proxima = data da próxima cobrança. */
  const aviso = (event: string, email: string, o: { produto?: string; oferta?: string; pagas?: number; proxima?: number; secret?: string; valor?: number; doc?: string } = {}) =>
    app.request("/v1/webhooks/cakto", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        secret: o.secret ?? "seg",
        event,
        data: {
          id: "ped",
          amount: o.valor ?? 129,
          product: { id: o.produto ?? ESSENCIAL },
          offer: { name: o.oferta ?? "Caixaí Essencial - Mensal 7 dias grátis" },
          customer: { email, name: "Cliente", ...(o.doc ? { docNumber: o.doc } : {}) },
          ...(o.pagas !== undefined ? { subscription: { trial_days: 7, paid_payments_quantity: o.pagas, next_payment_date: iso(o.proxima ?? agora + 7 * DIA) } } : {}),
        },
      }),
    });
  const cadastrar = (empresa: string, email: string, documento: string = novoCpf()) => app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa, nome: "Dono", email, senha: "senha-forte-1", documento, aceite_termos: true }) });
  const entrar = async (email: string) => {
    const r = await app.request("/v1/sessoes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, senha: "senha-forte-1" }) });
    return { status: r.status, json: (await r.json()) as any };
  };
  const com = (tk: string) => ({ "content-type": "application/json", authorization: `Bearer ${tk}` });

  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => agora });
    app = criarApp(a, {
      permiteCadastro: true,
      caktoSegredo: "seg",
      cobranca: true,
      correio: { enviar: async (m) => void emails.push(m) },
      canais: { gateway: null, chave: Buffer.alloc(32, 7), urlPublica: "https://caixai.test" },
      ia,
      fiscal: { chave: Buffer.alloc(32, 1) },
      // Receita falsa: 11222333000181 ativa, 11444777000161 baixada, o resto não existe
      consultarCnpj: async (c) => (c === "11222333000181" ? { situacao: "ATIVA", razao: "Ativa Ltda" } : c === "11444777000161" ? { situacao: "BAIXADA", razao: "Baixada" } : "nao_encontrado"),
    });
  });
  afterAll(async () => a.fechar());

  it("segredo errado é recusado; produto de outro é ignorado", async () => {
    expect((await aviso("purchase_approved", "x@y.com", { secret: "errado" })).status).toBe(401);
    expect((await (await aviso("purchase_approved", "z@z.com", { produto: "outro" })).json()).aplicados).toBe(0);
  });

  it("sem assinatura não entra: a tela recebe o motivo e o checkout mensal (sem teste grátis)", async () => {
    const r = await cadastrar("Sem Plano", "sem@p.com");
    expect(r.status).toBe(201);
    const tk = (await r.json()).token;
    // o próprio cadastro só vê quem é e o checkout
    const eu = await (await app.request("/v1/eu", { headers: com(tk) })).json();
    expect(eu.assinatura).toMatchObject({ situacao: "sem_assinatura", liberado: false });
    const p = await app.request("/v1/produtos", { headers: com(tk) });
    expect(p.status).toBe(403);
    const e = await entrar("sem@p.com");
    expect(e.status).toBe(403);
    expect(e.json.erro).toBe("assinatura_necessaria");
    expect(e.json.detalhe.checkout.essencial).toBe("https://pay.cakto.com.br/copquj9");
  });

  it("teste com cartão: tudo menos nota real (o Sócio com cota); sem a cobrança, nem entra", async () => {
    await cadastrar("Loja Teste", "teste@l.com");
    await aviso("subscription_created", "teste@l.com", { pagas: 0, proxima: agora + 7 * DIA, valor: 0 });
    const e = await entrar("teste@l.com");
    expect(e.status).toBe(201);
    const h = com(e.json.token);
    expect((await (await app.request("/v1/eu", { headers: h })).json()).assinatura).toMatchObject({ situacao: "teste", liberado: true, completo: false });
    expect((await app.request("/v1/produtos", { method: "POST", headers: h, body: JSON.stringify({ descricao: "Bala", preco: 50 }) })).status).toBe(201);
    const ia1 = await app.request("/v1/ia/perguntar", { method: "POST", headers: h, body: JSON.stringify({ mensagem: "oi" }) });
    // teste com cartão (spec 89 §2.1): o Sócio funciona com a cota do teste (nota fiscal real continua só com a assinatura)
    expect((await ia1.json()).erro).not.toBe("assinatura_em_teste");
    const nota = await app.request("/v1/vendas/00000000-0000-7000-8000-000000000000/nfce", { method: "POST", headers: h });
    expect((await nota.json()).erro).toBe("assinatura_em_teste");
    // a Cakto não conseguiu cobrar: no 7º dia (+12 h) trava
    agora += 7 * DIA + 13 * 3_600_000;
    const bloqueado = await entrar("teste@l.com");
    expect(bloqueado.status).toBe(403);
    expect(bloqueado.json.mensagem).toContain("teste terminou e não conseguimos cobrar");
    // volta sem teste (oferta de renovação)
    expect(bloqueado.json.detalhe.checkout.essencial).toBe("https://pay.cakto.com.br/copquj9");
    // um novo "começo de teste" no mesmo e-mail não dá outro teste
    await aviso("subscription_created", "teste@l.com", { pagas: 0, proxima: agora + 7 * DIA, valor: 0 });
    expect((await entrar("teste@l.com")).status).toBe(403);
    // pagou: libera tudo, inclusive IA
    await aviso("purchase_approved", "teste@l.com", { pagas: 1, proxima: agora + 30 * DIA, oferta: "Caixaí Essencial - Mensal" });
    const ok = await entrar("teste@l.com");
    expect(ok.status).toBe(201);
    expect((await app.request("/v1/ia/perguntar", { method: "POST", headers: com(ok.json.token), body: JSON.stringify({ mensagem: "oi" }) })).status).toBe(200);
  });

  it("teste com cobrança no 7º dia vira assinatura; renovação recusada trava depois da folga", async () => {
    await cadastrar("Loja Boa", "boa@l.com");
    await aviso("subscription_created", "boa@l.com", { pagas: 0, proxima: agora + 7 * DIA, valor: 0 });
    agora += 7 * DIA;
    await aviso("subscription_renewed", "boa@l.com", { pagas: 1, proxima: agora + 30 * DIA });
    const e = await entrar("boa@l.com");
    expect(e.status).toBe(201);
    expect((await (await app.request("/v1/eu", { headers: com(e.json.token) })).json()).assinatura).toMatchObject({ situacao: "ativa", completo: true });
    // cartão recusado na renovação: vale até a data da cobrança + 5 dias, depois trava
    agora += 30 * DIA;
    await aviso("subscription_renewal_refused", "boa@l.com", { pagas: 1, proxima: agora });
    const rec = await entrar("boa@l.com");
    expect(rec.status).toBe(201);
    // na folga: segue funcionando, com a faixa "Pagamento não identificado" e o link de pagar (spec 67 §27.3)
    const eu = (await (await app.request("/v1/eu", { headers: com(rec.json.token) })).json()).assinatura;
    expect(eu).toMatchObject({ situacao: "pagamento_pendente", liberado: true, completo: true });
    expect(eu.aviso.mensagem).toBe("Pagamento não identificado. Por favor, tente novamente.");
    expect(eu.aviso.pagar).toMatch(/^https:\/\/pay\.cakto\.com\.br\//);
    expect(eu.aviso.dias_para_travar).toBeGreaterThanOrEqual(4);
    agora += 6 * DIA;
    const t = await entrar("boa@l.com");
    expect(t.status).toBe(403);
    expect(t.json.mensagem).toContain("Não conseguimos debitar");
  });

  it("comprou antes de criar a empresa; reembolso trava; plano anual e limite do Essencial", async () => {
    await aviso("purchase_approved", "ana@loja.com", { produto: NEGOCIO, oferta: "Caixaí Negócio - Anual", pagas: 1, proxima: agora + 365 * DIA });
    await cadastrar("Loja da Ana", "ana@loja.com");
    const e = await entrar("ana@loja.com");
    expect(e.status).toBe(201);
    const ass = await a.semTenant((tx) => tx.selectFrom("assinatura").selectAll().where("email", "=", "ana@loja.com").executeTakeFirstOrThrow());
    expect(ass).toMatchObject({ plano: "pro", periodo: "anual", status: "ativa" }); // o produto "Negócio" virou Pro (spec 72 §2.4)
    await aviso("refund", "ana@loja.com", { produto: NEGOCIO });
    expect((await entrar("ana@loja.com")).json.mensagem).toContain("cancelada");

    // Essencial: 1 loja e 1 caixa; Empresa: sem limite
    await cadastrar("Mei da Cris", "cris@mei.com");
    await aviso("purchase_approved", "cris@mei.com", { pagas: 1, proxima: agora + 30 * DIA });
    const h = com((await entrar("cris@mei.com")).json.token);
    const loja = (await (await app.request("/v1/eu", { headers: h })).json()).lojas[0];
    const terminal = (nome: string) => app.request("/v1/terminais", { method: "POST", headers: h, body: JSON.stringify({ nome, loja_id: loja, chave_publica: "x".repeat(44) }) });
    expect((await terminal("Caixa 1")).status).toBe(201);
    expect((await terminal("Caixa 2")).status).toBe(403);
    expect((await app.request("/v1/lojas", { method: "POST", headers: h, body: JSON.stringify({ nome: "Filial" }) })).status).toBe(403);
    await aviso("purchase_approved", "cris@mei.com", { produto: EMPRESA, oferta: "Caixaí Empresa - Mensal", pagas: 1, proxima: agora + 30 * DIA });
    expect((await terminal("Caixa 2")).status).toBe(201);
    expect((await app.request("/v1/lojas", { method: "POST", headers: h, body: JSON.stringify({ nome: "Filial" }) })).status).toBe(201);
  });

  it("CPF/CNPJ é a identidade: obrigatório, válido, existente na Receita e um por empresa", async () => {
    const sem = await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Xis", nome: "Xis", email: "x1@x.com", senha: "senha-forte-1" }) });
    expect((await sem.json()).erro).toBe("documento_obrigatorio");
    expect((await (await cadastrar("Ypsilon", "y@y.com", "123.456.789-00")).json()).erro).toBe("documento_invalido");
    expect((await (await cadastrar("Zeta", "z@z.com", "11.444.777/0001-61")).json()).erro).toBe("cnpj_inativo");
    expect((await (await cadastrar("Wagner", "w@w.com", "04.252.011/0001-10")).json()).erro).toBe("cnpj_inexistente");
    expect((await cadastrar("Ativa", "ativa@a.com", "11.222.333/0001-81")).status).toBe(201);
    const dup = await cadastrar("Ativa de novo", "outro@a.com", "11222333000181");
    expect(dup.status).toBe(409);
    expect((await dup.json()).erro).toBe("documento_em_uso");
  });

  it("teste de 7 dias uma vez por CPF/CNPJ de quem paga, mesmo com outro e-mail", async () => {
    const doc = novoCpf();
    await cadastrar("Primeira", "p1@x.com");
    await aviso("subscription_created", "p1@x.com", { pagas: 0, valor: 0, doc });
    expect((await entrar("p1@x.com")).status).toBe(201);
    // mesmo pagador, outro e-mail e outra conta: sem teste
    await cadastrar("Segunda", "p2@x.com");
    await aviso("subscription_created", "p2@x.com", { pagas: 0, valor: 0, doc });
    expect((await entrar("p2@x.com")).status).toBe(403);
  });

  it("primeiro paga, depois cadastra: e-mail com o link pessoal; termos obrigatórios; o link fixa o e-mail (spec 67 §27.6)", async () => {
    emails.length = 0;
    await aviso("subscription_created", "novo@loja.com", { pagas: 0, valor: 0, proxima: agora + 7 * DIA, doc: novoCpf() });
    await new Promise((r) => setTimeout(r, 30));
    const m = emails.find((x) => x.para === "novo@loja.com");
    expect(m?.assunto).toMatch(/crie o seu acesso/);
    const c = new URL(m!.botao!.url.replace("/#/", "/")).searchParams.get("c")!;
    const cv = await (await app.request(`/v1/convite?c=${encodeURIComponent(c)}`)).json();
    expect(cv).toMatchObject({ email: "novo@loja.com", ja_tem_conta: false });
    expect((await app.request("/v1/convite?c=lixo.xx")).status).toBe(404);
    const corpo = { empresa: "Loja Nova", nome: "Dono", email: "novo@loja.com", senha: "senha-forte-1", documento: novoCpf(), convite: c };
    const post = (b: unknown) => app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
    expect((await (await post(corpo)).json()).erro).toBe("aceite_termos");
    expect((await (await post({ ...corpo, aceite_termos: true, email: "outro@loja.com" })).json()).erro).toBe("convite_outro_email");
    const ok = await post({ ...corpo, aceite_termos: true });
    expect(ok.status).toBe(201);
    const t = (await ok.json()).tenantId;
    const aceites = await a.emTenant(t, (tx) => tx.selectFrom("termos_aceite").select(["documento", "versao"]).where("tenant_id", "=", t).execute());
    expect(aceites.map((x) => x.documento).sort()).toEqual(["politica_de_privacidade", "termos_de_uso"]);
    // quem já tem conta não recebe outro convite
    emails.length = 0;
    await aviso("subscription_renewed", "novo@loja.com", { pagas: 1, proxima: agora + 30 * DIA });
    expect(emails.filter((x) => x.para === "novo@loja.com" && /crie o seu acesso/.test(x.assunto))).toHaveLength(0);
  });
});
