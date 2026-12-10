import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";
import { controlPaySimulado, criarFabricaControlPay } from "../src/servicos/tefControlPay.js";

describe("TEF: sessão da transação com o simulador (spec 88 §2)", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk = "";
  const req = async (m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const t = await r.text();
    return { status: r.status, json: t ? JSON.parse(t) : null };
  };
  /** Espera o estado sair de "andamento" (o motor roda fora da requisição). */
  const ate = async (id: string, cond: (x: { status: string; pergunta: { id: string; tipo: string; texto: string } | null; qrcode: string | null }) => boolean) => {
    for (let i = 0; i < 200; i++) {
      const x = (await req("GET", `/v1/tef/transacoes/${id}`)).json;
      if (cond(x)) return x;
      await new Promise((r) => setTimeout(r, 5));
    }
    throw new Error("tempo esgotado");
  };

  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem" });
    app = criarApp(a, { permiteCadastro: true, tef: { passoSimuladorMs: 0 } });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Mercado do TEF", nome: "Tina", email: "tina@m.com", senha: "senha-forte-1" }) })).json()).token;
  });
  afterAll(async () => a.fechar());

  it("sem configuração não começa; simulador só em homologação; DLL na nuvem explica que é do app instalado", async () => {
    expect((await req("POST", "/v1/tef/transacoes", { valor: 1000, forma: "credito" })).json.erro).toBe("tef_sem_config");
    expect((await req("PUT", "/v1/tef/config", { provedor: "simulador", ambiente: "producao" })).json.erro).toBe("simulador_producao");
    expect((await req("PUT", "/v1/tef/config", { provedor: "paygo_dll", ambiente: "homologacao" })).status).toBe(200);
    expect((await req("POST", "/v1/tef/transacoes", { valor: 1000, forma: "credito" })).json.erro).toBe("tef_so_no_app");
    expect((await req("PUT", "/v1/tef/config", { provedor: "simulador", ambiente: "homologacao", parcelas_max: 6 })).status).toBe(200);
    const cfg = (await req("GET", "/v1/tef/config")).json;
    expect(cfg).toMatchObject({ config: { provedor: "simulador", ambiente: "homologacao", parcelas_max: 6 }, disponiveis: ["simulador"], instalado: false });
  });

  it("venda no crédito aprovada: comprovantes, NSU; trava a próxima até confirmar", async () => {
    const { id } = (await req("POST", "/v1/tef/transacoes", { valor: 2590, forma: "credito", parcelas: 3 })).json;
    const x = await ate(id, (v) => v.status !== "andamento");
    expect(x).toMatchObject({ status: "aprovada", forma: "credito", bandeira: "VISA" });
    expect(x.comprovantes.cliente).toContain("VIA CLIENTE");
    expect(x.comprovantes.cliente).toContain("3X");
    expect((await req("POST", "/v1/tef/transacoes", { valor: 100, forma: "debito" })).json.erro).toBe("tef_pendente");
    expect((await req("GET", "/v1/tef/pendentes")).json).toHaveLength(1);
    expect((await req("POST", `/v1/tef/transacoes/${id}/confirmar`, {})).json.status).toBe("confirmada");
    expect((await req("GET", "/v1/tef/pendentes")).json).toHaveLength(0);
    expect((await req("POST", "/v1/tef/transacoes", { valor: 100, forma: "credito", parcelas: 7 })).json.erro).toBe("parcelas");
  });

  it("forma a escolher: o TEF pergunta (menu) e o PDV responde; resposta atrasada não vale", async () => {
    const { id } = (await req("POST", "/v1/tef/transacoes", { valor: 1500 })).json;
    const x = await ate(id, (v) => v.status === "pergunta");
    expect(x.pergunta).toMatchObject({ tipo: "menu", texto: "TIPO DE CARTAO" });
    expect((await req("POST", `/v1/tef/transacoes/${id}/responder`, { pergunta_id: "outra", resposta: "debito" })).json.erro).toBe("pergunta_vencida");
    await req("POST", `/v1/tef/transacoes/${id}/responder`, { pergunta_id: x.pergunta!.id, resposta: "debito" });
    const y = await ate(id, (v) => v.status !== "andamento" && v.status !== "pergunta");
    expect(y).toMatchObject({ status: "aprovada", forma: "debito" });
    // nota rejeitada: desfaz
    expect((await req("POST", `/v1/tef/transacoes/${id}/desfazer`, { motivo: "nota" })).json.status).toBe("desfeita");
  });

  it("valores do roteiro: R$ 1.000,01 negada; R$ 1.001,00 pede dado digitado; Pix mostra QR", async () => {
    const neg = (await req("POST", "/v1/tef/transacoes", { valor: 100001, forma: "credito" })).json.id;
    expect(await ate(neg, (v) => v.status !== "andamento")).toMatchObject({ status: "negada", mensagem: "TRANSACAO NEGADA" });
    const dig = (await req("POST", "/v1/tef/transacoes", { valor: 100100, forma: "credito" })).json.id;
    const p = await ate(dig, (v) => v.status === "pergunta");
    expect(p.pergunta).toMatchObject({ tipo: "numero", texto: "DIGITE O CODIGO DO CARTAO" });
    await req("POST", `/v1/tef/transacoes/${dig}/responder`, { pergunta_id: p.pergunta!.id, resposta: "1234" });
    expect((await ate(dig, (v) => v.status === "aprovada")).status).toBe("aprovada");
    await req("POST", `/v1/tef/transacoes/${dig}/confirmar`, {});
    const pix = (await req("POST", "/v1/tef/transacoes", { valor: 500, forma: "pix" })).json.id;
    const q = await ate(pix, (v) => !!v.qrcode || v.status !== "andamento");
    expect(q.qrcode ?? "").toContain("br.gov.bcb.pix");
    expect((await ate(pix, (v) => v.status === "aprovada")).forma).toBe("pix");
    await req("POST", `/v1/tef/transacoes/${pix}/confirmar`, {});
  });

  it("cancelar na pergunta: transação cancelada, nada a confirmar", async () => {
    const { id } = (await req("POST", "/v1/tef/transacoes", { valor: 1000 })).json;
    await ate(id, (v) => v.status === "pergunta");
    await req("POST", `/v1/tef/transacoes/${id}/cancelar`);
    expect((await ate(id, (v) => v.status !== "pergunta" && v.status !== "andamento")).status).toBe("cancelada");
    expect((await req("POST", `/v1/tef/transacoes/${id}/confirmar`, {})).json.erro).toBe("tef_nao_aprovada");
  });

  it("cancelamento de venda pede a senha técnica; administrativa abre o menu", async () => {
    const { id } = (await req("POST", "/v1/tef/transacoes", { operacao: "cancelamento", valor: 2590, original: { nsu: "100001", data: "09122026", valor: 2590 } })).json;
    const p = await ate(id, (v) => v.status === "pergunta");
    expect(p.pergunta).toMatchObject({ tipo: "senha", texto: "SENHA TECNICA" });
    await req("POST", `/v1/tef/transacoes/${id}/responder`, { pergunta_id: p.pergunta!.id, resposta: "0000" });
    expect(await ate(id, (v) => v.status !== "andamento")).toMatchObject({ status: "negada", mensagem: "SENHA INVALIDA" });
    const adm = (await req("POST", "/v1/tef/transacoes", { operacao: "administrativa" })).json.id;
    const m = await ate(adm, (v) => v.status === "pergunta");
    expect(m.pergunta!.texto).toBe("MENU ADMINISTRATIVO");
    await req("POST", `/v1/tef/transacoes/${adm}/responder`, { pergunta_id: m.pergunta!.id, resposta: "teste" });
    expect(await ate(adm, (v) => v.status !== "andamento")).toMatchObject({ status: "confirmada", mensagem: "COMUNICACAO OK" });
  });

  it("estorno pela tela Vendas: lista o pago no cartão e marca estornado depois do cancelamento", async () => {
    const venda = "019b0000-0000-7000-8000-000000000001";
    const { id } = (await req("POST", "/v1/tef/transacoes", { valor: 4200, forma: "credito" })).json;
    const x = await ate(id, (v) => v.status === "aprovada");
    await req("POST", `/v1/tef/transacoes/${id}/confirmar`, { venda_id: venda });
    expect((await req("GET", `/v1/tef/venda/${venda}`)).json).toMatchObject([{ valor: 4200, estornado: false }]);
    const c = (await req("POST", "/v1/tef/transacoes", { operacao: "cancelamento", valor: 4200, venda_id: venda, original: { nsu: (x as unknown as { nsu: string }).nsu, data: "09122026", valor: 4200 } })).json.id;
    const p = await ate(c, (v) => v.status === "pergunta");
    await req("POST", `/v1/tef/transacoes/${c}/responder`, { pergunta_id: p.pergunta!.id, resposta: "1234" });
    await ate(c, (v) => v.status === "aprovada");
    await req("POST", `/v1/tef/transacoes/${c}/confirmar`, { venda_id: venda });
    expect((await req("GET", `/v1/tef/venda/${venda}`)).json).toMatchObject([{ valor: 4200, estornado: true }]);
  });

  it("histórico guarda tudo, com o log da conversa", async () => {
    const h = (await req("GET", "/v1/tef/transacoes")).json as { status: string }[];
    expect(h.length).toBeGreaterThanOrEqual(7);
    const log = await a.semTenant((tx) => tx.selectFrom("tef_transacao").select("log_json").where("status", "=", "desfeita").executeTakeFirstOrThrow());
    expect(log.log_json).toContain("pergunta: TIPO DE CARTAO");
  });
});

