/**
 * Área do aluno (spec 91 §3.4 e §7.1): um login por aluno, em cima da área do cliente (spec 90). Aluno menor de idade:
 * o responsável assume (aviso na tela). Mostra horário, boletim, frequência, recados (com "li"), financeiro e o link das
 * reuniões. Faculdade: o aluno monta a grade do semestre (pré-requisito, choque, vagas e créditos conferidos).
 */
import { coeficienteRendimento, conferirGradeDoAluno, disciplinasLiberadas, hojeEm, integralizacao, uuidv7, type DisciplinaCurso, type TurmaOfertada } from "@caixai/core";
import type { Tx } from "@caixai/db";
import { z } from "zod";
import type { Contexto } from "../contexto.js";
import { ErroApi } from "../erros.js";
import { aulasPublicadas } from "./escolaHorario.js";
import { alunosDaArea } from "./escolaPais.js";

type Area = { id: string; tenant_id: string; cliente_id: string };
const json = <T>(t: string | null | undefined, p: T): T => {
  try {
    return t ? (JSON.parse(t) as T) : p;
  } catch {
    return p;
  }
};

export function registrarEscolaAluno(
  { a, rota, corpo }: Contexto,
  o: {
    exigirSessao: (token: string, sessao: string | undefined) => Promise<Area>;
    boletimDoAluno: (tenantId: string, alunoId: string, anoId: string | null) => Promise<{ matricula_id: string; turma: string; disciplinas: { td_id: string; disciplina: string; creditos: number; media: number | null; situacao: string }[] }[]>;
  },
) {
  const hoje = () => hojeEm("America/Sao_Paulo", a.agora());
  const sessao = (c: { req: { param(n: string): string | undefined; header(n: string): string | undefined } }) => o.exigirSessao(c.req.param("token") ?? "", c.req.header("x-area-sessao"));

  async function recadosDoAluno(tx: Tx, ar: Area, turmas: string[], alunoId: string = ar.cliente_id) {
    const rs = await tx.selectFrom("esc_recado").select(["id", "titulo", "texto", "alvo", "alvo_id", "criado_em"]).where("tenant_id", "=", ar.tenant_id).where("apagado_em", "is", null)
      .where((eb) => eb.or([eb("alvo", "=", "escola"), eb.and([eb("alvo", "=", "aluno"), eb("alvo_id", "=", alunoId)]), ...(turmas.length ? [eb.and([eb("alvo", "=", "turma"), eb("alvo_id", "in", turmas)])] : [])]))
      .orderBy("criado_em", "desc").limit(100).execute();
    const lidos = new Set((await tx.selectFrom("esc_recado_leitura").select("recado_id").where("tenant_id", "=", ar.tenant_id).where("aluno_id", "=", alunoId).execute()).map((x) => x.recado_id));
    return rs.map((r) => ({ id: r.id, titulo: r.titulo, texto: r.texto, data: r.criado_em, lido: lidos.has(r.id) }));
  }

  /** Tudo da escola para o aluno. */
  rota("GET", "/v1/publico/area/:token/escola", { publica: true }, async (c) => {
    const ar = await sessao(c);
    const r = await a.emTenant(ar.tenant_id, async (tx) => {
      // aluno vê o dele; responsável escolhe o filho (?aluno=); spec 91 §9.2
      const lista = await alunosDaArea(tx, ar.tenant_id, ar.cliente_id);
      if (!lista.length) return null;
      const alvo = lista.find((x) => x.aluno_id === c.req.query("aluno")) ?? lista[0]!;
      const alunoId = alvo.aluno_id;
      const mats = await tx.selectFrom("esc_matricula as m").innerJoin("esc_turma as t", "t.id", "m.turma_id").select(["m.id", "m.turma_id", "m.numero", "t.nome as turma", "t.turno", "t.oferta", "t.curso_id"]).where("m.tenant_id", "=", ar.tenant_id).where("m.aluno_id", "=", alunoId).where("m.situacao", "=", "ativa").where("m.apagado_em", "is", null).execute();
      if (!mats.length) return null;
      const turmas = mats.map((m) => m.turma_id);
      const horario = (await aulasPublicadas(tx, ar.tenant_id, { turmaIds: turmas })).map((x) => ({ dia: x.dia, ordem: x.ordem, inicio: x.inicio, fim: x.fim, disciplina: x.disciplina, professor: x.professor, sala: x.sala, turma: x.turma }));
      const recados = alvo.pedagogico ? await recadosDoAluno(tx, ar, turmas, alunoId) : [];
      const titulos = await tx.selectFrom("titulo_receber").select(["id", "valor", "vencimento", "status", "forma", "boleto_linha"]).where("tenant_id", "=", ar.tenant_id).where("cliente_id", "=", alunoId).where("status", "in", ["aberto", "pago", "baixado"]).orderBy("vencimento", "desc").limit(24).execute();
      const tarefas = await tx.selectFrom("esc_aula_dada as ad").innerJoin("esc_turma_disciplina as td", "td.id", "ad.td_id").innerJoin("esc_disciplina as d", "d.id", "td.disciplina_id").select(["ad.data", "ad.tarefa", "d.nome as disciplina"]).where("ad.tenant_id", "=", ar.tenant_id).where("td.turma_id", "in", turmas).where("ad.tarefa", "is not", null).where("ad.data", ">=", (() => {
        const d = new Date(`${hoje()}T12:00:00Z`);
        d.setUTCDate(d.getUTCDate() - 14);
        return d.toISOString().slice(0, 10);
      })()).orderBy("ad.data", "desc").limit(30).execute();
      const ocorr = await tx.selectFrom("esc_ocorrencia").select(["tipo", "texto", "criado_em"]).where("tenant_id", "=", ar.tenant_id).where("matricula_id", "in", mats.map((m) => m.id)).where("visivel_aluno", "=", 1).where("apagado_em", "is", null).orderBy("criado_em", "desc").limit(20).execute();
      const loja = await tx.selectFrom("loja").select("id").where("tenant_id", "=", ar.tenant_id).executeTakeFirst();
      const ag = loja ? await tx.selectFrom("agenda_link").select("token").where("tenant_id", "=", ar.tenant_id).where("loja_id", "=", loja.id).where("ativo", "=", 1).executeTakeFirst() : null;
      const temts = await tx.selectFrom("esc_tempo").select(["turno", "ordem", "inicio", "fim"]).where("tenant_id", "=", ar.tenant_id).where("apagado_em", "is", null).orderBy("ordem").execute();
      return {
        aluno: { id: alunoId, nome: alvo.nome },
        papel: alvo.papel,
        filhos: lista.map((x) => ({ id: x.aluno_id, nome: x.nome, papel: x.papel })),
        ve_financeiro: alvo.financeiro,
        ve_pedagogico: alvo.pedagogico,
        matriculas: mats.map((m) => ({ id: m.id, turma: m.turma, turno: m.turno, numero: m.numero })),
        faculdade: alvo.papel === "aluno" && mats.some((m) => m.oferta === 1),
        horario,
        tempos: temts,
        recados,
        nao_lidos: recados.filter((x) => !x.lido).length,
        tarefas: alvo.pedagogico ? tarefas : [],
        ocorrencias: alvo.pedagogico ? ocorr : [],
        financeiro: alvo.financeiro ? titulos.map((t) => ({ ...t, atrasado: t.status === "aberto" && t.vencimento < hoje() })) : [],
        reunioes: ag ? `/#/ag/${ag.token}` : null,
      };
    });
    if (!r) throw new ErroApi(404, "sem_matricula", "Você não tem matrícula ativa nesta escola.");
    const boletim = r.ve_pedagogico ? await o.boletimDoAluno(ar.tenant_id, r.aluno.id, null) : [];
    return c.json({ ...r, boletim, aviso_menor: r.papel === "aluno" ? "Aluno menor de idade usa esta área sob a responsabilidade do responsável." : null });
  });

  rota("POST", "/v1/publico/area/:token/escola/recados/:id/lido", { publica: true }, async (c) => {
    const ar = await sessao(c);
    const id = z.uuid().parse(c.req.param("id"));
    await a.emTenant(ar.tenant_id, async (tx) => {
      const lista = await alunosDaArea(tx, ar.tenant_id, ar.cliente_id);
      const alvo = lista.find((x) => x.aluno_id === c.req.query("aluno")) ?? lista[0];
      if (!alvo?.pedagogico) throw new ErroApi(404, "recado", "Recado não encontrado.");
      const mats = (await tx.selectFrom("esc_matricula").select("turma_id").where("tenant_id", "=", ar.tenant_id).where("aluno_id", "=", alvo.aluno_id).where("situacao", "=", "ativa").execute()).map((x) => x.turma_id);
      const meus = await recadosDoAluno(tx, ar, mats, alvo.aluno_id);
      if (!meus.some((x) => x.id === id)) throw new ErroApi(404, "recado", "Recado não encontrado.");
      const ja = await tx.selectFrom("esc_recado_leitura").select("id").where("recado_id", "=", id).where("aluno_id", "=", alvo.aluno_id).executeTakeFirst();
      if (!ja) await tx.insertInto("esc_recado_leitura").values({ id: uuidv7(), tenant_id: ar.tenant_id, recado_id: id, aluno_id: alvo.aluno_id, leitor_id: ar.cliente_id, lido_em: a.agora() }).execute();
    });
    return c.json({ ok: true });
  });

  // ---------------- faculdade: o aluno monta a grade ----------------
  /** Curso, histórico, liberadas e as turmas ofertadas do semestre aberto (com horário, vagas e ocupadas). */
  async function contextoGrade(ar: Area) {
    const bol = await o.boletimDoAluno(ar.tenant_id, ar.cliente_id, null);
    return a.emTenant(ar.tenant_id, async (tx) => {
      const mats = await tx.selectFrom("esc_matricula as m").innerJoin("esc_turma as t", "t.id", "m.turma_id").select(["m.id", "m.turma_id", "m.ano_id", "m.situacao", "t.curso_id"]).where("m.tenant_id", "=", ar.tenant_id).where("m.aluno_id", "=", ar.cliente_id).where("m.apagado_em", "is", null).execute();
      const cursoId = mats.find((m) => m.curso_id)?.curso_id ?? null;
      if (!cursoId) throw new ErroApi(404, "sem_curso", "A montagem da grade é para alunos de curso por disciplina (faculdade).");
      const curso = await tx.selectFrom("esc_curso").selectAll().where("id", "=", cursoId).executeTakeFirstOrThrow();
      const ds = await tx.selectFrom("esc_disciplina").selectAll().where("tenant_id", "=", ar.tenant_id).where("curso_id", "=", cursoId).where("apagado_em", "is", null).execute();
      const disciplinas: DisciplinaCurso[] = ds.map((d) => ({ id: d.id, nome: d.nome, creditos: d.creditos, semestre: d.semestre, optativa: d.optativa === 1, pre_requisitos: json<string[]>(d.pre_requisitos, []) }));
      // histórico pelo boletim: disciplina da turma → situação
      const tdDisc = new Map((await tx.selectFrom("esc_turma_disciplina").select(["id", "disciplina_id"]).where("tenant_id", "=", ar.tenant_id).where("turma_id", "in", mats.length ? mats.map((m) => m.turma_id) : ["-"]).execute()).map((x) => [x.id, x.disciplina_id]));
      const historico = bol.flatMap((b) => b.disciplinas.map((d) => ({ disciplina_id: tdDisc.get(d.td_id) ?? null, nome: d.disciplina, creditos: d.creditos, nota: d.media, situacao: d.situacao })));
      const aprovadas = [...new Set(historico.filter((h) => h.situacao === "aprovado" && h.disciplina_id).map((h) => h.disciplina_id!))];
      const cursando = new Set(historico.filter((h) => h.situacao === "cursando" && h.disciplina_id).map((h) => h.disciplina_id!));
      // semestre aberto: o ano letivo mais recente com turmas ofertadas do curso
      const anos = await tx.selectFrom("esc_ano").select(["id", "nome", "inicio"]).where("tenant_id", "=", ar.tenant_id).where("situacao", "=", "aberto").where("apagado_em", "is", null).orderBy("inicio", "desc").execute();
      let ofertas: (TurmaOfertada & { nome: string; disciplina_nome: string; professor: string | null; horarios: { dia: number; ordem: number; inicio: string | null }[] })[] = [];
      let semestre: { id: string; nome: string } | null = null;
      for (const an of anos) {
        const ts = await tx.selectFrom("esc_turma as t").innerJoin("esc_turma_disciplina as td", "td.turma_id", "t.id").innerJoin("esc_disciplina as d", "d.id", "td.disciplina_id").leftJoin("esc_professor as p", "p.id", "td.professor_id")
          .select(["t.id", "t.nome", "t.capacidade", "td.disciplina_id", "d.nome as disciplina_nome", "p.nome as professor"]).where("t.tenant_id", "=", ar.tenant_id).where("t.ano_id", "=", an.id).where("t.curso_id", "=", cursoId).where("t.oferta", "=", 1).where("t.apagado_em", "is", null).where("td.apagado_em", "is", null).execute();
        if (!ts.length) continue;
        semestre = { id: an.id, nome: an.nome };
        const aulas = await aulasPublicadas(tx, ar.tenant_id, { turmaIds: ts.map((t) => t.id) });
        const ocupadas = new Map<string, number>();
        for (const m of await tx.selectFrom("esc_matricula").select("turma_id").where("tenant_id", "=", ar.tenant_id).where("turma_id", "in", ts.map((t) => t.id)).where("situacao", "=", "ativa").where("apagado_em", "is", null).execute()) ocupadas.set(m.turma_id, (ocupadas.get(m.turma_id) ?? 0) + 1);
        // slot universal para o choque entre turnos: dia * 64 + turno * 16 + ordem
        const turnoN: Record<string, number> = { manha: 0, tarde: 1, noite: 2, integral: 3 };
        ofertas = ts.map((t) => {
          const as = aulas.filter((x) => x.turma_id === t.id);
          return { id: t.id, nome: t.nome, disciplina: t.disciplina_id, disciplina_nome: t.disciplina_nome, professor: t.professor, vagas: t.capacidade ?? 999, ocupadas: ocupadas.get(t.id) ?? 0, slots: as.map((x) => x.dia * 64 + (turnoN[x.turno] ?? 0) * 16 + x.ordem - 1), horarios: as.map((x) => ({ dia: x.dia, ordem: x.ordem, inicio: x.inicio })) };
        });
        break;
      }
      const ja = new Set(mats.filter((m) => m.situacao === "ativa" && semestre && m.ano_id === semestre.id).map((m) => m.turma_id));
      return { curso, disciplinas, historico, aprovadas, cursando, ofertas, semestre, ja_matriculado: [...ja] };
    });
  }

  rota("GET", "/v1/publico/area/:token/escola/grade", { publica: true }, async (c) => {
    const ar = await sessao(c);
    const g = await contextoGrade(ar);
    const liberadas = disciplinasLiberadas(g.disciplinas, g.aprovadas).filter((d) => !g.cursando.has(d.id));
    return c.json({
      curso: { nome: g.curso.nome, creditos_min: g.curso.creditos_min, creditos_max: g.curso.creditos_max },
      semestre: g.semestre,
      coeficiente: coeficienteRendimento(g.historico.filter((h) => h.situacao === "aprovado" || h.situacao.startsWith("reprovado")).map((h) => ({ nota: h.nota, creditos: h.creditos, situacao: h.situacao === "aprovado" ? ("aprovado" as const) : ("reprovado" as const) }))),
      integralizacao: integralizacao(g.disciplinas, g.aprovadas, g.curso.creditos_total ?? undefined),
      liberadas: liberadas.map((d) => ({ id: d.id, nome: d.nome, creditos: d.creditos, semestre: d.semestre, optativa: !!d.optativa })),
      ofertas: g.ofertas.filter((x) => liberadas.some((d) => d.id === x.disciplina) || g.ja_matriculado.includes(x.id)).map((x) => ({ id: x.id, nome: x.nome, disciplina_id: x.disciplina, disciplina: x.disciplina_nome, professor: x.professor, vagas: x.vagas, ocupadas: x.ocupadas, horarios: x.horarios, ja_matriculado: g.ja_matriculado.includes(x.id) })),
    });
  });

  const Escolha = z.object({ turmas: z.array(z.uuid()).min(1).max(15) });
  function conferir(g: Awaited<ReturnType<typeof contextoGrade>>, turmas: string[]) {
    const escolhidas = turmas.map((id) => g.ofertas.find((x) => x.id === id)).filter((x): x is NonNullable<typeof x> => !!x);
    if (escolhidas.length !== turmas.length) throw new ErroApi(422, "turma", "Uma das turmas não está aberta neste semestre.");
    return conferirGradeDoAluno({ disciplinas: g.disciplinas, escolhidas: escolhidas.map((x) => (g.ja_matriculado.includes(x.id) ? { ...x, ocupadas: x.ocupadas - 1 } : x)), aprovadas: g.aprovadas, ...(g.curso.creditos_min != null ? { creditos_min: g.curso.creditos_min } : {}), ...(g.curso.creditos_max != null ? { creditos_max: g.curso.creditos_max } : {}), tempos: 64 });
  }
  rota("POST", "/v1/publico/area/:token/escola/grade/conferir", { publica: true }, async (c) => {
    const ar = await sessao(c);
    const e = await corpo(c, Escolha);
    const g = await contextoGrade(ar);
    const problemas = conferir(g, e.turmas);
    const creditos = e.turmas.reduce((t, id) => t + (g.disciplinas.find((d) => d.id === g.ofertas.find((x) => x.id === id)?.disciplina)?.creditos ?? 0), 0);
    return c.json({ ok: problemas.length === 0, problemas, creditos });
  });
  /** Matricula nas turmas escolhidas (substitui a escolha anterior do mesmo semestre). Só sem problema. */
  rota("POST", "/v1/publico/area/:token/escola/grade/matricular", { publica: true }, async (c) => {
    const ar = await sessao(c);
    const e = await corpo(c, Escolha);
    const g = await contextoGrade(ar);
    const problemas = conferir(g, e.turmas);
    if (problemas.length) throw new ErroApi(409, "grade", problemas.map((p) => p.mensagem).join(" "), { problemas });
    const semestre = g.semestre!;
    await a.emTenant(ar.tenant_id, async (tx) => {
      const atuais = await tx.selectFrom("esc_matricula").select(["id", "turma_id"]).where("tenant_id", "=", ar.tenant_id).where("aluno_id", "=", ar.cliente_id).where("ano_id", "=", semestre.id).where("situacao", "=", "ativa").where("turma_id", "in", g.ofertas.map((x) => x.id)).execute();
      for (const m of atuais) if (!e.turmas.includes(m.turma_id)) await tx.updateTable("esc_matricula").set({ situacao: "cancelada", encerrada_em: a.agora(), atualizado_em: a.agora() }).where("id", "=", m.id).execute();
      const num = await tx.selectFrom("esc_matricula").select((eb) => eb.fn.max("numero").as("m")).where("tenant_id", "=", ar.tenant_id).executeTakeFirst();
      let n = Number(num?.m ?? 0);
      for (const t of e.turmas)
        if (!atuais.some((m) => m.turma_id === t)) {
          // vaga conferida de novo dentro da transação
          const cap = g.ofertas.find((x) => x.id === t)!.vagas;
          const oc = await tx.selectFrom("esc_matricula").select((eb) => eb.fn.countAll<number>().as("n")).where("tenant_id", "=", ar.tenant_id).where("turma_id", "=", t).where("situacao", "=", "ativa").executeTakeFirstOrThrow();
          if (Number(oc.n) >= cap) throw new ErroApi(409, "sem_vaga", "Uma turma encheu agora. Escolha outra.");
          await tx.insertInto("esc_matricula").values({ id: uuidv7(), tenant_id: ar.tenant_id, ano_id: semestre.id, aluno_id: ar.cliente_id, turma_id: t, numero: ++n, situacao: "ativa", recorrencia_id: null, desconto_pct: 0, bolsa_pct: 0, motivo_desconto: null, data: hoje(), encerrada_em: null, ...a.controle() }).execute();
        }
    });
    return c.json({ ok: true, turmas: e.turmas.length });
  });
}
