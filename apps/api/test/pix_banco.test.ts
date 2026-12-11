import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

/** API NeXT falsa: guarda as chamadas e a situação de cada cobrança. */
function nextFalsa() {
  const st = { chamadas: [] as { metodo: string; corpo: Record<string, unknown>; cab: Record<string, string> }[], cobs: new Map<string, number>(), fora: false };
  const f: typeof fetch = async (url, init) => {
    const metodo = String(url).split("/ws/v1/")[1]!;
    const h = new Headers(init?.headers);
    const corpo = JSON.parse(String(init?.body ?? "{}")) as Record<string, string>;
    st.chamadas.push({ metodo, corpo, cab: { sh: h.get("X-CnpjSh")!, cli: h.get("X-CnpjCliente")!, token: h.get("X-Token")!, amb: h.get("X-Ambiente")! } });
    const ok = (dados: unknown) => new Response(JSON.stringify({ sucesso: true, mensagem: "", dados }), { status: 200 });
    if (st.fora) return new Response(JSON.stringify({ sucesso: false, mensagem: "PSP indisponível" }), { status: 200 });
    if (metodo === "clientes/ClienteIncluir") return ok({ Token: "NXT-LOJA-0001" });
    if (metodo === "pix/Config" || metodo.startsWith("pix/ConfigPSP")) return ok({});
    if (metodo === "pix/CriarCobrancaImediata") {
      st.cobs.set(corpo.TxId!, 1);
      return ok({ CodStatus: 1, PixCopiaeCola: `00020101021226BANCO${corpo.TxId}6304ABCD`, QrCode: "iVBORw0KGgo=" });
    }
    if (metodo === "pix/ConsultarCobrancaImediata") {
      const s = st.cobs.get(corpo.TxId!) ?? 0;
      return ok(s === 2 ? { CodStatus: 2, EndToEndId: "E12345", ValorPIX: 19.9, DhPix: "03/12/2026 12:00:00" } : { CodStatus: s });
    }
    if (metodo === "pix/CancelarCobrancaImediata") {
      st.cobs.set(corpo.TxId!, 3);
      return ok({});
    }
    return new Response(JSON.stringify({ sucesso: false, mensagem: `método ${metodo}` }), { status: 404 });
  };
  return { st, f };
}

