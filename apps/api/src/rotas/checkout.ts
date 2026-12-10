/**
 * Checkout transparente do Gesthor (pedido do Lucas 01/12, igual ao do Viralizaí/Fael): a assinatura é paga na nossa página,
 * pela API pública da Cakto. O cartão é tokenizado no navegador pelo SDK da Cakto (número e CVV nunca passam aqui); o Pix
 * volta como copia-e-cola. A liberação do plano continua pelo webhook da Cakto (/v1/webhooks/cakto), como antes.
 * Docs: https://docs.cakto.com.br/api-reference/payments/create-pix e create-card.
 */
import { documentoValido, OFERTAS_PLANO, PLANOS, SERVIDOR_EXCLUSIVO, uuidv7, type PlanoId } from "@caixai/core";
import { subdominioDe } from "../servicos/exclusivo.js";
import { z } from "zod";
import type { Contexto } from "../contexto.js";
import { ErroApi } from "../erros.js";

const API = "https://api.cakto.com.br";
// o Cloudflare da Cakto barra User-Agent de biblioteca (erro 1010)
const UA = "curl/8.5.0";
const PAGO = ["paid", "authorized"];
const RECUSADO = ["refused", "declined", "canceled", "chargedback", "blocked", "acquirer_error"];

export interface OpcoesCheckout {
  clientId: string;
  clientSecret: string;
  fetch?: typeof fetch;
}

/** Erro da Cakto em português simples (sem nome de campo nem jargão). */
function legivel(j: unknown): string {
  const t = JSON.stringify(j ?? "").toLowerCase();
  if (t.includes("docnumber") || t.includes("cpf") || t.includes("cnpj")) return "Confira o CPF ou CNPJ.";
  if (t.includes("phone")) return "Confira o WhatsApp com DDD.";
  if (t.includes("email")) return "Confira o e-mail.";
  if (t.includes("card") || t.includes("token")) return "Não deu para usar esse cartão. Confira os dados ou tente outro.";
  return "Não deu para concluir o pagamento. Confira os dados e tente de novo.";
}

