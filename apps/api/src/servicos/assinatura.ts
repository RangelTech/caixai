/**
 * Cobrança do Caixaí (regra do Lucas, 28/11): NÃO existe teste grátis sem cartão.
 *  - sem assinatura: o sistema fica travado (só entra para assinar);
 *  - SEM teste grátis (regra do Lucas, 30/11/2026): compra, paga e usa. O status "teste" só existe para compras antigas
 *    feitas pela oferta com trial (tudo liberado MENOS IA e nota fiscal até a primeira cobrança);
 *  - depois da primeira cobrança aprovada: tudo;
 *  - cancelada, reembolsada ou vencida sem pagamento: trava de novo.
 * Na nuvem a regra vale em toda rota; o caixa instalado consulta a nuvem (/v1/licenca) e trava junto.
 * A nota em contingência já emitida continua podendo ser transmitida (obrigação legal).
 */
import type { Armazem } from "@caixai/db";
import { COTA_TESTE, DIAS_TESTE_GRATIS, PLANOS } from "@caixai/core";
import { uuidv7 } from "@caixai/core";
import { ErroApi } from "../erros.js";

/** Links de checkout da Cakto (oferta mensal, sem teste). Primeira compra e renovação usam a mesma oferta. */
const MENSAL = { essencial: "https://pay.cakto.com.br/copquj9", pro: "https://pay.cakto.com.br/32xg2tb", avancado: "https://pay.cakto.com.br/cntjwbv", empresa: "https://pay.cakto.com.br/3d95npf" } as const;
export const CHECKOUT = { primeira: MENSAL, renovar: MENSAL } as const;

export const DIAS_TESTE = DIAS_TESTE_GRATIS;
export const DIA = 86_400_000;
/** Folga depois do vencimento (cartão recusado, renovação atrasada) antes de travar. */
export const FOLGA_DIAS = 5;

export type Situacao = "ativa" | "teste" | "sem_assinatura" | "vencida" | "pagamento_pendente";

export interface SituacaoAssinatura {
  situacao: Situacao;
  plano: string | null;
  /** Até quando vale (teste ou período pago), em ms; 0 quando não há. */
  ate: number;
  dias_restantes: number;
  /** Pode usar o sistema (cadastros, caixa, pedidos...). */
  liberado: boolean;
  /** IA e nota fiscal (o que custa): só com a assinatura paga. */
  completo: boolean;
  /** Último estado vindo da Cakto (teste, ativa, recusada, cancelada), para explicar o bloqueio. */
  status?: string | null;
  /** "teste_gratis": teste sem cartão criado aqui (spec 89); nulo: veio da Cakto. */
  origem?: string | null;
}

/** Motivo do bloqueio, em português de quem usa, e o checkout para voltar (com o plano que a empresa tinha em destaque). */
/** Faixa de aviso em todas as telas enquanto o pagamento não é identificado (ainda dentro da folga). */
export function avisoPagamento(s: SituacaoAssinatura) {
  if (s.situacao !== "pagamento_pendente") return null;
  const plano = (s.plano === "negocio" ? "pro" : (s.plano ?? "essencial")) as keyof typeof CHECKOUT.renovar;
  return { mensagem: "Pagamento não identificado. Por favor, tente novamente.", pagar: CHECKOUT.renovar[plano] ?? CHECKOUT.renovar.essencial, dias_para_travar: s.dias_restantes };
}

export function bloqueio(s: SituacaoAssinatura) {
  if (s.liberado) return null;
  const primeira = s.situacao === "sem_assinatura";
  const mensagem = primeira
    ? "Sua empresa ainda não tem assinatura. Escolha um plano para começar."
    : s.status === "teste"
      ? "Seu período de teste terminou e não conseguimos cobrar no cartão. Faça o pagamento de novo para voltar a usar."
      : s.status === "cancelada"
        ? "Sua assinatura foi cancelada. Assine de novo para voltar a usar o Caixaí."
        : "Não conseguimos debitar o pagamento da assinatura. Faça o pagamento de novo com um cartão válido.";
  return { mensagem, plano: s.plano, checkout: primeira ? CHECKOUT.primeira : CHECKOUT.renovar, primeira };
}

export interface ControleAssinatura {
  /** false nos testes e no caixa instalado: nada é cobrado aqui. */
  ligado: boolean;
  situacao(tenantId: string): Promise<SituacaoAssinatura>;
  exigir(tenantId: string, recurso: "ia" | "nota"): Promise<void>;
  esquecer(tenantId?: string): void;
}

const LIVRE: SituacaoAssinatura = { situacao: "ativa", plano: null, ate: 0, dias_restantes: 0, liberado: true, completo: true };

