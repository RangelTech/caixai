import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";
import { contaDireta } from "../src/servicos/bancoDireto/contas.js";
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
    asaas: new Map<string, { ref?: string | undefined; dueDate?: string | undefined; status: string; value: number; deleted?: boolean; billingType: string }>(),
    pagamentos: new Map<string, string>(),
    seq: 0,
    recusarToken: false,
    semChavePix: false,
    /** o BB responde erro depois de registrar (resposta perdida) */
    bbPerdeResposta: false,
    bb: new Map<string, { estado: number; corpo: Record<string, unknown> }>(),
    sicoob: new Map<string, { situacao: string; corpo: Record<string, unknown> }>(),
    /** resposta lenta do pagamento (para testar dois cliques) */
    demora: 0,
    semResposta: false,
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
      if (p === "/banking/v2/pix" && metodo === "POST") {
        const id = `PX-${++st.seq}`;
        st.pagamentos.set(id, "ENVIADO");
        return json({ codigoSolicitacao: id, tipoRetorno: "PROCESSADO" });
      }
      if (p.startsWith("/banking/v2/pix/")) return json({ transacaoPix: { status: st.pagamentos.get(p.slice(16)) } });
      if (p === "/banking/v2/pagamento" && metodo === "POST") {
        if (st.demora) await new Promise((r) => setTimeout(r, st.demora));
        if (st.semResposta) return json({ title: "indisponível" }, 503);
        const id = `PG-${++st.seq}`;
        st.pagamentos.set(id, "AGENDADO");
        return json({ codigoTransacao: id, statusPagamento: "AGENDADO" });
      }
      if (p === "/banking/v2/pagamento") return json([{ codigoTransacao: u.searchParams.get("codigoTransacao"), statusPagamento: st.pagamentos.get(u.searchParams.get("codigoTransacao")!) }]);
      return json({ title: `rota ${metodo} ${p}` }, 404);
    }
    // ---------- Sicoob ----------
    if (u.host.includes("sicoob")) {
      const p = u.pathname.replace("/sicoob/sandbox", "");
      if (p.endsWith("/openid-connect/token")) return init.tls?.cert && !String(corpo).includes("client_secret") ? json({ access_token: "TK-SIC", expires_in: 300 }) : json({ error: "invalid_client" }, 401);
      if (!h.client_id || !h.authorization) return json({ mensagens: [{ mensagem: "sem client_id" }] }, 401);
      if (p === "/pix-pagamentos/v2/pagamentos" && metodo === "POST") return json({ endToEndId: `E02038232202612031500${String(++st.seq).padStart(11, "0")}`, proprietario: { identificador: "***.123.456-**", nome: "Fornecedor" } });
      if (p === "/pix-pagamentos/v2/pagamentos/confirmacao" && metodo === "POST") {
        const c = corpo as { endToEndId: string };
        st.pagamentos.set(c.endToEndId, "EM_PROCESSAMENTO");
        return json({ endToEndId: c.endToEndId, estado: "EM_PROCESSAMENTO", valor: 42 });
      }
      if (p.startsWith("/pix-pagamentos/v2/pagamentos/")) {
        const e = p.split("/").at(-1)!;
        return json({ endToEndId: e, estado: st.pagamentos.get(e) ?? "NÃO_REALIZADO" });
      }
      if (p.startsWith("/conta-corrente/v4/extrato/")) return json({ resultado: { saldoAtual: "10", transacoes: p.endsWith("/12/2026") ? [{ transactionId: "SC1", tipo: "CREDITO", valor: "33.40", dataLote: "2026-12-03", descricao: "PIX RECEB" }, { tipo: "DEBITO", valor: "5.00", data: "2026-12-03T10:00:00", descricao: "TARIFA" }, { tipo: "DEBITO", valor: "5.00", data: "2026-12-03T10:00:00", descricao: "TARIFA" }] : [] } });
      if (p === "/cobranca-bancaria/v3/boletos" && metodo === "POST") {
        const n = String(9000 + ++st.seq);
        st.sicoob.set(n, { situacao: "EM ABERTO", corpo: corpo as Record<string, unknown> });
        return json({ resultado: { nossoNumero: Number(n), linhaDigitavel: `75691${n}`, codigoBarras: `7569${n}`, qrCode: `PIXSICOOB${n}` } });
      }
      const n = u.searchParams.get("nossoNumero") ?? p.split("/")[4]!;
      if (p.endsWith("/segunda-via")) return json({ resultado: { pdfBoleto: "JVBERi0xLjQ=" } });
      if (p.endsWith("/baixar")) {
        st.sicoob.get(n)!.situacao = "BAIXADO";
        return new Response(null, { status: 204 });
      }
      const b = st.sicoob.get(n)!;
      return json({ resultado: [{ nossoNumero: Number(n), situacaoBoleto: b.situacao, ...(b.situacao === "LIQUIDADO" ? { listaHistorico: [{ tipoHistorico: 1, descricaoHistorico: "ENTRADA" }, { tipoHistorico: 6, descricaoHistorico: "LIQUIDAÇÃO COMPENSAÇÃO - R$ 1.250,00", dataHistorico: "2026-12-03T00:00:00" }] } : {}) }] });
    }
    // ---------- Banco do Brasil ----------
    if (u.host.endsWith("bb.com.br")) {
      const p = u.pathname;
      if (p === "/oauth/token") return h.authorization?.startsWith("Basic ") ? json({ access_token: "TK-BB", expires_in: 600 }) : json({ error: "invalid_client" }, 401);
      if (u.searchParams.get("gw-dev-app-key") !== "DEVKEY") return json({ message: "sem app key" }, 401);
      if (u.host.includes("extratos.mtls")) {
        if (!init.tls?.cert) return json({ message: "No client certificate provided" }, 401);
        if (u.searchParams.get("numeroPaginaSolicitacao") === "2") return json({ numeroPaginaProximo: 0, listaLancamento: [{ codigoHistorico: 999, indicadorSinalLancamento: "C", valorLancamento: 99, dataLancamento: 3122026 }] });
        return json({ numeroPaginaProximo: 2, listaLancamento: [{ codigoHistorico: 0, indicadorSinalLancamento: "C", valorLancamento: 10 }, { codigoHistorico: 821, indicadorSinalLancamento: "C", valorLancamento: 47.5, dataLancamento: 3122026, textoDescricaoHistorico: "Pix - Recebido", numeroDocumento: 1 }] });
      }
      if (p.endsWith("/boletos") && metodo === "POST") {
        const c = corpo as { numeroTituloCliente: string };
        if (st.bb.has(c.numeroTituloCliente)) return json({ erros: [{ mensagem: "Nosso número já incluído anteriormente." }] }, 400);
        st.bb.set(c.numeroTituloCliente, { estado: 1, corpo: corpo as Record<string, unknown> });
        if (st.bbPerdeResposta) return json({ message: "gateway" }, 502);
        return json({ numero: c.numeroTituloCliente, linhaDigitavel: `00190${c.numeroTituloCliente}`, codigoBarraNumerico: "0019", qrCode: { emv: "PIXBB" } }, 201);
      }
      const n = p.split("/boletos/")[1]!.split("/")[0]!;
      const b = st.bb.get(n);
      if (!b) return json({ erros: [{ mensagem: "não encontrado" }] }, 404);
      if (p.endsWith("/baixar")) {
        b.estado = 7;
        return json({});
      }
      return json({ codigoEstadoTituloCobranca: b.estado, codigoLinhaDigitavel: `00190${n}`, textoCodigoBarrasTituloCobranca: "0019", ...(b.estado === 6 ? { valorPagoSacado: 80.25, dataRecebimentoTitulo: "03.12.2026" } : {}) });
    }
    // ---------- Asaas ----------
    if (u.host.includes("asaas") && u.pathname.startsWith("/b/")) return h.access_token ? json({}, 400) : new Response("%PDF-1.4 falso");
    if (u.host.includes("asaas")) {
      if ((init.headers as Record<string, string>).access_token !== "AK-1") return json({ errors: [{ description: "A chave de API informada não pertence a este ambiente" }] }, 401);
      const p = u.pathname.replace("/v3/", "");
      if (p === "finance/balance") return json({ balance: 120.5 });
      if (p === "customers" && metodo === "GET") return json({ data: [] });
      if (p === "customers") return json({ id: `cus_${++st.seq}` });
      if (p === "pix/addressKeys") return json({ data: st.semChavePix ? [] : [{ key: "x" }] });
      if (p === "pix/qrCodes/static") {
        const id = `QR${++st.seq}ASA`;
        st.asaas.set(id, { status: "PENDING", value: (corpo as { value: number }).value, billingType: "QR" });
        return json({ id, payload: `00020126PIXASAAS${id}`, encodedImage: "iVBOR" });
      }
      if (p.startsWith("pix/qrCodes/static/")) return json({ deleted: st.asaas.delete(p.slice(19)) });
      if (p === "payments" && u.searchParams.has("pixQrCodeId")) {
        const c = st.asaas.get(u.searchParams.get("pixQrCodeId")!);
        return json({ data: c?.status === "RECEIVED" ? [{ id: "pay_1", status: "RECEIVED", value: c.value }] : [] });
      }
      if (p === "payments" && metodo === "GET") return json({ data: [...st.asaas].filter(([, c]) => c.ref === u.searchParams.get("externalReference") && !c.deleted).map(([id, c]) => ({ id, ...c })) });
      if (p === "transfers") {
        const id = `tr-${++st.seq}`;
        st.pagamentos.set(id, "PENDING");
        return json({ id, status: "PENDING", authorized: true });
      }
      if (p.startsWith("transfers/")) return json({ id: p.slice(10), status: st.pagamentos.get(p.slice(10)) });
      if (p === "payments" && metodo === "POST") {
        const id = `pay_${++st.seq}`;
        st.asaas.set(id, { ref: (corpo as { externalReference?: string }).externalReference, dueDate: (corpo as { dueDate?: string }).dueDate, status: "PENDING", value: (corpo as { value: number }).value, billingType: (corpo as { billingType: string }).billingType });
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
  let relogio = Date.UTC(2026, 11, 3, 15);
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
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => relogio });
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
    expect(bf.st.asaas.get(asaasId)).toMatchObject({ billingType: "QR", value: 25 });
    bf.st.asaas.get(asaasId)!.status = "RECEIVED";
    expect((await req("GET", `/v1/cobrancas/${c.json.id}`)).json.status).toBe("pago");
    // abaixo de R$ 5,00 também sai (a cobrança comum do Asaas não deixaria)
    expect((await req("POST", "/v1/cobrancas", { tipo: "pix", valor: 350, descricao: "Café", origem_tipo: "venda" })).json.modo).toBe("banco");
    const t = await titulo(4000, "2026-12-29");
    const e = await req("POST", `/v1/receber/titulos/${t}/boleto`);
    expect(e.json).toMatchObject({ linha_digitavel: expect.stringContaining("34191"), pdf: true });
    const id = (await req("POST", "/v1/pagar", { descricao: "Luz", valor: 15000, vencimento: "2026-12-10" })).json.ids[0];
    const linha = barras("2379" + "1500" + "0000015000" + "1234567890123456789012345");
    expect((await req("POST", `/v1/pagar/${id}/banco-direto/consultar`, { conta_id: contas.asaas, linha })).json).toMatchObject({ valor: 15000, beneficiario: "Distribuidora Sul" });
    await req("POST", `/v1/pagar/${id}/banco-direto/solicitar`, { conta_id: contas.asaas, linha });
    const ap = await req("POST", `/v1/pagar/${id}/banco-direto/aprovar`, { valor_digitado: 15000 });
    expect(ap.json.status).toBe("agendado");
    expect((await req("POST", "/v1/conciliacao/importar")).json.novos).toBeGreaterThanOrEqual(1);
    // a data vai sempre: sem ela o Asaas paga só no vencimento do boleto
    expect(bf.st.chamadas.find((x) => x.url.endsWith("/v3/bill"))!.corpo).toMatchObject({ scheduleDate: "2026-12-03", value: 150 });
    // Pix de pagamento pela chave do fornecedor
    const pxId = (await req("POST", "/v1/pagar", { descricao: "Frete", valor: 4200, vencimento: "2026-12-10" })).json.ids[0];
    expect((await req("POST", `/v1/pagar/${pxId}/banco-direto/solicitar`, { conta_id: contas.asaas, forma: "pix" })).json.erro).toBe("chave_invalida");
    expect((await req("POST", `/v1/pagar/${pxId}/banco-direto/solicitar`, { conta_id: contas.asaas, forma: "pix", pix_chave: "(62) 99999-0000" })).json).toMatchObject({ status: "aprovacao", valor: 4200 });
    const pxAp = await req("POST", `/v1/pagar/${pxId}/banco-direto/aprovar`, { valor_digitado: 4200 });
    expect(pxAp.json.status).toBe("agendado");
    expect(bf.st.chamadas.find((x) => x.url.endsWith("/transfers"))!.corpo).toMatchObject({ value: 42, operationType: "PIX", pixAddressKey: "62999990000", pixAddressKeyType: "PHONE" });
    bf.st.pagamentos.set(pxAp.json.banco_id, "DONE");
    expect(await app.bancos.conferirPagamentos()).toBe(1);
    const pg = await a.emTenant(tenant, (tx) => tx.selectFrom("pagamento_conta").select(["forma", "valor"]).where("titulo_id", "=", pxId).execute());
    expect(pg).toEqual([{ forma: "pix", valor: 4200 }]);
    // desconectar tira a conta do Pix e do boleto da loja
    expect((await req("DELETE", `/v1/bancos/${contas.asaas}`)).status).toBe(204);
    expect((await req("POST", "/v1/cobrancas", { tipo: "pix", valor: 100, descricao: "Venda 10", origem_tipo: "venda" })).json.modo).not.toBe("banco");
    // a conta de luz estava agendada: sem a conta do banco não dá para consultar, então o dono confere (não fica presa)
    await app.bancos.conferirPagamentos();
    const preso = () => a.emTenant(tenant, (tx) => tx.selectFrom("titulo_pagar").select(["status", "pagfor_status"]).where("id", "=", id).executeTakeFirstOrThrow());
    expect(await preso()).toEqual({ status: "aberto", pagfor_status: "conferir" });
    relogio += 3 * 60_000;
    expect((await req("POST", `/v1/pagar/${id}/banco-direto/resolver`, { pago: true })).status).toBe(200);
    expect(await preso()).toEqual({ status: "pago", pagfor_status: "pago" });
  });

  it("dinheiro não sai duas vezes: dois cliques em aprovar, pedido no meio, remessa e resposta perdida do banco", async () => {
    const novo = async (d: string) => (await req("POST", "/v1/pagar", { descricao: d, valor: 15000, vencimento: "2026-12-10" })).json.ids[0] as string;
    const linha = barras("0779" + "1500" + "0000015000" + "1234567890123456789012345");
    const envios = () => bf.st.chamadas.filter((x) => x.url.endsWith("/banking/v2/pagamento") && x.metodo === "POST").length;
    const id = await novo("Dois cliques");
    await req("POST", `/v1/pagar/${id}/banco-direto/solicitar`, { conta_id: contas.inter, linha });
    const antes = envios();
    bf.st.demora = 60;
    const r = await Promise.all([1, 2, 3].map(() => req("POST", `/v1/pagar/${id}/banco-direto/aprovar`, { valor_digitado: 15000 })));
    bf.st.demora = 0;
    expect(r.map((x) => x.status).sort()).toEqual([200, 409, 409]);
    expect(envios() - antes).toBe(1);
    // com o pagamento no banco: não pede de novo, não recusa, não troca a forma de pagar
    expect((await req("POST", `/v1/pagar/${id}/banco-direto/solicitar`, { conta_id: contas.inter, linha })).json.erro).toBe("ja_pedido");
    expect((await req("POST", `/v1/pagar/${id}/banco-direto/recusar`)).status).toBe(409);
    expect((await req("PUT", `/v1/pagar/${id}/banco`, { forma: null })).json.erro).toBe("no_banco");
    // o banco caiu no meio: fica "conferir", não reenvia sozinho, e só o dono libera depois de olhar
    const id2 = await novo("Sem resposta");
    await req("POST", `/v1/pagar/${id2}/banco-direto/solicitar`, { conta_id: contas.inter, linha });
    bf.st.semResposta = true;
    expect((await req("POST", `/v1/pagar/${id2}/banco-direto/aprovar`, { valor_digitado: 15000 })).json.erro).toBe("banco_incerto");
    bf.st.semResposta = false;
    const n2 = envios();
    expect((await req("POST", `/v1/pagar/${id2}/banco-direto/aprovar`, { valor_digitado: 15000 })).json.erro).toBe("sem_pedido");
    await app.bancos.conferirPagamentos();
    expect(envios()).toBe(n2);
    expect((await req("POST", `/v1/pagar/${id2}/banco-direto/resolver`, { pago: false })).json.erro).toBe("aguarde");
    relogio += 3 * 60_000;
    expect((await req("POST", `/v1/pagar/${id2}/banco-direto/resolver`, { pago: false })).status).toBe(200);
    expect((await req("POST", `/v1/pagar/${id2}/banco-direto/solicitar`, { conta_id: contas.inter, linha })).json.status).toBe("aprovacao");
    // Pix pelo Inter: "PROCESSADO" não é pago; a mesma aprovação leva a mesma chave de idempotência
    const id3 = await novo("Pix Inter");
    await req("POST", `/v1/pagar/${id3}/banco-direto/solicitar`, { conta_id: contas.inter, forma: "pix", pix_chave: "fornecedor@x.com" });
    expect((await req("POST", `/v1/pagar/${id3}/banco-direto/aprovar`, { valor_digitado: 15000 })).json.status).toBe("enviado");
    expect(await app.bancos.conferirPagamentos()).toBe(0);
    bf.st.pagamentos.set([...bf.st.pagamentos.keys()].at(-1)!, "PAGO");
    expect(await app.bancos.conferirPagamentos()).toBe(1);
  });

  it("Sicoob direto: Pix, boleto (liquidação pelo histórico), cancelamento e extrato que atravessa o mês", async () => {
    expect((await req("POST", "/v1/bancos/direto/conectar", { banco: "sicoob", chave_pix: "11222333000181", client_id: "cid", cert_cer: pem, cert_key: key, numero_cliente: "25546454" })).json.mensagem).toContain("Conta corrente");
    const ok = await req("POST", "/v1/bancos/direto/conectar", { banco: "sicoob", chave_pix: "11222333000181", client_id: "cid", cert_cer: pem, cert_key: key, numero_cliente: "25546454", conta_corrente: "1234-5" });
    expect(ok.status, JSON.stringify(ok.json)).toBe(201);
    expect(ok.json.capacidades.sort()).toEqual(["boleto", "extrato", "pix"]);
    const t = await titulo(125000, "2026-12-28");
    const e = await req("POST", `/v1/receber/titulos/${t}/boleto`);
    expect(e.json, JSON.stringify(e.json)).toMatchObject({ pdf: true });
    const [n, b] = [...bf.st.sicoob].at(-1)!;
    expect(b.corpo).toMatchObject({ numeroCliente: 25546454, codigoModalidade: 1, numeroContaCorrente: 12345, valor: 1250, dataVencimento: "2026-12-28", tipoMulta: 2, dataMulta: "2026-12-29", codigoCadastrarPIX: 1, pagador: { numeroCpfCnpj: "52998224725", endereco: "Rua 10 20" } });
    b.situacao = "LIQUIDADO";
    expect((await req("POST", `/v1/receber/titulos/${t}/boleto/atualizar`)).json).toMatchObject({ pago: true, baixou: true, valor_pago: 125000, data_credito: "2026-12-03" });
    expect(n).toBeTruthy();
    const t2 = await titulo(5000, "2026-12-28");
    await req("POST", `/v1/receber/titulos/${t2}/boleto`);
    expect((await req("POST", `/v1/receber/titulos/${t2}/boleto/cancelar`)).status).toBe(204);
    expect([...bf.st.sicoob.values()].at(-1)!.situacao).toBe("BAIXADO");
    const conta = (await a.emTenant(tenant, (tx) => contaDireta(a, { chave: Buffer.alloc(32, 7), fetch: bf.f as never }, tx, tenant, ok.json.id)))!;
    const ex = await conta.prov.extrato!("2026-11-30", "2026-12-01");
    expect(bf.st.chamadas.filter((c) => c.url.includes("/extrato/")).slice(-2).map((c) => new URL(c.url).pathname.split("/extrato/")[1] + new URL(c.url).search)).toEqual(["11/2026?numeroContaCorrente=12345&diaInicial=30&diaFinal=30&agruparCNAB=false", "12/2026?numeroContaCorrente=12345&diaInicial=1&diaFinal=1&agruparCNAB=false"]);
    // duas tarifas iguais no mesmo dia são dois lançamentos
    expect(new Set(ex.map((l) => l.ident)).size).toBe(3);
    await req("DELETE", `/v1/bancos/${ok.json.id}`);
  });

  it("BB direto: boleto com nosso número próprio (resposta perdida não duplica), baixa e extrato paginado sem linhas de saldo", async () => {
    const ok = await req("POST", "/v1/bancos/direto/conectar", { banco: "bb", chave_pix: "11222333000181", client_id: "cid", client_secret: "sec", dev_app_key: "DEVKEY", cert_cer: pem, cert_key: key, convenio: "3128557", carteira: "17", variacao: "35", agencia: "452", conta_corrente: "123873-X" });
    expect(ok.status, JSON.stringify(ok.json)).toBe(201);
    expect(ok.json.capacidades.sort()).toEqual(["boleto", "extrato", "pix"]);
    const t = await titulo(8025, "2026-12-28");
    bf.st.bbPerdeResposta = true;
    const e = await req("POST", `/v1/receber/titulos/${t}/boleto`);
    bf.st.bbPerdeResposta = false;
    expect(e.status, JSON.stringify(e.json)).toBe(201); // achou o registrado pelo mesmo número
    expect(bf.st.bb.size).toBe(1);
    const [numero, b] = [...bf.st.bb][0]!;
    expect(numero).toMatch(/^0003128557\d{10}$/);
    expect(b.corpo).toMatchObject({ numeroConvenio: 3128557, numeroCarteira: 17, dataVencimento: "28.12.2026", valorOriginal: 80.25, indicadorPix: "S", pagador: { tipoInscricao: 1, numeroInscricao: 52998224725, cep: 74000000, cidade: "GOIANIA" } });
    b.estado = 6;
    expect((await req("POST", `/v1/receber/titulos/${t}/boleto/atualizar`)).json).toMatchObject({ pago: true, baixou: true, valor_pago: 8025, data_credito: "2026-12-03" });
    // cancelar e emitir de novo gera outro número
    const t2 = await titulo(3000, "2026-12-28");
    const n1 = (await req("POST", `/v1/receber/titulos/${t2}/boleto`)).json.nosso_numero;
    // BB recusa a baixa nos primeiros 30 min ("em processamento"): fica agendada, sem novo boleto até baixar
    const canc = await req("POST", `/v1/receber/titulos/${t2}/boleto/cancelar`);
    expect(canc.status, JSON.stringify(canc.json)).toBe(202);
    expect(canc.json).toMatchObject({ agendado: true });
    expect(bf.st.bb.get(n1)!.estado).toBe(1);
    expect((await req("POST", `/v1/receber/titulos/${t2}/boleto`)).json.erro).toBe("baixa_pendente");
    expect(await app.bancos.baixasAgendadas()).toBe(0); // ainda dentro dos 30 min
    relogio += 31 * 60_000;
    expect(await app.bancos.baixasAgendadas()).toBe(1);
    expect(bf.st.bb.get(n1)!.estado).toBe(7);
    const n2 = (await req("POST", `/v1/receber/titulos/${t2}/boleto`)).json.nosso_numero;
    expect(n2).not.toBe(n1);
    const conta = (await a.emTenant(tenant, (tx) => contaDireta(a, { chave: Buffer.alloc(32, 7), fetch: bf.f as never }, tx, tenant, ok.json.id)))!;
    const ex = await conta.prov.extrato!("2026-12-02", "2026-12-03");
    expect(ex).toHaveLength(1);
    expect(ex[0]).toMatchObject({ valor: 4750, credito: true, data: "2026-12-03", descricao: "Pix - Recebido" });
    expect(bf.st.chamadas.filter((c) => c.url.includes("extratos.mtls"))[0]!.url).toContain("/agencia/452/conta/123873?");
    expect(bf.st.chamadas.filter((c) => c.url.includes("extratos.mtls"))[0]!.url).toContain("dataInicioSolicitacao=2122026");
  });

  it("modo teste do Sicoob usa o token do portal, sem certificado", async () => {
    expect((await req("POST", "/v1/bancos/direto/conectar", { banco: "sicoob", ambiente: "sandbox", chave_pix: "11222333000181", client_id: "cid" })).json.mensagem).toContain("Token de teste do portal");
    const ok = await req("POST", "/v1/bancos/direto/conectar", { banco: "sicoob", ambiente: "sandbox", chave_pix: "11222333000181", client_id: "cid", token_estatico: "TOKEN-PORTAL", numero_cliente: "1", conta_corrente: "10-0" });
    expect(ok.status, JSON.stringify(ok.json)).toBe(201);
    expect(bf.st.chamadas.at(-1)).toMatchObject({ auth: "Bearer TOKEN-PORTAL", mtls: false });
  });

  it("Sicoob: Pix de saída (reserva a chave, confirma com a conta de origem) e baixa quando o banco finaliza; sem boleto para pagar", async () => {
    const ok = await req("POST", "/v1/bancos/direto/conectar", { banco: "sicoob", ambiente: "sandbox", chave_pix: "11222333000181", client_id: "cid", token_estatico: "TOKEN-PORTAL", conta_corrente: "1234-5", agencia: "3001" });
    expect(ok.status, JSON.stringify(ok.json)).toBe(201);
    expect(ok.json.capacidades).toContain("pagar_pix");
    const lista = (await req("GET", "/v1/pagar/banco-direto/contas")).json.find((c: { id: string }) => c.id === ok.json.id);
    expect(lista).toMatchObject({ pix: true, boleto: false });
    // saldo lido no banco (vem com o extrato do Sicoob)
    expect((await req("GET", `/v1/bancos/${ok.json.id}/saldo`)).json).toMatchObject({ saldo: 1000 });
    const id = (await req("POST", "/v1/pagar", { descricao: "Frete Sicoob", valor: 4200, vencimento: "2026-12-10" })).json.ids[0];
    // boleto pela conta do Sicoob: não existe (só Pix)
    expect((await req("POST", `/v1/pagar/${id}/banco-direto/solicitar`, { conta_id: ok.json.id, linha: "0".repeat(47) })).json.erro).toBe("sem_pagar");
    expect((await req("POST", `/v1/pagar/${id}/banco-direto/solicitar`, { conta_id: ok.json.id, forma: "pix", pix_chave: "(62) 99999-0000" })).json.status).toBe("aprovacao");
    const ap = await req("POST", `/v1/pagar/${id}/banco-direto/aprovar`, { valor_digitado: 4200 });
    expect(ap.json, JSON.stringify(ap.json)).toMatchObject({ status: "enviado" });
    const ini = bf.st.chamadas.find((x) => x.url.endsWith("/pix-pagamentos/v2/pagamentos"))!;
    expect(ini.corpo).toEqual({ chave: "+5562999990000" });
    const conf = bf.st.chamadas.find((x) => x.url.endsWith("/pagamentos/confirmacao"))!;
    expect(conf.corpo).toMatchObject({ valor: "42,00", meioIniciacao: "CHAVE", repeticao: false, origem: { ispb: "02038232", conta: "12345", agencia: "3001", tipo: "CORRENTE" } });
    expect(await app.bancos.conferirPagamentos()).toBe(0);
    bf.st.pagamentos.set(ap.json.banco_id, "FINALIZADO");
    expect(await app.bancos.conferirPagamentos()).toBe(1);
    const pg = await a.emTenant(tenant, (tx) => tx.selectFrom("pagamento_conta").select(["forma", "valor"]).where("titulo_id", "=", id).execute());
    expect(pg).toEqual([{ forma: "pix", valor: 4200 }]);
  });
});
