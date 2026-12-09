/**
 * Cliente da API do iFood (merchant-api.ifood.com.br), app centralizado da Rangel Tech (spec 88 §4).
 * Token por client_credentials, reaproveitado até vencer (o iFood limita a 100 pedidos de token por minuto).
 * Só a nuvem do Caixaí tem a chave; a loja nunca vê o client_secret.
 */

export interface OpcoesIfood {
  clientId: string;
  clientSecret: string;
  base?: string;
  fetch?: typeof fetch;
  agora?: () => number;
}

/** Evento do polling: o que aconteceu com qual pedido de qual loja. */
export interface EventoIfood {
  id: string;
  code: string;
  fullCode: string;
  orderId: string;
  merchantId: string;
  createdAt: string;
  metadata?: Record<string, unknown>;
}

export interface OpcaoItemIfood {
  name: string;
  externalCode?: string | null;
  quantity: number;
  unitPrice: number;
  price?: number;
}

export interface ItemIfood {
  name: string;
  externalCode?: string | null;
  quantity: number;
  unit?: string;
  unitPrice: number;
  optionsPrice?: number;
  totalPrice: number;
  observations?: string | null;
  options?: OpcaoItemIfood[];
}

export interface MetodoPagamentoIfood {
  value: number;
  method: string;
  type: "ONLINE" | "OFFLINE";
  card?: { brand?: string };
  cash?: { changeFor?: number };
}

/** Pedido como o iFood devolve em GET /orders/{id} (valores em reais). */
export interface PedidoIfood {
  id: string;
  displayId?: string;
  orderType: "DELIVERY" | "TAKEOUT" | "DINE_IN" | "INDOOR";
  orderTiming?: "IMMEDIATE" | "SCHEDULED";
  createdAt: string;
  merchant: { id: string; name?: string };
  customer?: { name?: string; documentNumber?: string | null; phone?: { number?: string; localizer?: string } };
  items: ItemIfood[];
  total: { subTotal: number; deliveryFee?: number; benefits?: number; orderAmount: number; additionalFees?: number };
  payments?: { prepaid?: number; pending?: number; methods?: MetodoPagamentoIfood[] };
  delivery?: {
    mode?: string;
    deliveredBy?: "IFOOD" | "MERCHANT";
    deliveryDateTime?: string;
    pickupCode?: string;
    deliveryAddress?: { formattedAddress?: string; streetName?: string; streetNumber?: string; neighborhood?: string; complement?: string; reference?: string; postalCode?: string; city?: string; state?: string };
  };
  takeout?: { takeoutDateTime?: string };
  schedule?: { deliveryDateTimeStart?: string };
  extraInfo?: string;
}

export interface MotivoCancelamentoIfood {
  cancelCodeId: string;
  description: string;
}

export class ErroIfood extends Error {
  constructor(
    public status: number,
    public corpo: string,
  ) {
    super(`iFood respondeu ${status}: ${corpo.slice(0, 200)}`);
  }
}

export interface ClienteIfood {
  polling(merchants: string[]): Promise<EventoIfood[]>;
  ack(ids: string[]): Promise<void>;
  pedido(orderId: string): Promise<PedidoIfood | null>;
  acao(orderId: string, acao: "confirm" | "startPreparation" | "readyToPickup" | "dispatch"): Promise<void>;
  motivosCancelamento(orderId: string): Promise<MotivoCancelamentoIfood[]>;
  cancelar(orderId: string, codigo: string, motivo: string): Promise<void>;
  lojas(): Promise<{ id: string; name: string }[]>;
  statusLoja(merchantId: string): Promise<{ aberta: boolean; mensagem: string | null }>;
}

export function criarClienteIfood(o: OpcoesIfood): ClienteIfood {
  const base = (o.base ?? "https://merchant-api.ifood.com.br").replace(/\/$/, "");
  const f = o.fetch ?? fetch;
  const agora = o.agora ?? Date.now;
  let token: { valor: string; ate: number } | null = null;

  async function pegarToken(): Promise<string> {
    if (token && token.ate > agora() + 60_000) return token.valor;
    const corpo = new URLSearchParams({ grantType: "client_credentials", clientId: o.clientId, clientSecret: o.clientSecret });
    const r = await f(`${base}/authentication/v1.0/oauth/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: corpo });
    if (!r.ok) throw new ErroIfood(r.status, await r.text());
    const j = (await r.json()) as { accessToken: string; expiresIn: number };
    token = { valor: j.accessToken, ate: agora() + j.expiresIn * 1000 };
    return token.valor;
  }

  async function chamar(metodo: string, caminho: string, corpo?: unknown, extra: Record<string, string> = {}): Promise<Response> {
    for (let tentativa = 0; tentativa < 2; tentativa++) {
      const r = await f(`${base}${caminho}`, {
        method: metodo,
        headers: { authorization: `Bearer ${await pegarToken()}`, ...(corpo !== undefined ? { "content-type": "application/json" } : {}), ...extra },
        ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}),
      });
      // token revogado antes da hora: pede outro uma vez
      if (r.status === 401 && tentativa === 0) {
        token = null;
        continue;
      }
      return r;
    }
    throw new ErroIfood(401, "token recusado");
  }

  const ok = async (r: Response) => {
    if (!r.ok) throw new ErroIfood(r.status, await r.text());
  };

  return {
    async polling(merchants) {
      const r = await chamar("GET", "/order/v1.0/events:polling", undefined, merchants.length ? { "x-polling-merchants": merchants.join(",") } : {});
      if (r.status === 204) return [];
      await ok(r);
      const t = await r.text();
      return t ? (JSON.parse(t) as EventoIfood[]) : [];
    },
    async ack(ids) {
      for (let i = 0; i < ids.length; i += 2000) await ok(await chamar("POST", "/order/v1.0/events/acknowledgment", ids.slice(i, i + 2000).map((id) => ({ id }))));
    },
    async pedido(orderId) {
      const r = await chamar("GET", `/order/v1.0/orders/${encodeURIComponent(orderId)}`);
      if (r.status === 404) return null;
      await ok(r);
      return (await r.json()) as PedidoIfood;
    },
    async acao(orderId, acao) {
      await ok(await chamar("POST", `/order/v1.0/orders/${encodeURIComponent(orderId)}/${acao}`));
    },
    async motivosCancelamento(orderId) {
      const r = await chamar("GET", `/order/v1.0/orders/${encodeURIComponent(orderId)}/cancellationReasons`);
      if (r.status === 204) return [];
      await ok(r);
      return (await r.json()) as MotivoCancelamentoIfood[];
    },
    async cancelar(orderId, codigo, motivo) {
      await ok(await chamar("POST", `/order/v1.0/orders/${encodeURIComponent(orderId)}/requestCancellation`, { reason: motivo, cancellationCode: codigo }));
    },
    async lojas() {
      const r = await chamar("GET", "/merchant/v1.0/merchants");
      await ok(r);
      return (await r.json()) as { id: string; name: string }[];
    },
    async statusLoja(merchantId) {
      const r = await chamar("GET", `/merchant/v1.0/merchants/${encodeURIComponent(merchantId)}/status`);
      await ok(r);
      const j = (await r.json()) as { state?: string; message?: { title?: string; subtitle?: string } }[] | { state?: string; message?: { title?: string } };
      const x = Array.isArray(j) ? j[0] : j;
      return { aberta: x?.state === "OK" || x?.state === "WARNING", mensagem: x?.message?.title ?? null };
    },
  };
}

/** Centavos a partir dos reais do iFood (sem erro de ponto flutuante). */
export const centavos = (reais: number | undefined | null) => Math.round((reais ?? 0) * 100);
