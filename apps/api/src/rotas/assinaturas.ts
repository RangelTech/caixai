import { enviarEmSegundoPlano } from "../servicos/email.js";
/**
 * Assinatura do Caixaí pela Cakto (spec 67 §23.3). Não há teste grátis sem cartão: o teste de 7 dias é a oferta mensal
 * da Cakto com trial (cartão cadastrado, cobra no 8º dia). A compra ativa o plano na empresa cujo dono tem o mesmo e-mail;
 * se a empresa ainda não existe, o plano fica guardado e vale quando ela for criada com esse e-mail.
 *   subscription_created / compra sem valor -> teste (tudo menos IA e nota)
 *   purchase_approved com valor / subscription_renewed -> ativa (período + folga)
 *   subscription_renewal_refused -> recusada (vale até o fim do período + folga; a Cakto tenta de novo)
 *   refund / chargeback / subscription_canceled -> cancelada (trava)
 */
import { uuidv7 } from "@caixai/core";
import type { Contexto } from "../contexto.js";
import { DIA, DIAS_TESTE, FOLGA_DIAS, type ControleAssinatura } from "../servicos/assinatura.js";
export { CHECKOUT } from "../servicos/assinatura.js";

/** Produto da Cakto (UUID) -> plano. */
export const PRODUTOS_CAKTO: Record<string, string> = {
  "80a4af66-d213-41e9-89c8-abe58fa59fb1": "essencial",
  "c536ddb0-bd44-4acf-8d56-75303dc1a2c2": "pro", // era "Negócio" (spec 72 §2.4)
  "09ce8866-dbc9-4b48-a345-9e4f2a5752ff": "avancado",
  "d834a0e7-6fe9-4956-97c6-1202739a07e7": "empresa",
};

const PAGO = new Set(["purchase_approved", "subscription_renewed", "subscription_reactivated", "subscription_resumed"]);
const TESTE = new Set(["subscription_created"]);
const RECUSA = new Set(["subscription_renewal_refused"]);
const DESLIGA = new Set(["refund", "chargeback", "subscription_canceled", "subscription_cancelled"]);

interface DadosCakto {
  id?: string;
  status?: string;
  amount?: number | string | null;
  paidAt?: string | null;
  offer?: { id?: string; name?: string };
  product?: { id?: string; name?: string };
  customer?: { email?: string; name?: string; phone?: string; docNumber?: string };
  /** Assinatura da Cakto: quantas cobranças já passaram e quando é a próxima (no teste, a primeira). */
  subscription?: { status?: string; trial_days?: number; paid_payments_quantity?: number; next_payment_date?: string | null } | null;
}