describe("Pix pelo banco do lojista via API NeXT (spec 72 §3-§4, §8)", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  let tenant: string;
  const nx = nextFalsa();
  const req = async (m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const x = await r.text();
    return { status: r.status, json: x ? JSON.parse(x) : null };
  };
  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => Date.UTC(2026, 11, 3, 15) });
    app = criarApp(a, { permiteCadastro: true, banco: { next: { cnpjSh: "65505647000110", tokenSh: "NXT-RT", ambiente: 1, fetch: nx.f }, chave: Buffer.alloc(32, 9) } });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Mercado do Banco", nome: "Dono", email: "dono@mb.com", senha: "senha-forte-1" }) })).json()).token;
    tenant = (await a.semTenant((tx) => tx.selectFrom("tenant").select("id").where("nome", "=", "Mercado do Banco").executeTakeFirstOrThrow())).id;
    await a.semTenant((tx) => tx.updateTable("tenant").set({ documento: "11222333000181" }).where("id", "=", tenant).execute());
  });
  afterAll(async () => a.fechar());

  it("catálogo dos 5 bancos e conexão do Inter (campos obrigatórios, cadastro automático na NeXT)", async () => {
    const cat = (await req("GET", "/v1/bancos")).json;
    expect(cat.catalogo.map((b: { id: string }) => b.id).slice(0, 7)).toEqual(["inter", "sicoob", "bb", "itau", "bradesco", "santander", "sicredi"]);
    expect(cat.catalogo.length).toBeGreaterThanOrEqual(20);
    expect(cat.catalogo.find((b: { id: string }) => b.id === "itau").carta).toContain("Mercado do Banco");
    const base = { banco: "inter", chave_pix: "11.222.333/0001-81", client_id: "cid", client_secret: "csec", cert_key: "S0VZ" };
    expect((await req("POST", "/v1/bancos/conectar", base)).json.erro).toBe("campo_faltando");
    const r = await req("POST", "/v1/bancos/conectar", { ...base, cert_cer: "Q0VS" });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    const inc = nx.st.chamadas.find((c) => c.metodo === "clientes/ClienteIncluir")!;
    expect(inc.cab).toMatchObject({ sh: "65505647000110", token: "NXT-RT" });
    expect(inc.corpo).toMatchObject({ CNPJCliente: "11222333000181" });
    const cfg = nx.st.chamadas.find((c) => c.metodo === "pix/ConfigPSPInter")!;
    expect(cfg.cab).toMatchObject({ cli: "11222333000181", token: "NXT-LOJA-0001", amb: "1" });
    expect(cfg.corpo).toMatchObject({ ChavePix: "11222333000181", ClientId: "cid", ArqKey: "S0VZ", ArqCer: "Q0VS" });
    // o segredo do banco não fica no Gesthor: só o token NeXT, cifrado
    const ct = await a.emTenant(tenant, (tx) => tx.selectFrom("conta_pagamento").selectAll().where("provedor", "=", "next").executeTakeFirstOrThrow());
    expect(JSON.stringify(ct)).not.toMatch(/csec|NXT-LOJA-0001/);
    expect((await req("GET", "/v1/pix/config")).json).toMatchObject({ disponivel: { banco: true }, banco: { banco: "inter" } });
  });

  it("caixa: Pix pelo banco (padrão), consulta até pago, baixa com o valor do banco e conta na cota", async () => {
    const c = await req("POST", "/v1/cobrancas", { tipo: "pix", valor: 1990, descricao: "Venda 7", origem_tipo: "venda" });
    expect(c.json.modo).toBe("banco");
    expect(c.json.qr_code).toContain("BANCO");
    expect(c.json.qr_base64).toBe("iVBORw0KGgo=");
    const txid = (c.json.id as string).replace(/-/g, "");
    expect(nx.st.cobs.get(txid)).toBe(1);
    expect((await req("GET", `/v1/cobrancas/${c.json.id}`)).json.status).toBe("pendente");
    nx.st.cobs.set(txid, 2);
    expect((await req("GET", `/v1/cobrancas/${c.json.id}`)).json.status).toBe("pago");
    const uso = (await req("GET", "/v1/plano/uso")).json.itens.find((m: { recurso: string }) => m.recurso === "pix_banco");
    expect(uso.usado).toBe(1);
    // totem pode usar o banco (confirmação automática)
    expect((await req("POST", "/v1/cobrancas", { tipo: "pix", valor: 500, descricao: "Totem", origem_tipo: "comanda", canal: "totem" })).json.modo).toBe("banco");
  });

  it("rotina do minuto baixa o Pix pago sem ninguém olhando; cancelar cancela no banco", async () => {
    const c = await req("POST", "/v1/cobrancas", { tipo: "pix", valor: 1990, descricao: "Delivery", origem_tipo: "pedido" });
    nx.st.cobs.set((c.json.id as string).replace(/-/g, ""), 2);
    expect(await app.bancos.conferirPix()).toBe(1);
    const d = await req("POST", "/v1/cobrancas", { tipo: "pix", valor: 800, descricao: "Desistiu", origem_tipo: "venda" });
    expect((await req("POST", `/v1/cobrancas/${d.json.id}/cancelar`)).status).toBe(204);
    expect(nx.st.cobs.get((d.json.id as string).replace(/-/g, ""))).toBe(3);
  });

  it("banco fora do ar ou cota esgotada: cai no reserva sem travar a venda", async () => {
    await req("PUT", "/v1/pix/config", { chave: "dono@mb.com", nome_recebedor: "Mercado", cidade: "Goiania" });
    nx.st.fora = true;
    const c = await req("POST", "/v1/cobrancas", { tipo: "pix", valor: 300, descricao: "Venda 8", origem_tipo: "venda" });
    expect(c.status).toBe(201);
    expect(c.json.modo).toBe("chave");
    nx.st.fora = false;
    await a.semTenant((tx) => tx.updateTable("tenant").set({ plano: "essencial" }).where("id", "=", tenant).execute());
    await a.emTenant(tenant, (tx) => tx.updateTable("uso_mensal").set({ quantidade: 550 }).where("tenant_id", "=", tenant).where("recurso", "=", "pix_banco").execute());
    expect((await req("POST", "/v1/cobrancas", { tipo: "pix", valor: 300, descricao: "Venda 9", origem_tipo: "venda" })).json.modo).toBe("chave");
    await a.semTenant((tx) => tx.updateTable("tenant").set({ plano: null }).where("id", "=", tenant).execute());
  });

  it("testar (R$ 1,00 forçado pelo banco) e desconectar", async () => {
    const conta = (await req("GET", "/v1/bancos")).json.contas[0];
    const t = await req("POST", `/v1/bancos/${conta.id}/testar`);
    expect(t.status, JSON.stringify(t.json)).toBe(201);
    expect(t.json).toMatchObject({ modo: "banco", valor: 100 });
    expect((await req("DELETE", `/v1/bancos/${conta.id}`)).status).toBe(204);
    expect((await req("GET", "/v1/pix/config")).json.disponivel.banco).toBe(false);
    expect((await req("POST", "/v1/cobrancas", { tipo: "pix", valor: 300, descricao: "Venda 10", origem_tipo: "venda" })).json.modo).toBe("chave");
  });
  it("todos os bancos da NeXT (spec 81 §N): Caixa sem Pix conecta só para boleto; Santander usa Consumer Key; Ailos é boleto por arquivo", async () => {
    const cx = await req("POST", "/v1/bancos/conectar", { banco: "caixa" });
    expect(cx.status, JSON.stringify(cx.json)).toBe(201);
    const cfgLoja = await a.emTenant(tenant, (tx) => tx.selectFrom("pix_config").select(["conta_banco_id", "conta_boleto_id"]).executeTakeFirstOrThrow());
    expect(cfgLoja.conta_boleto_id).toBe(cx.json.id);
    expect(nx.st.chamadas.some((c) => c.metodo.startsWith("pix/ConfigPSP") && c.cab.cli === "11222333000181" && c.metodo.includes("Caixa"))).toBe(false);
    expect((await req("POST", "/v1/bancos/conectar", { banco: "santander", client_id: "ck" })).json.erro).toBe("chave_invalida");
    const st = await req("POST", "/v1/bancos/conectar", { banco: "santander", chave_pix: "11.222.333/0001-81", client_id: "ck", client_secret: "cs", cert_pfx: "UEZY", senha_pfx: "123" });
    expect(st.status, JSON.stringify(st.json)).toBe(201);
    expect(nx.st.chamadas.find((c) => c.metodo === "pix/ConfigPSPSantander")!.corpo).toMatchObject({ ConsumerKey: "ck", ConsumerSecret: "cs", ArqPFX: "UEZY" });
    const ai = await req("POST", "/v1/bancos/conectar", { banco: "ailos", chave_pix: "11.222.333/0001-81", client_id: "a", client_secret: "b", cert_key: "S0VZ", cert_cer: "Q0VS", cert_root: "Uk9PVA==" });
    expect(ai.status, JSON.stringify(ai.json)).toBe(201);
    expect(nx.st.chamadas.find((c) => c.metodo === "pix/ConfigPSPAilos")!.corpo).toMatchObject({ ArqRoot: "Uk9PVA==" });
    // cada chamada fica registrada sem segredo (spec 81 item 74)
    const log = await a.semTenant((tx) => tx.selectFrom("banco_chamada").selectAll().execute());
    expect(log.some((l) => l.metodo === "ConfigPSPSantander" && l.ok === 1)).toBe(true);
    expect(JSON.stringify(log)).not.toMatch(/NXT-LOJA|csec|"cs"|UEZY/);
  });
  it("direto primeiro (spec 95 §12): a NeXT não tira o Pix nem o boleto de uma conta direta; só cobre o que falta", async () => {
    const cfg = () => a.emTenant(tenant, (tx) => tx.selectFrom("pix_config").select(["loja_id", "conta_banco_id", "conta_boleto_id"]).executeTakeFirstOrThrow());
    const loja = (await cfg()).loja_id;
    const direta = async (meta: Record<string, unknown>) => {
      const id = crypto.randomUUID();
      await a.emTenant(tenant, (tx) => tx.insertInto("conta_pagamento").values({ id, tenant_id: tenant, provedor: "banco", conexao: "api", conta: "Direto", conta_id: "000", token_cifrado: "x", refresh_cifrado: null, expira_em: null, public_key: null, banco_json: JSON.stringify({ via: "direto", ...meta }), ...a.controle() }).execute());
      return id;
    };
    // Itaú direto só com Pix: a NeXT do Itaú entra só para o boleto
    const pixItau = await direta({ banco: "itau" });
    await a.emTenant(tenant, (tx) => tx.updateTable("pix_config").set({ conta_banco_id: pixItau, conta_boleto_id: null }).where("loja_id", "=", loja).execute());
    const nxItau = await req("POST", "/v1/bancos/conectar", { banco: "itau", chave_pix: "11.222.333/0001-81", client_id: "a", client_secret: "b", cert_key: "S0VZ", cert_cer: "Q0VS" });
    expect(nxItau.status, JSON.stringify(nxItau.json)).toBe(201);
    expect(await cfg()).toMatchObject({ conta_banco_id: pixItau, conta_boleto_id: nxItau.json.id });
    // Sicoob direto com Pix e boleto: a NeXT não mexe em nada
    const sicoob = await direta({ banco: "sicoob", boleto: { multa_pct: 2 } });
    await a.emTenant(tenant, (tx) => tx.updateTable("pix_config").set({ conta_banco_id: sicoob, conta_boleto_id: sicoob }).where("loja_id", "=", loja).execute());
    expect((await req("POST", "/v1/bancos/conectar", { banco: "sicoob", chave_pix: "11.222.333/0001-81", client_id: "a", cert_key: "S0VZ", cert_cer: "Q0VS" })).status).toBe(201);
    expect(await cfg()).toMatchObject({ conta_banco_id: sicoob, conta_boleto_id: sicoob });
  });
});
