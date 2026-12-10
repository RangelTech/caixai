/**
 * Mercado Pago com a conta do próprio cliente (spec 67 §21.5): Pix (QR na tela) e link de pagamento (Checkout Pro).
 * O aviso (webhook) nunca é confiado: o pagamento é sempre reconsultado na API com o token da loja.
 */

export const URL_MP = "https://api.mercadopago.com";

export interface ResultadoCobranca {
  id: string;
  qr_code: string | null;
  qr_base64: string | null;
  link: string | null;
}

export class ErroMercadoPago extends Error {}

async function chamar<T>(f: typeof fetch, token: string, metodo: string, caminho: string, corpo?: unknown, idem?: string): Promise<T> {
  const r = await f(`${URL_MP}${caminho}`, {
    method: metodo,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...(idem ? { "x-idempotency-key": idem } : {}) },
    ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}),
  });
  const t = await r.text();
  let j: Record<string, unknown> = {};
  try {
    j = t ? (JSON.parse(t) as Record<string, unknown>) : {};
  } catch {
    /* corpo não JSON */
  }
  if (r.status === 401) throw new ErroMercadoPago("O Mercado Pago recusou o token da conta. Confira o Access Token nas configurações.");
  if (r.status >= 400) throw new ErroMercadoPago(`Mercado Pago respondeu ${r.status}: ${String(j.message ?? t.slice(0, 160))}`);
  return j as T;
}

/** Pix: cria o pagamento e devolve o copia-e-cola e a imagem do QR. */
/** Data no formato que o Mercado Pago aceita, no horário de Brasília (ex.: 2026-11-30T12:30:00.000-03:00). */
export function dataMp(ms: number): string {
  return `${new Date(ms - 3 * 3_600_000).toISOString().slice(0, 23)}-03:00`;
}

export async function criarPix(o: { token: string; valor: number; descricao: string; referencia: string; aviso: string; email?: string | null; fetch?: typeof fetch; taxa?: number; expiraEm?: number }): Promise<ResultadoCobranca> {
  const j = await chamar<{ id: number; point_of_interaction?: { transaction_data?: { qr_code?: string; qr_code_base64?: string; ticket_url?: string } } }>(
    o.fetch ?? fetch,
    o.token,
    "POST",
    "/v1/payments",
    {
      transaction_amount: o.valor / 100,
      description: o.descricao.slice(0, 200),
      payment_method_id: "pix",
      external_reference: o.referencia,
      notification_url: o.aviso,
      payer: { email: o.email || "cliente@caixai.app" },
      // loja online: o Pix vence junto com a reserva do pedido (ninguém paga um pedido que já caiu)
      ...(o.expiraEm ? { date_of_expiration: dataMp(o.expiraEm) } : {}),
      // conta conectada pelo Gesthor (marketplace): a comissão da Rangel Tech sai do pagamento
      ...(o.taxa ? { application_fee: o.taxa / 100 } : {}),
    },
    o.referencia,
  );
  const td = j.point_of_interaction?.transaction_data;
  return { id: String(j.id), qr_code: td?.qr_code ?? null, qr_base64: td?.qr_code_base64 ?? null, link: td?.ticket_url ?? null };
}

export interface PagadorBoleto {
  nome: string;
  documento: string;
  email: string | null;
  cep: string;
  logradouro: string;
  numero: string;
  bairro: string;
  cidade: string;
  uf: string;
}

/** O que falta no cadastro do cliente para o Mercado Pago registrar o boleto. */
export function faltaPagadorBoleto(p: PagadorBoleto): string[] {
  const doc = p.documento.replace(/\D/g, "");
  const f: string[] = [];
  if (doc.length !== 11 && doc.length !== 14) f.push("CPF ou CNPJ");
  if (!p.cep.replace(/\D/g, "")) f.push("CEP");
  if (!p.logradouro.trim()) f.push("endereço");
  if (!p.numero.trim()) f.push("número");
  if (!p.bairro.trim()) f.push("bairro");
  if (!p.cidade.trim()) f.push("cidade");
  if (!/^[A-Z]{2}$/.test(p.uf)) f.push("UF");
  return f;
}

/**
 * Boleto pelo Mercado Pago (spec 73 §9.2): para quem não tem banco integrado. Registra o boleto na conta MP da loja,
 * devolve a linha digitável e o link do boleto; o pagamento chega pelo mesmo aviso (webhook) do Pix.
 * `vencimento` em AAAA-MM-DD (vence às 23:59 de Brasília).
 */
