/**
 * Equipe (spec 75 §3): ponto e folha. Regras puras usadas pela API e pelas telas.
 * Valores de INSS e IRRF são ESTIMATIVA para conferência do contador (não substituem o eSocial); tabelas no topo.
 */

export const VINCULOS = ["clt", "pj", "diarista", "estagio", "autonomo"] as const;
export type Vinculo = (typeof VINCULOS)[number];
export const NOME_VINCULO: Record<Vinculo, string> = { clt: "CLT", pj: "PJ", diarista: "Diarista", estagio: "Estágio", autonomo: "Autônomo" };
export const BASES_PAGAMENTO = ["mensal", "semanal", "diaria", "hora"] as const;
export type BasePagamento = (typeof BASES_PAGAMENTO)[number];

export type TipoMarcacao = "entrada" | "saida_intervalo" | "volta_intervalo" | "saida";
export const NOME_MARCACAO: Record<TipoMarcacao, string> = { entrada: "Entrada", saida_intervalo: "Saída para o intervalo", volta_intervalo: "Volta do intervalo", saida: "Saída" };

/** Qual é a próxima marcação do dia pela ordem (com intervalo: 4 marcações; sem: 2). Depois da saída, recomeça. */
export function proximaMarcacao(feitasHoje: number, comIntervalo: boolean): TipoMarcacao {
  const ordem: TipoMarcacao[] = comIntervalo ? ["entrada", "saida_intervalo", "volta_intervalo", "saida"] : ["entrada", "saida"];
  return ordem[feitasHoje % ordem.length]!;
}

/** Distância em metros entre dois pontos (haversine). */
export function distanciaMetros(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6_371_000;
  const rad = (x: number) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
}

/** Marcações de um dia (ms, em ordem) → minutos trabalhados (pares entrada/saída). Marcação ímpar sobrando = dia aberto. */
export function minutosTrabalhados(momentos: readonly number[]): { minutos: number; aberto: boolean } {
  const m = [...momentos].sort((a, b) => a - b);
  let total = 0;
  for (let i = 0; i + 1 < m.length; i += 2) total += (m[i + 1]! - m[i]!) / 60_000;
  return { minutos: Math.round(total), aberto: m.length % 2 === 1 };
}

export interface JornadaPonto {
  /** "08:00" */
  entrada: string;
  saida: string;
  intervalo_min: number;
  /** 0 domingo ... 6 sábado */
  dias: number[];
}

