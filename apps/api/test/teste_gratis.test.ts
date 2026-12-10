import { PGlite } from "@electric-sql/pglite";
import { gerarDdl, criarArmazem, kyselyPglite, type Armazem } from "@caixai/db";
import { TERMOS_VERSAO } from "@caixai/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

let agora = 1_796_000_000_000;
let nuvem: Armazem;
let app: AppCaixai;
const codigos = new Map<string, string>();

const req = async (metodo: string, caminho: string, corpo?: unknown, token?: string, ip = "10.0.0.1") => {
  const r = await app.request(caminho, {
    method: metodo,
    headers: { "content-type": "application/json", "x-forwarded-for": ip, ...(token ? { authorization: `Bearer ${token}` } : {}) },
    ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}),
  });
  const t = await r.text();
  return { status: r.status, json: t ? JSON.parse(t) : null };
};

// CNPJ válido de teste (dígitos conferem) e CPF válido
const CNPJ = "11.222.333/0001-81";
const CPF = "529.982.247-25";
const base = { empresa: "Pizzaria Teste", nome: "Ana", email: "ana.souza@gmail.com", senha: "senha-forte-1", telefone: "(62) 99999-0001", documento: CNPJ, aceite_termos: true };

beforeAll(async () => {
  const pgl = new PGlite();
  for (const s of gerarDdl("postgres")) await pgl.exec(s);
  nuvem = criarArmazem("postgres", kyselyPglite(pgl), { no: "nuvem", agora: () => agora });
  app = criarApp(nuvem, { permiteCadastro: true, cobranca: true, caktoSegredo: "seg", testeGratis: { segredo: "segredo-de-teste", aoEnviarCodigo: (email, codigo) => codigos.set(email, codigo) } });
});
afterAll(async () => {
  await nuvem.fechar();
});

