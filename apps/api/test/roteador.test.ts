import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";
import { provisionarTenant } from "../src/servicos/roteador.js";

const AGORA = Date.UTC(2026, 10, 27, 12, 0);
const TOKEN = "t".repeat(40);
const CASA = { url: "http://llm-casa/v1", chave: "sk-casa-secreta", modelo: "hermes-produtos" };

/** 9Router falso em memória: segue o contrato do BFF (x-admin-token, x-tenant-id, chave restrita ao combo). */
function roteadorFalso() {
  const st = {
    tenants: new Map<string, string>(),
    nos: [] as { id: string; prefix: string; tenantId: string; baseUrl: string }[],
    conexoes: [] as { id: string; provider: string; tenantId: string; apiKey: string; name?: string; defaultModel?: string; authType?: string; isActive?: boolean; email?: string }[],
    combos: [] as { id: string; name: string; models: string[]; tenantId: string }[],
    chaves: [] as { key: string; tenantId: string; allowedCombos: string[] }[],
    perguntas: [] as { auth: string; model: string }[],
    chamadas: [] as string[],
  };
  const f: typeof fetch = async (url, init) => {
    const u = new URL(String(url));
    const metodo = init?.method ?? "GET";
    const h = new Headers(init?.headers);
    const corpo = init?.body ? JSON.parse(String(init.body)) : {};
    const json = (s: number, j: unknown) => new Response(JSON.stringify(j), { status: s, headers: { "content-type": "application/json" } });
    st.chamadas.push(`${metodo} ${u.pathname}`);
    if (u.pathname === "/v1/chat/completions") {
      const k = st.chaves.find((x) => `Bearer ${x.key}` === h.get("authorization"));
      if (!k || !k.allowedCombos.includes(corpo.model)) return json(403, { error: "chave sem acesso" });
      st.perguntas.push({ auth: h.get("authorization")!, model: corpo.model });
      return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: "Resposta pela IA da casa." } }] })}\n\ndata: [DONE]\n\n`, { status: 200, headers: { "content-type": "text/event-stream" } });
    }
    if (h.get("x-admin-token") !== TOKEN) return json(401, { error: "token" });
    const t = h.get("x-tenant-id");
    if (u.pathname === "/api/tenants" && metodo === "POST") {
      if (t !== corpo.id) return json(400, { error: "x-tenant-id header is required" });
      const existed = st.tenants.has(corpo.id);
      st.tenants.set(corpo.id, corpo.name);
      return json(existed ? 200 : 201, { tenant: { id: corpo.id }, ...(existed ? { existed: true } : {}) });
    }
    if (!t || !st.tenants.has(t)) return json(404, { error: "tenant" });
    if (u.pathname === "/api/provider-nodes") {
      if (metodo === "GET") return json(200, { nodes: st.nos.filter((n) => n.tenantId === t) });
      const node = { id: `openai-compatible-chat-${st.nos.length}`, prefix: corpo.prefix, tenantId: t, baseUrl: corpo.baseUrl };
      st.nos.push(node);
      return json(201, { node });
    }
    if (u.pathname === "/api/providers") {
      if (metodo === "GET") return json(200, { connections: st.conexoes.filter((c) => c.tenantId === t).map(({ apiKey: _k, ...c }) => c) });
      const ehNo = corpo.provider.startsWith("openai-compatible-");
      if (ehNo && !st.nos.some((n) => n.id === corpo.provider && n.tenantId === t)) return json(404, { error: "node" });
      const id = `conn-${st.conexoes.length + 1}`;
      st.conexoes.push({ id, provider: corpo.provider, tenantId: t, apiKey: corpo.apiKey, name: corpo.name, defaultModel: corpo.defaultModel });
      return json(201, { connection: { id } });
    }
    if (u.pathname === "/api/models") return json(200, { models: [{ provider: "cc", model: "claude-sonnet-4-6", routedModel: "cc/claude-sonnet-4-6" }, { provider: "gh", model: "gpt-5", routedModel: "gh/gpt-5" }] });
    if (u.pathname === "/api/oauth/claude/authorize") return json(200, { authUrl: "https://claude.ai/oauth/authorize?x=1", redirectUri: u.searchParams.get("redirect_uri"), codeVerifier: "ver", state: "st-1" });
    if (u.pathname === "/api/oauth/claude/exchange") {
      if (corpo.code !== "codigo-bom" || corpo.codeVerifier !== "ver") return json(400, { success: false, error: "codigo invalido" });
      st.conexoes.push({ id: `conn-${st.conexoes.length + 1}`, provider: "claude", tenantId: t, apiKey: "tok-oauth-secreto", authType: "oauth", email: "dono@gmail.com" });
      return json(200, { success: true });
    }
    if (u.pathname === "/api/oauth/github/device-code") return json(200, { user_code: "ABCD-1234", device_code: "dev-1", verification_uri: "https://github.com/login/device", interval: 1, expires_in: 60 });
    if (u.pathname === "/api/oauth/github/poll") {
      st.conexoes.push({ id: `conn-${st.conexoes.length + 1}`, provider: "github", tenantId: t, apiKey: "gho-secreto", authType: "oauth" });
      return json(200, { success: true });
    }
    const mProv = /^\/api\/providers\/([^/]+)$/.exec(u.pathname);
    if (mProv && metodo === "PUT") {
      const c = st.conexoes.find((x) => x.id === mProv[1] && x.tenantId === t);
      if (!c) return json(404, { error: "not found" });
      c.isActive = corpo.isActive;
      return json(200, { connection: { id: c.id } });
    }
    if (mProv && metodo === "DELETE") {
      const i = st.conexoes.findIndex((c) => c.id === mProv[1] && c.tenantId === t);
      if (i < 0) return json(404, { error: "not found" });
      st.conexoes.splice(i, 1);
      return json(200, { ok: true });
    }
    const mCombo = /^\/api\/combos\/([^/]+)$/.exec(u.pathname);
    if (mCombo && metodo === "PUT") {
      const cb = st.combos.find((c) => c.id === mCombo[1] && c.tenantId === t);
      if (!cb) return json(404, { error: "not found" });
      cb.models = corpo.models;
      return json(200, { combo: cb });
    }
    if (u.pathname === "/api/combos") {
      if (metodo === "GET") return json(200, { combos: st.combos.filter((c) => c.tenantId === t) });
      st.combos.push({ id: `combo-${st.combos.length + 1}`, name: corpo.name, models: corpo.models, tenantId: t });
      return json(201, { combo: corpo });
    }
    if (u.pathname === "/api/keys" && metodo === "POST") {
      const key = `sk-${t.slice(0, 6)}-${st.chaves.length}`;
      st.chaves.push({ key, tenantId: t, allowedCombos: corpo.allowedCombos });
      return json(201, { key, allowedCombos: corpo.allowedCombos });
    }
    if (u.pathname === `/api/tenants/${t}/usage`) return json(200, { tenantId: t, requests: st.perguntas.length, promptTokens: 120, completionTokens: 30, cost: 0.01, errors: 0 });
    return json(403, { error: "fora do escopo" });
  };
  return { st, f };
}

describe("9Router multi-tenant: provisionamento", () => {
  it("cria tenant, nó e conexão da casa, combo e chave restrita; repetir não duplica o que já existe", async () => {
    const r = roteadorFalso();
    const o = { url: "http://9router:20128", adminToken: TOKEN, casa: CASA, fetch: r.f };
    const p1 = await provisionarTenant(o, "tenant-aaaa-1111", "Mercadinho");
    expect(p1.combo).toBe("caixai");
    expect(r.st.nos).toEqual([{ id: "openai-compatible-chat-0", prefix: "casa", tenantId: "tenant-aaaa-1111", baseUrl: CASA.url }]);
    expect(r.st.conexoes).toEqual([{ id: "conn-1", provider: "openai-compatible-chat-0", tenantId: "tenant-aaaa-1111", apiKey: CASA.chave, name: "IA da casa", defaultModel: "hermes-produtos" }]);
    expect(r.st.combos).toEqual([{ id: "combo-1", name: "caixai", models: ["casa/hermes-produtos"], tenantId: "tenant-aaaa-1111" }]);
    expect(r.st.chaves[0]).toMatchObject({ tenantId: "tenant-aaaa-1111", allowedCombos: ["caixai"] });
    await provisionarTenant(o, "tenant-aaaa-1111", "Mercadinho");
    expect([r.st.nos.length, r.st.conexoes.length, r.st.combos.length]).toEqual([1, 1, 1]);
    // outro tenant fica separado
    await provisionarTenant(o, "tenant-bbbb-2222", "Padaria");
    expect(r.st.combos.filter((c) => c.tenantId === "tenant-bbbb-2222")).toHaveLength(1);
  });

  it("token de serviço errado falha com mensagem clara", async () => {
    const r = roteadorFalso();
    await expect(provisionarTenant({ url: "http://9router", adminToken: "errado".repeat(8), casa: CASA, fetch: r.f }, "tenant-aaaa-1111", "X")).rejects.toThrow(/401/);
  });
});

describe("IA da empresa pelo 9Router (Gesthor de ponta a ponta)", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  let tk2: string;
  const r = roteadorFalso();
  const cofre = Buffer.alloc(32, 7);
  const cadastrar = async (empresa: string, email: string) =>
    (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa, nome: "Ana", email, senha: "senha-forte-1" }) })).json()).token as string;
  const perguntar = async (t: string, mensagem: string) =>
    (await (await app.request("/v1/ia/perguntar", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${t}` }, body: JSON.stringify({ mensagem }) })).text())
      .split("\n")
      .filter((l) => l.startsWith("data:"))
      .map((l) => JSON.parse(l.slice(5)));

  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => AGORA });
    app = criarApp(a, { permiteCadastro: true, roteador: { url: "http://9router:20128", adminToken: TOKEN, casa: CASA, chaveCofre: cofre, fetch: r.f } });
    tk = await cadastrar("Mercadinho Bom Preço", "ana@m.com");
    tk2 = await cadastrar("Padaria Pão Quente", "ana@p.com");
  });
  afterAll(async () => a.fechar());

  it("primeira pergunta cria o tenant e responde pela IA da casa com a chave da empresa", async () => {
    const ev = await perguntar(tk, "Quanto vendi hoje?");
    expect(ev.map((e) => e.tipo)).toEqual(["inicio", "texto", "fim"]);
    expect(ev[1].t).toBe("Resposta pela IA da casa.");
    expect(r.st.tenants.size).toBe(1);
    expect(r.st.perguntas[0]!.model).toBe("caixai");
    const chave = r.st.chaves[0]!.key;
    expect(r.st.perguntas[0]!.auth).toBe(`Bearer ${chave}`);
    // a chave fica cifrada no banco
    const t = (await a.semTenant((tx) => tx.selectFrom("tenant").select("id").where("nome", "=", "Mercadinho Bom Preço").executeTakeFirstOrThrow())).id;
    const salvo = await a.emTenant(t, (tx) => tx.selectFrom("ia_roteador").select("chave_cifrada").executeTakeFirstOrThrow());
    expect(salvo.chave_cifrada.startsWith("v1:")).toBe(true);
    expect(salvo.chave_cifrada).not.toContain(chave);
  });

  it("perguntas seguintes reaproveitam a chave (sem provisionar de novo)", async () => {
    const antes = r.st.chamadas.filter((c) => c.startsWith("POST /api/")).length;
    await perguntar(tk, "E ontem?");
    expect(r.st.chamadas.filter((c) => c.startsWith("POST /api/")).length).toBe(antes);
    expect(r.st.chaves).toHaveLength(1);
  });

  it("cada empresa tem o seu tenant e a sua chave", async () => {
    await perguntar(tk2, "Que horas abre?");
    expect(r.st.tenants.size).toBe(2);
    expect(r.st.chaves).toHaveLength(2);
    expect(new Set(r.st.perguntas.map((p) => p.auth)).size).toBe(2);
  });

  it("uso do mês vem do 9Router", async () => {
    const u = await (await app.request("/v1/ia/uso", { headers: { authorization: `Bearer ${tk}` } })).json();
    expect(u).toMatchObject({ perguntas: 3, tokens: 150, fonte: "9router", desde: "2026-11-01T00:00:00.000Z" });
  });

  it("IA > Provedores: o dono liga o ChatGPT dele, que entra na frente da IA da casa; a chave nunca volta", async () => {
    const req = async (m: string, c: string, corpo?: unknown, t = tk) => {
      const res = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${t}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
      const txt = await res.text();
      return { status: res.status, json: txt ? JSON.parse(txt) : null };
    };
    const vazio = await req("GET", "/v1/ia/provedores");
    expect(vazio.status).toBe(200);
    expect(vazio.json.provedores).toEqual([]);
    expect(vazio.json.catalogo.map((p: { id: string }) => p.id)).toEqual(["openai", "anthropic", "gemini", "deepseek", "openrouter"]);
    expect((await req("POST", "/v1/ia/provedores", { provedor: "skynet", chave: "sk-1234567890" })).status).toBe(422);
    const lig = await req("POST", "/v1/ia/provedores", { provedor: "openai", chave: "sk-cliente-1234567890" });
    expect(lig.status, JSON.stringify(lig.json)).toBe(201);
    const t1 = (await a.semTenant((tx) => tx.selectFrom("tenant").select("id").where("nome", "=", "Mercadinho Bom Preço").executeTakeFirstOrThrow())).id;
    expect(r.st.combos.find((c) => c.tenantId === t1)!.models).toEqual(["openai/gpt-5.4-mini", "casa/hermes-produtos"]);
    const lista = await req("GET", "/v1/ia/provedores");
    expect(lista.json.provedores).toEqual([expect.objectContaining({ provedor: "openai", nome: "ChatGPT (OpenAI)", modelo: "gpt-5.4-mini" })]);
    expect(JSON.stringify(lista.json)).not.toContain("sk-cliente");
    // a outra empresa não vê nem usa
    expect((await req("GET", "/v1/ia/provedores", undefined, tk2)).json.provedores).toEqual([]);
    expect(r.st.combos.find((c) => c.tenantId !== t1)!.models).toEqual(["casa/hermes-produtos"]);
    // desligar devolve o combo para a IA da casa
    expect((await req("DELETE", `/v1/ia/provedores/${lista.json.provedores[0].id}`)).status).toBe(204);
    expect(r.st.combos.find((c) => c.tenantId === t1)!.models).toEqual(["casa/hermes-produtos"]);
    // a conexão da casa não pode ser removida por aqui
    const casa = r.st.conexoes.find((c) => c.tenantId === t1)!.id;
    expect((await req("DELETE", `/v1/ia/provedores/${casa}`)).status).toBe(404);
  });

  it("tela igual à do Cérebro Pro: OAuth (código e dispositivo) e chave pela ponte, no tenant da empresa; a casa fica de reserva e protegida", async () => {
    const req = async (m: string, c: string, corpo?: unknown, t = tk) => {
      const res = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${t}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
      const txt = await res.text();
      return { status: res.status, json: txt ? JSON.parse(txt) : null };
    };
    const t1 = (await a.semTenant((tx) => tx.selectFrom("tenant").select("id").where("nome", "=", "Mercadinho Bom Preço").executeTakeFirstOrThrow())).id;
    const combo = () => r.st.combos.find((c) => c.tenantId === t1)!.models;
    // a casa não aparece na lista nem nos nós
    expect((await req("GET", "/v1/ia/motor/providers")).json.connections).toEqual([]);
    expect((await req("GET", "/v1/ia/motor/provider-nodes")).json.nodes).toEqual([]);
    // Claude por conta (OAuth com código): authorize -> exchange
    const au = await req("GET", "/v1/ia/motor/oauth/claude/authorize?redirect_uri=http%3A%2F%2Flocalhost%3A8080%2Fcallback");
    expect(au.json).toMatchObject({ authUrl: expect.stringContaining("claude.ai"), redirectUri: "http://localhost:8080/callback" });
    expect((await req("POST", "/v1/ia/motor/oauth/claude/exchange", { code: "errado", codeVerifier: "ver" })).status).toBe(400);
    expect((await req("POST", "/v1/ia/motor/oauth/claude/exchange", { code: "codigo-bom", codeVerifier: "ver", state: "st-1" })).json.success).toBe(true);
    // token OAuth guardado no tenant da empresa; combo: conta do cliente na frente (1º modelo do provedor), casa no fim
    expect(r.st.conexoes.find((c) => c.provider === "claude")!.tenantId).toBe(t1);
    expect(combo()).toEqual(["cc/claude-sonnet-4-6", "casa/hermes-produtos"]);
    // GitHub Copilot por código na tela (dispositivo)
    expect((await req("GET", "/v1/ia/motor/oauth/github/device-code")).json.user_code).toBe("ABCD-1234");
    expect((await req("POST", "/v1/ia/motor/oauth/github/poll", { deviceCode: "dev-1" })).json.success).toBe(true);
    expect(combo()).toEqual(["cc/claude-sonnet-4-6", "gh/gpt-5", "casa/hermes-produtos"]);
    // chave de API de qualquer provedor do catálogo
    expect((await req("POST", "/v1/ia/motor/providers", { provider: "deepseek", apiKey: "sk-ds-1234567890", name: "DeepSeek", defaultModel: "deepseek-chat" })).status).toBe(201);
    const lista = (await req("GET", "/v1/ia/motor/providers")).json.connections as { id: string; provider: string }[];
    expect(lista.map((c) => c.provider)).toEqual(["claude", "github", "deepseek"]);
    expect(JSON.stringify(lista)).not.toMatch(/tok-oauth|gho-secreto|sk-ds/);
    // desativar tira do combo; ativar devolve
    const gh = lista.find((c) => c.provider === "github")!.id;
    expect((await req("PUT", `/v1/ia/motor/providers/${gh}`, { isActive: false })).status).toBe(200);
    expect(combo()).toEqual(["cc/claude-sonnet-4-6", "deepseek/deepseek-chat", "casa/hermes-produtos"]);
    // a IA da casa é intocável e o prefixo dela é reservado
    const casa = r.st.conexoes.find((c) => c.tenantId === t1 && c.name === "IA da casa")!.id;
    expect((await req("DELETE", `/v1/ia/motor/providers/${casa}`)).status).toBe(403);
    expect((await req("PUT", `/v1/ia/motor/providers/${casa}`, { isActive: false })).status).toBe(403);
    expect((await req("POST", "/v1/ia/motor/provider-nodes", { name: "x", prefix: "casa", baseUrl: "http://x" })).status).toBe(422);
    // rotas de gerenciamento fora da tela ficam fechadas (chaves, combos, tenants)
    expect((await req("POST", "/v1/ia/motor/keys", { name: "x" })).status).toBe(403);
    expect((await req("GET", "/v1/ia/motor/combos")).status).toBe(403);
    expect((await req("GET", `/v1/ia/motor/tenants/${t1}/usage`)).status).toBe(403);
    // a outra empresa não vê as contas desta
    expect((await req("GET", "/v1/ia/motor/providers", undefined, tk2)).json.connections).toEqual([]);
    // remover
    for (const c of lista) expect((await req("DELETE", `/v1/ia/motor/providers/${c.id}`)).status).toBe(200);
    expect(combo()).toEqual(["casa/hermes-produtos"]);
  });

  it("só o dono mexe nos provedores", async () => {
    const h = (t: string) => ({ "content-type": "application/json", authorization: `Bearer ${t}` });
    const perfil = (await (await app.request("/v1/perfis", { method: "POST", headers: h(tk), body: JSON.stringify({ nome: "Só caixa", telas: ["pdv"] }) })).json()).id;
    const lojas = (await (await app.request("/v1/eu", { headers: h(tk) })).json()).lojas;
    await app.request("/v1/usuarios", { method: "POST", headers: h(tk), body: JSON.stringify({ nome: "Beto", email: "beto@m.com", senha: "senha-forte-2", perfis: [perfil], lojas }) });
    const tkBeto = (await (await app.request("/v1/sessoes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "beto@m.com", senha: "senha-forte-2" }) })).json()).token;
    const res = await app.request("/v1/ia/provedores", { headers: h(tkBeto) });
    expect(res.status).toBe(403);
    expect((await res.json()).erro).toBe("so_dono");
    expect((await app.request("/v1/ia/motor/providers", { headers: h(tkBeto) })).status).toBe(403);
  });

  it("9Router fora do ar no primeiro uso: 503 claro, sem guardar nada", async () => {
    const quebrado = criarApp(a, { permiteCadastro: true, roteador: { url: "http://9router", adminToken: TOKEN, casa: CASA, chaveCofre: cofre, fetch: async () => { throw new Error("ECONNREFUSED"); } } });
    const t3 = (await (await quebrado.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Loja Nova", nome: "Bia", email: "bia@n.com", senha: "senha-forte-1" }) })).json()).token;
    const res = await quebrado.request("/v1/ia/perguntar", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${t3}` }, body: JSON.stringify({ mensagem: "oi" }) });
    expect(res.status).toBe(503);
    expect((await res.json()).erro).toBe("ia_indisponivel");
  });
});

describe("motivoProvedor", () => {
  it("traduz o erro cru do provedor", async () => {
    const { motivoProvedor } = await import("../src/servicos/roteador.js");
    expect(motivoProvedor('[401]: {"error": {"message": "Incorrect API key provided"}}')).toMatch(/recusou a chave/);
    expect(motivoProvedor("[429] rate limit")).toMatch(/limitando/);
    expect(motivoProvedor("insufficient_quota")).toMatch(/sem crédito/);
    expect(motivoProvedor(null)).toBeNull();
  });
});
