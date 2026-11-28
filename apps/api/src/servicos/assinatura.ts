/**
 * O que custa dinheiro para a Rangel Tech (IA e nota fiscal transmitida à SEFAZ/Sefin) só funciona com a empresa
 * registrada na nuvem e com assinatura em dia, ou dentro do teste grátis. O resto do sistema (inclusive offline) segue
 * funcionando. A nota em contingência que já foi emitida continua podendo ser transmitida (obrigação legal).
 */
import type { Armazem } from "@caixai/db";
import { ErroApi } from "../erros.js";

export const DIAS_TESTE = 7;
const DIA = 86_400_000;
/** Folga depois do vencimento (cartão recusado, renovação atrasada) antes de bloquear. */
const FOLGA_DIAS = 5;

export interface SituacaoAssinatura {
  situacao: "ativa" | "teste" | "vencida";
  plano: string;
  /** Até quando vale (teste ou assinatura), em ms. */
  ate: number;
  dias_restantes: number;
}

export async function situacaoAssinatura(a: Armazem, tenantId: string): Promise<SituacaoAssinatura> {
  const agora = a.agora();
  const t = await a.semTenant((tx) => tx.selectFrom("tenant").select(["plano", "criado_em"]).where("id", "=", tenantId).executeTakeFirst());
  const ass = await a.semTenant((tx) =>
    tx.selectFrom("assinatura").select(["periodo", "atualizado_em"]).where("tenant_id", "=", tenantId).where("status", "=", "ativa").orderBy("atualizado_em", "desc").executeTakeFirst(),
  );
  const plano = t?.plano ?? "teste";
  if (ass && plano !== "teste") {
    const ate = ass.atualizado_em + (ass.periodo === "anual" ? 366 : 31) * DIA + FOLGA_DIAS * DIA;
    if (ate > agora) return { situacao: "ativa", plano, ate, dias_restantes: Math.ceil((ate - agora) / DIA) };
    return { situacao: "vencida", plano, ate, dias_restantes: 0 };
  }
  const ate = (t?.criado_em ?? 0) + DIAS_TESTE * DIA;
  if (ate > agora) return { situacao: "teste", plano: "teste", ate, dias_restantes: Math.ceil((ate - agora) / DIA) };
  return { situacao: "vencida", plano, ate, dias_restantes: 0 };
}

/** Bloqueia IA e emissão quando o teste acabou ou a assinatura venceu. */
export async function exigirAssinatura(a: Armazem, tenantId: string, recurso: "ia" | "nota"): Promise<void> {
  const s = await situacaoAssinatura(a, tenantId);
  if (s.situacao !== "vencida") return;
  const o = recurso === "ia" ? "a inteligência artificial" : "a emissão de nota fiscal";
  throw new ErroApi(403, "assinatura_necessaria", `Seu ${s.plano === "teste" ? "teste grátis acabou" : "plano venceu"}. Para usar ${o}, assine ou renove o Caixaí. O resto do sistema continua funcionando.`);
}
