/**
 * Conferências da LDB (spec 91 §9.4): junta os números da escola e devolve os avisos do core (`conferenciasLdb`).
 * Só avisa; nada aqui trava salvar.
 */
import { conferenciasLdb, contarDiasLetivos, type EntradaLdb, type NivelEscola } from "@caixai/core";
import type { Tx } from "@caixai/db";
import type { Contexto } from "../contexto.js";
import { configDaEscola } from "./escola.js";

const json = <T>(t: string | null | undefined, p: T): T => {
  try {
    return t ? (JSON.parse(t) as T) : p;
  } catch {
    return p;
  }
};
const minutos = (h: string) => {
  const [a, b] = h.split(":").map(Number);
  return (a ?? 0) * 60 + (b ?? 0);
};

export async function entradaLdb(tx: Tx, tenantId: string): Promise<EntradaLdb> {
  const cfg = await configDaEscola(tx, tenantId);
  const anos = await tx.selectFrom("esc_ano").selectAll().where("tenant_id", "=", tenantId).where("situacao", "=", "aberto").where("apagado_em", "is", null).execute();
  const cursos = new Map((await tx.selectFrom("esc_curso").select(["id", "nivel"]).where("tenant_id", "=", tenantId).where("apagado_em", "is", null).execute()).map((c) => [c.id, c.nivel as NivelEscola]));
  const series = await tx.selectFrom("esc_serie").select(["id", "nome", "ordem", "curso_id"]).where("tenant_id", "=", tenantId).where("apagado_em", "is", null).execute();
  const serieMap = new Map(series.map((s) => [s.id, s]));
  const turmas = await tx.selectFrom("esc_turma").select(["id", "nome", "ano_id", "curso_id", "serie_id"]).where("tenant_id", "=", tenantId).where("apagado_em", "is", null).execute();
  const nivelDaTurma = (t: { curso_id: string | null; serie_id: string | null }) => cursos.get(t.curso_id ?? serieMap.get(t.serie_id ?? "")?.curso_id ?? "") ?? "livre";
  const dias = new Map(anos.map((a) => [a.id, contarDiasLetivos(a.inicio, a.fim, { sabado: cfg.sabado, semAula: json<string[]>(a.sem_aula, []) })]));
  const tempos = await tx.selectFrom("esc_tempo").select(["inicio", "fim"]).where("tenant_id", "=", tenantId).where("apagado_em", "is", null).execute();
  const minAula = tempos.length ? Math.round(tempos.reduce((t, x) => t + Math.max(0, minutos(x.fim) - minutos(x.inicio)), 0) / tempos.length) : 50;
  const anoMaisRecente = [...anos].sort((a, b) => b.inicio.localeCompare(a.inicio))[0];

  const grade = await tx.selectFrom("esc_grade").select(["serie_id", "aulas_semana"]).where("tenant_id", "=", tenantId).where("apagado_em", "is", null).execute();
  const aulasSerie = new Map<string, number>();
  for (const g of grade) aulasSerie.set(g.serie_id, (aulasSerie.get(g.serie_id) ?? 0) + g.aulas_semana);

  const mats = await tx.selectFrom("esc_matricula as m").innerJoin("esc_turma as t", "t.id", "m.turma_id").innerJoin("cliente as cl", "cl.id", "m.aluno_id").leftJoin("esc_ano as an", "an.id", "m.ano_id")
    .select(["m.id", "m.aluno_id", "cl.nome as aluno", "t.nome as turma", "t.curso_id", "t.serie_id", "an.inicio as ano_inicio"])
    .where("m.tenant_id", "=", tenantId).where("m.situacao", "=", "ativa").where("m.apagado_em", "is", null).execute();
  const freq = new Map<string, { aulas: number; faltas: number }>();
  if (mats.length) {
    const fs = await tx.selectFrom("esc_frequencia").select(["matricula_id", "presenca", "justificada"]).where("tenant_id", "=", tenantId).where("matricula_id", "in", mats.map((m) => m.id)).where("apagado_em", "is", null).execute();
    for (const f of fs) {
      const x = freq.get(f.matricula_id) ?? { aulas: 0, faltas: 0 };
      x.aulas++;
      if (f.presenca === "F" && f.justificada !== 1) x.faltas++;
      freq.set(f.matricula_id, x);
    }
  }
  const censoAluno = new Map((await tx.selectFrom("esc_censo").select(["alvo_id", "dados"]).where("tenant_id", "=", tenantId).where("alvo", "=", "aluno").where("apagado_em", "is", null).execute()).map((c) => [c.alvo_id, ((d) => ({ nascimento: d["30.7"] ?? d.nascimento }))(json<Record<string, string>>(c.dados, {}))]));

  // disciplina da turma sem aula no horário publicado (só turnos que já têm horário publicado)
  const publicadas = await tx.selectFrom("esc_horario_versao").select(["id", "ano_id", "turno"]).where("tenant_id", "=", tenantId).where("situacao", "=", "publicado").where("apagado_em", "is", null).execute();
  const semAula: EntradaLdb["disciplinas_sem_aula"] = [];
  if (publicadas.length) {
    const comAula = new Set((await tx.selectFrom("esc_horario_aula").select("td_id").where("tenant_id", "=", tenantId).where("versao_id", "in", publicadas.map((v) => v.id)).execute()).map((x) => x.td_id));
    const anosPub = new Set(publicadas.map((v) => v.ano_id));
    const tds = await tx.selectFrom("esc_turma_disciplina as td").innerJoin("esc_turma as t", "t.id", "td.turma_id").innerJoin("esc_disciplina as d", "d.id", "td.disciplina_id")
      .select(["td.id", "t.id as turma_id", "t.nome as turma", "t.ano_id", "t.turno", "d.nome as disciplina", "td.aulas_semana"])
      .where("td.tenant_id", "=", tenantId).where("td.apagado_em", "is", null).where("t.apagado_em", "is", null).execute();
    for (const td of tds) if (td.aulas_semana > 0 && anosPub.has(td.ano_id) && publicadas.some((v) => v.ano_id === td.ano_id && (!v.turno || v.turno === td.turno)) && !comAula.has(td.id)) semAula.push({ turma_id: td.turma_id, turma: td.turma, disciplina: td.disciplina });
  }

  // professor de turma regular sem escolaridade/formação informada (dados do Educacenso)
  const regulares = turmas.filter((t) => nivelDaTurma(t) !== "livre").map((t) => t.id);
  const profsRegulares = regulares.length ? new Set((await tx.selectFrom("esc_turma_disciplina").select("professor_id").where("tenant_id", "=", tenantId).where("turma_id", "in", regulares).where("apagado_em", "is", null).execute()).map((x) => x.professor_id).filter(Boolean) as string[]) : new Set<string>();
  const censoProf = new Map((await tx.selectFrom("esc_censo").select(["alvo_id", "dados"]).where("tenant_id", "=", tenantId).where("alvo", "=", "professor").where("apagado_em", "is", null).execute()).map((c) => [c.alvo_id, ((d) => ({ escolaridade: d["30.56"] ?? d.escolaridade }))(json<Record<string, string>>(c.dados, {}))]));
  const profs = await tx.selectFrom("esc_professor").select(["id", "nome"]).where("tenant_id", "=", tenantId).where("ativo", "=", 1).where("apagado_em", "is", null).orderBy("nome").execute();

  return {
    anos: anos.map((a) => ({ id: a.id, nome: a.nome, dias_letivos: dias.get(a.id) ?? 0, minutos_por_dia: a.minutos_por_dia, niveis: [...new Set(turmas.filter((t) => t.ano_id === a.id).map(nivelDaTurma))] })),
    series: series.map((s) => ({ id: s.id, nome: s.nome, nivel: cursos.get(s.curso_id) ?? "livre", aulas_semana: aulasSerie.get(s.id) ?? 0, minutos_aula: minAula, dias_letivos: anoMaisRecente ? (dias.get(anoMaisRecente.id) ?? 200) : 200 })),
    matriculas: mats.map((m) => {
      const s = m.serie_id ? serieMap.get(m.serie_id) : undefined;
      const f = freq.get(m.id) ?? { aulas: 0, faltas: 0 };
      return { id: m.id, aluno: m.aluno, turma: m.turma, nivel: nivelDaTurma(m), serie_ordem: s?.ordem ?? null, serie_nome: s?.nome ?? null, nascimento: censoAluno.get(m.aluno_id)?.nascimento ?? null, ano_inicio: m.ano_inicio ?? "2000-01-01", aulas: f.aulas, faltas: f.faltas };
    }),
    disciplinas_sem_aula: semAula,
    professores_sem_formacao: profs.filter((p) => profsRegulares.has(p.id) && !censoProf.get(p.id)?.escolaridade),
  };
}

export function registrarEscolaConferencias({ a, rota }: Contexto) {
  rota("GET", "/v1/escola/conferencias", { telas: ["escola", "escola_horario"] }, async (c) => {
    const s = c.get("sessao");
    const avisos = await a.emTenant(s.tenantId, async (tx) => conferenciasLdb(await entradaLdb(tx, s.tenantId)));
    return c.json({ avisos, total: avisos.length, observacao: "As conferências só avisam. Nada é bloqueado." });
  });
}
