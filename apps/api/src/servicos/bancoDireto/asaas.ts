/**
 * Asaas direto (spec 95): Pix, boleto (com Pix), extrato e pagamento de contas pela mesma chave de API, sem certificado.
 * Contrato: docs.asaas.com (API v3) e o brbank (MIT, adapters/asaas.py). O sandbox é aberto a qualquer um.
 */
import { baixarPdf, ClienteBanco, ErroBanco, centavos, reais } from "./http.js";
import { chaveDeSaida } from "./chave.js";
import type { Ambiente, BoletoEmitido, BoletoPedido, BoletoSituacao, LancamentoExtrato, PagamentoFeito, ProvedorDireto, SituacaoPagamento } from "./tipos.js";

const HOST: Record<Ambiente, string> = { sandbox: "https://api-sandbox.asaas.com/v3", producao: "https://api.asaas.com/v3" };
const PAGO = new Set(["RECEIVED", "CONFIRMED", "RECEIVED_IN_CASH"]);
const SITUACAO_CONTA: Record<string, SituacaoPagamento> = { PENDING: "agendado", AWAITING_CHECKOUT_RISK_ANALYSIS_REQUEST: "aguardando_aprovacao", BANK_PROCESSING: "processando", PAID: "pago", FAILED: "recusado", CANCELLED: "cancelado", REFUNDED: "cancelado" };

