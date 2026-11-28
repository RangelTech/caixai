/**
 * Assinatura do Caixaí pela Cakto (spec 67 §23.3). A compra aprovada ativa o plano na empresa cujo dono tem o mesmo e-mail;
 * se a empresa ainda não existe, o plano fica guardado e vale quando ela for criada com esse e-mail.
 * Reembolso, chargeback e cancelamento desligam o plano (volta para "teste").
 */
import { uuidv7 } from "@caixai/core";
import type { Contexto } from "../contexto.js";

/** Produto da Cakto (UUID) -> plano. */
export const PRODUTOS_CAKTO: Record<string, string> = {
  "80a4af66-d213-41e9-89c8-abe58fa59fb1": "essencial",
  "c536ddb0-bd44-4acf-8d56-75303dc1a2c2": "negocio",
  "d834a0e7-6fe9-4956-97c6-1202739a07e7": "empresa",
};

const ATIVA = new Set(["purchase_approved", "subscription_renewed", "subscription_reactivated"]);
const DESLIGA = new Set(["refund", "chargeback", "subscription_canceled", "subscription_cancelled"]);

interface DadosCakto {
  id?: string;
  status?: string;
  offer?: { id?: string; name?: string };
  product?: { id?: string; name?: string };
  customer?: { email?: string; name?: string; phone?: string };
}

export function registrarAssinaturas({ a, rota }: Contexto, segredo: string | null) {
  /** Põe o plano em todas as empresas em que o e-mail é dono. */
  async function aplicar(email: string) {
    const ass = await a.semTenant((tx) => tx.selectFrom("assinatura").selectAll().where("email", "=", email).orderBy("atualizado_em", "desc").executeTakeFirst());
    const indices = await a.semTenant((tx) => tx.selectFrom("login_indice").select(["tenant_id", "usuario_id"]).where("email", "=", email).execute());
    for (const ix of indices) {
      const dono = await a.emTenant(ix.tenant_id, (tx) => tx.selectFrom("usuario").select("dono").where("id", "=", ix.usuario_id).executeTakeFirst());
      if (dono?.dono !== 1) continue;
      const plano = ass && ass.status === "ativa" ? ass.plano : "teste";
      await a.semTenant((tx) => tx.updateTable("tenant").set({ plano, atualizado_em: a.agora() }).where("id", "=", ix.tenant_id).execute());
      if (ass && !ass.tenant_id) await a.semTenant((tx) => tx.updateTable("assinatura").set({ tenant_id: ix.tenant_id }).where("id", "=", ass.id).execute());
    }
  }

  rota("POST", "/v1/webhooks/cakto", { publica: true }, async (c) => {
    const corpo = (await c.req.json().catch(() => ({}))) as { secret?: string; event?: string; data?: DadosCakto | DadosCakto[] };
    if (!segredo || corpo.secret !== segredo) return c.json({ ok: false }, 401);
    const evento = corpo.event ?? "";
    const lista = Array.isArray(corpo.data) ? corpo.data : corpo.data ? [corpo.data] : [];
    let aplicados = 0;
    for (const d of lista) {
      const plano = PRODUTOS_CAKTO[d.product?.id ?? ""];
      const email = (d.customer?.email ?? "").trim().toLowerCase();
      if (!plano || !email || !(ATIVA.has(evento) || DESLIGA.has(evento))) continue;
      const status = ATIVA.has(evento) ? "ativa" : "cancelada";
      const periodo = /anual/i.test(d.offer?.name ?? "") ? "anual" : "mensal";
      await a.semTenant(async (tx) => {
        const ja = await tx.selectFrom("assinatura").select("id").where("email", "=", email).where("plano", "=", plano).executeTakeFirst();
        if (ja) await tx.updateTable("assinatura").set({ status, periodo, pedido: d.id ?? null, evento, atualizado_em: a.agora() }).where("id", "=", ja.id).execute();
        else await tx.insertInto("assinatura").values({ id: uuidv7(), email, nome: d.customer?.name ?? null, telefone: d.customer?.phone ?? null, plano, periodo, status, pedido: d.id ?? null, evento, tenant_id: null, criado_em: a.agora(), atualizado_em: a.agora() }).execute();
      });
      await aplicar(email);
      aplicados++;
    }
    return c.json({ ok: true, aplicados });
  });

  return { aplicar };
}
