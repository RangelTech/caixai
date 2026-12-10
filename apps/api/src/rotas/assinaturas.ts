import { enviarEmSegundoPlano } from "../servicos/email.js";
import type { CobrancaSmartPos } from "../servicos/smartposCobranca.js";
/**
 * Assinatura do Caixaí pela Cakto (spec 67 §23.3). Não há teste grátis sem cartão: o teste de 7 dias é a oferta mensal
 * da Cakto com trial (cartão cadastrado, cobra no 8º dia). A compra ativa o plano na empresa cujo dono tem o mesmo e-mail;
 * se a empresa ainda não existe, o plano fica guardado e vale quando ela for criada com esse e-mail.
 *   subscription_created / compra sem valor -> teste (tudo menos IA e nota)
 *   purchase_approved com valor / subscription_renewed -> ativa (período + folga)
 *   subscription_renewal_refused -> recusada (vale até o fim do período + folga; a Cakto tenta de novo)
 *   refund / chargeback / subscription_canceled -> cancelada (trava)
 */
import { PACOTES, pacoteDoProduto, planoAdicionalDoProduto, planoExclusivoDoProduto, uuidv7, VALIDADE_PACOTE_DIAS } from "@caixai/core";
import type { DadosCompraExclusivo } from "./exclusivo.js";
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
  subscription?: { id?: string; status?: string; trial_days?: number; paid_payments_quantity?: number; next_payment_date?: string | null } | null;
}



