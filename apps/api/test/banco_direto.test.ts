import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";
import { limparTokens } from "../src/servicos/bancoDireto/http.js";

/** Código de barras de boleto com o DV geral certo. */
function barras(sem43: string) {
  let s = 0;
  let p = 2;
  for (let i = sem43.length - 1; i >= 0; i--) {
    s += Number(sem43[i]) * p;
    p = p === 9 ? 2 : p + 1;
  }
  const r = 11 - (s % 11);
  return sem43.slice(0, 4) + (r === 0 || r > 9 ? 1 : r) + sem43.slice(4);
}

type Init = RequestInit & { tls?: { cert?: string; key?: string } };
/** Inter e Asaas falsos: guardam cada chamada (URL, método, corpo, se veio com certificado). */
function bancosFalsos() {
  const st = {
    chamadas: [] as { url: string; metodo: string; corpo: unknown; mtls: boolean; auth: string | null }[],
    cobs: new Map<string, { status: string; valor: string }>(),
    boletos: new Map<string, { situacao: string; valor: number }>(),
    asaas: new Map<string, { status: string; value: number; deleted?: boolean; billingType: string }>(),
    pagamentos: new Map<string, string>(),
    seq: 0,
    recusarToken: false,
  };
  const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { "content-type": "application/json" } });
  const f = async (url: string, init: Init) => {
    const metodo = String(init.method ?? "GET");
    const corpo = init.body ? (String(init.headers && (init.headers as Record<string, string>)["content-type"]).includes("json") ? JSON.parse(String(init.body)) : String(init.body)) : null;
    const h = (init.headers ?? {}) as Record<string, string>;
    st.chamadas.push({ url, metodo, corpo, mtls: !!init.tls?.cert, auth: h.authorization ?? h.access_token ?? null });
    const u = new URL(url);
    // ---------- Inter ----------
    if (u.host.includes("bancointer") || u.host.includes("uatinter")) {
      if (!init.tls?.cert) return json({ title: "certificado obrigatório" }, 401);
      const p = u.pathname;
      if (p === "/oauth/v2/token") return st.recusarToken ? json({ error: "invalid_client", error_description: "Client inválido" }, 400) : json({ access_token: `TK-${new URLSearchParams(String(corpo)).get("scope")}`, expires_in: 3600 });
      if (p === "/banking/v2/saldo") return json({ disponivel: 1000 });
      let m = p.match(/^\/pix\/v2\/cob\/(\w+)$/);
      if (m) {
        if (metodo === "PUT") {
          st.cobs.set(m[1]!, { status: "ATIVA", valor: (corpo as { valor: { original: string } }).valor.original });
          return json({ txid: m[1], status: "ATIVA", pixCopiaECola: `00020126PIXINTER${m[1]}`, valor: (corpo as { valor: unknown }).valor });
        }
        const cob = st.cobs.get(m[1]!);
        if (metodo === "PATCH") {
          cob!.status = "REMOVIDA_PELO_USUARIO_RECEBEDOR";
          return json({ status: cob!.status });
        }
        return json({ txid: m[1], status: cob?.status, ...(cob?.status === "CONCLUIDA" ? { pix: [{ endToEndId: "E0000000020261203", valor: cob.valor, horario: "2026-12-03T15:00:00Z" }] } : {}) });
      }
      if (p === "/cobranca/v3/cobrancas" && metodo === "POST") {
        const id = `SOL-${++st.seq}`;
        st.boletos.set(id, { situacao: "A_RECEBER", valor: (corpo as { valorNominal: number }).valorNominal });
        return json({ codigoSolicitacao: id });
      }
      m = p.match(/^\/cobranca\/v3\/cobrancas\/([\w-]+)(\/pdf|\/cancelar)?$/);
      if (m) {
        const b = st.boletos.get(m[1]!)!;
        if (m[2] === "/pdf") return json({ pdf: "JVBERi0xLjQ=" });
        if (m[2] === "/cancelar") {
          b.situacao = "CANCELADO";
          return new Response(null, { status: 202 });
        }
        return json({ cobranca: { codigoSolicitacao: m[1], situacao: b.situacao, valorNominal: b.valor, ...(b.situacao === "RECEBIDO" ? { valorTotalRecebido: b.valor, dataSituacao: "2026-12-03" } : {}) }, boleto: { nossoNumero: `NN${m[1]}`, linhaDigitavel: `07790001161${m[1]}`, codigoBarras: `0779${m[1]}` }, pix: { pixCopiaECola: `PIXBOLETO${m[1]}` } });
      }
      if (p === "/banking/v2/extrato/completo") return json({ ultimaPagina: true, transacoes: [{ idTransacao: "T1", dataTransacao: "2026-12-03", tipoOperacao: "C", valor: "19.90", titulo: "Pix recebido", detalhes: { endToEndId: "E0000000020261203", nomePagador: "Maria" } }, { idTransacao: "T2", dataTransacao: "2026-12-03", tipoOperacao: "D", valor: "8.50", titulo: "Tarifa" }] });
      if (p === "/banking/v2/pagamento" && metodo === "POST") {
        const id = `PG-${++st.seq}`;
        st.pagamentos.set(id, "AGENDADO");
        return json({ codigoTransacao: id, statusPagamento: "AGENDADO" });
      }
      if (p === "/banking/v2/pagamento") return json([{ codigoTransacao: u.searchParams.get("codigoTransacao"), statusPagamento: st.pagamentos.get(u.searchParams.get("codigoTransacao")!) }]);
      return json({ title: `rota ${metodo} ${p}` }, 404);
    }
    // ---------- Asaas ----------
    if (u.host.includes("asaas")) {
      if ((init.headers as Record<string, string>).access_token !== "AK-1") return json({ errors: [{ description: "A chave de API informada não pertence a este ambiente" }] }, 401);
      const p = u.pathname.replace("/v3/", "");
      if (p === "finance/balance") return json({ balance: 120.5 });
      if (p === "customers" && metodo === "GET") return json({ data: [] });
      if (p === "customers") return json({ id: `cus_${++st.seq}` });
      if (p === "payments" && metodo === "POST") {
        const id = `pay_${++st.seq}`;
        st.asaas.set(id, { status: "PENDING", value: (corpo as { value: number }).value, billingType: (corpo as { billingType: string }).billingType });
        return json({ id, bankSlipUrl: `https://sandbox.asaas.com/b/${id}` });
      }
      let m = p.match(/^payments\/(\w+)\/(pixQrCode|identificationField)$/);
      if (m) return m[2] === "pixQrCode" ? json({ payload: `00020126PIXASAAS${m[1]}`, encodedImage: "iVBOR" }) : json({ identificationField: `34191.79001 01043.${m[1]}`, nossoNumero: `NN${m[1]}`, barCode: `3419${m[1]}` });
      m = p.match(/^payments\/(\w+)$/);
      if (m) {
        const c = st.asaas.get(m[1]!)!;
        if (metodo === "DELETE") {
          c.deleted = true;
          return json({ deleted: true });
        }
        return json({ id: m[1], ...c });
      }
      if (p === "financialTransactions") return json({ hasMore: false, data: [{ id: "ft_1", value: 19.9, type: "PAYMENT_RECEIVED", date: "2026-12-03", description: "Cobrança recebida", paymentId: "pay_1" }] });
      if (p === "bill/simulate") return json({ bankSlipInfo: { value: 150, dueDate: "2026-12-10", beneficiaryName: "Distribuidora Sul", beneficiaryCpfCnpj: "11222333000181" }, fee: 0 });
      if (p === "bill") {
        const id = `bill_${++st.seq}`;
        st.pagamentos.set(id, "PENDING");
        return json({ id, status: "PENDING" });
      }
      m = p.match(/^bill\/(\w+)$/);
      if (m) return json({ id: m[1], status: st.pagamentos.get(m[1]!) });
      return json({ errors: [{ description: `rota ${p}` }] }, 404);
    }
    return json({ erro: "host" }, 404);
  };
  return { st, f };
}