describe("TEF pela internet: PayGo ControlPay (simulado)", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk = "";
  const cp = controlPaySimulado();
  const req = async (m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const t = await r.text();
    return { status: r.status, json: t ? JSON.parse(t) : null };
  };
  const ate = async (id: string, cond: (x: { status: string; pergunta: { id: string } | null }) => boolean) => {
    for (let i = 0; i < 200; i++) {
      const x = (await req("GET", `/v1/tef/transacoes/${id}`)).json;
      if (cond(x)) return x;
      await new Promise((r) => setTimeout(r, 5));
    }
    throw new Error("tempo esgotado");
  };
  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem" });
    app = criarApp(a, { permiteCadastro: true, fiscal: { chave: new Uint8Array(32).fill(7) }, tef: { fabricas: { paygo_api: criarFabricaControlPay({ fetch: cp.fetch, esperaMs: 1 }) } } });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Loja ControlPay", nome: "Cid", email: "cid@c.com", senha: "senha-forte-1" }) })).json()).token;
    expect((await req("PUT", "/v1/tef/config", { provedor: "paygo_api", ambiente: "homologacao", parametros: { terminal_id: "81" }, segredos: { chave: "chave-teste", senha_tecnica: "123456" } })).status).toBe(200);
  });
  afterAll(async () => a.fechar());

  it("venda no débito: cria a intenção no terminal, acompanha e aprova sem precisar confirmar", async () => {
    const { id } = (await req("POST", "/v1/tef/transacoes", { valor: 2590, forma: "debito" })).json;
    const x = await ate(id, (v) => v.status !== "andamento");
    expect(x).toMatchObject({ status: "confirmada", forma: "debito", autorizacao: "153624" });
    const vend = cp.chamadas.find((c) => c.caminho === "Venda/Vender")!.corpo as Record<string, unknown>;
    expect(vend).toMatchObject({ formaPagamentoId: 22, terminalId: "81", valorTotalVendido: "25,90", iniciarTransacaoAutomaticamente: true, referencia: id });
    expect((await req("GET", "/v1/tef/config")).json.config).toMatchObject({ provedor: "paygo_api", tem_segredos: true });
  });

  it("recusada no ControlPay vira negada", async () => {
    const { id } = (await req("POST", "/v1/tef/transacoes", { valor: 100001, forma: "credito" })).json;
    expect((await ate(id, (v) => v.status !== "andamento")).status).toBe("negada");
  });

  it("cancelamento pede a senha técnica e cancela a intenção original", async () => {
    const { id: venda } = (await req("POST", "/v1/tef/transacoes", { valor: 1000, forma: "credito" })).json;
    const v = await ate(venda, (x) => x.status !== "andamento");
    const { id } = (await req("POST", "/v1/tef/transacoes", { operacao: "cancelamento", valor: 1000, original: { nsu: (v as unknown as { nsu: string }).nsu, data: "09122026", valor: 1000 } })).json;
    const p = await ate(id, (x) => x.status === "pergunta");
    await req("POST", `/v1/tef/transacoes/${id}/responder`, { pergunta_id: p.pergunta!.id, resposta: "123456" });
    expect((await ate(id, (x) => x.status !== "andamento")).status).toBe("confirmada");
    expect(cp.chamadas.some((c) => c.caminho === "Venda/CancelarVenda")).toBe(true);
  });

  it("callback responde 200 (a situação vem da consulta)", async () => {
    const r = await app.request("/v1/tef/controlpay/callback?cpfCnpj=1&intencaoVendaId=5001", { method: "POST" });
    expect(r.status).toBe(200);
  });
});