export async function criarBoleto(o: { token: string; valor: number; descricao: string; referencia: string; aviso: string; vencimento: string; pagador: PagadorBoleto; fetch?: typeof fetch; taxa?: number }): Promise<{ id: string; linha: string | null; codigo_barras: string | null; link: string | null }> {
  const doc = o.pagador.documento.replace(/\D/g, "");
  const [primeiro, ...resto] = o.pagador.nome.trim().split(/\s+/);
  const j = await chamar<{ id: number; barcode?: { content?: string }; transaction_details?: { external_resource_url?: string; digitable_line?: string; barcode?: { content?: string } } }>(
    o.fetch ?? fetch,
    o.token,
    "POST",
    "/v1/payments",
    {
      transaction_amount: o.valor / 100,
      description: o.descricao.slice(0, 200),
      payment_method_id: "bolbradesco",
      external_reference: o.referencia,
      notification_url: o.aviso,
      date_of_expiration: `${o.vencimento}T23:59:59.000-03:00`,
      payer: {
        email: o.pagador.email || "cliente@caixai.app",
        first_name: (primeiro ?? "Cliente").slice(0, 60),
        last_name: (resto.join(" ") || primeiro || "Cliente").slice(0, 60),
        identification: { type: doc.length === 14 ? "CNPJ" : "CPF", number: doc },
        address: {
          zip_code: o.pagador.cep.replace(/\D/g, ""),
          street_name: o.pagador.logradouro.slice(0, 120),
          street_number: o.pagador.numero.slice(0, 20),
          neighborhood: o.pagador.bairro.slice(0, 60),
          city: o.pagador.cidade.slice(0, 60),
          federal_unit: o.pagador.uf,
        },
      },
      ...(o.taxa ? { application_fee: o.taxa / 100 } : {}),
    },
    o.referencia,
  );
  const td = j.transaction_details;
  return { id: String(j.id), linha: td?.digitable_line ?? null, codigo_barras: j.barcode?.content ?? td?.barcode?.content ?? null, link: td?.external_resource_url ?? null };
}

/** Link de pagamento (Checkout Pro): o cliente paga com Pix, cartão ou boleto pela página do Mercado Pago. */
export async function criarLink(o: { token: string; valor: number; descricao: string; referencia: string; aviso: string; fetch?: typeof fetch; taxa?: number }): Promise<ResultadoCobranca> {
  const j = await chamar<{ id: string; init_point?: string }>(o.fetch ?? fetch, o.token, "POST", "/checkout/preferences", {
    items: [{ title: o.descricao.slice(0, 120), quantity: 1, unit_price: o.valor / 100, currency_id: "BRL" }],
    external_reference: o.referencia,
    notification_url: o.aviso,
    ...(o.taxa ? { marketplace_fee: o.taxa / 100 } : {}),
  });
  return { id: String(j.id), qr_code: null, qr_base64: null, link: j.init_point ?? null };
}

/** Situação de um pagamento (o aviso só diz "mudou"; quem diz se pagou é esta consulta). */
export async function consultarPagamento(o: { token: string; id: string; fetch?: typeof fetch }): Promise<{ status: string; referencia: string | null; valor: number; forma: "pix" | "cartao_credito" | "cartao_debito" | "outro" }> {
  const j = await chamar<{ status: string; external_reference?: string; transaction_amount?: number; payment_type_id?: string }>(o.fetch ?? fetch, o.token, "GET", `/v1/payments/${encodeURIComponent(o.id)}`);
  return { status: j.status, referencia: j.external_reference ?? null, valor: Math.round((j.transaction_amount ?? 0) * 100), forma: formaDoTipo(j.payment_type_id) };
}

/** Tipo de pagamento do Mercado Pago -> forma do Gesthor. */
export function formaDoTipo(t: string | undefined): "pix" | "cartao_credito" | "cartao_debito" | "outro" {
  if (t === "bank_transfer") return "pix";
  if (t === "credit_card") return "cartao_credito";
  if (t === "debit_card" || t === "prepaid_card") return "cartao_debito";
  return "outro";
}