describe("conexão direta com a API do banco (spec 95): segunda opção ao lado da NeXT", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  let tenant: string;
  let cliente: string;
  const bf = bancosFalsos();
  const contas: Record<string, string> = {};
  const req = async (m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const t = await r.text();
    return { status: r.status, json: t ? (() => { try { return JSON.parse(t); } catch { return t; } })() : null };
  };
  const titulo = async (valor: number, venc: string) => {
    const loja = (await req("GET", "/v1/eu")).json.lojas[0];
    const id = crypto.randomUUID();
    await a.emTenant(tenant, (tx) => tx.insertInto("titulo_receber").values({ id, tenant_id: tenant, loja_id: loja, cliente_id: cliente, origem_tipo: "venda", origem_id: crypto.randomUUID(), parcela: 1, parcelas: 1, vencimento: venc, valor, status: "aberto", momento: Date.UTC(2026, 11, 3, 15), forma: "boleto", boleto_status: "a_emitir", boleto_ref: null, boleto_linha: null, boleto_codbarras: null, boleto_url: null, boleto_emitido_em: null, conta_pagamento_id: null, ...a.controle() } as never).execute());
    return id;
  };
  const pem = Buffer.from("-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n").toString("base64");
  const key = Buffer.from("-----BEGIN PRIVATE KEY-----\nMIIE\n-----END PRIVATE KEY-----\n").toString("base64");

  beforeAll(async () => {
    limparTokens();
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => Date.UTC(2026, 11, 3, 15) });
    app = criarApp(a, { permiteCadastro: true, bancoDireto: { chave: Buffer.alloc(32, 7), fetch: bf.f as never, dorme: async () => undefined, hoje: () => "2026-12-03" } });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Loja Direta", nome: "Dona", email: "dona@direta.com", senha: "senha-forte-1" }) })).json()).token;
    tenant = (await a.semTenant((tx) => tx.selectFrom("tenant").select("id").where("nome", "=", "Loja Direta").executeTakeFirstOrThrow())).id;
    await a.semTenant((tx) => tx.updateTable("tenant").set({ documento: "11222333000181" }).where("id", "=", tenant).execute());
    cliente = (await req("POST", "/v1/clientes", { nome: "Mercearia do Zé", documento: "52998224725", email: "ze@m.com" })).json.id;
    await a.emTenant(tenant, (tx) => tx.updateTable("cliente").set({ endereco_json: JSON.stringify({ logradouro: "Rua 10", numero: "20", bairro: "Centro", municipio: "Goiânia", uf: "GO", cep: "74000000" }) }).where("id", "=", cliente).execute());
  });
  afterAll(async () => a.fechar());

  it("tela mostra as duas opções: NeXT desligada aqui, direta ligada com o catálogo", async () => {
    const r = (await req("GET", "/v1/bancos")).json;
    expect(r.ligado).toBe(false);
    expect(r.direto_ligado).toBe(true);
    expect(r.catalogo_direto.map((b: { id: string }) => b.id)).toEqual(expect.arrayContaining(["inter", "asaas", "bb", "sicoob", "itau"]));
  });

  it("conectar: confere campos, testa no banco e só grava se o banco respondeu", async () => {
    expect((await req("POST", "/v1/bancos/direto/conectar", { banco: "inter", chave_pix: "11222333000181" })).json.mensagem).toContain("Client ID");
    bf.st.recusarToken = true;
    const ruim = await req("POST", "/v1/bancos/direto/conectar", { banco: "inter", chave_pix: "11222333000181", client_id: "cid", client_secret: "sec", cert_cer: pem, cert_key: key });
    expect(ruim.status).toBe(422);
    expect(ruim.json.mensagem).toContain("Client inválido");
    bf.st.recusarToken = false;
    const ok = await req("POST", "/v1/bancos/direto/conectar", { banco: "inter", ambiente: "sandbox", chave_pix: "11222333000181", client_id: "cid", client_secret: "sec", cert_cer: pem, cert_key: key });
    expect(ok.status, JSON.stringify(ok.json)).toBe(201);
    expect(ok.json).toMatchObject({ via: "direto", capacidades: expect.arrayContaining(["pix", "boleto", "extrato", "pagar"]), teste: "saldo consultado" });
    contas.inter = ok.json.id;
    // credencial cifrada no banco de dados; o certificado foi usado na chamada (mTLS)
    const k = await a.emTenant(tenant, (tx) => tx.selectFrom("conta_pagamento").select(["provedor", "token_cifrado"]).where("id", "=", contas.inter!).executeTakeFirstOrThrow());
    expect(k.provedor).toBe("banco");
    expect(k.token_cifrado).not.toContain("sec");
    expect(bf.st.chamadas.every((c) => !c.url.includes("bancointer") && !c.url.includes("uatinter") ? true : c.mtls)).toBe(true);
    const lista = (await req("GET", "/v1/bancos")).json.contas;
    expect(lista[0]).toMatchObject({ via: "direto", banco: "inter", ambiente: "sandbox", situacao: "ok" });
  });

  it("Pix: cria no banco (PUT /cob), consulta paga e baixa; cancelar remove no banco", async () => {
    const c = await req("POST", "/v1/cobrancas", { tipo: "pix", valor: 1990, descricao: "Venda 7", origem_tipo: "venda" });
    expect(c.json.modo, JSON.stringify(c.json)).toBe("banco");
    expect(c.json.qr_code).toContain("PIXINTER");
    const txid = [...bf.st.cobs.keys()][0]!;
    expect(bf.st.cobs.get(txid)).toEqual({ status: "ATIVA", valor: "19.90" });
    expect((await req("GET", `/v1/cobrancas/${c.json.id}`)).json.status).toBe("pendente");
    bf.st.cobs.get(txid)!.status = "CONCLUIDA";
    expect((await req("GET", `/v1/cobrancas/${c.json.id}`)).json.status).toBe("pago");
    const c2 = await req("POST", "/v1/cobrancas", { tipo: "pix", valor: 500, descricao: "Venda 8", origem_tipo: "venda" });
    expect((await req("POST", `/v1/cobrancas/${c2.json.id}/cancelar`)).status).toBe(204);
    expect([...bf.st.cobs.values()].at(-1)!.status).toBe("REMOVIDA_PELO_USUARIO_RECEBEDOR");
  });

  it("boleto: emite pelo Inter (linha, Pix e PDF), atualiza pago e baixa; cancela; alterar explica", async () => {
    const t = await titulo(15000, "2026-12-28");
    const e = await req("POST", `/v1/receber/titulos/${t}/boleto`);
    expect(e.status, JSON.stringify(e.json)).toBe(201);
    expect(e.json).toMatchObject({ nosso_numero: "NNSOL-1", pdf: true });
    const emit = bf.st.chamadas.find((x) => x.url.endsWith("/cobranca/v3/cobrancas") && x.metodo === "POST")!;
    expect(emit.corpo).toMatchObject({ valorNominal: 150, dataVencimento: "2026-12-28", pagador: { cpfCnpj: "52998224725", tipoPessoa: "FISICA", cidade: "Goiânia" }, multa: { codigo: "PERCENTUAL", taxa: 2 } });
    expect(emit.auth).toBe("Bearer TK-boleto-cobranca.write");
    expect((await req("POST", `/v1/receber/titulos/${t}/boleto/alterar`, { valor: 16000 })).json.erro).toBe("alterar_direto");
    bf.st.boletos.get("SOL-1")!.situacao = "RECEBIDO";
    const at = await req("POST", `/v1/receber/titulos/${t}/boleto/atualizar`);
    expect(at.json).toMatchObject({ pago: true, baixou: true, valor_pago: 15000 });
    const t2 = await titulo(9000, "2026-12-30");
    await req("POST", `/v1/receber/titulos/${t2}/boleto`);
    expect((await req("POST", `/v1/receber/titulos/${t2}/boleto/cancelar`)).status).toBe(204);
    expect(bf.st.boletos.get("SOL-2")!.situacao).toBe("CANCELADO");
    // rotina de baixa: emitido e pago no banco -> baixa sozinho
    const t3 = await titulo(7000, "2026-12-30");
    await req("POST", `/v1/receber/titulos/${t3}/boleto`);
    bf.st.boletos.get("SOL-3")!.situacao = "PAGO";
    expect(await app.bancos.baixarBoletos()).toBe(1);
  });

  it("conciliação: importa o extrato do Inter e casa o Pix pelo EndToEndId", async () => {
    const r = await req("POST", "/v1/conciliacao/importar");
    expect(r.json).toMatchObject({ novos: 2, casados: 1 });
    expect((await req("POST", "/v1/conciliacao/importar")).json.novos).toBe(0);
  });

  it("pagar conta: consulta, pede, aprovar sozinho exige digitar o valor, limite trava, o banco agenda e a rotina baixa", async () => {
    const id = (await req("POST", "/v1/pagar", { descricao: "Distribuidora Sul", valor: 15000, vencimento: "2026-12-10" })).json.ids[0];
    const linha = barras("0779" + "1500" + "0000015000" + "1234567890123456789012345");
    const cons = await req("POST", `/v1/pagar/${id}/banco-direto/consultar`, { conta_id: contas.inter, linha });
    expect(cons.json).toMatchObject({ valor: 15000 });
    const sol = await req("POST", `/v1/pagar/${id}/banco-direto/solicitar`, { conta_id: contas.inter, linha });
    expect(sol.json).toMatchObject({ status: "aprovacao", valor: 15000, diferenca: 0 });
    expect((await req("POST", `/v1/pagar/${id}/banco-direto/solicitar`, { conta_id: contas.inter, linha })).json.erro).toBe("ja_pedido");
    expect((await req("POST", `/v1/pagar/${id}/banco-direto/aprovar`, {})).json.erro).toBe("confirme_valor");
    await req("PUT", `/v1/pagar/banco-direto/contas/${contas.inter}`, { ativo: true, limite_pagamento: 10000, limite_dia: null });
    expect((await req("POST", `/v1/pagar/${id}/banco-direto/aprovar`, { valor_digitado: 15000 })).json.erro).toBe("limite_pagamento");
    await req("PUT", `/v1/pagar/banco-direto/contas/${contas.inter}`, { ativo: true, limite_pagamento: null, limite_dia: null });
    const ap = await req("POST", `/v1/pagar/${id}/banco-direto/aprovar`, { valor_digitado: 15000 });
    expect(ap.json, JSON.stringify(ap.json)).toMatchObject({ status: "agendado", situacao: "agendado" });
    const pg = bf.st.chamadas.find((x) => x.url.endsWith("/banking/v2/pagamento") && x.metodo === "POST")!;
    expect(pg.corpo).toMatchObject({ valorPagar: "150.00", dataPagamento: "2026-12-03" });
    bf.st.pagamentos.set(ap.json.banco_id, "REALIZADO");
    expect(await app.bancos.conferirPagamentos()).toBe(1);
    const t = await a.emTenant(tenant, (tx) => tx.selectFrom("titulo_pagar").select(["status", "pagfor_status"]).where("id", "=", id).executeTakeFirstOrThrow());
    expect(t).toEqual({ status: "pago", pagfor_status: "pago" });
  });

  it("Asaas: só a chave de API, sem certificado; Pix, boleto, extrato e pagar conta", async () => {
    expect((await req("POST", "/v1/bancos/direto/conectar", { banco: "asaas", ambiente: "sandbox", api_key: "ERRADA" })).json.mensagem).toContain("não pertence a este ambiente");
    const ok = await req("POST", "/v1/bancos/direto/conectar", { banco: "asaas", ambiente: "sandbox", api_key: "AK-1" });
    expect(ok.status, JSON.stringify(ok.json)).toBe(201);
    expect(ok.json.teste).toBe("saldo R$ 120.50");
    contas.asaas = ok.json.id;
    expect(bf.st.chamadas.filter((c) => c.url.includes("asaas")).every((c) => !c.mtls)).toBe(true);
    // o Asaas virou a conta do Pix e do boleto da loja
    const c = await req("POST", "/v1/cobrancas", { tipo: "pix", valor: 2500, descricao: "Venda 9", origem_tipo: "venda" });
    expect(c.json.qr_code).toContain("PIXASAAS");
    const asaasId = [...bf.st.asaas.keys()].at(-1)!;
    expect(bf.st.asaas.get(asaasId)).toMatchObject({ billingType: "PIX", value: 25 });
    bf.st.asaas.get(asaasId)!.status = "RECEIVED";
    expect((await req("GET", `/v1/cobrancas/${c.json.id}`)).json.status).toBe("pago");
    const t = await titulo(4000, "2026-12-29");
    const e = await req("POST", `/v1/receber/titulos/${t}/boleto`);
    expect(e.json.linha_digitavel).toContain("34191");
    const id = (await req("POST", "/v1/pagar", { descricao: "Luz", valor: 15000, vencimento: "2026-12-10" })).json.ids[0];
    const linha = barras("2379" + "1500" + "0000015000" + "1234567890123456789012345");
    expect((await req("POST", `/v1/pagar/${id}/banco-direto/consultar`, { conta_id: contas.asaas, linha })).json).toMatchObject({ valor: 15000, beneficiario: "Distribuidora Sul" });
    await req("POST", `/v1/pagar/${id}/banco-direto/solicitar`, { conta_id: contas.asaas, linha });
    const ap = await req("POST", `/v1/pagar/${id}/banco-direto/aprovar`, { valor_digitado: 15000 });
    expect(ap.json.status).toBe("agendado");
    expect((await req("POST", "/v1/conciliacao/importar")).json.novos).toBeGreaterThanOrEqual(1);
    // desconectar tira a conta do Pix e do boleto da loja
    expect((await req("DELETE", `/v1/bancos/${contas.asaas}`)).status).toBe(204);
    expect((await req("POST", "/v1/cobrancas", { tipo: "pix", valor: 100, descricao: "Venda 10", origem_tipo: "venda" })).json.modo).not.toBe("banco");
  });
});