export function criarCakto(o: OpcoesCheckout) {
  const f = o.fetch ?? fetch;
  let token: { v: string; ate: number } | null = null;
  async function tk() {
    if (token && token.ate > Date.now() + 60_000) return token.v;
    const r = await f(`${API}/public_api/token/`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": UA }, body: new URLSearchParams({ client_id: o.clientId, client_secret: o.clientSecret }).toString() });
    if (r.status !== 200) throw new ErroApi(503, "pagamento_indisponivel", "O pagamento está indisponível agora. Tente de novo em instantes.");
    const j = (await r.json()) as { access_token: string; expires_in?: number };
    token = { v: j.access_token, ate: Date.now() + (j.expires_in ?? 3600) * 1000 };
    return token.v;
  }
  return {
    async criar(corpo: unknown) {
      const r = await f(`${API}/public_api/payments/`, { method: "POST", headers: { "content-type": "application/json", "user-agent": UA, authorization: `Bearer ${await tk()}`, "x-idempotency-key": crypto.randomUUID() }, body: JSON.stringify(corpo) });
      if (r.status >= 500) throw new ErroApi(503, "pagamento_indisponivel", "O pagamento está indisponível agora. Tente de novo em instantes.");
      const t = await r.text();
      const j = t ? (JSON.parse(t) as Record<string, unknown>) : {};
      if (r.status >= 300) throw new ErroApi(422, "pagamento_recusado", legivel(j));
      return j;
    },
    async pedido(id: string) {
      const r = await f(`${API}/public_api/orders/${id}/`, { headers: { "user-agent": UA, authorization: `Bearer ${await tk()}` } });
      if (r.status === 404) throw new ErroApi(404, "nao_encontrado", "Pagamento não encontrado.");
      if (r.status >= 300) throw new ErroApi(503, "pagamento_indisponivel", "Não deu para consultar o pagamento agora.");
      return (await r.json()) as Record<string, unknown>;
    },
    /** Cancela uma assinatura (spec 81 item 21: tirar a maquininha Smart POS). */
    async cancelarAssinatura(id: string) {
      const r = await f(`${API}/public_api/subscriptions/${encodeURIComponent(id)}/cancel/`, { method: "POST", headers: { "user-agent": UA, authorization: `Bearer ${await tk()}` } });
      if (r.status >= 300 && r.status !== 400) throw new ErroApi(503, "pagamento_indisponivel", "Não deu para cancelar a assinatura agora.");
    },
  };
}

// "exclusivo" = nome antigo de mensal com servidor exclusivo (spec 74)
const Periodo = z.enum(["mensal", "anual", "exclusivo"]);
const planoDe = (id: string) => {
  const p = PLANOS.find((x) => x.id === id);
  if (!p) throw new ErroApi(404, "plano_inexistente", "Plano não encontrado.");
  return p;
};

export function registrarCheckout({ a, rota, corpo }: Contexto, o: OpcoesCheckout | null) {
  const cakto = o ? criarCakto(o) : null;
  const tentativas = new Map<string, number[]>();

  rota("GET", "/v1/checkout/:plano", { publica: true }, async (c) => {
    const p = planoDe(c.req.param("plano") ?? "");
    return c.json({ plano: { id: p.id, nome: p.nome, para: p.para, mensal: p.mensal, anual: p.anual, exclusivo: SERVIDOR_EXCLUSIVO[p.id as PlanoId].total, exclusivo_anual: SERVIDOR_EXCLUSIVO[p.id as PlanoId].totalAnual, servidor: SERVIDOR_EXCLUSIVO[p.id as PlanoId].mensal, horas_ajuste: SERVIDOR_EXCLUSIVO[p.id as PlanoId].horasAjuste }, sdk_client_id: o?.clientId ?? null, ativo: !!cakto });
  });

  rota("POST", "/v1/checkout/:plano/pagar", { publica: true }, async (c) => {
    if (!cakto) throw new ErroApi(503, "pagamento_indisponivel", "O pagamento está indisponível agora.");
    const p = planoDe(c.req.param("plano") ?? "");
    const ip = (c.req.header("cf-connecting-ip") ?? (c.req.header("x-forwarded-for") ?? "").split(",")[0] ?? "").trim();
    const agora = a.agora();
    const lst = (tentativas.get(ip) ?? []).filter((t) => t > agora - 600_000);
    if (lst.length >= 8) throw new ErroApi(429, "muitas_tentativas", "Muitas tentativas. Espere uns minutos e tente de novo.");
    tentativas.set(ip, [...lst, agora]);
    const e = await corpo(
      c,
      z.object({
        periodo: Periodo.default("anual"),
        /** Assinatura com servidor exclusivo (instalação só da empresa), mensal ou anual. */
        servidor: z.boolean().default(false),
        /** Servidor exclusivo: nome da loja (vira <loja>.caixai.rangeltech.net). */
        loja: z.string().trim().max(80).optional(),
        metodo: z.enum(["pix", "credit_card"]),
        cliente: z.object({
          nome: z.string().trim().min(3).max(120).refine((n) => n.split(/\s+/).length >= 2, "Escreva o nome completo."),
          email: z.email().transform((x) => x.toLowerCase()),
          whatsapp: z.string().transform((x) => x.replace(/\D/g, "")).refine((d) => d.length === 10 || d.length === 11, "Confira o WhatsApp com DDD."),
          documento: z.string().transform((x) => x.replace(/\D/g, "")).refine((d) => (d.length === 11 || d.length === 14) && documentoValido(d), "Confira o CPF ou CNPJ."),
        }),
        fingerprint: z.string().regex(/^[\w-]{8,120}$/, "Recarregue a página e tente de novo."),
        card_token: z.string().max(400).optional(),
        antifraude: z.string().max(400).optional(),
        parcelas: z.number().int().min(1).max(12).default(1),
      }),
    );
    if (e.metodo === "credit_card" && (!e.card_token || !e.antifraude)) throw new ErroApi(422, "cartao", "Não deu para validar o cartão. Confira os dados e tente de novo.");
    const servidor = e.servidor || e.periodo === "exclusivo";
    if (servidor) {
      const sub = subdominioDe(e.loja ?? "");
      if (!sub) throw new ErroApi(422, "loja", "Escreva o nome da loja (vira o endereço do seu Gesthor).");
      await a.semTenant((tx) => tx.insertInto("servidor_exclusivo_reserva").values({ id: uuidv7(), email: e.cliente.email, nome_loja: e.loja!, subdominio: sub, criado_em: a.agora() }).execute());
    }
    const periodo = e.periodo === "exclusivo" ? "mensal" : e.periodo;
    const ex = SERVIDOR_EXCLUSIVO[p.id as PlanoId];
    const oferta = servidor ? (periodo === "anual" ? ex.ofertaAnual : ex.oferta) : OFERTAS_PLANO[p.id as PlanoId][periodo];
    const pedido = {
      paymentMethod: e.metodo,
      items: [{ offerId: oferta, quantity: 1 }],
      customer: { name: e.cliente.nome, email: e.cliente.email, phone: `55${e.cliente.whatsapp}`, fingerprint: e.fingerprint, docType: e.cliente.documento.length === 14 ? "cnpj" : "cpf", docNumber: e.cliente.documento, ...(ip ? { ip } : {}) },
      ...(e.metodo === "credit_card" ? { card: { token: e.card_token }, antifraud_profiling_attempt_reference: e.antifraude, installments: periodo === "anual" ? e.parcelas : 1 } : { pixExpiresIn: 30 * 60 }),
    };
    const r = await cakto.criar(pedido);
    const pix = (r.pix ?? null) as { qrCode?: string; expirationDate?: string } | null;
    console.log(`checkout: ${p.id}/${periodo}${servidor ? "+servidor" : ""} ${e.metodo} -> ${String(r.status)}`);
    return c.json({ id: r.id, status: r.status, pago: PAGO.includes(String(r.status)), recusado: RECUSADO.includes(String(r.status)), pix: pix?.qrCode ? { copia_e_cola: pix.qrCode, expira: pix.expirationDate ?? null } : null });
  });

  rota("GET", "/v1/checkout/status/:id", { publica: true }, async (c) => {
    const id = c.req.param("id") ?? "";
    if (!/^[0-9a-f-]{32,40}$/i.test(id)) throw new ErroApi(404, "nao_encontrado", "Pagamento não encontrado.");
    if (!cakto) throw new ErroApi(503, "pagamento_indisponivel", "O pagamento está indisponível agora.");
    const s = String((await cakto.pedido(id)).status ?? "");
    return c.json({ status: s, pago: PAGO.includes(s), recusado: RECUSADO.includes(s) });
  });
}