const hm = (s: string) => {
  const [h, m] = s.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

/** Domingo de Páscoa (algoritmo de Meeus/Jones/Butcher), "AAAA-MM-DD". */
function pascoa(ano: number): string {
  const a = ano % 19, b = Math.floor(ano / 100), c = ano % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31), dia = ((h + l - 7 * m + 114) % 31) + 1;
  return `${ano}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
}

/** Feriado nacional (Lei 662/1949 e alterações; Consciência Negra desde 2024) e a Sexta-feira Santa. Municipais ficam por conta da loja. */
export function feriadoNacional(dia: string): string | null {
  const FIXOS: Record<string, string> = { "01-01": "Confraternização", "04-21": "Tiradentes", "05-01": "Dia do Trabalho", "09-07": "Independência", "10-12": "Nossa Senhora Aparecida", "11-02": "Finados", "11-15": "Proclamação da República", "11-20": "Consciência Negra", "12-25": "Natal" };
  if (FIXOS[dia.slice(5)]) return FIXOS[dia.slice(5)]!;
  const p = Date.parse(`${pascoa(Number(dia.slice(0, 4)))}T12:00:00Z`);
  if (Date.parse(`${dia}T12:00:00Z`) === p - 2 * 86_400_000) return "Sexta-feira Santa";
  return null;
}

/** Dia útil igual ou anterior (spec 81 item 32): recua de sábado, domingo e feriado nacional. AAAA-MM-DD. */
export function diaUtilAteOuAntes(dia: string): string {
  let t = Date.parse(`${dia}T12:00:00Z`);
  for (let i = 0; i < 10; i++) {
    const d = new Date(t);
    const iso = d.toISOString().slice(0, 10);
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6 && !feriadoNacional(iso)) return iso;
    t -= 86_400_000;
  }
  return dia;
}

/** Vencimento do salário do mês de referência AAAA-MM: o dia `dia` (padrão 5) do mês seguinte, no dia útil igual ou anterior. */
export function vencimentoFolha(mes: string, dia: number | null | undefined): string {
  const [ano, m] = mes.split("-").map(Number);
  const ultimo = new Date(Date.UTC(ano!, m! + 1, 0)).getUTCDate();
  const d = Math.min(Math.max(dia ?? 5, 1), ultimo);
  return diaUtilAteOuAntes(new Date(Date.UTC(ano!, m!, d)).toISOString().slice(0, 10));
}

/** Minutos previstos no dia pela jornada (0 se não é dia de trabalho). */
export function minutosPrevistos(j: JornadaPonto, diaSemana: number): number {
  if (!j.dias.includes(diaSemana)) return 0;
  return Math.max(0, hm(j.saida) - hm(j.entrada) - j.intervalo_min);
}

/** Saldo do dia: extra (passou do previsto, com tolerância de 10 min no total, art. 58 §1º CLT) ou falta. */
export function saldoDia(trabalhados: number, previstos: number, tolerancia = 10): { extra: number; falta: number } {
  const d = trabalhados - previstos;
  if (Math.abs(d) <= tolerancia) return { extra: 0, falta: 0 };
  return d > 0 ? { extra: d, falta: 0 } : { extra: 0, falta: -d };
}

// ---------- folha (estimativa) ----------

/** INSS do empregado 2026 (progressivo). Centavos. Conferir a portaria do ano. */
export const INSS_2026 = [
  { ate: 162100, aliq: 750 },
  { ate: 290284, aliq: 900 },
  { ate: 435427, aliq: 1200 },
  { ate: 847555, aliq: 1400 },
];
/** IRRF mensal (tabela progressiva) e a redução da Lei 15.270/2025 (isento até R$ 5.000 a partir de 2026). */
export const IRRF_2026 = {
  faixas: [
    { ate: 242880, aliq: 0, deduzir: 0 },
    { ate: 282665, aliq: 750, deduzir: 18216 },
    { ate: 375105, aliq: 1500, deduzir: 39416 },
    { ate: 466468, aliq: 2250, deduzir: 67549 },
    { ate: Infinity, aliq: 2750, deduzir: 90873 },
  ],
  dependente: 18959,
  simplificado: 60720,
  isentoAte: 500000,
  reducaoAte: 735000,
};
export const FGTS_BP = 800;

export function inss(bruto: number, tabela = INSS_2026): number {
  let resto = Math.min(bruto, tabela.at(-1)!.ate);
  let anterior = 0;
  let total = 0;
  for (const f of tabela) {
    if (resto <= 0) break;
    const faixa = Math.min(resto, f.ate - anterior);
    total += (faixa * f.aliq) / 10_000;
    resto -= faixa;
    anterior = f.ate;
  }
  return Math.round(total);
}

export function irrf(bruto: number, inssDescontado: number, dependentes = 0, t = IRRF_2026): number {
  // usa a dedução que for melhor: legal (INSS + dependentes) ou o desconto simplificado
  const base = bruto - Math.max(inssDescontado + dependentes * t.dependente, t.simplificado);
  if (base <= 0) return 0;
  const f = t.faixas.find((x) => base <= x.ate)!;
  let imposto = Math.max(0, Math.round((base * f.aliq) / 10_000 - f.deduzir));
  // Lei 15.270/2025: zera até R$ 5.000 de renda e reduz até R$ 7.350
  if (bruto <= t.isentoAte) return 0;
  if (bruto <= t.reducaoAte) imposto = Math.max(0, imposto - Math.round(97862 - 0.133145 * bruto));
  return imposto;
}

export interface EntradaFolha {
  vinculo: Vinculo;
  base: BasePagamento;
  /** mensal: salário; semanal: por semana; diária: por dia; hora: por hora. Centavos. */
  valor: number;
  dias_trabalhados: number;
  minutos_trabalhados: number;
  minutos_extra: number;
  minutos_falta: number;
  /** Dias úteis do mês na jornada (para a hora e a falta do mensalista). */
  dias_previstos: number;
  minutos_previstos_mes: number;
  comissao: number;
  lancamentos: { tipo: "vale" | "adiantamento" | "bonus" | "desconto" | "comissao" | "extra"; valor: number }[];
  dependentes?: number;
  /** % de encargo patronal estimado sobre o bruto (Simples anexo III/IV etc.; padrão 0 no Simples). */
  encargo_bp?: number;
}

/** Folha do mês por pessoa (estimada): bruto, descontos, líquido e custo para a empresa. Centavos. */
export function calcularFolha(e: EntradaFolha) {
  const valorHora = e.base === "hora" ? e.valor : e.base === "mensal" ? (e.minutos_previstos_mes > 0 ? Math.round((e.valor * 60) / e.minutos_previstos_mes) : Math.round(e.valor / 220)) : e.base === "diaria" ? Math.round(e.valor / 8) : Math.round(e.valor / 44);
  let salario = 0;
  if (e.base === "mensal") salario = e.valor;
  else if (e.base === "hora") salario = Math.round((e.valor * e.minutos_trabalhados) / 60);
  else if (e.base === "diaria") salario = e.valor * e.dias_trabalhados;
  else salario = Math.round((e.valor * e.dias_trabalhados) / 6);
  const extras = e.base === "hora" ? 0 : Math.round((valorHora * 1.5 * e.minutos_extra) / 60);
  const faltas = e.base === "mensal" ? Math.round((valorHora * e.minutos_falta) / 60) : 0;
  const soma = (t: string) => e.lancamentos.filter((l) => l.tipo === t).reduce((s, l) => s + l.valor, 0);
  const bruto = salario + extras - faltas + e.comissao + soma("comissao") + soma("bonus") + soma("extra");
  const clt = e.vinculo === "clt";
  const vInss = clt ? inss(bruto) : 0;
  const vIrrf = clt ? irrf(bruto, vInss, e.dependentes ?? 0) : 0;
  const adiantado = soma("vale") + soma("adiantamento");
  const descontos = soma("desconto");
  const liquido = bruto - vInss - vIrrf - adiantado - descontos;
  const fgts = clt ? Math.round((bruto * FGTS_BP) / 10_000) : 0;
  const encargos = Math.round((bruto * (e.encargo_bp ?? 0)) / 10_000);
  // provisão de 13º e férias + 1/3 (CLT): 1/12 + 1/12 + 1/36 do bruto
  const provisoes = clt ? Math.round(bruto / 12 + bruto / 12 + bruto / 36) : 0;
  return { valor_hora: valorHora, salario, extras, faltas, comissao: e.comissao + soma("comissao"), bonus: soma("bonus") + soma("extra"), bruto, inss: vInss, irrf: vIrrf, adiantado, descontos, liquido, fgts, encargos, provisoes, custo_empresa: bruto + fgts + encargos + provisoes };
}

// ---------- Shape para academia ----------

/** App Shape para os alunos da academia: preço por aluno ativo por mês, pela quantidade (fonte única). Centavos. */
export const SHAPE_FAIXAS = [
  { ate: 100, por_aluno: 1990 },
  { ate: 300, por_aluno: 1690 },
  { ate: 1000, por_aluno: 1290 },
  { ate: Infinity, por_aluno: 990 },
] as const;
export const SHAPE_MINIMO_ALUNOS = 20;
export const SHAPE_URL = "https://shape.rangeltech.net";

/** Elite custa o dobro do Pro por aluno (mesma proporção do preço público: R$ 79,90 contra R$ 39,90). */
export const SHAPE_FATOR_ELITE = 2;
export function precoShape(alunos: number, plano: "pro" | "elite" = "pro"): { por_aluno: number; alunos_cobrados: number; total: number } {
  const n = Math.max(SHAPE_MINIMO_ALUNOS, Math.floor(alunos));
  const f = SHAPE_FAIXAS.find((x) => n <= x.ate)!;
  const por = plano === "elite" ? f.por_aluno * SHAPE_FATOR_ELITE : f.por_aluno;
  return { por_aluno: por, alunos_cobrados: n, total: por * n };
}
