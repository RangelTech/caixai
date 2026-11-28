import { PGlite } from "@electric-sql/pglite";
import { abrirSqliteNode, criarArmazem, gerarDdl, kyselyPglite, type Armazem } from "@caixai/db";
import { uuidv7 } from "@caixai/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

const AGORA = Date.UTC(2026, 10, 27, 14, 0);
const bancos: Record<string, () => Promise<Armazem>> = {
  SQLite: async () =>
    criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, {
      no: "nuvem",
      agora: () => AGORA,
    }),
  Postgres: async () => {
    const pgl = new PGlite();
    for (const s of gerarDdl("postgres")) await pgl.exec(s);
    return criarArmazem("postgres", kyselyPglite(pgl), {
      no: "nuvem",
      agora: () => AGORA,
    });
  },
};
const TOKEN_MP = "APP_USR-1234567890123456-112726-abcdefabcdefabcdefabcdef-99887766";

/** Mercado Pago de mentira: guarda os pagamentos criados e deixa o teste aprovar. */
function mpFalso() {
  const ordens = new Map<string, { status: string; external_reference: string; amount: string; terminal: string }>();
  const pagamentos = new Map<
    string,
    {
      status: string;
      external_reference: string;
      transaction_amount: number;
      payment_type_id?: string;
    }
  >();
  const chamadas: {
    metodo: string;
    url: string;
    corpo: unknown;
    auth: string | null;
    idem: string | null;
  }[] = [];
  let seq = 5000;
  const f = (async (url: string, init?: RequestInit) => {
    const h = new Headers(init?.headers);
    const corpo = init?.body ? JSON.parse(String(init.body)) : null;
    chamadas.push({
      metodo: init?.method ?? "GET",
      url,
      corpo,
      auth: h.get("authorization"),
      idem: h.get("x-idempotency-key"),
    });
    const resp = (s: number, j: unknown) =>
      new Response(JSON.stringify(j), {
        status: s,
        headers: { "content-type": "application/json" },
      });
    if (h.get("authorization") !== `Bearer ${TOKEN_MP}`) return resp(401, { message: "invalid access token" });
    const u = new URL(url);
    if (u.pathname === "/users/me") return resp(200, { nickname: "PADARIAZE" });
    if (u.pathname === "/v1/payments" && init?.method === "POST") {
      const id = String(++seq);
      pagamentos.set(id, {
        status: "pending",
        external_reference: corpo.external_reference,
        transaction_amount: corpo.transaction_amount,
      });
      return resp(201, {
        id: Number(id),
        status: "pending",
        point_of_interaction: {
          transaction_data: {
            qr_code: `00020126PIX${id}`,
            qr_code_base64: "iVBORw0KGgo=",
            ticket_url: `https://mp/t/${id}`,
          },
        },
      });
    }
    if (u.pathname === "/checkout/preferences")
      return resp(201, {
        id: "pref-1",
        init_point: "https://www.mercadopago.com.br/checkout/v1/redirect?pref_id=pref-1",
      });
    if (u.pathname === "/terminals/v1/list") return resp(200, { data: { terminals: [{ id: "NEWLAND_N950__N950NCB801293324", operating_mode: "PDV" }] } });
    if (u.pathname === "/v1/orders" && init?.method === "POST") {
      const id = `ORD${++seq}`;
      ordens.set(id, { status: "at_terminal", external_reference: corpo.external_reference, amount: corpo.transactions.payments[0].amount, terminal: corpo.config.point.terminal_id });
      return resp(201, { id, status: "created" });
    }
    const mo = u.pathname.match(/^\/v1\/orders\/(ORD\d+)(\/cancel)?$/);
    if (mo) {
      const o = ordens.get(mo[1]!)!;
      if (mo[2]) return (o.status = "canceled"), resp(200, { id: mo[1], status: "canceled" });
      return resp(200, { id: mo[1], status: o.status, external_reference: o.external_reference, transactions: { payments: [{ amount: o.amount, paid_amount: o.amount, payment_method: { type: "debit_card" } }] } });
    }
    const m = u.pathname.match(/^\/v1\/payments\/(\d+)$/);
    if (m) {
      const p = pagamentos.get(m[1]!);
      return p ? resp(200, { id: Number(m[1]), ...p }) : resp(404, { message: "not found" });
    }
    return resp(404, { message: "?" });
  }) as typeof fetch;
  return { f, pagamentos, chamadas, ordens };
}

