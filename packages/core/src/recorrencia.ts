/**
 * Cobrança recorrente (spec 73 §9.6): academia, mensalidade de escola, plano de manutenção, assinatura. O sistema gera
 * o título de cada período com antecedência; a cobrança sai pelo caminho de sempre (boleto, link, crediário, régua).
 * Datas em AAAA-MM-DD; o dia de vencimento vai de 1 a 28 (todo mês tem).
 */

export const PERIODICIDADES = ["mensal", "bimestral", "trimestral", "semestral", "anual"] as const;
export type Periodicidade = (typeof PERIODICIDADES)[number];
const MESES: Record<Periodicidade, number> = { mensal: 1, bimestral: 2, trimestral: 3, semestral: 6, anual: 12 };

const ymd = (d: Date) => d.toISOString().slice(0, 10);

/** Primeiro vencimento a partir do início: o próprio mês se o dia ainda não passou, senão o mês seguinte. */
export function primeiroVencimento(inicio: string, dia: number): string {
  const [y, m, d] = inicio.split("-").map(Number) as [number, number, number];
  const mes = d <= dia ? m - 1 : m;
  return ymd(new Date(Date.UTC(y, mes, dia)));
}

/** O vencimento seguinte (mantém o dia; 1 a 28). */
export function proximoVencimento(atual: string, periodicidade: Periodicidade, dia: number): string {
  const [y, m] = atual.split("-").map(Number) as [number, number];
  return ymd(new Date(Date.UTC(y, m - 1 + MESES[periodicidade], dia)));
}

/**
 * Vencimentos a gerar agora: do `proximo` até `ate` (hoje + antecedência), sem passar do fim do contrato. Devolve também
 * o próximo vencimento que fica para depois.
 */
export function vencimentosAGerar(o: { proximo: string; ate: string; fim?: string | null; periodicidade: Periodicidade; dia: number; limite?: number }): { vencimentos: string[]; proximo: string } {
  const out: string[] = [];
  let v = o.proximo;
  const max = o.limite ?? 24;
  while (v <= o.ate && (!o.fim || v <= o.fim) && out.length < max) {
    out.push(v);
    v = proximoVencimento(v, o.periodicidade, o.dia);
  }
  return { vencimentos: out, proximo: v };
}

/** Situação de quem paga recorrente: em dia, atrasado (até N dias) ou bloqueado (passou da tolerância: catraca fecha). */
export function situacaoRecorrente(vencidoMaisAntigo: string | null, hoje: string, toleranciaDias = 5): { situacao: "em_dia" | "atrasado" | "bloqueado"; dias_atraso: number } {
  if (!vencidoMaisAntigo || vencidoMaisAntigo >= hoje) return { situacao: "em_dia", dias_atraso: 0 };
  const dias = Math.round((Date.parse(`${hoje}T12:00:00Z`) - Date.parse(`${vencidoMaisAntigo}T12:00:00Z`)) / 86_400_000);
  return { situacao: dias > toleranciaDias ? "bloqueado" : "atrasado", dias_atraso: dias };
}
