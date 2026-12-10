/**
 * Conferências da LDB (spec 91 §9.4): só AVISAM, nunca travam. Cada aviso diz a regra, o número da escola e o que fazer.
 * Os números conferem com a lei na data em que foi escrito (12/2026); reconferir quando a lei mudar.
 */
import { LDB_DIAS_MINIMOS, LDB_HORAS_MINIMAS } from "./escola.js";

export const LDB_HORAS_MEDIO_ANO = 1000; // art. 24 §1º (Lei 13.415/2017; mantido pela Lei 14.945/2024)
export const LDB_FREQ_INFANTIL = 60; // art. 31 IV
export const LDB_FREQ_MINIMA = 75; // art. 24 VI e art. 47 §3º
export const IDADE_CORTE = { fundamental_1: 6, pre_escola: 4 } as const; // Res. CNE/CEB 2/2018, STF ADC 17: completos até 31/03

export type NivelEscola = "infantil" | "fundamental" | "medio" | "superior" | "tecnico" | "livre";

export interface AvisoLdb {
  codigo: "dias_letivos" | "carga_anual" | "carga_medio" | "frequencia" | "idade_corte" | "disciplina_sem_aula" | "professor_sem_formacao";
  regra: string;
  titulo: string;
  detalhe: string;
  o_que_fazer: string;
  alvo: { tipo: "ano" | "serie" | "matricula" | "turma" | "professor"; id: string; nome: string };
}

export interface EntradaLdb {
  anos: { id: string; nome: string; dias_letivos: number; minutos_por_dia: number; niveis: NivelEscola[] }[];
  series: { id: string; nome: string; nivel: NivelEscola; aulas_semana: number; minutos_aula: number; dias_letivos: number }[];
  matriculas: { id: string; aluno: string; turma: string; nivel: NivelEscola; serie_ordem: number | null; serie_nome: string | null; nascimento: string | null; ano_inicio: string; aulas: number; faltas: number }[];
  disciplinas_sem_aula: { turma_id: string; turma: string; disciplina: string }[];
  professores_sem_formacao: { id: string; nome: string }[];
}

/** Idade completa numa data (aaaa-mm-dd). */
export function idadeEm(nascimento: string, data: string): number {
  const [an, mn, dn] = nascimento.split("-").map(Number) as [number, number, number];
  const [ad, md, dd] = data.split("-").map(Number) as [number, number, number];
  return ad - an - (md < mn || (md === mn && dd < dn) ? 1 : 0);
}

const regulares = (n: NivelEscola) => n !== "livre";

export function conferenciasLdb(e: EntradaLdb): AvisoLdb[] {
  const out: AvisoLdb[] = [];
  for (const a of e.anos) {
    const niveis = a.niveis.filter(regulares);
    if (!niveis.length) continue;
    if (a.dias_letivos < LDB_DIAS_MINIMOS)
      out.push({ codigo: "dias_letivos", regra: "LDB art. 24 I, art. 31 II e art. 47", titulo: `Ano ${a.nome}: ${a.dias_letivos} dias letivos`, detalhe: `A lei pede pelo menos ${LDB_DIAS_MINIMOS} dias letivos no ano.`, o_que_fazer: "Confira o calendário: datas sem aula marcadas a mais, sábados letivos ou reposição.", alvo: { tipo: "ano", id: a.id, nome: a.nome } });
    const horas = Math.round(((a.dias_letivos * a.minutos_por_dia) / 60) * 10) / 10;
    if (niveis.some((n) => n === "fundamental" || n === "medio" || n === "infantil") && horas < LDB_HORAS_MINIMAS)
      out.push({ codigo: "carga_anual", regra: "LDB art. 24 I e art. 31 II", titulo: `Ano ${a.nome}: ${horas.toLocaleString("pt-BR")} horas de aula`, detalhe: `A educação básica pede pelo menos ${LDB_HORAS_MINIMAS} horas por ano.`, o_que_fazer: "Aumente a carga diária no ano letivo ou os dias letivos.", alvo: { tipo: "ano", id: a.id, nome: a.nome } });
  }
  for (const s of e.series) {
    if (s.nivel !== "medio" || !s.aulas_semana) continue;
    const horas = Math.round(((s.aulas_semana * s.minutos_aula * (s.dias_letivos / 5)) / 60) * 10) / 10;
    if (horas < LDB_HORAS_MEDIO_ANO)
      out.push({ codigo: "carga_medio", regra: "LDB art. 24 §1º", titulo: `${s.nome}: ${horas.toLocaleString("pt-BR")} horas no ano pela grade`, detalhe: `O ensino médio pede pelo menos ${LDB_HORAS_MEDIO_ANO} horas por ano (3.000 no total).`, o_que_fazer: "Confira as aulas por semana da grade curricular desta série.", alvo: { tipo: "serie", id: s.id, nome: s.nome } });
  }
  for (const m of e.matriculas) {
    if (!regulares(m.nivel)) continue;
    if (m.aulas >= 10) {
      const freq = Math.round(((m.aulas - m.faltas) / m.aulas) * 1000) / 10;
      const min = m.nivel === "infantil" ? LDB_FREQ_INFANTIL : LDB_FREQ_MINIMA;
      if (freq < min)
        out.push({ codigo: "frequencia", regra: m.nivel === "infantil" ? "LDB art. 31 IV" : "LDB art. 24 VI e art. 47 §3º", titulo: `${m.aluno} (${m.turma}): frequência de ${freq.toLocaleString("pt-BR")}%`, detalhe: `O mínimo é ${min}% das aulas.`, o_que_fazer: "Fale com a família (reunião) e registre as faltas justificadas.", alvo: { tipo: "matricula", id: m.id, nome: m.aluno } });
    }
    if (m.nascimento) {
      const corte = `${m.ano_inicio.slice(0, 4)}-03-31`;
      const pre = m.nivel === "infantil" && /pr[eé]/i.test(m.serie_nome ?? "");
      const primeiro = m.nivel === "fundamental" && m.serie_ordem === 1;
      const min = primeiro ? IDADE_CORTE.fundamental_1 : pre ? IDADE_CORTE.pre_escola : null;
      if (min != null && idadeEm(m.nascimento, corte) < min)
        out.push({ codigo: "idade_corte", regra: "Res. CNE/CEB e STF ADC 17", titulo: `${m.aluno}: ${idadeEm(m.nascimento, corte)} anos em 31/03`, detalhe: `${primeiro ? "O 1º ano" : "A pré-escola"} pede ${min} anos completos até 31 de março.`, o_que_fazer: "Confira a data de nascimento ou a série da matrícula.", alvo: { tipo: "matricula", id: m.id, nome: m.aluno } });
    }
  }
  for (const d of e.disciplinas_sem_aula)
    out.push({ codigo: "disciplina_sem_aula", regra: "Grade curricular", titulo: `${d.turma}: ${d.disciplina} sem aula no horário publicado`, detalhe: "A disciplina está na grade da turma, mas não aparece no horário.", o_que_fazer: "Gere ou ajuste o horário e publique de novo.", alvo: { tipo: "turma", id: d.turma_id, nome: d.turma } });
  for (const p of e.professores_sem_formacao)
    out.push({ codigo: "professor_sem_formacao", regra: "LDB art. 62", titulo: `${p.nome}: formação não informada`, detalhe: "A lei pede formação específica para dar aula na educação básica (e o Educacenso pergunta).", o_que_fazer: "Preencha a escolaridade e a formação no cadastro do professor (Educacenso).", alvo: { tipo: "professor", id: p.id, nome: p.nome } });
  return out;
}