for (const [nome, fabrica] of Object.entries(bancos)) {
  describe(`Pagamentos Mercado Pago (${nome})`, () => {
    let a: Armazem;
    let app: AppCaixai;
    let tk: string;
    const mp = mpFalso();
    const req = async (m: string, c: string, corpo?: unknown, t: string | null = tk) => {
      const r = await app.request(c, {
        method: m,
        headers: {
          "content-type": "application/json",
          ...(t ? { authorization: `Bearer ${t}` } : {}),
        },
        ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}),
      });
      const txt = await r.text();
      return { status: r.status, json: txt ? JSON.parse(txt) : null };
    };

    beforeAll(async () => {
      a = await fabrica();
      app = criarApp(a, {
        permiteCadastro: true,
        pagamentos: {
          chave: new Uint8Array(32).fill(7),
          urlPublica: "https://api.caixai.test/",
          fetch: mp.f,
        },
      });
      tk = (
        await (
          await app.request("/v1/empresas", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              empresa: "Padaria do Zé",
              nome: "Zé",
              email: "ze@p.com",
              senha: "senha-forte-1",
            }),
          })
        ).json()
      ).token;
    });
    afterAll(async () => a.fechar());

    it("sem conta ligada: modo simulado, confirma à mão", async () => {
      expect((await req("GET", "/v1/pagamentos/status")).json.modo).toBe("simulado");
      const c = await req("POST", "/v1/cobrancas", {
        tipo: "pix",
        valor: 1250,
        descricao: "Venda balcão",
      });
      expect(c.status, JSON.stringify(c.json)).toBe(201);
      expect(c.json).toMatchObject({ modo: "simulado", status: "pendente" });
      expect(c.json.qr_code).toContain("CAIXAI-TESTE");
      expect(mp.chamadas).toHaveLength(0);
      expect((await req("POST", `/v1/cobrancas/${c.json.id}/simular-pago`)).status).toBe(204);
      expect((await req("GET", `/v1/cobrancas/${c.json.id}`)).json.status).toBe("pago");
      expect((await req("POST", `/v1/cobrancas/${c.json.id}/simular-pago`)).json.erro).toBe("nao_pendente");
    });

    it("liga a conta: token conferido no Mercado Pago e guardado cifrado", async () => {
      expect((await req("PUT", "/v1/pagamentos/config", { token: "qualquer" })).status).toBe(422);
      const ruim = await req("PUT", "/v1/pagamentos/config", {
        token: "APP_USR-0000000000000000-errado-errado-errado",
      });
      expect(ruim.status).toBe(422);
      expect(ruim.json.mensagem).toContain("recusou o token");
      const r = await req("PUT", "/v1/pagamentos/config", { token: TOKEN_MP });
      expect(r.json).toEqual({ modo: "mercadopago", conta: "PADARIAZE" });
      const cf = await req("GET", "/v1/pagamentos/config");
      expect(cf.json).toMatchObject({
        modo: "mercadopago",
        conta: "PADARIAZE",
      });
      expect(JSON.stringify(cf.json)).not.toContain(TOKEN_MP);
      const linha = await a.semTenant((tx) => tx.selectFrom("config_pagamento").select("token_cifrado").executeTakeFirstOrThrow());
      expect(linha.token_cifrado).not.toContain(TOKEN_MP);
    });

    it("Pix real: cria no Mercado Pago, aviso reconsulta e só aprova o pagamento certo", async () => {
      const c = await req("POST", "/v1/cobrancas", {
        tipo: "pix",
        valor: 4590,
        descricao: "Pedido 12",
      });
      expect(c.json).toMatchObject({
        modo: "mercadopago",
        status: "pendente",
        qr_base64: "iVBORw0KGgo=",
      });
      const criada = mp.chamadas.find((x) => x.url.endsWith("/v1/payments"))!;
      expect(criada.corpo).toMatchObject({
        transaction_amount: 45.9,
        payment_method_id: "pix",
        external_reference: c.json.id,
      });
      expect(criada.idem).toBe(c.json.id);
      const aviso = (criada.corpo as { notification_url: string }).notification_url;
      expect(aviso).toMatch(/^https:\/\/api\.caixai\.test\/v1\/webhooks\/mercadopago\?c=[A-Za-z0-9_-]{24}$/);
      const caminho = aviso.replace("https://api.caixai.test", "");
      const pid = [...mp.pagamentos.keys()].at(-1)!;

      // aviso que mente (diz aprovado no corpo) não muda nada: o MP ainda diz pending
      expect(
        (
          await req(
            "POST",
            caminho,
            {
              type: "payment",
              action: "payment.updated",
              data: { id: pid },
              status: "approved",
            },
            null,
          )
        ).status,
      ).toBe(200);
      expect((await req("GET", `/v1/cobrancas/${c.json.id}`)).json.status).toBe("pendente");

      // pagamento de OUTRA cobrança aprovado não paga esta
      mp.pagamentos.set("777", {
        status: "approved",
        external_reference: "outra-coisa",
        transaction_amount: 45.9,
      });
      await req("POST", caminho, { data: { id: "777" } }, null);
      expect((await req("GET", `/v1/cobrancas/${c.json.id}`)).json.status).toBe("pendente");

      mp.pagamentos.get(pid)!.status = "approved";
      await req("POST", caminho, { type: "payment", data: { id: pid } }, null);
      const pago = await req("GET", `/v1/cobrancas/${c.json.id}`);
      expect(pago.json).toMatchObject({ status: "pago", pago_em: AGORA });
    });

    it("sem aviso, a tela consultando já descobre o pagamento", async () => {
      const c = await req("POST", "/v1/cobrancas", {
        tipo: "pix",
        valor: 1000,
        descricao: "Mesa 4",
      });
      const pid = [...mp.pagamentos.keys()].at(-1)!;
      expect((await req("GET", `/v1/cobrancas/${c.json.id}`)).json.status).toBe("pendente");
      mp.pagamentos.get(pid)!.status = "approved";
      expect((await req("GET", `/v1/cobrancas/${c.json.id}`)).json.status).toBe("pago");
      // cobrança real não aceita confirmação à mão
      const c2 = await req("POST", "/v1/cobrancas", {
        tipo: "pix",
        valor: 1000,
        descricao: "Mesa 5",
      });
      expect((await req("POST", `/v1/cobrancas/${c2.json.id}/simular-pago`)).json.erro).toBe("nao_simulado");
      expect((await req("POST", `/v1/cobrancas/${c2.json.id}/cancelar`)).status).toBe(204);
      expect((await req("GET", `/v1/cobrancas/${c2.json.id}`)).json.status).toBe("cancelado");
    });

    it("link de pagamento e lista; aviso com token inventado é ignorado", async () => {
      const l = await req("POST", "/v1/cobrancas", {
        tipo: "link",
        valor: 25000,
        descricao: "Parcela 2 do João",
      });
      expect(l.json.link).toContain("mercadopago.com.br/checkout");
      const lista = await req("GET", "/v1/cobrancas");
      expect(lista.json.length).toBeGreaterThanOrEqual(5);
      expect((await req("POST", "/v1/webhooks/mercadopago?c=inventadoinventado123", { data: { id: "1" } }, null)).status).toBe(200);
      expect((await req("POST", "/v1/webhooks/mercadopago", {}, null)).status).toBe(200);
    });

    it("link de parcela do crediário pago: baixa sozinha, sem ninguém na tela", async () => {
      const prod = (await req("POST", "/v1/produtos", { descricao: "Bolo", preco: 10000 })).json.id;
      const cli = (
        await req("POST", "/v1/clientes", {
          nome: "João Silva",
          limite_credito: 50000,
          email: "joao@x.com",
        })
      ).json.id;
      await req("POST", "/v1/caixa/abrir", { valor_abertura: 0 });
      const v = await req("POST", "/v1/vendas", {
        id: uuidv7(),
        cliente_id: cli,
        itens: [{ produto_id: prod, quantidade: 1000 }],
        pagamentos: [{ forma: "crediario", valor: 10000 }],
        crediario: { parcelas: 1, primeiro_vencimento: "2026-12-10" },
      });
      expect(v.status, JSON.stringify(v.json)).toBe(201);
      const l = await req("POST", "/v1/cobrancas", {
        tipo: "link",
        valor: 10000,
        descricao: "Parcela do João",
        origem_tipo: "titulo",
        cliente_id: cli,
      });
      expect(l.status, JSON.stringify(l.json)).toBe(201);
      const pref = mp.chamadas.filter((x) => x.url.endsWith("/checkout/preferences")).at(-1)!;
      const caminho = (pref.corpo as { notification_url: string }).notification_url.replace("https://api.caixai.test", "");
      mp.pagamentos.set("888", {
        status: "approved",
        external_reference: l.json.id,
        transaction_amount: 100,
        payment_type_id: "credit_card",
      });
      await req("POST", caminho, { type: "payment", data: { id: "888" } }, null);
      expect((await req("GET", `/v1/cobrancas/${l.json.id}`)).json.status).toBe("pago");
      const t = (await req("GET", `/v1/receber/titulos?cliente_id=${cli}`)).json;
      expect(t[0]).toMatchObject({ saldo: 0, situacao: "pago" });
      expect(t[0].baixas[0]).toMatchObject({
        forma: "cartao_credito",
        total_recebido: 10000,
      });
      // aviso repetido não dá baixa duas vezes
      await req("POST", caminho, { type: "payment", data: { id: "888" } }, null);
      expect((await req("GET", `/v1/receber/titulos?cliente_id=${cli}`)).json[0].baixas).toHaveLength(1);
    });

    it("maquininha Point: escolhe o terminal, manda o valor, paga no débito; cancelar cancela a ordem", async () => {
      const sp = await req("POST", "/v1/cobrancas", { tipo: "point", valor: 3100, descricao: "Venda" });
      expect(sp.json?.erro, JSON.stringify(sp.json)).toBe("sem_point");
      const t = (await req("GET", "/v1/pagamentos/terminais")).json;
      expect(t.terminais[0].id).toBe("NEWLAND_N950__N950NCB801293324");
      await req("PUT", "/v1/pagamentos/point", { terminal_id: t.terminais[0].id });
      expect((await req("GET", "/v1/pagamentos/status")).json).toMatchObject({ modo: "mercadopago", point: true });
      const c = await req("POST", "/v1/cobrancas", { tipo: "point", valor: 3100, descricao: "Venda" });
      expect(c.status, JSON.stringify(c.json)).toBe(201);
      const ord = [...mp.ordens.entries()].at(-1)!;
      expect(ord[1]).toMatchObject({ amount: "31.00", terminal: "NEWLAND_N950__N950NCB801293324", external_reference: c.json.id });
      expect((await req("GET", `/v1/cobrancas/${c.json.id}`)).json.status).toBe("pendente");
      ord[1].status = "processed";
      expect((await req("GET", `/v1/cobrancas/${c.json.id}`)).json.status).toBe("pago");
      const c2 = await req("POST", "/v1/cobrancas", { tipo: "point", valor: 500, descricao: "Venda 2" });
      expect((await req("POST", `/v1/cobrancas/${c2.json.id}/cancelar`)).status).toBe(204);
      expect([...mp.ordens.values()].at(-1)!.status).toBe("canceled");
    });

    it("várias maquininhas: nome, escolha do aparelho e padrão da loja", async () => {
      const padrao = "NEWLAND_N950__N950NCB801293324";
      const pm = await req("PUT", `/v1/pagamentos/maquininhas/${padrao}`, { nome: "Caixa 1" });
      expect(pm.status, JSON.stringify(pm.json)).toBe(200);
      await req("PUT", "/v1/pagamentos/maquininhas/PAX_A910__TOTEM0001", { nome: "Totem" });
      const l = (await req("GET", "/v1/pagamentos/maquininhas")).json;
      expect(l).toMatchObject({ padrao, deste_caixa: null });
      expect(l.maquininhas.map((m: { nome: string }) => m.nome)).toEqual(["Caixa 1", "Totem"]);
      expect((await req("GET", "/v1/pagamentos/terminais")).json.terminais[0]).toMatchObject({ nome: "Caixa 1" });
      // o totem escolheu a dele
      await req("POST", "/v1/cobrancas", { tipo: "point", valor: 900, descricao: "Totem", point_id: "PAX_A910__TOTEM0001" });
      expect([...mp.ordens.values()].at(-1)!.terminal).toBe("PAX_A910__TOTEM0001");
      // maquininha que não é da loja: cai na padrão
      await req("POST", "/v1/cobrancas", { tipo: "point", valor: 900, descricao: "Outra", point_id: "OUTRA_LOJA__9999" });
      expect([...mp.ordens.values()].at(-1)!.terminal).toBe(padrao);
      // caixa inexistente não prende
      expect((await req("PUT", "/v1/pagamentos/maquininhas/PAX_A910__TOTEM0001", { nome: "Totem", terminal_id: "01900000-0000-7000-8000-000000000000" })).json.erro).toBe("caixa_inexistente");
    });

    it("desliga a conta e volta ao simulado", async () => {
      expect((await req("PUT", "/v1/pagamentos/config", { token: null })).json.modo).toBe("simulado");
      expect((await req("GET", "/v1/pagamentos/status")).json.modo).toBe("simulado");
    });
  });
}