/** Confere o token pedindo os dados da conta (nome para mostrar na tela). */
export async function contaMercadoPago(o: { token: string; fetch?: typeof fetch }): Promise<string> {
  const j = await chamar<{ nickname?: string; email?: string; first_name?: string }>(o.fetch ?? fetch, o.token, "GET", "/users/me");
  return j.nickname ?? j.email ?? j.first_name ?? "conta Mercado Pago";
}

/** QR do modo simulado: parece um Pix, mas é marcado como teste (não paga nada). */
export function pixSimulado(valor: number, referencia: string): ResultadoCobranca {
  const v = (valor / 100).toFixed(2);
  return { id: `sim-${referencia}`, qr_code: `00020101021226360014BR.GOV.BCB.PIX0114CAIXAI-TESTE5204000053039865406${v.length.toString().padStart(2, "0")}${v}5802BR5913CAIXAI TESTE6009GOIANIA62140510${referencia.slice(0, 10)}6304TEST`, qr_base64: null, link: null };
}

/** Maquininhas Point da conta (modo PDV = o caixa manda o valor). */
export async function listarTerminais(o: { token: string; fetch?: typeof fetch }): Promise<{ id: string; modo: string | null }[]> {
  const j = await chamar<{ data?: { terminals?: { id: string; operating_mode?: string }[] } }>(o.fetch ?? fetch, o.token, "GET", "/terminals/v1/list?limit=50");
  return (j.data?.terminals ?? []).map((t) => ({ id: t.id, modo: t.operating_mode ?? null }));
}

/** Manda o valor para a maquininha (API de Orders, tipo point). */
export async function cobrarNaPoint(o: { token: string; terminal: string; valor: number; referencia: string; fetch?: typeof fetch }): Promise<ResultadoCobranca> {
  const j = await chamar<{ id: string }>(
    o.fetch ?? fetch,
    o.token,
    "POST",
    "/v1/orders",
    { type: "point", external_reference: o.referencia, transactions: { payments: [{ amount: (o.valor / 100).toFixed(2) }] }, config: { point: { terminal_id: o.terminal, print_on_terminal: "no_ticket" } } },
    o.referencia,
  );
  return { id: String(j.id), qr_code: null, qr_base64: null, link: null };
}

/** Situação da ordem na maquininha: processed = pago; canceled/failed/expired = não vai pagar. */
export async function consultarOrdem(o: { token: string; id: string; fetch?: typeof fetch }): Promise<{ status: string; referencia: string | null; valor: number; forma: "pix" | "cartao_credito" | "cartao_debito" | "outro" }> {
  const j = await chamar<{ status: string; external_reference?: string; transactions?: { payments?: { amount?: string; paid_amount?: string; payment_method?: { type?: string } }[] } }>(o.fetch ?? fetch, o.token, "GET", `/v1/orders/${encodeURIComponent(o.id)}`);
  const p = j.transactions?.payments?.[0];
  return { status: j.status, referencia: j.external_reference ?? null, valor: Math.round(Number(p?.paid_amount ?? p?.amount ?? 0) * 100), forma: formaDoTipo(p?.payment_method?.type) };
}

export async function cancelarOrdem(o: { token: string; id: string; fetch?: typeof fetch }): Promise<void> {
  await chamar<unknown>(o.fetch ?? fetch, o.token, "POST", `/v1/orders/${encodeURIComponent(o.id)}/cancel`, {});
}

// ---------------- conta do cliente conectada pelo Gesthor (OAuth do marketplace) ----------------
/** Aplicação Marketplace do Gesthor no Mercado Pago (conta da Rangel Tech): recebe a comissão de cada pagamento. */
export interface Marketplace {
  clientId: string;
  clientSecret: string;
  /** Endereço de retorno cadastrado na aplicação (…/v1/pagamentos/mp/retorno). */
  retorno: string;
  /** Comissão fixa por pagamento, em centavos. */
  comissaoCentavos: number;
  /** Comissão percentual, em pontos-base (100 = 1%); vale a maior das duas. */
  comissaoBp: number;
  /** user_id da conta dona da aplicação: conectada nela mesma, o Mercado Pago recusa comissão. */
  donoId?: string | null;
}

export function urlAutorizacao(m: Marketplace, state: string): string {
  const q = new URLSearchParams({ client_id: m.clientId, response_type: "code", platform_id: "mp", state, redirect_uri: m.retorno });
  return `https://auth.mercadopago.com.br/authorization?${q}`;
}