export function asaas(cli: ClienteBanco, amb: Ambiente, hojeIso: () => string = () => new Date().toISOString().slice(0, 10)): ProvedorDireto {
  const base = HOST[amb];
  const cab = () => ({ access_token: cli.cred.api_key ?? "", "user-agent": "Gesthor" });
  const req = <T>(metodo: "GET" | "POST" | "DELETE", caminho: string, operacao: string, json?: unknown) => cli.chamar<T>({ metodo, url: `${base}/${caminho}`, operacao, ...(json !== undefined ? { json } : {}), cabecalhos: cab(), mtls: false });

  async function cliente(doc: string, dados: () => Record<string, unknown>): Promise<string> {
    const achado = (await req<{ data?: { id: string }[] }>("GET", `customers?cpfCnpj=${doc}&limit=1`, "cliente_buscar")).json?.data?.[0];
    if (achado) return achado.id;
    const novo = (await req<{ id?: string }>("POST", "customers", "cliente_criar", { ...dados(), cpfCnpj: doc, notificationDisabled: true })).json;
    if (!novo?.id) throw new ErroBanco("O Asaas não criou o cliente da cobrança.", 0);
    return novo.id;
  }

  return {
    banco: "asaas",
    /** Webhook do Asaas: um por conta (nome fixo), recria se já existir; eventos de cobrança paga e de transferência. */
    avisos: {
      async registrar(url) {
        const ja = (await req<{ data?: { id: string; name?: string }[] }>("GET", "webhooks?limit=50", "aviso_listar")).json?.data ?? [];
        for (const w of ja.filter((x) => x.name === "Gesthor")) await req("DELETE", `webhooks/${w.id}`, "aviso_apagar");
        // o Asaas exige e-mail (manda nele o aviso de webhook parado): o da própria conta
        const email = (await req<{ email?: string }>("GET", "myAccount", "conta").catch(() => null))?.json?.email;
        if (!email) throw new ErroBanco("O Asaas não informou o e-mail da conta para cadastrar o aviso.", 0);
        // eventos de pague contas no Asaas: BILL_PAID / BILL_FAILED (BILL_PAYMENT_* não existe e derruba o cadastro)
        await req("POST", "webhooks", "aviso_criar", { name: "Gesthor", url, email, enabled: true, interrupted: false, apiVersion: 3, sendType: "SEQUENTIALLY", events: ["PAYMENT_RECEIVED", "PAYMENT_CONFIRMED", "TRANSFER_DONE", "TRANSFER_FAILED", "BILL_PAID", "BILL_FAILED"] });
        return ["pix", "boleto", "pagamentos"];
      },
    },
    capacidades: new Set(["pix", "boleto", "extrato", "pagar", "pagar_pix"]),
    async testar() {
      const r = await req<{ balance?: number }>("GET", "finance/balance", "saldo");
      // sem chave Pix o Asaas recusa toda cobrança Pix: avisa já na conexão, não na hora da venda
      const chaves = await req<{ data?: unknown[] }>("GET", "pix/addressKeys?status=ACTIVE&limit=1", "chaves_pix").then((x) => x.json?.data?.length ?? 0).catch(() => 1);
      return `saldo R$ ${Number(r.json?.balance ?? 0).toFixed(2)}${chaves ? "" : "; falta cadastrar uma chave Pix no Asaas para receber Pix"}`;
    },
    async saldo() {
      return Math.round(Number((await req<{ balance?: number }>("GET", "finance/balance", "saldo")).json?.balance ?? 0) * 100);
    },
    // Pix do balcão pelo QR estático (valor fixo, validade e uso único), não por cobrança: a cobrança do Asaas tem mínimo de
    // R$ 5,00 e exige cadastrar um pagador. O pagamento aparece em /payments com o id do QR (conferido no sandbox).
    pix: {
      async criar(p) {
        const chave = (await req<{ data?: { key?: string }[] }>("GET", "pix/addressKeys?status=ACTIVE&limit=1", "chaves_pix")).json?.data?.[0]?.key;
        if (!chave) throw new ErroBanco("A conta do Asaas não tem chave Pix. Cadastre uma em Pix › Minhas chaves.", 422);
        const qr = (await req<{ id?: string; payload?: string; encodedImage?: string }>("POST", "pix/qrCodes/static", "pix_criar", { addressKey: chave, description: p.descricao.slice(0, 37), value: Number(reais(p.valor)), format: "ALL", expirationSeconds: Math.max(60, Math.round(p.expiracaoSeg)), allowsMultiplePayments: false, externalReference: p.txid })).json;
        if (!qr?.id || !qr.payload) throw new ErroBanco("O Asaas não devolveu o Pix copia e cola.", 0);
        return { txid: qr.id, copiaECola: qr.payload, qrBase64: qr.encodedImage ?? null };
      },
      async consultar(id) {
        const d = (await req<{ data?: { id: string; status?: string; value?: number; paymentDate?: string; clientPaymentDate?: string }[] }>("GET", `payments?pixQrCodeId=${encodeURIComponent(id)}&limit=10`, "pix_consultar")).json?.data ?? [];
        const pagos = d.filter((x) => PAGO.has(String(x.status)));
        // o id do pagamento vai no lugar do EndToEndId: é ele que o extrato do Asaas traz, e a conciliação casa por ele
        if (pagos.length) return { status: 2, e2e: pagos[0]!.id, valorPago: pagos.reduce((x, y) => x + centavos(y.value), 0), quando: pagos[0]!.clientPaymentDate ?? pagos[0]!.paymentDate ?? null };
        return { status: 1, e2e: null, valorPago: null, quando: null };
      },
      async cancelar(id) {
        await req("DELETE", `pix/qrCodes/static/${encodeURIComponent(id)}`, "pix_cancelar");
      },
    },
    boleto: {
      async emitir(p: BoletoPedido): Promise<BoletoEmitido> {
        const doc = p.pagador.documento.replace(/\D/g, "");
        const cid = await cliente(doc, () => ({ name: p.pagador.nome, email: p.pagador.email ?? undefined, postalCode: p.pagador.cep.replace(/\D/g, ""), address: p.pagador.logradouro, addressNumber: p.pagador.numero || "S/N", complement: p.pagador.complemento || undefined, province: p.pagador.bairro }));
        // já registrado numa tentativa que caiu no meio? usa o mesmo, em vez de cobrar o cliente duas vezes
        const ja = (await req<{ data?: { id: string; bankSlipUrl?: string; deleted?: boolean; status?: string; value?: number; dueDate?: string }[] }>("GET", `payments?externalReference=${encodeURIComponent(p.seuNumero)}&billingType=BOLETO&limit=10`, "boleto_buscar")).json?.data?.find((x) => !x.deleted && ["PENDING", "OVERDUE"].includes(String(x.status)) && centavos(x.value) === p.valor && x.dueDate === p.vencimento);
        const cob = ja ?? (await req<{ id?: string; bankSlipUrl?: string }>("POST", "payments", "boleto_emitir", {
          customer: cid,
          billingType: "BOLETO",
          value: Number(reais(p.valor)),
          dueDate: p.vencimento,
          description: (p.mensagens ?? []).join(" · ").slice(0, 500) || undefined,
          externalReference: p.seuNumero,
          ...(p.multaPct ? { fine: { value: p.multaPct, type: "PERCENTAGE" } } : {}),
          ...(p.jurosMesPct ? { interest: { value: p.jurosMesPct } } : {}),
        })).json;
        if (!cob?.id) throw new ErroBanco("O Asaas não registrou o boleto.", 0);
        const linha = (await req<{ identificationField?: string; nossoNumero?: string; barCode?: string }>("GET", `payments/${cob.id}/identificationField`, "boleto_linha")).json ?? {};
        const pix = await req<{ payload?: string }>("GET", `payments/${cob.id}/pixQrCode`, "boleto_pix").then((r) => r.json?.payload ?? null).catch(() => null);
        return { id: cob.id, nossoNumero: String(linha.nossoNumero ?? cob.id), linhaDigitavel: String(linha.identificationField ?? ""), codBarras: String(linha.barCode ?? ""), pixCopiaECola: pix, url: cob.bankSlipUrl ?? null, pdfBase64: await baixarPdf(cli, cob.bankSlipUrl, "asaas.com") };
      },
      async consultar(id): Promise<BoletoSituacao> {
        const d = (await req<{ status?: string; value?: number; deleted?: boolean; paymentDate?: string; clientPaymentDate?: string }>("GET", `payments/${id}`, "boleto_consultar")).json ?? {};
        if (PAGO.has(String(d.status))) return { status: "pago", valorPago: centavos(d.value), pagoEm: (d.clientPaymentDate ?? d.paymentDate ?? null)?.slice(0, 10) ?? null };
        if (d.deleted || d.status === "REFUNDED") return { status: "cancelado", valorPago: null, pagoEm: null };
        return { status: "aberto", valorPago: null, pagoEm: null };
      },
      async cancelar(id) {
        await req("DELETE", `payments/${id}`, "boleto_cancelar");
      },
    },
    async extrato(de: string, ate: string): Promise<LancamentoExtrato[]> {
      const out: LancamentoExtrato[] = [];
      for (let offset = 0; offset < 5000; offset += 100) {
        const r = (await req<{ data?: Record<string, unknown>[]; hasMore?: boolean }>("GET", `financialTransactions?startDate=${de}&finishDate=${ate}&offset=${offset}&limit=100`, "extrato")).json;
        for (const t of r?.data ?? []) {
          const v = centavos(t.value);
          out.push({ ident: String(t.id), data: String(t.date ?? de).slice(0, 10), valor: Math.abs(v), credito: v > 0, descricao: String(t.description ?? t.type ?? "").slice(0, 200), contraparte: null, e2e: null, txid: (t.paymentId as string) ?? null, nossoNumero: null });
        }
        if (!r?.hasMore) break;
      }
      return out;
    },
    pagar: {
      async consultar(linha: string) {
        const d = (await req<{ bankSlipInfo?: { value?: number; dueDate?: string; beneficiaryName?: string; beneficiaryCpfCnpj?: string }; fee?: number }>("POST", "bill/simulate", "pagar_simular", { identificationField: linha.replace(/\D/g, "") })).json ?? {};
        const b = d.bankSlipInfo ?? {};
        return { valor: centavos(b.value), vencimento: b.dueDate ?? null, beneficiario: b.beneficiaryName ?? null, documentoBeneficiario: b.beneficiaryCpfCnpj ?? null, taxa: d.fee != null ? centavos(d.fee) : null };
      },
      async pagar(p): Promise<PagamentoFeito> {
        const d = (await req<{ id?: string; status?: string; failReasons?: string[] }>("POST", "bill", "pagar_boleto", { identificationField: p.linha.replace(/\D/g, ""), /* sem a data o Asaas paga só no vencimento, mesmo que se queira pagar hoje */ scheduleDate: p.data, description: p.descricao.slice(0, 200), value: Number(reais(p.valor)), ...(p.vencimento ? { dueDate: p.vencimento } : {}) })).json ?? {};
        if (!d.id) throw new ErroBanco("O Asaas não confirmou o pagamento: confira no painel antes de tentar de novo.", 0);
        return { id: d.id, situacao: SITUACAO_CONTA[String(d.status)] ?? "processando", mensagem: d.failReasons?.join("; ") ?? null };
      },
      async situacao(id: string): Promise<PagamentoFeito> {
        const d = (await req<{ status?: string; failReasons?: string[] }>("GET", `bill/${id}`, "pagar_consultar")).json ?? {};
        return { id, situacao: SITUACAO_CONTA[String(d.status)] ?? "processando", mensagem: d.failReasons?.join("; ") ?? null };
      },
    },
    pagarPix: {
      async pagar(p): Promise<PagamentoFeito> {
        const c = chaveDeSaida(p.chave);
        const d = (await req<{ id?: string; status?: string; failReason?: string; authorized?: boolean }>("POST", "transfers", "pix_pagar", { value: Number(reais(p.valor)), operationType: "PIX", pixAddressKey: c.tipo === "telefone" ? c.chave.replace("+55", "") : c.chave, pixAddressKeyType: { cpf: "CPF", cnpj: "CNPJ", email: "EMAIL", telefone: "PHONE", aleatoria: "EVP" }[c.tipo], description: p.descricao.slice(0, 140), externalReference: p.idempotencia.slice(0, 100), ...(p.data > hojeIso() ? { scheduleDate: p.data } : {}) })).json ?? {};
        if (!d.id) throw new ErroBanco("O Asaas não confirmou o Pix: confira no painel antes de tentar de novo.", 0);
        return situacaoPix(d, d.id);
      },
      async situacao(id: string): Promise<PagamentoFeito> {
        return situacaoPix((await req<{ status?: string; failReason?: string; authorized?: boolean }>("GET", `transfers/${id}`, "pix_pagar_consultar")).json ?? {}, id);
      },
    },
  };
}

/** Transferência do Asaas: com a autorização por token ligada na conta, fica esperando a pessoa liberar no app. */
function situacaoPix(d: { status?: string; failReason?: string; authorized?: boolean }, id: string): PagamentoFeito {
  const st = String(d.status);
  const situacao: SituacaoPagamento = st === "DONE" ? "pago" : st === "FAILED" ? "recusado" : st === "CANCELLED" ? "cancelado" : d.authorized === false ? "aguardando_aprovacao" : st === "PENDING" ? "agendado" : "processando";
  return { id, situacao, mensagem: d.failReason ?? null };
}
