/**
 * ConnectTEF (Smart POS de várias adquirentes): o Gesthor manda o pagamento, o estorno ou a impressão para a maquininha
 * do cliente e recebe o resultado pelo webhook. Contrato: docs connecttef.com.br/docs/smartpos-erp-web-api e a coleção
 * Postman oficial. Autenticação pela x-api-key do parceiro (Rangel Tech); o "cliente" é o CPF/CNPJ da loja.
 */

export interface OpcoesConnectTef {
  apiKey: string;
  /** Token que a ConnectTEF manda em "Authorization: Bearer" no webhook (configurado no portal). */
  webhookToken?: string | null;
  base?: string;
  /** Documento fixo (ambiente de teste: só o CNPJ cadastrado como cliente de teste tem os Smart POS simulados). */
  documentoFixo?: string | null;
  fetch?: typeof fetch;
  /** Só estas empresas usam (homologação); vazio = todas. */
  tenants?: string[] | null;
  /** Chave de homologação para empresas de demonstração (simulador da ConnectTEF), ao lado da chave de produção. */
  teste?: { apiKey: string; documentoFixo: string; tenants: string[] } | null;
}

export type FormaSmartPos = "credito" | "debito" | "pix" | "voucher";

export class ErroConnectTef extends Error {
  constructor(
    readonly status: number,
    readonly codigo: string,
    mensagem: string,
  ) {
    super(mensagem);
  }
}

export function clienteConnectTef(o: OpcoesConnectTef) {
  const base = (o.base ?? "https://api.connecttef.com.br").replace(/\/$/, "");
  const buscar = o.fetch ?? fetch;
  async function req<T>(metodo: string, caminho: string, corpo?: unknown): Promise<T> {
    const r = await buscar(`${base}${caminho}`, { method: metodo, headers: { "x-api-key": o.apiKey, ...(corpo ? { "content-type": "application/json" } : {}) }, ...(corpo ? { body: JSON.stringify(corpo) } : {}) });
    const t = await r.text();
    let j: unknown = null;
    try {
      j = t ? JSON.parse(t) : null;
    } catch {
      j = { mensagem: t.slice(0, 200) };
    }
    if (!r.ok) {
      const e = (j as { erro?: { codigo?: string; mensagem?: string } } | null)?.erro;
      throw new ErroConnectTef(r.status, e?.codigo ?? `HTTP_${r.status}`, e?.mensagem ?? `ConnectTEF respondeu ${r.status}.`);
    }
    return j as T;
  }
  const doc = (d: string) => (o.documentoFixo ?? d).replace(/\D/g, "");
  return {
    documento: doc,
    listarSmartPos: (documento: string) => req<{ documentoCliente: string; smartpos: { smartposId: string; adquirente?: string }[] }>("GET", `/v1/customers/${doc(documento)}/smartpos`),
    cadastrarCliente: (documento: string, razaoSocial: string, extra: { email?: string | null; whatsapp?: string | null } = {}) =>
      req("POST", "/v1/customers", { identificadorRequisicao: `caixai-${doc(documento)}`, documentoCliente: doc(documento), razaoSocial, ...(extra.email ? { email: extra.email } : {}), ...(extra.whatsapp ? { whatsapp: extra.whatsapp.replace(/\D/g, "") } : {}) }),
    pagar: (p: { referencia: string; documento: string; smartposId: string; valorCentavos: number; forma?: FormaSmartPos | null; parcelas?: number | null }) =>
      req<{ referencia: string; status: string; mensagem?: string }>("POST", "/v1/payments", {
        referencia: p.referencia,
        documentoCliente: doc(p.documento),
        smartposId: p.smartposId,
        valorCentavos: p.valorCentavos,
        ...(p.forma ? { formaPagamento: p.forma } : {}),
        ...(p.parcelas && p.parcelas > 1 ? { parcelas: p.parcelas, parcelamento: "estabelecimento" } : { parcelas: 1 }),
        modoExecucao: "imediato",
        comprovante: { imprimir: { cliente: true, loja: false } },
      }),
    estornar: (p: { referencia: string; documento: string; smartposId: string; valorCentavos: number; autorizacao: AutorizacaoSmartPos }) =>
      req<{ referencia: string; status: string }>("POST", "/v1/refunds", {
        referencia: p.referencia,
        documentoCliente: doc(p.documento),
        smartposId: p.smartposId,
        valorCentavos: p.valorCentavos,
        pagamentoOriginal: { codigoAutorizacao: p.autorizacao.codigo, numeroTransacao: p.autorizacao.numeroTransacao, dadosFinalizacao: p.autorizacao.dadosFinalizacao, tipoPagamento: p.autorizacao.tipoPagamento, dataTransacao: p.autorizacao.dataTransacao, horaTransacao: p.autorizacao.horaTransacao },
      }),
    removerDaFila: (p: { referencia: string; documento: string; referenciaOperacao: string }) => req("POST", "/v1/queue-removals", { referencia: p.referencia, documentoCliente: doc(p.documento), referenciaOperacao: p.referenciaOperacao }),
    qrcode: (p: { documento: string; referencia: string }) => req<{ qrCode: string; referencia: string; expiresAt?: number | string }>("POST", "/qrcode", { documentoCliente: doc(p.documento), referencia: p.referencia }),
    imprimir: (p: { referencia: string; documento: string; smartposId: string; base64: string }) => req("POST", "/v1/print-jobs", { referencia: p.referencia, documentoCliente: doc(p.documento), smartposId: p.smartposId, conteudo: { tipo: "base64", base64: p.base64 } }),
  };
}

export interface AutorizacaoSmartPos {
  codigo: string;
  numeroTransacao: string;
  dadosFinalizacao: string;
  tipoPagamento: string;
  dataTransacao: string;
  horaTransacao: string;
}

export interface EventoConnectTef {
  id: string;
  tipo: string;
  criadoEm?: string;
  dados: {
    referencia: string;
    documentoCliente?: string;
    status?: string;
    valorCentavos?: number;
    formaPagamento?: string;
    parcelas?: number;
    smartposId?: string;
    bandeiraCartao?: string;
    autorizacao?: Partial<AutorizacaoSmartPos>;
    resultadoSmartPOS?: { executado?: boolean; codigoStatus?: string; mensagemOperador?: string };
    pagamentos?: { formaPagamento?: string; valorCentavos?: number }[];
  };
}

/** Forma de pagamento do Gesthor a partir do retorno do Smart POS. */
export function formaDoSmartPos(e: EventoConnectTef["dados"]): "pix" | "cartao_credito" | "cartao_debito" | "outro" {
  const f = (e.autorizacao?.tipoPagamento || e.formaPagamento || "").toLowerCase();
  if (f.includes("debito") || f.includes("débito")) return "cartao_debito";
  if (f.includes("credito") || f.includes("crédito")) return "cartao_credito";
  if (f.includes("pix")) return "pix";
  return "outro";
}

/** Id da maquininha no Gesthor para um Smart POS da ConnectTEF (cabe na mesma lista das Point). */
export const idSmartPos = (smartposId: string) => `ctef_${smartposId}`;
export const smartPosDoId = (pointId: string | null | undefined) => (pointId?.startsWith("ctef_") ? pointId.slice(5) : null);
