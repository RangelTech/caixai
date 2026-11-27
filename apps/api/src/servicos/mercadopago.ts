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
export async function criarPix(o: { token: string; valor: number; descricao: string; referencia: string; aviso: string; email?: string | null; fetch?: typeof fetch }): Promise<ResultadoCobranca> {
  const j = await chamar<{ id: number; point_of_interaction?: { transaction_data?: { qr_code?: string; qr_code_base64?: string; ticket_url?: string } } }>(
    o.fetch ?? fetch,
    o.token,
    "POST",
    "/v1/payments",
    { transaction_amount: o.valor / 100, description: o.descricao.slice(0, 200), payment_method_id: "pix", external_reference: o.referencia, notification_url: o.aviso, payer: { email: o.email || "cliente@caixai.app" } },
    o.referencia,
  );
  const td = j.point_of_interaction?.transaction_data;
  return { id: String(j.id), qr_code: td?.qr_code ?? null, qr_base64: td?.qr_code_base64 ?? null, link: td?.ticket_url ?? null };
}

/** Link de pagamento (Checkout Pro): o cliente paga com Pix, cartão ou boleto pela página do Mercado Pago. */
export async function criarLink(o: { token: string; valor: number; descricao: string; referencia: string; aviso: string; fetch?: typeof fetch }): Promise<ResultadoCobranca> {
  const j = await chamar<{ id: string; init_point?: string }>(o.fetch ?? fetch, o.token, "POST", "/checkout/preferences", {
    items: [{ title: o.descricao.slice(0, 120), quantity: 1, unit_price: o.valor / 100, currency_id: "BRL" }],
    external_reference: o.referencia,
    notification_url: o.aviso,
  });
  return { id: String(j.id), qr_code: null, qr_base64: null, link: j.init_point ?? null };
}

/** Situação de um pagamento (o aviso só diz "mudou"; quem diz se pagou é esta consulta). */
export async function consultarPagamento(o: { token: string; id: string; fetch?: typeof fetch }): Promise<{ status: string; referencia: string | null; valor: number; forma: "pix" | "cartao_credito" | "cartao_debito" | "outro" }> {
  const j = await chamar<{ status: string; external_reference?: string; transaction_amount?: number; payment_type_id?: string }>(o.fetch ?? fetch, o.token, "GET", `/v1/payments/${encodeURIComponent(o.id)}`);
  return { status: j.status, referencia: j.external_reference ?? null, valor: Math.round((j.transaction_amount ?? 0) * 100), forma: formaDoTipo(j.payment_type_id) };
}

/** Tipo de pagamento do Mercado Pago -> forma do Caixaí. */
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
