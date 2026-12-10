/**
 * Gateway de canais da casa (rt-canais; contrato em chatwoot-rt/docs/canais/CONTRATO_GATEWAY.md).
 * O Gesthor não fala com WhatsApp/Instagram direto: pede a conexão ao gateway, recebe os avisos assinados (HMAC)
 * e manda as respostas por ele. Senha e código do Instagram passam só pelo passo síncrono (nunca ficam gravados).
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export interface OpcoesGateway {
  url: string;
  token: string;
  fetch?: typeof fetch;
}

export interface ConexaoGateway {
  id: string;
  account_id: number;
  provider: string;
  state: string;
  external_label: string | null;
  last_error_code: string | null;
}

export interface PassoGateway {
  step_id: string;
  kind: "credentials" | "code_2fa" | "await_approval" | "qr" | "pairing_code" | "syncing" | "complete";
  fields?: { id: string; type: string; label_key: string; secret: boolean }[];
  qr?: { data: string; expires_at: string; refresh_after_s: number } | null;
  pairing_code?: string | null;
  error_code?: string | null;
  attempts_left?: number | null;
}

export class ErroGateway extends Error {
  constructor(
    readonly status: number,
    readonly codigo: string,
  ) {
    super(`gateway ${status} ${codigo}`);
  }
}

/** Mensagens dos erros do gateway em palavras de quem usa. */
export const ERROS_GATEWAY: Record<string, string> = {
  wrong_password: "Senha errada. Confira e tente de novo.",
  wrong_code: "Código errado. Peça um novo no aplicativo.",
  account_locked: "A conta está bloqueada pela rede social. Entre no aplicativo dela e libere.",
  checkpoint_required: "A rede social pediu uma confirmação. Abra o aplicativo no celular e aprove o acesso.",
  timeout: "Demorou demais. Comece de novo.",
  too_many_attempts: "Muitas tentativas. Espere alguns minutos.",
  provider_unavailable: "A rede social não está respondendo agora. Tente daqui a pouco.",
  unsupported_step: "Esse tipo de verificação ainda não é suportado.",
};

export function clienteGateway(o: OpcoesGateway) {
  const f = o.fetch ?? fetch;
  const base = `${o.url.replace(/\/$/, "")}/internal/channels`;
  async function chamar<T>(metodo: string, caminho: string, corpo?: unknown): Promise<T> {
    let r: Response;
    try {
      r = await f(`${base}${caminho}`, { method: metodo, headers: { authorization: `Bearer ${o.token}`, "content-type": "application/json" }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    } catch {
      throw new ErroGateway(503, "provider_unavailable");
    }
    const t = await r.text();
    const j = (t ? JSON.parse(t) : {}) as Record<string, unknown>;
    if (r.status >= 400) throw new ErroGateway(r.status, String(j.error ?? j.error_code ?? j.detail ?? "erro"));
    return j as T;
  }
  type Visao = { connection: ConexaoGateway; step: PassoGateway | null };
  /** O gateway devolve a conexão achatada ({ id, state, ..., step }); aceita também o formato embrulhado. */
  const visao = (j: Record<string, unknown>): Visao =>
    j.connection ? { connection: j.connection as ConexaoGateway, step: (j.step as PassoGateway | null) ?? null } : { connection: j as unknown as ConexaoGateway, step: (j.step as PassoGateway | null) ?? null };
  return {
    conectar: (accountId: number, provider: string, actor: string) =>
      chamar<Record<string, unknown>>("POST", "/connections", {
        account_id: accountId,
        provider,
        actor_id: actor,
        consent: { accepted: true, version: "caixai-1" },
        ...(provider === "whatsapp" ? { login_flow: "qr" } : {}),
      }).then(visao),
    // o gateway confere a conta em toda chamada (GET por query, o resto no corpo)
    ver: (accountId: number, id: string) => chamar<Record<string, unknown>>("GET", `/connections/${encodeURIComponent(id)}?account_id=${accountId}`).then(visao),
    passo: (accountId: number, id: string, p: { step_id: string; kind: string; data: Record<string, string> }) =>
      chamar<Record<string, unknown>>("POST", `/connections/${encodeURIComponent(id)}/step`, { ...p, account_id: accountId }).then(visao),
    entrega: (accountId: number, id: string, webhookUrl: string, segredo: string, ref: string) =>
      chamar<unknown>("PUT", `/connections/${encodeURIComponent(id)}/delivery`, { account_id: accountId, webhook_url: webhookUrl, webhook_secret: segredo, inbox_ref: ref }),
    desconectar: (accountId: number, id: string) => chamar<unknown>("POST", `/connections/${encodeURIComponent(id)}/disconnect`, { account_id: accountId }),
    enviar: (accountId: number, id: string, conversa: string, texto: string, chave: string, anexos: AnexoGateway[] = []) =>
      chamar<{ outbox_id: string; status: string; external_id?: string }>("POST", `/connections/${encodeURIComponent(id)}/send`, { account_id: accountId, idempotency_key: chave, conversation_ref: conversa, text: texto, ...(anexos.length ? { attachments: anexos } : {}) }),
    /** Conversa nova com um telefone que nunca escreveu (WhatsApp). Devolve o conversation_ref para o enviar. */
    iniciar: (accountId: number, id: string, telefone: string) =>
      chamar<{ conversation_ref: string }>("POST", `/connections/${encodeURIComponent(id)}/conversations`, { account_id: accountId, phone: telefone }),
  };
}

/** Arquivo que o gateway baixa pela URL e manda como documento/imagem no WhatsApp. */
export interface AnexoGateway {
  kind: "image" | "video" | "audio" | "file";
  mime: string;
  name: string;
  url: string;
}

export type ClienteGateway = ReturnType<typeof clienteGateway>;

/** Confere a assinatura do aviso: HMAC_SHA256(segredo, "<ts>.<corpo>") e no máximo 5 minutos de diferença. */
export function assinaturaValida(segredo: string, timestamp: string | undefined, assinatura: string | undefined, corpo: string, agoraMs: number): boolean {
  if (!timestamp || !assinatura || !/^\d{9,11}$/.test(timestamp)) return false;
  if (Math.abs(agoraMs / 1000 - Number(timestamp)) > 300) return false;
  const esperado = `sha256=${createHmac("sha256", segredo).update(`${timestamp}.${corpo}`).digest("hex")}`;
  const a = Buffer.from(esperado);
  const b = Buffer.from(assinatura);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Assina como o gateway (testes e simulador). */
export function assinar(segredo: string, timestamp: number, corpo: string): string {
  return `sha256=${createHmac("sha256", segredo).update(`${timestamp}.${corpo}`).digest("hex")}`;
}

export interface EventoCanal {
  event_id: string;
  type: "message.created" | "message.status" | "connection.state";
  connection_id: string;
  channel: string;
  conversation?: { external_id: string; contact?: { external_id?: string; name?: string | null; username?: string | null } };
  message?: { external_id: string; direction: "incoming" | "outgoing_echo"; text?: string | null; attachments?: { kind: string; mime?: string | null; name?: string | null; url?: string | null }[] };
  state?: { state: string; error_code?: string | null };
}