export interface CredencialOAuth {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  user_id: number;
  public_key?: string;
}

/** Cartão digitado: o navegador manda só o token do cartão (o Gesthor nunca vê número nem código). */
export async function cobrarCartao(o: {
  token: string;
  valor: number;
  descricao: string;
  referencia: string;
  aviso: string;
  cartao: { token: string; payment_method_id: string; issuer_id?: string | null | undefined; installments: number; email: string; documento?: { tipo: string; numero: string } | null | undefined };
  taxa?: number;
  fetch?: typeof fetch;
}): Promise<{ id: string; status: string; detalhe: string; forma: "pix" | "cartao_credito" | "cartao_debito" | "outro" }> {
  const j = await chamar<{ id: number; status: string; status_detail?: string; payment_type_id?: string }>(
    o.fetch ?? fetch,
    o.token,
    "POST",
    "/v1/payments",
    {
      transaction_amount: o.valor / 100,
      token: o.cartao.token,
      description: o.descricao.slice(0, 200),
      installments: o.cartao.installments,
      payment_method_id: o.cartao.payment_method_id,
      ...(o.cartao.issuer_id ? { issuer_id: Number(o.cartao.issuer_id) || o.cartao.issuer_id } : {}),
      external_reference: o.referencia,
      notification_url: o.aviso,
      payer: { email: o.cartao.email, ...(o.cartao.documento ? { identification: { type: o.cartao.documento.tipo, number: o.cartao.documento.numero } } : {}) },
      ...(o.taxa ? { application_fee: o.taxa / 100 } : {}),
    },
    `${o.referencia}-cartao`,
  );
  return { id: String(j.id), status: j.status, detalhe: j.status_detail ?? "", forma: formaDoTipo(j.payment_type_id) };
}

/** Motivo da recusa em português de quem está no caixa. */
export function motivoRecusa(detalhe: string): string {
  const m: Record<string, string> = {
    cc_rejected_insufficient_amount: "Cartão sem limite. Tente outro cartão ou outra forma.",
    cc_rejected_bad_filled_security_code: "Código de segurança errado.",
    cc_rejected_bad_filled_date: "Validade do cartão errada.",
    cc_rejected_bad_filled_card_number: "Número do cartão errado.",
    cc_rejected_bad_filled_other: "Algum dado do cartão está errado. Confira.",
    cc_rejected_call_for_authorize: "O banco pediu autorização: o cliente precisa liberar a compra com o banco.",
    cc_rejected_card_disabled: "Cartão bloqueado. O cliente precisa ligar para o banco.",
    cc_rejected_duplicated_payment: "Pagamento repetido: esse valor já foi pago com este cartão agora há pouco.",
    cc_rejected_high_risk: "O Mercado Pago recusou por segurança. Use outra forma de pagamento.",
    cc_rejected_max_attempts: "Muitas tentativas com este cartão. Use outro.",
  };
  return m[detalhe] ?? "O cartão foi recusado. Tente outro cartão ou outra forma.";
}

/** Troca o código da autorização (ou o refresh) pelo token da conta do cliente. */
export async function trocarCodigo(m: Marketplace, o: { code?: string; refresh?: string; fetch?: typeof fetch }): Promise<CredencialOAuth> {
  const corpo = o.code
    ? { client_id: m.clientId, client_secret: m.clientSecret, grant_type: "authorization_code", code: o.code, redirect_uri: m.retorno }
    : { client_id: m.clientId, client_secret: m.clientSecret, grant_type: "refresh_token", refresh_token: o.refresh };
  const r = await (o.fetch ?? fetch)(`${URL_MP}/oauth/token`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(corpo) });
  const j = (await r.json().catch(() => ({}))) as Partial<CredencialOAuth> & { message?: string };
  if (!r.ok || !j.access_token) throw new ErroMercadoPago(`O Mercado Pago não autorizou a conta: ${j.message ?? r.status}`);
  return j as CredencialOAuth;
}

/** Comissão de um pagamento na conta conectada (a maior entre a fixa e a percentual). */
export function comissao(m: Marketplace, valor: number): number {
  return Math.min(Math.max(m.comissaoCentavos, Math.round((valor * m.comissaoBp) / 10_000)), Math.floor(valor / 2));
}