export function criarControleAssinatura(a: Armazem, ligado: boolean): ControleAssinatura {
  const cache = new Map<string, { em: number; s: SituacaoAssinatura }>();

  async function calcular(tenantId: string): Promise<SituacaoAssinatura> {
    const agora = a.agora();
    const t = await a.semTenant((tx) => tx.selectFrom("tenant").select(["plano"]).where("id", "=", tenantId).executeTakeFirst());
    const ass = await a.semTenant((tx) => tx.selectFrom("assinatura").select(["status", "plano", "valido_ate", "origem"]).where("tenant_id", "=", tenantId).orderBy("atualizado_em", "desc").orderBy("id", "desc").executeTakeFirst());
    if (!ass) return { situacao: "sem_assinatura", plano: t?.plano ?? null, ate: 0, dias_restantes: 0, liberado: false, completo: false };
    const ate = ass.valido_ate ?? 0;
    const dias = Math.max(Math.ceil((ate - agora) / DIA), 0);
    const status = ass.status;
    if (ate <= agora || ass.status === "cancelada") return { situacao: "vencida", plano: ass.plano, ate, dias_restantes: 0, liberado: false, completo: false, status };
    if (ass.status === "teste") return { situacao: "teste", plano: ass.plano, ate, dias_restantes: dias, liberado: true, completo: false, status, origem: ass.origem ?? null };
    // cobrança recusada, ou a renovação não chegou e já está na folga: continua funcionando, com a faixa de aviso (spec 67 §27.3)
    if (ass.status === "recusada" || ate - FOLGA_DIAS * DIA < agora)
      return { situacao: "pagamento_pendente", plano: ass.plano, ate, dias_restantes: dias, liberado: true, completo: true, status };
    return { situacao: "ativa", plano: ass.plano, ate, dias_restantes: dias, liberado: true, completo: true, status };
  }

  /** Conta um pedido ao Sócio no dia (horário de Brasília); passou da cota, recusa até amanhã. */
  async function consumirCotaSocio(tenantId: string) {
    const dia = new Date(a.agora() - 3 * 3_600_000).toISOString().slice(0, 10);
    await a.semTenant(async (tx) => {
      const r = await tx.selectFrom("uso_diario").select(["id", "quantidade"]).where("tenant_id", "=", tenantId).where("dia", "=", dia).where("recurso", "=", "socio").executeTakeFirst();
      if ((r?.quantidade ?? 0) >= COTA_TESTE.socioPedidosDia) throw new ErroApi(429, "cota_socio", "Seu Sócio descansa até amanhã. Com o plano, ele trabalha sem limite.");
      if (r) await tx.updateTable("uso_diario").set({ quantidade: r.quantidade + 1 }).where("id", "=", r.id).execute();
      else await tx.insertInto("uso_diario").values({ id: uuidv7(), tenant_id: tenantId, dia, recurso: "socio", quantidade: 1 }).execute();
    });
  }

  return {
    ligado,
    async situacao(tenantId) {
      if (!ligado) return LIVRE;
      const c = cache.get(tenantId);
      if (c && a.agora() - c.em < 30_000 && c.em <= a.agora()) return c.s;
      const s = await calcular(tenantId);
      cache.set(tenantId, { em: a.agora(), s });
      return s;
    },
    async exigir(tenantId, recurso) {
      if (!ligado) return;
      const s = await this.situacao(tenantId);
      if (s.completo) return;
      // teste grátis sem cartão (spec 89): o Sócio funciona com cota diária; nota fiscal só com a assinatura
      if (s.situacao === "teste" && (s.origem === "teste_gratis" || s.origem === "teste_cartao" || s.origem === "teste_cancelado") && recurso === "ia") {
        await consumirCotaSocio(tenantId);
        return;
      }
      const o = recurso === "ia" ? "O Sócio" : "A emissão de nota fiscal";
      if (s.situacao === "teste") throw new ErroApi(403, "assinatura_em_teste", `${o} libera quando a assinatura começar. O resto do sistema já está liberado no teste.`);
      throw new ErroApi(403, "assinatura_necessaria", "Assinatura vencida ou não encontrada. Assine ou renove o Caixaí para continuar.");
    },
    esquecer(tenantId) {
      if (tenantId) cache.delete(tenantId);
      else cache.clear();
    },
  };
}

/**
 * Teste com cartão (spec 89 §2.1): 24 h antes da cobrança automática, um e-mail avisa o valor, a data e onde cancelar
 * (transparência do CDC; derruba chargeback). Uma vez por assinatura. A cobrança da Cakto cai 12 h antes do valido_ate.
 */
export async function avisarCobrancaTeste(a: Armazem, correio: import("./email.js").Correio | null, urlPublica: string): Promise<number> {
  if (!correio) return 0;
  const agora = a.agora();
  const lista = await a.semTenant((tx) =>
    tx.selectFrom("assinatura").select(["id", "email", "nome", "plano", "valido_ate"]).where("status", "=", "teste").where("origem", "=", "teste_cartao").where("aviso_cobranca_em", "is", null).where("valido_ate", "<=", agora + 36 * 3_600_000).where("valido_ate", ">", agora).execute(),
  );
  let n = 0;
  for (const x of lista) {
    const p = PLANOS.find((y) => y.id === x.plano);
    const cobra = new Date((x.valido_ate ?? agora) - 12 * 3_600_000).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
    const valor = p ? (p.mensal / 100).toFixed(2).replace(".", ",") : "";
    await correio.enviar({
      para: x.email,
      loja: "Caixaí",
      assunto: `Seu teste do Caixaí termina amanhã: o cartão é cobrado em ${cobra}`,
      titulo: "Amanhã o seu teste vira assinatura",
      linhas: [
        `Olá${x.nome ? `, ${x.nome.split(" ")[0]}` : ""}!`,
        `Em ${cobra} o cartão cadastrado será cobrado em R$ ${valor} por mês (plano ${p?.nome ?? x.plano}), e o Caixaí segue funcionando sem parar.`,
        "Se não quiser continuar, cancele hoje em Empresa > Assinatura. Cancelando antes da cobrança, nada é cobrado.",
      ],
      botao: { texto: "Ver minha assinatura", url: `${urlPublica}/#/empresa/plano` },
    });
    await a.semTenant((tx) => tx.updateTable("assinatura").set({ aviso_cobranca_em: agora }).where("id", "=", x.id).execute());
    n++;
  }
  return n;
}
