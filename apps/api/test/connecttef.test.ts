import { PGlite } from "@electric-sql/pglite";
import { abrirSqliteNode, criarArmazem, gerarDdl, kyselyPglite, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

const AGORA = Date.UTC(2026, 11, 2, 14, 0);
const bancos: Record<string, () => Promise<Armazem>> = {
  SQLite: async () => criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => AGORA }),
  Postgres: async () => {
    const pgl = new PGlite();
    for (const s of gerarDdl("postgres")) await pgl.exec(s);
    return criarArmazem("postgres", kyselyPglite(pgl), { no: "nuvem", agora: () => AGORA });
  },
};
const CHAVE = "ctef_teste_chave";
const WEBHOOK = "cxwh_teste_token";
const CNPJ = "65505647000110";

/** ConnectTEF de mentira: responde como a API real (contrato da coleção Postman) e guarda as chamadas. */
function ctefFalsa() {
  const chamadas: { metodo: string; caminho: string; corpo: Record<string, unknown> | null }[] = [];
  const clientes = new Set<string>();
  const pos: Record<string, { smartposId: string; adquirente: string }[]> = {};
  /** Como o emulador da ConnectTEF: o aviso pode sair ANTES da resposta do pagamento. */
  const ganchos: { aoPagar: ((corpo: Record<string, unknown>) => Promise<unknown>) | null } = { aoPagar: null };
  const f = (async (url: string, init?: RequestInit) => {
    const h = new Headers(init?.headers);
    const caminho = new URL(url).pathname;
    const corpo = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    chamadas.push({ metodo: init?.method ?? "GET", caminho, corpo });
    const resp = (s: number, j: unknown) => new Response(JSON.stringify(j), { status: s, headers: { "content-type": "application/json" } });
    if (h.get("x-api-key") !== CHAVE) return resp(401, { erro: { codigo: "API_KEY_INVALIDA", mensagem: "Chave inválida." } });
    if (caminho === "/v1/customers" && init?.method === "POST") {
      clientes.add(String(corpo!.documentoCliente));
      return resp(201, { documentoCliente: corpo!.documentoCliente });
    }
    const m = /^\/v1\/customers\/(\d+)\/smartpos$/.exec(caminho);
    // como a produção: cliente que não existe volta 400 DOCUMENTO_CLIENTE_INVALIDO (a homologação dava 404)
    if (m) return clientes.has(m[1]!) ? resp(200, { documentoCliente: m[1], smartpos: pos[m[1]!] ?? [] }) : resp(400, { erro: { codigo: "DOCUMENTO_CLIENTE_INVALIDO", mensagem: "Cliente nao encontrado.", campo: "documentoCliente" } });
    if (caminho === "/v1/payments") {
      if (!(pos[String(corpo!.documentoCliente)] ?? []).some((p) => p.smartposId === corpo!.smartposId)) return resp(404, { erro: { codigo: "SMARTPOS_NAO_ENCONTRADO", mensagem: "Smart POS não encontrado para o cliente." } });
      if (ganchos.aoPagar) await ganchos.aoPagar(corpo!);
      return resp(202, { referencia: corpo!.referencia, status: "processando", mensagem: "Pagamento enviado ao Smart POS.", targets: [{ smartposId: corpo!.smartposId, status: "enviado" }] });
    }
    if (caminho === "/v1/queue-removals") return resp(200, { referencia: corpo!.referencia, status: "removido" });
    if (caminho === "/v1/refunds") return resp(202, { referencia: corpo!.referencia, status: "processando" });
    if (caminho === "/qrcode") return resp(200, { qrCode: "QR-CTEF-123", referencia: corpo!.referencia, expiresAt: "2026-12-02T15:00:00Z" });
    return resp(404, { erro: { codigo: "ROTA", mensagem: "?" } });
  }) as typeof fetch;
  return { f, chamadas, clientes, pos, ganchos };
}