export function registrarAssinaturas({ a, rota, correio }: Contexto, segredo: string | null, controle: ControleAssinatura, linkConvite: (email: string, nome: string | null) => string | null = () => null) {
  /** Põe o plano em todas as empresas em que o e-mail é dono. */
  async function aplicar(email: string) {
    const ass = await a.semTenant((tx) => tx.selectFrom("assinatura").selectAll().where("email", "=", email).orderBy("atualizado_em", "desc").orderBy("id", "desc").executeTakeFirst());
    const indices = await a.semTenant((tx) => tx.selectFrom("login_indice").select(["tenant_id", "usuario_id"]).where("email", "=", email).execute());
    for (const ix of indices) {
      const dono = await a.emTenant(ix.tenant_id, (tx) => tx.selectFrom("usuario").select("dono").where("id", "=", ix.usuario_id).executeTakeFirst());
      if (dono?.dono !== 1) continue;
      const vale = ass && ass.status !== "cancelada" && (ass.valido_ate ?? 0) > a.agora();
      await a.semTenant((tx) => tx.updateTable("tenant").set({ plano: vale ? ass.plano : null, atualizado_em: a.agora() }).where("id", "=", ix.tenant_id).execute());
      if (ass && !ass.tenant_id) await a.semTenant((tx) => tx.updateTable("assinatura").set({ tenant_id: ix.tenant_id }).where("id", "=", ass.id).execute());
      controle.esquecer(ix.tenant_id);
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
      if (!plano || !email || !(PAGO.has(evento) || TESTE.has(evento) || RECUSA.has(evento) || DESLIGA.has(evento))) continue;
      const periodo = /anual/i.test(d.offer?.name ?? "") ? "anual" : "mensal";
      const agora = a.agora();
      // a assinatura da Cakto diz se já houve cobrança; sem ela, compra "aprovada" sem valor = começo do teste
      const sub = d.subscription ?? null;
      const proxima = sub?.next_payment_date ? Date.parse(sub.next_payment_date) : NaN;
      const valor = Number(d.amount ?? 0);
      const pagou = sub && typeof sub.paid_payments_quantity === "number" ? sub.paid_payments_quantity > 0 && !RECUSA.has(evento) : PAGO.has(evento) && (evento !== "purchase_approved" || valor > 0);
      const ja = await a.semTenant((tx) => tx.selectFrom("assinatura").selectAll().where("email", "=", email).where("plano", "=", plano).executeTakeFirst());
      const documento = (d.customer?.docNumber ?? "").replace(/\D/g, "") || null;
      let status: string;
      let validoAte: number;
      if (DESLIGA.has(evento)) [status, validoAte] = ["cancelada", agora];
      else if (RECUSA.has(evento)) [status, validoAte] = ["recusada", ja?.valido_ate ?? agora];
      else if (pagou) [status, validoAte] = ["ativa", (Number.isFinite(proxima) && proxima > agora ? proxima : agora + (periodo === "anual" ? 366 : 31) * DIA) + FOLGA_DIAS * DIA];
      else {
        // teste só uma vez por e-mail e por CPF/CNPJ: quem já teve assinatura renova pela oferta sem teste
        if (ja && ja.status !== "teste") continue;
        if (!ja) {
          const outroEmail = await a.semTenant((tx) => tx.selectFrom("assinatura").select("id").where("email", "=", email).executeTakeFirst());
          const mesmoDoc = documento ? await a.semTenant((tx) => tx.selectFrom("assinatura").select("id").where("documento", "=", documento).executeTakeFirst()) : undefined;
          if (outroEmail || mesmoDoc) continue;
        }
        const fim = Number.isFinite(proxima) && proxima > agora ? proxima : agora + DIAS_TESTE * DIA;
        // trava no dia da cobrança se ela não passar (12 h para o aviso da Cakto chegar)
        [status, validoAte] = ["teste", ja?.valido_ate ?? fim + 12 * 3_600_000];
      }
      await a.semTenant(async (tx) => {
        if (ja) await tx.updateTable("assinatura").set({ status, periodo, valido_ate: validoAte, pedido: d.id ?? ja.pedido, evento, documento: documento ?? ja.documento, atualizado_em: agora }).where("id", "=", ja.id).execute();
        else await tx.insertInto("assinatura").values({ id: uuidv7(), email, nome: d.customer?.name ?? null, telefone: d.customer?.phone ?? null, plano, periodo, status, pedido: d.id ?? null, evento, tenant_id: null, valido_ate: validoAte, documento, criado_em: agora, atualizado_em: agora }).execute();
      });
      await aplicar(email);
      // primeira compra e ainda sem conta: manda o link pessoal de criar o acesso (primeiro paga, depois cadastra)
      if (!ja && !DESLIGA.has(evento) && !RECUSA.has(evento)) {
        const temConta = await a.semTenant((tx) => tx.selectFrom("login_indice").select("id").where("email", "=", email).executeTakeFirst());
        const link = temConta ? null : linkConvite(email, d.customer?.name ?? null);
        if (link)
          enviarEmSegundoPlano(correio, {
            para: email,
            loja: "Caixaí",
            assunto: "Bem-vindo ao Caixaí: crie o seu acesso",
            titulo: "Pagamento recebido. Agora é só criar o seu acesso.",
            linhas: [`Olá${d.customer?.name ? `, ${d.customer.name.split(" ")[0]}` : ""}!`, "Obrigado por assinar o Caixaí. Clique no botão para criar a sua senha, aceitar os termos e cadastrar a empresa.", "O link é pessoal e vale por 30 dias."],
            botao: { texto: "Criar meu acesso", url: link },
          });
      }
      aplicados++;
    }
    return c.json({ ok: true, aplicados });
  });

  return { aplicar };
}
