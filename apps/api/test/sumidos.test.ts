import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { uuidv7 } from "@caixai/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

/** Spec 94 §5.4: alunos que sumiram (plano ativo, sem passar na catraca há N dias) e o "chamar de volta". */
describe("academia: alunos que sumiram", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk = "";
  let tenant = "";
  let loja = "";
  let agora = Date.parse("2026-12-10T10:00:00-03:00");
  const req = async (m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const t = await r.text();
    return { status: r.status, json: t ? JSON.parse(t) : null };
  };
  const passou = async (cliente: string, diasAtras: number) =>
    a.emTenant(tenant, (tx) => tx.insertInto("acesso_passagem").values({ id: uuidv7(), tenant_id: tenant, loja_id: loja, catraca_id: null, cliente_id: cliente, identificador: "x", momento: agora - diasAtras * 864e5, liberado: 1, ...a.controle() }).execute());
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => agora });
    app = criarApp(a, { permiteCadastro: true });
    const r = await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Academia", nome: "Rita", email: "rita@ac.com", senha: "senha-forte-1" }) })).json();
    tk = r.token;
    tenant = r.tenantId;
    loja = r.lojaId;
    agora -= 60 * 864e5; // planos criados há 60 dias
    for (const n of ["Assídua Silva", "Sumida Souza", "Nunca Veio"]) {
      ids[n] = (await req("POST", "/v1/clientes", { nome: n, telefone: "(62) 98561-3482" })).json.id;
      expect((await req("POST", "/v1/recorrencias", { cliente_id: ids[n], descricao: "Plano", valor: 9900, dia_vencimento: 5, inicio: "2026-10-01" })).status).toBe(201);
    }
    agora += 60 * 864e5;
    await passou(ids["Assídua Silva"]!, 1);
    await passou(ids["Sumida Souza"]!, 20);
  });
  afterAll(async () => a.fechar());

  it("lista quem tem plano ativo e não passa na catraca há 10 dias (e quem nunca veio)", async () => {
    const r = await req("GET", "/v1/academia/sumidos?dias=10");
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const nomes = r.json.alunos.map((x: { nome: string }) => x.nome);
    expect(nomes).toEqual(["Nunca Veio", "Sumida Souza"]);
    expect(r.json.alunos.find((x: { nome: string }) => x.nome === "Sumida Souza")).toMatchObject({ dias: 20, nunca_veio: false });
  });
  it("com 30 dias, só quem nunca veio", async () => {
    expect((await req("GET", "/v1/academia/sumidos?dias=30")).json.alunos.map((x: { nome: string }) => x.nome)).toEqual(["Nunca Veio"]);
  });
  it("chamar de volta sem WhatsApp conectado devolve o link com a mensagem personalizada", async () => {
    const r = await req("POST", "/v1/academia/sumidos/chamar", { dias: 10, clientes: [ids["Sumida Souza"], ids["Assídua Silva"]], mensagem: "Oi, {nome}! Sentimos sua falta." });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json.whatsapp_conectado).toBe(false);
    expect(r.json.resultado).toHaveLength(1); // a assídua não está na lista de sumidos
    expect(r.json.resultado[0].link).toContain("https://wa.me/5562985613482?text=");
    expect(decodeURIComponent(r.json.resultado[0].link)).toContain("Oi, Sumida! Sentimos sua falta.");
  });
});