for (const [nome, fabrica] of Object.entries(bancos)) {
  describe(`Smart POS ConnectTEF (${nome})`, () => {
    let a: Armazem;
    let app: AppCaixai;
    let tk: string;
    const ct = ctefFalsa();
    const req = async (m: string, c: string, corpo?: unknown, h: Record<string, string> = { authorization: `Bearer ${tk}` }) => {
      const r = await app.request(c, { method: m, headers: { "content-type": "application/json", ...h }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
      const txt = await r.text();
      return { status: r.status, json: txt ? JSON.parse(txt) : null };
    };
    const aviso = (ev: unknown, token = WEBHOOK, id = `evt_${Math.random()}`) => req("POST", "/v1/webhooks/connecttef", ev, { authorization: `Bearer ${token}`, "x-connecttef-event-id": id, "x-caixai-sincrono": "1" });

    beforeAll(async () => {
      a = await fabrica();
      app = criarApp(a, { permiteCadastro: true, connecttef: { apiKey: CHAVE, webhookToken: WEBHOOK, fetch: ct.f } });
      tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Mercado Bom Preço", nome: "Ana", email: "ana@m.com", senha: "senha-forte-1" }) })).json()).token;
    });
    afterAll(async () => a.fechar());

    it("conectar exige o CNPJ da empresa", async () => {
      const r = await req("POST", "/v1/pagamentos/smartpos/conectar", {});
      expect(r.status).toBe(422);
      expect(r.json.erro).toBe("sem_documento");
    });

    it("conecta a empresa e lista as maquininhas da ConnectTEF na loja", async () => {
      await a.semTenant((tx) => tx.updateTable("tenant").set({ documento: CNPJ }).execute());
      let s = await req("GET", "/v1/pagamentos/smartpos");
      expect(s.json).toMatchObject({ disponivel: true, conectada: false, maquininhas: [] });
      expect((await req("POST", "/v1/pagamentos/smartpos/conectar", {})).json).toEqual({ conectada: true });
      expect(ct.clientes.has(CNPJ)).toBe(true);
      ct.pos[CNPJ] = [
        { smartposId: "POS-HML-APROVADO", adquirente: "REDE" },
        { smartposId: "POS-HML-FALHA", adquirente: "CIELO" },
      ];
      s = await req("GET", "/v1/pagamentos/smartpos");
      expect(s.json.conectada).toBe(true);
      expect(s.json.maquininhas.map((m: { point_id: string }) => m.point_id).sort()).toEqual(["ctef_POS-HML-APROVADO", "ctef_POS-HML-FALHA"]);
      expect(s.json.maquininhas.every((m: { ativa: boolean }) => m.ativa)).toBe(true);
      const st = await req("GET", "/v1/pagamentos/status");
      expect(st.json).toMatchObject({ point: true, smartpos: 2 });
      // o caixa vê as duas para escolher
      expect((await req("GET", "/v1/pagamentos/maquininhas")).json.maquininhas).toHaveLength(2);
    });

    it("QR de pareamento: a maquininha que lê entra sozinha na loja", async () => {
      const q = await req("POST", "/v1/pagamentos/smartpos/qrcode", {});
      expect(q.json.qr_code).toBe("QR-CTEF-123");
      const ref = ct.chamadas.at(-1)!.corpo!.referencia as string;
      expect(ref).toMatch(/^cx[0-9a-f]{64}$/);
      expect((await aviso({ id: "e1", tipo: "smartpos.identificado", dados: { referencia: ref, documentoCliente: CNPJ, smartposId: "POS-NOVA-01", adquirente: "STONE" } })).status).toBe(200);
      const l = await req("GET", "/v1/pagamentos/maquininhas");
      expect(l.json.maquininhas.some((m: { point_id: string; nome: string }) => m.point_id === "ctef_POS-NOVA-01" && m.nome.includes("STONE"))).toBe(true);
      expect((await req("DELETE", "/v1/pagamentos/maquininhas/ctef_POS-NOVA-01")).status).toBe(204);
    });

    it("pedido de liberação do aplicativo na maquininha", async () => {
      expect((await req("POST", "/v1/pagamentos/smartpos/liberacao", { adquirente: "Stone", modelo: "P2", quantidade: 2 })).json).toEqual({ pedido: true });
    });

    it("aviso sem o token certo é recusado", async () => {
      expect((await aviso({ tipo: "pagamento.aprovado", dados: {} }, "errado")).status).toBe(401);
    });

    it("cobra na maquininha escolhida, aprova pelo aviso e estorna", async () => {
      const c = await req("POST", "/v1/cobrancas", { tipo: "point", valor: 14990, descricao: "Venda 12", point_id: "ctef_POS-HML-APROVADO", forma_cartao: "credito", parcelas: 3 });
      expect(c.status, JSON.stringify(c.json)).toBe(201);
      expect(c.json).toMatchObject({ modo: "connecttef", status: "pendente" });
      const env = ct.chamadas.find((x) => x.caminho === "/v1/payments")!.corpo!;
      expect(env.referencia).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4/);
      expect(env.referencia).not.toBe(c.json.id);
      expect(env).toMatchObject({ documentoCliente: CNPJ, smartposId: "POS-HML-APROVADO", valorCentavos: 14990, formaPagamento: "credito", parcelas: 3, parcelamento: "estabelecimento" });
      expect((await req("GET", `/v1/cobrancas/${c.json.id}`)).json.status).toBe("pendente");
      const ev = { id: "e2", tipo: "pagamento.aprovado", dados: { referencia: String(env.referencia).toUpperCase(), documentoCliente: CNPJ, status: "aprovado", valorCentavos: 14990, formaPagamento: "credito", parcelas: 3, smartposId: "POS-HML-APROVADO", bandeiraCartao: "VISA", autorizacao: { codigo: "ABC", numeroTransacao: "533450", dadosFinalizacao: "533450|ABC|ABC", tipoPagamento: "credito", dataTransacao: "02122026", horaTransacao: "110000" } } };
      expect((await aviso(ev, WEBHOOK, "e2")).status).toBe(200);
      expect((await aviso(ev, WEBHOOK, "e2")).status).toBe(200); // reenvio: ignorado
      expect((await req("GET", `/v1/cobrancas/${c.json.id}`)).json.status).toBe("pago");
      const e = await req("POST", `/v1/cobrancas/${c.json.id}/estornar`);
      expect(e.json, JSON.stringify(e.json)).toEqual({ status: "estornando" });
      const rf = ct.chamadas.find((x) => x.caminho === "/v1/refunds")!.corpo!;
      expect(rf).toMatchObject({ smartposId: "POS-HML-APROVADO", valorCentavos: 14990, pagamentoOriginal: { codigoAutorizacao: "ABC", numeroTransacao: "533450", tipoPagamento: "credito" } });
      await aviso({ id: "e3", tipo: "estorno.aprovado", dados: { referencia: rf.referencia, status: "estornado", valorCentavos: 14990 } });
      expect((await req("GET", `/v1/cobrancas/${c.json.id}`)).json.status).toBe("estornado");
    });

    it("recusa na maquininha volta o motivo para o caixa", async () => {
      const c = await req("POST", "/v1/cobrancas", { tipo: "point", valor: 500, descricao: "Venda 13", point_id: "ctef_POS-HML-FALHA" });
      const ref = ct.chamadas.at(-1)!.corpo!.referencia;
      await aviso({ id: "e4", tipo: "pagamento.recusado", dados: { referencia: ref, status: "recusado", resultadoSmartPOS: { executado: true, codigoStatus: "51", mensagemOperador: "SALDO INSUFICIENTE" } } });
      const g = await req("GET", `/v1/cobrancas/${c.json.id}`);
      expect(g.json).toMatchObject({ status: "cancelado", motivo: "SALDO INSUFICIENTE" });
    });

    it("aviso que chega antes da resposta do pagamento (emulador) fecha a cobrança", async () => {
      ct.ganchos.aoPagar = (corpo) => aviso({ id: "e9", tipo: "pagamento.aprovado", dados: { referencia: corpo.referencia, valorCentavos: corpo.valorCentavos, smartposId: corpo.smartposId, formaPagamento: "debito", autorizacao: { codigo: "Q", numeroTransacao: "9", dadosFinalizacao: "9|Q", tipoPagamento: "debito", dataTransacao: "02122026", horaTransacao: "120000" } } }, WEBHOOK, "e9");
      const c = await req("POST", "/v1/cobrancas", { tipo: "point", valor: 2390, descricao: "Venda 20", point_id: "ctef_POS-HML-APROVADO" });
      ct.ganchos.aoPagar = null;
      expect(c.status).toBe(201);
      expect((await req("GET", `/v1/cobrancas/${c.json.id}`)).json.status).toBe("pago");
    });

    it("maquininha que a ConnectTEF não conhece: erro claro e cobrança não fica pendurada", async () => {
      await req("PUT", "/v1/pagamentos/maquininhas/ctef_POS-SUMIU", { nome: "Sumida" });
      const c = await req("POST", "/v1/cobrancas", { tipo: "point", valor: 100, descricao: "Venda 21", point_id: "ctef_POS-SUMIU" });
      expect(c.status).toBe(409);
      expect(c.json.mensagem).toContain("Smart POS não encontrado");
      const l = await req("GET", "/v1/cobrancas");
      expect(l.json.find((x: { descricao: string }) => x.descricao === "Venda 21").status).toBe("cancelado");
    });

    it("cancelar no caixa tira da fila da maquininha", async () => {
      const c = await req("POST", "/v1/cobrancas", { tipo: "point", valor: 700, descricao: "Venda 14", point_id: "ctef_POS-HML-APROVADO" });
      const ref = ct.chamadas.at(-1)!.corpo!.referencia;
      expect((await req("POST", `/v1/cobrancas/${c.json.id}/cancelar`)).status).toBe(204);
      expect(ct.chamadas.at(-1)).toMatchObject({ caminho: "/v1/queue-removals", corpo: { referenciaOperacao: ref, documentoCliente: CNPJ } });
      // aprovou mesmo assim (já estava em processamento): fica pago com aviso para estornar
      await aviso({ id: "e5", tipo: "pagamento.aprovado", dados: { referencia: ref, valorCentavos: 700, smartposId: "POS-HML-APROVADO", autorizacao: { codigo: "X", numeroTransacao: "1", dadosFinalizacao: "1|X", tipoPagamento: "debito", dataTransacao: "02122026", horaTransacao: "110100" } } });
      const g = await req("GET", `/v1/cobrancas/${c.json.id}`);
      expect(g.json.status).toBe("pago");
      expect(g.json.motivo).toContain("estorne");
    });
  });
}

describe("Smart POS ConnectTEF: chave de produção e empresas de demonstração no simulador", () => {
  it("demonstração usa a chave de homologação com o CNPJ de teste; as demais, a de produção com o próprio CNPJ", async () => {
    const a = await bancos.SQLite!();
    const usadas: { chave: string | null; caminho: string }[] = [];
    const f = (async (url: string, init?: RequestInit) => {
      usadas.push({ chave: new Headers(init?.headers).get("x-api-key"), caminho: new URL(url).pathname });
      return new Response(JSON.stringify({ smartpos: [] }), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    const nova = async (app: AppCaixai, email: string) =>
      (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: email, nome: "Ana", email, senha: "senha-forte-1" }) })).json()) as { token: string };
    // a empresa de demonstração é criada primeiro para saber o id dela
    const app0 = criarApp(a, { permiteCadastro: true });
    await nova(app0, "demo@m.com");
    const demo = (await a.semTenant((tx) => tx.selectFrom("tenant").select("id").execute()))[0]!.id;
    const app = criarApp(a, { permiteCadastro: true, connecttef: { apiKey: "ctef_prod", webhookToken: WEBHOOK, fetch: f, teste: { apiKey: "ctef_hml", documentoFixo: CNPJ, tenants: [demo] } } });
    const real = await nova(app, "real@m.com");
    await a.semTenant((tx) => tx.updateTable("tenant").set({ documento: "11222333000181" }).where("id", "!=", demo).execute());
    const tkDemo = (await (await app.request("/v1/sessoes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "demo@m.com", senha: "senha-forte-1" }) })).json()) as { token: string };
    const ver = async (tk: string) => (await app.request("/v1/pagamentos/smartpos", { headers: { authorization: `Bearer ${tk}` } })).json();
    expect(await ver(tkDemo.token)).toMatchObject({ disponivel: true, teste: true });
    expect(usadas.at(-1)).toEqual({ chave: "ctef_hml", caminho: `/v1/customers/${CNPJ}/smartpos` });
    expect(await ver(real.token)).toMatchObject({ disponivel: true, teste: false });
    expect(usadas.at(-1)).toEqual({ chave: "ctef_prod", caminho: "/v1/customers/11222333000181/smartpos" });
    await a.fechar();
  });
});