export function registrarAssinaturas({ a, rota, correio }: Contexto, segredo: string | null, controle: ControleAssinatura, linkConvite: (email: string, nome: string | null) => string | null = () => null, exclusivo: ((d: DadosCompraExclusivo) => Promise<unknown>) | null = null, smartpos: CobrancaSmartPos | null = null) {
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
      // loja adicional comprada antes de a empresa existir: passa a valer para ela
      await a.semTenant((tx) => tx.updateTable("loja_adicional").set({ tenant_id: ix.tenant_id }).where("email", "=", email).where("tenant_id", "is", null).execute());
      controle.esquecer(ix.tenant_id);
    }
    await creditarPendentes(email);
  }

  /** Empresa onde o e-mail é dono (a primeira com plano; senão a primeira). */
  async function empresaDoDono(email: string): Promise<string | null> {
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
  }

  /** Pacote pago: guarda o pedido (idempotente) e credita se a conta já existe. */
  async function registrarPacote(pedido: string, email: string, pacoteId: string) {
    const ja = await a.semTenant((tx) => tx.selectFrom("pacote_compra").select("id").where("pedido", "=", pedido).executeTakeFirst());
    if (!ja) await a.semTenant((tx) => tx.insertInto("pacote_compra").values({ id: uuidv7(), pedido, email, pacote: pacoteId, status: "pendente", tenant_id: null, pacote_extra_id: null, momento: a.agora() }).execute());
    await creditarPendentes(email);
  }

  async function creditarPendentes(email: string) {
    const pend = await a.semTenant((tx) => tx.selectFrom("pacote_compra").selectAll().where("email", "=", email).where("status", "=", "pendente").execute());
    if (!pend.length) return;
    const tenant = await empresaDoDono(email);
    if (!tenant) return;
    for (const p of pend) {
      const pac = PACOTES.find((x) => x.id === p.pacote);
      if (!pac) continue;
      const id = uuidv7();
      const agora = a.agora();
      await a.emTenant(tenant, (tx) => tx.insertInto("pacote_extra").values({ id, tenant_id: tenant, recurso: pac.recurso, quantidade: pac.quantidade, saldo: pac.quantidade, comprado_em: agora, validade: agora + VALIDADE_PACOTE_DIAS * DIA, fonte: "cakto", ref: p.pedido }).execute());
      await a.semTenant((tx) => tx.updateTable("pacote_compra").set({ status: "creditado", tenant_id: tenant, pacote_extra_id: id }).where("id", "=", p.id).execute());
    }
  }

  /** Reembolso/chargeback do pacote: zera o que sobrou (o que já foi usado não volta). */
  async function estornarPacote(pedido: string) {
    const p = await a.semTenant((tx) => tx.selectFrom("pacote_compra").selectAll().where("pedido", "=", pedido).executeTakeFirst());
    if (!p || p.status === "estornado") return;
    if (p.tenant_id && p.pacote_extra_id) await a.emTenant(p.tenant_id, (tx) => tx.updateTable("pacote_extra").set({ saldo: 0 }).where("id", "=", p.pacote_extra_id!).execute());
    await a.semTenant((tx) => tx.updateTable("pacote_compra").set({ status: "estornado" }).where("id", "=", p.id).execute());
  }

  rota("POST", "/v1/webhooks/cakto", { publica: true }, async (c) => {
    const corpo = (await c.req.json().catch(() => ({}))) as { secret?: string; event?: string; data?: DadosCakto | DadosCakto[] };
    if (!segredo || corpo.secret !== segredo) return c.json({ ok: false }, 401);
    const evento = corpo.event ?? "";
    const lista = Array.isArray(corpo.data) ? corpo.data : corpo.data ? [corpo.data] : [];
    let aplicados = 0;
    for (const d of lista) {
      const pacote = pacoteDoProduto(d.product?.id);
      if (pacote) {
        const email = (d.customer?.email ?? "").trim().toLowerCase();
        if (!email || !d.id) continue;
        if (evento === "purchase_approved") await registrarPacote(d.id, email, pacote.id);
        else if (DESLIGA.has(evento)) await estornarPacote(d.id);
        else continue;
        aplicados++;
        continue;
      }
      // maquininha Smart POS (spec 81 itens 18 a 23): uma assinatura de R$ 45/mês por maquininha
      if (smartpos?.produto && d.product?.id === smartpos.produto) {
        const ok = await smartpos.aoWebhook({ pago: PAGO.has(evento) && (evento !== "purchase_approved" || Number(d.amount ?? 0) > 0), recusa: RECUSA.has(evento), desliga: DESLIGA.has(evento) }, d);
        if (ok) aplicados++;
        continue;
      }
      // loja adicional (80% do plano): cada assinatura paga soma 1 loja e os caixas dela ao limite da empresa do dono
      const planoAd = planoAdicionalDoProduto(d.product?.id);
      if (planoAd) {
        const email = (d.customer?.email ?? "").trim().toLowerCase();
        if (!email || !d.id) continue;
        const pago = PAGO.has(evento) && (evento !== "purchase_approved" || Number(d.amount ?? 0) > 0);
        if (!pago && !RECUSA.has(evento) && !DESLIGA.has(evento)) continue;
        const agoraAd = a.agora();
        const prox = d.subscription?.next_payment_date ? Date.parse(d.subscription.next_payment_date) : NaN;
        const ate = DESLIGA.has(evento) ? agoraAd : (Number.isFinite(prox) && prox > agoraAd ? prox : agoraAd + 31 * DIA) + FOLGA_DIAS * DIA;
        const ja = await a.semTenant((tx) => tx.selectFrom("loja_adicional").selectAll().where("pedido", "=", d.id!).executeTakeFirst());
        const tenant = ja?.tenant_id ?? (await empresaDoDono(email));
        const status = DESLIGA.has(evento) ? "cancelada" : RECUSA.has(evento) ? "recusada" : "ativa";
        await a.semTenant(async (tx) => {
          if (ja) await tx.updateTable("loja_adicional").set({ status, valido_ate: RECUSA.has(evento) ? ja.valido_ate : ate, tenant_id: tenant, cakto_assinatura: d.subscription?.id ?? ja.cakto_assinatura, atualizado_em: agoraAd }).where("id", "=", ja.id).execute();
          else if (pago) await tx.insertInto("loja_adicional").values({ id: uuidv7(), pedido: d.id!, email, plano: planoAd, status, tenant_id: tenant, valido_ate: ate, criado_em: agoraAd, atualizado_em: agoraAd, cakto_assinatura: d.subscription?.id ?? null }).execute();
        });
        aplicados++;
        continue;
      }
      // plano + servidor exclusivo (spec 74): sem teste grátis; o pagamento cria a máquina do cliente
      const planoEx = planoExclusivoDoProduto(d.product?.id);
      if (planoEx) {
        const email = (d.customer?.email ?? "").trim().toLowerCase();
        if (!email || !exclusivo) continue;
        const tipo = PAGO.has(evento) && (evento !== "purchase_approved" || Number(d.amount ?? 0) > 0) ? "pago" : RECUSA.has(evento) ? "recusado" : DESLIGA.has(evento) ? "cancelado" : null;
        if (!tipo) continue;
        const prox = d.subscription?.next_payment_date ? Date.parse(d.subscription.next_payment_date) : NaN;
        await exclusivo({ evento: tipo, email, nome: d.customer?.name ?? null, telefone: d.customer?.phone ?? null, plano: planoEx, pedido: d.id ?? null, proximaCobranca: Number.isFinite(prox) ? prox : null });
        aplicados++;
        continue;
      }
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
      let ja = await a.semTenant((tx) => tx.selectFrom("assinatura").selectAll().where("email", "=", email).where("plano", "=", plano).executeTakeFirst());
      // teste sem cartão em andamento (spec 89 §2.1): pôr o cartão em qualquer plano continua o mesmo teste (não é um 2º teste)
      let virouCartao = false;
      if (!ja) {
        const semCartao = await a.semTenant((tx) => tx.selectFrom("assinatura").selectAll().where("email", "=", email).where("origem", "=", "teste_gratis").where("status", "=", "teste").where("cakto_assinatura", "is", null).executeTakeFirst());
        if (semCartao) {
          ja = semCartao;
          virouCartao = true;
        }
      } else if (ja.origem === "teste_gratis" && ja.status === "teste" && !ja.cakto_assinatura) virouCartao = true;
      const documento = (d.customer?.docNumber ?? "").replace(/\D/g, "") || null;
      let status: string;
      let validoAte: number;
      // cancelou durante o teste com cartão: nada é cobrado e o teste vale até o fim dos 3 dias (spec 89 §2.1)
      const cancelouNoTeste = DESLIGA.has(evento) && !!ja && ja.status === "teste" && (ja.origem === "teste_cartao" || virouCartao);
      if (cancelouNoTeste) [status, validoAte] = ["teste", Math.min(ja!.valido_ate ?? agora, ja!.criado_em + DIAS_TESTE * DIA)];
      else if (DESLIGA.has(evento)) [status, validoAte] = ["cancelada", agora];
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
        // trava no dia da cobrança se ela não passar (12 h para o aviso da Cakto chegar); quem pôs o cartão no meio do
        // teste segue até a cobrança da Cakto
        [status, validoAte] = ["teste", virouCartao ? Math.max(ja!.valido_ate ?? 0, fim + 12 * 3_600_000) : (ja?.valido_ate ?? fim + 12 * 3_600_000)];
      }
      await a.semTenant(async (tx) => {
        if (ja) await tx.updateTable("assinatura").set({ status, periodo, plano, valido_ate: validoAte, pedido: d.id ?? ja.pedido, evento, documento: documento ?? ja.documento, cakto_assinatura: d.subscription?.id ?? ja.cakto_assinatura, ...(cancelouNoTeste ? { origem: "teste_cancelado" } : virouCartao ? { origem: "teste_cartao" } : {}), atualizado_em: agora }).where("id", "=", ja.id).execute();
        else await tx.insertInto("assinatura").values({ id: uuidv7(), email, nome: d.customer?.name ?? null, telefone: d.customer?.phone ?? null, plano, periodo, status, pedido: d.id ?? null, evento, tenant_id: null, valido_ate: validoAte, documento, criado_em: agora, atualizado_em: agora , cakto_assinatura: d.subscription?.id ?? null }).execute();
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
