/**
 * Agenda (spec 67 §25): horários livres de um profissional e conferência de encaixe.
 * Horário de Brasília fixo (UTC-3), como o resto do sistema.
 */

const FUSO_MS = -3 * 3_600_000;
const MIN = 60_000;

/** Jornada por dia da semana (0 = domingo): intervalos "HH:MM"-"HH:MM". */
export type Jornada = Partial<Record<"0" | "1" | "2" | "3" | "4" | "5" | "6", [string, string][]>>;

export const JORNADA_COMERCIAL: Jornada = {
  "1": [["08:00", "12:00"], ["13:00", "18:00"]],
  "2": [["08:00", "12:00"], ["13:00", "18:00"]],
  "3": [["08:00", "12:00"], ["13:00", "18:00"]],
  "4": [["08:00", "12:00"], ["13:00", "18:00"]],
  "5": [["08:00", "12:00"], ["13:00", "18:00"]],
  "6": [["08:00", "12:00"]],
};

export const STATUS_AGENDAMENTO = ["marcado", "confirmado", "em_atendimento", "concluido", "faltou", "cancelado"] as const;
export type StatusAgendamento = (typeof STATUS_AGENDAMENTO)[number];
/** Status que ocupam o horário (cancelado e faltou liberam). */
export const OCUPA_HORARIO: readonly string[] = ["marcado", "confirmado", "em_atendimento", "concluido"];

const TRANSICOES: Record<StatusAgendamento, readonly StatusAgendamento[]> = {
  marcado: ["confirmado", "em_atendimento", "faltou", "cancelado"],
  confirmado: ["em_atendimento", "faltou", "cancelado", "marcado"],
  em_atendimento: ["concluido", "confirmado"],
  concluido: [],
  faltou: ["marcado"],
  cancelado: [],
};
export const transicaoAgendaValida = (de: string, para: string) => (TRANSICOES[de as StatusAgendamento] ?? []).includes(para as StatusAgendamento);

const hm = (t: string): number | null => {
  const m = /^(\d{2}):(\d{2})$/.exec(t);
  if (!m) return null;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  return h <= 24 && mi < 60 && h * 60 + mi <= 1440 ? h * 60 + mi : null;
};

/** Confere a jornada: horários válidos, início antes do fim, sem sobreposição no mesmo dia. Devolve o erro ou null. */
export function conferirJornada(j: Jornada): string | null {
  for (const [dia, faixas] of Object.entries(j)) {
    if (!/^[0-6]$/.test(dia)) return "Dia da semana inválido.";
    const mins = (faixas ?? []).map(([a, b]) => [hm(a), hm(b)] as const);
    if (mins.some(([a, b]) => a === null || b === null || a >= b)) return "Horário inválido: use HH:MM e o início antes do fim.";
    const ord = [...mins].sort((x, y) => x[0]! - y[0]!);
    for (let i = 1; i < ord.length; i++) if (ord[i]![0]! < ord[i - 1]![1]!) return "Dois horários do mesmo dia se cruzam.";
  }
  return null;
}

/** Meia-noite (Brasília) do dia "AAAA-MM-DD", em ms. */
export const inicioDoDiaBr = (dia: string) => Date.parse(`${dia}T00:00:00Z`) - FUSO_MS;
/** Dia da semana (0 = domingo) do dia "AAAA-MM-DD". */
export const diaDaSemana = (dia: string) => new Date(`${dia}T12:00:00Z`).getUTCDay();
/** "AAAA-MM-DD" (Brasília) de um instante. */
export const diaBrDe = (ms: number) => new Date(ms + FUSO_MS).toISOString().slice(0, 10);
/** "HH:MM" (Brasília) de um instante. */
export const horaBrDe = (ms: number) => new Date(ms + FUSO_MS).toISOString().slice(11, 16);

export const sobrepoe = (a: { inicio: number; fim: number }, b: { inicio: number; fim: number }) => a.inicio < b.fim && b.inicio < a.fim;

/** O horário cabe inteiro dentro de alguma faixa da jornada do dia? */
export function dentroDaJornada(j: Jornada, inicio: number, fim: number): boolean {
  const dia = diaBrDe(inicio);
  if (diaBrDe(fim - 1) !== dia) return false;
  const base = inicioDoDiaBr(dia);
  return (j[String(diaDaSemana(dia)) as keyof Jornada] ?? []).some(([a, b]) => inicio >= base + hm(a)! * MIN && fim <= base + hm(b)! * MIN);
}

/**
 * Horários livres de um dia: começos possíveis, de intervalo em intervalo, que cabem na jornada,
 * não batem com nenhum ocupado e respeitam a antecedência mínima.
 */
export function horariosLivres(o: {
  jornada: Jornada;
  dia: string;
  duracaoMin: number;
  intervaloMin: number;
  ocupados: readonly { inicio: number; fim: number }[];
  agora: number;
  antecedenciaMin: number;
}): number[] {
  const base = inicioDoDiaBr(o.dia);
  const faixas = o.jornada[String(diaDaSemana(o.dia)) as keyof Jornada] ?? [];
  const passo = Math.max(5, o.intervaloMin) * MIN;
  const dur = o.duracaoMin * MIN;
  const cedo = o.agora + o.antecedenciaMin * MIN;
  const out: number[] = [];
  for (const [a, b] of faixas) {
    const fimFaixa = base + hm(b)! * MIN;
    for (let t = base + hm(a)! * MIN; t + dur <= fimFaixa; t += passo) {
      if (t < cedo) continue;
      const slot = { inicio: t, fim: t + dur };
      if (!o.ocupados.some((x) => sobrepoe(slot, x))) out.push(t);
    }
  }
  return out;
}