describe("teste grátis de 3 dias sem cartão (spec 89 §2)", () => {
  let token = "";

  it("pede o código e recebe por e-mail (mascarado na resposta)", async () => {
    const r = await req("POST", "/v1/teste-gratis/codigo", { email: base.email, telefone: base.telefone, documento: base.documento });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json.destino).toBe("an***@gmail.com");
    expect(codigos.get(base.email)).toMatch(/^\d{6}$/);
  });

  it("código errado é recusado; sem aceite dos termos também", async () => {
    expect((await req("POST", "/v1/teste-gratis", { ...base, codigo: "000000" === codigos.get(base.email) ? "111111" : "000000" })).json.erro).toBe("codigo_errado");
    expect((await req("POST", "/v1/teste-gratis", { ...base, aceite_termos: false, codigo: codigos.get(base.email) })).json.erro).toBe("aceite_termos");
  });

  it("código certo cria a empresa TRAVADA: o teste só começa com o cartão (decisão do Lucas, 09/12)", async () => {
    const r = await req("POST", "/v1/teste-gratis", { ...base, codigo: codigos.get(base.email) });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    token = r.json.token;
    expect(r.json.precisa_cartao).toBe(true);
    const eu = await req("GET", "/v1/eu", undefined, token);
    expect(eu.json.assinatura).toMatchObject({ situacao: "sem_assinatura", liberado: false });
    expect((await req("GET", "/v1/produtos", undefined, token)).status).toBe(403);
    // o onboarding segue funcionando com a conta travada
    expect((await req("PUT", "/v1/onboarding", { ramo: "food", perfil: "empresa", respostas: {} }, token)).status).toBe(200);
    const ass = await nuvem.semTenant((tx) => tx.selectFrom("assinatura").select("id").where("email", "=", base.email).execute());
    expect(ass).toHaveLength(0);
    const t = await nuvem.semTenant((tx) => tx.selectFrom("tenant").select("plano").where("id", "=", r.json.tenantId).executeTakeFirst());
    expect(t?.plano).toBe("essencial");
  });

  it("termos novos: quem aceitou uma versão anterior vê o aviso até aceitar a atual (spec 89 §7)", async () => {
    expect((await req("GET", "/v1/eu", undefined, token)).json.termos_pendente).toBeNull();
    const eu0 = await req("GET", "/v1/eu", undefined, token);
    await nuvem.emTenant(eu0.json.empresa.id, (tx) => tx.updateTable("termos_aceite").set({ versao: "2026-01-01" }).where("tenant_id", "=", eu0.json.empresa.id).execute());
    const eu = await req("GET", "/v1/eu", undefined, token);
    expect(eu.json.termos_pendente).toBe(TERMOS_VERSAO);
    const ok = await req("POST", "/v1/termos/aceite", {}, token, "10.0.0.7");
    expect(ok.status).toBe(200);
    expect((await req("GET", "/v1/eu", undefined, token)).json.termos_pendente).toBeNull();
    const linhas = await nuvem.emTenant(eu0.json.empresa.id, (tx) => tx.selectFrom("termos_aceite").select(["documento", "versao", "ip"]).where("tenant_id", "=", eu0.json.empresa.id).where("versao", "=", TERMOS_VERSAO).execute());
    expect(linhas.map((x) => x.documento).sort()).toEqual(["politica_de_privacidade", "termos_de_uso"]);
    expect(linhas[0]!.ip).toBe("10.0.0.7");
    await req("POST", "/v1/termos/aceite", {}, token); // de novo: não duplica
    expect((await nuvem.emTenant(eu0.json.empresa.id, (tx) => tx.selectFrom("termos_aceite").select("id").where("tenant_id", "=", eu0.json.empresa.id).where("versao", "=", TERMOS_VERSAO).execute())).length).toBe(2);
  });

  it("o mesmo código não serve duas vezes", async () => {
    const r = await req("POST", "/v1/teste-gratis", { ...base, email: "outra@empresa.com", codigo: codigos.get(base.email) });
    expect(r.json.erro).toBe("codigo_vencido");
  });

  it("travas: mesmo CNPJ, mesmo e-mail com +tag e pontos, mesmo WhatsApp: nenhum segundo teste", async () => {
    const cnpj = await req("POST", "/v1/teste-gratis/codigo", { email: "novo@empresa.com", telefone: "62999990002", documento: CNPJ });
    expect(cnpj.json.erro).toBe("teste_ja_usado");
    const email = await req("POST", "/v1/teste-gratis/codigo", { email: "Ana.Souza+2@gmail.com", telefone: "62999990003", documento: CPF });
    expect(email.json.erro).toBe("teste_ja_usado");
    const fone = await req("POST", "/v1/teste-gratis/codigo", { email: "outro@empresa.com", telefone: "+55 62 99999-0001", documento: CPF });
    expect(fone.json.erro).toBe("teste_ja_usado");
  });

  it("e-mail descartável é recusado", async () => {
    expect((await req("POST", "/v1/teste-gratis/codigo", { email: "x@mailinator.com", telefone: "62999990009", documento: CPF })).json.erro).toBe("email_descartavel");
  });

  it("muitos pedidos da mesma conexão no dia são barrados", async () => {
    let ultimo = 0;
    for (let i = 0; i < 7; i++) ultimo = (await req("POST", "/v1/teste-gratis/codigo", { email: `p${i}@mailinator.com`, telefone: "62999990010", documento: CPF }, undefined, "10.9.9.9")).status;
    expect(ultimo).toBe(429);
  });

  it("o cartão confirmado na Cakto começa o teste de 3 dias", async () => {
    const r = await app.request("/v1/webhooks/cakto", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ secret: "seg", event: "subscription_created", data: { id: "p1", amount: 0, product: { id: "80a4af66-d213-41e9-89c8-abe58fa59fb1" }, offer: { name: "Essencial 3 dias" }, customer: { email: base.email, name: "Ana" }, subscription: { id: "s1", trial_days: 3, paid_payments_quantity: 0, next_payment_date: new Date(agora + 3 * 86_400_000).toISOString() } } }) });
    expect((await r.json()).aplicados).toBe(1);
    const eu = await req("GET", "/v1/eu", undefined, token);
    expect(eu.json.assinatura).toMatchObject({ situacao: "teste", liberado: true, origem: "teste_cartao" });
  });

  it("o Sócio funciona no teste até 30 pedidos no dia; o 31º descansa até amanhã", async () => {
    for (let i = 0; i < 30; i++) {
      const r = await req("POST", "/v1/ia/perguntar", { mensagem: "quanto vendi hoje?" }, token);
      expect(r.json.erro, `pedido ${i + 1}`).toBe("ia_desligada"); // passou da assinatura; sem modelo no teste
    }
    const r = await req("POST", "/v1/ia/perguntar", { mensagem: "quanto vendi hoje?" }, token);
    expect(r.status).toBe(429);
    expect(r.json.mensagem).toContain("Sócio descansa até amanhã");
    agora += 86_400_000; // dia seguinte
    expect((await req("POST", "/v1/ia/perguntar", { mensagem: "e hoje?" }, token)).json.erro).toBe("ia_desligada");
  });

  it("depois de 3 dias o teste acaba e o sistema trava para assinar", async () => {
    agora += 3 * 86_400_000;
    const eu = await req("GET", "/v1/eu", undefined, token);
    expect(eu.json.assinatura?.situacao ?? eu.json.assinatura).toBeDefined();
    expect(eu.json.assinatura).toMatchObject({ liberado: false });
  });
});
