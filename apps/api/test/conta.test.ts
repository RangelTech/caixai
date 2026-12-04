import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

const AGORA = Date.UTC(2026, 11, 4, 15, 0);

describe("conta: exportar, cancelar assinatura, encerrar, reativar e excluir dados (spec 81 itens 25 e 26)", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  let tenant: string;
  let painel: string;
  const req = async (m: string, c: string, corpo?: unknown, auth = `Bearer ${tk}`) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: auth }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const t = await r.text();
    return { status: r.status, json: t && r.headers.get("content-type")?.includes("json") ? JSON.parse(t) : null, tipo: r.headers.get("content-type") };
  };
  const entrar = () => app.request("/v1/sessoes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "rita@m.com", senha: "senha-forte-1" }) });
  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => AGORA });
    app = criarApp(a, { permiteCadastro: true, painel: { usuario: "socio", senha: "senha-do-painel" } });
    const r = await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Mercadinho da Rita", nome: "Rita", email: "rita@m.com", senha: "senha-forte-1" }) })).json();
    tk = r.token;
    tenant = r.tenant_id ?? (await a.semTenant((tx) => tx.selectFrom("tenant").select("id").executeTakeFirstOrThrow())).id;
    await req("POST", "/v1/clientes", { nome: "João Silva", telefone: "62999990000" });
    painel = `Painel ${(await req("POST", "/v1/painel/entrar", { usuario: "socio", senha: "senha-do-painel" }, "")).json.token}`;
  });
  afterAll(async () => a.fechar());

  it("baixar os dados: planilha com as abas da empresa", async () => {
    const r = await app.request("/v1/empresa/exportar", { headers: { authorization: `Bearer ${tk}` } });
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toContain("spreadsheetml");
    const b = new Uint8Array(await r.arrayBuffer());
    expect(String.fromCharCode(b[0]!, b[1]!)).toBe("PK");
  });

  it("cancelar assinatura guarda o motivo; não encerra a conta", async () => {
    expect((await req("POST", "/v1/assinatura/cancelar", { motivo: "preco", detalhe: "achei caro" })).json).toMatchObject({ ok: true });
    const cs = (await req("GET", "/v1/painel/clientes", undefined, painel)).json;
    expect(cs[0]).toMatchObject({ ativo: true, cancelamento: { tipo: "assinatura", motivo: "preco" } });
  });

  it("encerrar: confirmação forte; inativa, derruba a sessão e o login explica", async () => {
    expect((await req("POST", "/v1/empresa/encerrar", { confirmacao: "outra", senha: "senha-forte-1", motivo: "fechei_a_empresa" })).json.erro).toBe("confirmacao");
    expect((await req("POST", "/v1/empresa/encerrar", { confirmacao: "mercadinho da rita", senha: "errada", motivo: "fechei_a_empresa" })).json.erro).toBe("senha");
    expect((await req("POST", "/v1/empresa/encerrar", { confirmacao: "Mercadinho da Rita", senha: "senha-forte-1", motivo: "fechei_a_empresa" })).status).toBe(200);
    expect((await req("GET", "/v1/eu")).status).toBe(401);
    const l = await entrar();
    expect(l.status).toBe(403);
    expect((await l.json()).erro).toBe("conta_encerrada");
    // nada foi apagado
    expect(await a.emTenant(tenant, (tx) => tx.selectFrom("cliente").select("nome").where("tenant_id", "=", tenant).executeTakeFirstOrThrow())).toMatchObject({ nome: "João Silva" });
  });

  it("painel: excluir dados exige conta encerrada e anonimiza; reativar volta o acesso", async () => {
    expect((await req("POST", `/v1/painel/empresas/${tenant}/reativar`, { motivo: "cliente voltou" }, painel)).status).toBe(200);
    expect((await entrar()).status).toBe(201);
    expect((await req("POST", `/v1/painel/empresas/${tenant}/excluir-dados`, { confirmacao: "EXCLUIR", pedido: "e-mail do titular" }, painel)).json.erro).toBe("nao_encerrada");
    tk = (await (await entrar()).json()).token;
    expect((await req("POST", "/v1/empresa/encerrar", { confirmacao: "Mercadinho da Rita", senha: "senha-forte-1", motivo: "outro" })).status).toBe(200);
    expect((await req("POST", `/v1/painel/empresas/${tenant}/excluir-dados`, { confirmacao: "EXCLUIR", pedido: "e-mail do titular 04/12" }, painel)).status).toBe(200);
    expect(await a.emTenant(tenant, (tx) => tx.selectFrom("cliente").select(["nome", "telefone"]).where("tenant_id", "=", tenant).executeTakeFirstOrThrow())).toEqual({ nome: "Cliente removido", telefone: null });
    expect((await entrar()).status).toBe(401);
  });
});
