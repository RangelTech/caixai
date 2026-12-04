/**
 * Cobrança da maquininha Smart POS (spec 81 itens 18 a 23, decisão do Lucas 03/12): R$ 45 por mês por maquininha,
 * uma assinatura na Cakto para cada uma (mesmo molde da loja adicional). O dono paga antes de parear a próxima
 * maquininha; tirar a maquininha cancela uma assinatura na Cakto. Point do Mercado Pago continua grátis.
 * Desligada (nada cobra, nada bloqueia) enquanto o produto da Cakto não estiver configurado no servidor.
 */
import { uuidv7 } from "@caixai/core";
import type { Armazem } from "@caixai/db";

export const PRECO_SMARTPOS = 4500;
const DIA = 86_400_000;
const FOLGA_DIAS = 5;

export interface OpcoesSmartPosCakto {
  /** id (UUID) do produto "Maquininha Smart POS" na Cakto */
  produto: string;
  /** id curto da oferta de R$ 45/mês (link https://pay.cakto.com.br/<oferta>) */
  oferta: string;
  /** cancela a assinatura na Cakto (POST /public_api/subscriptions/{id}/cancel/) */
  cancelar?: (assinatura: string) => Promise<void>;
}

export interface DadosCompraSmartPos {
  id?: string;
  amount?: number | string | null;
  customer?: { email?: string };
  subscription?: { id?: string; next_payment_date?: string | null } | null;
}

export function criarCobrancaSmartPos(a: Armazem, o: OpcoesSmartPosCakto | null, empresaDoDono: (email: string) => Promise<string | null>) {
  const ativas = async (tenantId: string) =>
    a.semTenant((tx) => tx.selectFrom("smartpos_assinatura").selectAll().where("tenant_id", "=", tenantId).where("status", "in", ["ativa", "recusada"]).where("valido_ate", ">", a.agora()).orderBy("criado_em").execute());
  return {
    ligada: !!o,
    produto: o?.produto ?? null,
    /** Quantas maquininhas estão pagas e o link para pagar mais uma. */
    async situacao(tenantId: string, emailDono: string | null) {
      if (!o) return { ligada: false, pagas: 0, preco: PRECO_SMARTPOS, link: null as string | null };
      const n = (await ativas(tenantId)).length;
      return { ligada: true, pagas: n, preco: PRECO_SMARTPOS, link: `https://pay.cakto.com.br/${o.oferta}${emailDono ? `?email=${encodeURIComponent(emailDono)}` : ""}` };
    },
    /** Pode parear mais uma? (em uso < pagas) */
    async podeParear(tenantId: string, emUso: number) {
      if (!o) return true;
      return emUso < (await ativas(tenantId)).length;
    },
    /** Webhook da Cakto: compra aprovada/renovada liga, recusa mantém até o fim do período + folga, cancelamento desliga. */
    async aoWebhook(evento: { pago: boolean; recusa: boolean; desliga: boolean }, d: DadosCompraSmartPos) {
      const email = (d.customer?.email ?? "").trim().toLowerCase();
      if (!email || !d.id) return false;
      if (!evento.pago && !evento.recusa && !evento.desliga) return false;
      const agora = a.agora();
      const prox = d.subscription?.next_payment_date ? Date.parse(d.subscription.next_payment_date) : NaN;
      const ate = evento.desliga ? agora : (Number.isFinite(prox) && prox > agora ? prox : agora + 31 * DIA) + FOLGA_DIAS * DIA;
      const ja = await a.semTenant((tx) => tx.selectFrom("smartpos_assinatura").selectAll().where("pedido", "=", d.id!).executeTakeFirst());
      const tenant = ja?.tenant_id ?? (await empresaDoDono(email));
      const status = evento.desliga ? "cancelada" : evento.recusa ? "recusada" : "ativa";
      await a.semTenant(async (tx) => {
        if (ja) await tx.updateTable("smartpos_assinatura").set({ status, valido_ate: evento.recusa ? ja.valido_ate : ate, tenant_id: tenant, assinatura: d.subscription?.id ?? ja.assinatura, atualizado_em: agora }).where("id", "=", ja.id).execute();
        else if (evento.pago) await tx.insertInto("smartpos_assinatura").values({ id: uuidv7(), pedido: d.id!, assinatura: d.subscription?.id ?? null, email, tenant_id: tenant, status, valido_ate: ate, criado_em: agora, atualizado_em: agora }).execute();
      });
      return true;
    },
    /** Tirou uma maquininha: se sobra assinatura paga sem maquininha, cancela a mais nova (vale até o fim do mês pago). */
    async aoRemover(tenantId: string, emUso: number) {
      if (!o) return null;
      const lista = await ativas(tenantId);
      if (lista.length <= emUso) return null;
      const alvo = lista.filter((x) => x.status === "ativa").at(-1);
      if (!alvo) return null;
      if (alvo.assinatura && o.cancelar) await o.cancelar(alvo.assinatura).catch(() => undefined);
      // o cancelamento chega pelo webhook; marca já para não cobrar de novo
      await a.semTenant((tx) => tx.updateTable("smartpos_assinatura").set({ status: "cancelando", atualizado_em: a.agora() }).where("id", "=", alvo.id).execute());
      return alvo.id;
    },
    /** Assinaturas pagas de cada empresa (painel interno). */
    async pagasPorEmpresa(): Promise<Map<string, number>> {
      const r = await a.semTenant((tx) => tx.selectFrom("smartpos_assinatura").select(["tenant_id"]).where("status", "in", ["ativa", "recusada"]).where("valido_ate", ">", a.agora()).execute());
      const m = new Map<string, number>();
      for (const x of r) if (x.tenant_id) m.set(x.tenant_id, (m.get(x.tenant_id) ?? 0) + 1);
      return m;
    },
  };
}

export type CobrancaSmartPos = ReturnType<typeof criarCobrancaSmartPos>;

/** Empresa do dono pelo e-mail (o mesmo critério do webhook da assinatura): prefere a que tem plano. */
export function empresaDoDonoPorEmail(a: Armazem) {
  return async (email: string): Promise<string | null> => {
    const indices = await a.semTenant((tx) => tx.selectFrom("login_indice").select(["tenant_id", "usuario_id"]).where("email", "=", email).execute());
    let sem: string | null = null;
    for (const ix of indices) {
      const dono = await a.emTenant(ix.tenant_id, (tx) => tx.selectFrom("usuario").select("dono").where("id", "=", ix.usuario_id).executeTakeFirst());
      if (dono?.dono !== 1) continue;
      const t = await a.semTenant((tx) => tx.selectFrom("tenant").select("plano").where("id", "=", ix.tenant_id).executeTakeFirst());
      if (t?.plano) return ix.tenant_id;
      sem ??= ix.tenant_id;
    }
    return sem;
  };
}
