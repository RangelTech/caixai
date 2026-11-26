/**
 * Contas a receber (crediário): saldo, atraso, multa e juros (spec 67 §3).
 * O saldo de um título é sempre valor − soma das baixas: duas baixas feitas offline em caixas
 * diferentes se somam, nunca se sobrescrevem.
 */
import { dividirArredondando, type Centavos } from "./dinheiro.js";

export interface RegraEncargos {
  /** Multa única por atraso, em pontos-base (2% = 200). */
  multaPb: number;
  /** Juros por mês de atraso, em pontos-base (1% = 100), proporcional aos dias. */
  jurosMesPb: number;
  /** Dias de tolerância antes de cobrar (0 = cobra no dia seguinte ao vencimento). */
  carenciaDias: number;
}

/** Padrão do mercado e dentro do limite do Código de Defesa do Consumidor (multa até 2%). */
export const ENCARGOS_PADRAO: RegraEncargos = { multaPb: 200, jurosMesPb: 100, carenciaDias: 0 };

const DIA = 86_400_000;

/** Dias de atraso entre o vencimento (AAAA-MM-DD) e hoje (AAAA-MM-DD). */
export function diasAtraso(vencimento: string, hoje: string): number {
  const v = Date.parse(`${vencimento}T00:00:00Z`);
  const h = Date.parse(`${hoje}T00:00:00Z`);
  return Math.max(0, Math.round((h - v) / DIA));
}

export function encargos(saldo: Centavos, vencimento: string, hoje: string, regra: RegraEncargos = ENCARGOS_PADRAO): { atraso: number; multa: Centavos; juros: Centavos } {
  const atraso = diasAtraso(vencimento, hoje);
  if (saldo <= 0 || atraso <= regra.carenciaDias) return { atraso, multa: 0, juros: 0 };
  const multa = dividirArredondando(saldo * regra.multaPb, 10_000);
  // juros simples, pró-rata por dia (mês comercial de 30 dias)
  const juros = dividirArredondando(saldo * regra.jurosMesPb * atraso, 10_000 * 30);
  return { atraso, multa, juros };
}

export type SituacaoTitulo = "aberto" | "vencido" | "pago" | "cancelado";

export function situacao(t: { status: string; valor: Centavos; pago: Centavos; vencimento: string }, hoje: string): SituacaoTitulo {
  if (t.status === "cancelado") return "cancelado";
  if (t.pago >= t.valor) return "pago";
  return t.vencimento < hoje ? "vencido" : "aberto";
}

/** Data de hoje (AAAA-MM-DD) no fuso da loja. */
export function hojeEm(fuso = "America/Sao_Paulo", agora = Date.now()): string {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: fuso, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(agora));
  const v = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  return `${v("year")}-${v("month")}-${v("day")}`;
}
