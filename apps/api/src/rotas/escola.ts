/**
 * Escolas (spec 91): secretaria. Configuração da avaliação (nota ou conceito), ano letivo, cursos (regular, superior,
 * técnico, livre), séries, disciplinas (com créditos e pré-requisitos na faculdade), grade curricular, salas, tempos de
 * aula, professores, turmas (e turmas ofertadas de disciplina), matrícula com mensalidade (recorrência que já existe),
 * desconto de irmão e bolsa, um login por aluno (área do cliente) e boletim.
 */
import {
  CONFIG_AVALIACAO_PADRAO, cicloDePreRequisito, conferirCalendario, contarDiasLetivos, hojeEm, mediaDoPeriodo, notaDoConceito, primeiroVencimento, situacaoNaDisciplina,
  uuidv7, validarConfigAvaliacao, type ConfigAvaliacao, type DisciplinaCurso,
} from "@caixai/core";
import type { Tx } from "@caixai/db";
import { z } from "zod";
import type { Contexto, Sessao } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { auditar } from "../servicos/empresa.js";
import { gerarTitulosRecorrentes } from "./recorrencia.js";

export const NIVEIS = ["infantil", "fundamental", "medio", "superior", "tecnico", "livre"] as const;
export const SITUACOES_MATRICULA = ["ativa", "trancada", "transferida", "cancelada", "concluida"] as const;
const json = <T>(t: string | null | undefined, padrao: T): T => {
  try {
    return t ? (JSON.parse(t) as T) : padrao;
  } catch {
    return padrao;
  }
};
const Data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data no formato AAAA-MM-DD");
const Hora = z.string().regex(/^\d{2}:\d{2}$/, "Hora no formato HH:MM");
/** Horário marcado na grade do turno: "manha-4-1" = sexta (dia 4, 0 = segunda), 1ª aula da manhã. */
export const MarcaHorario = z.string().regex(/^(manha|tarde|noite|integral)-[0-6]-([1-9]|1[0-6])$/, "Horário inválido");
const Slots = z.array(MarcaHorario).max(400);

const EsquemaConfig = z.object({
  tipo: z.enum(["nota", "conceito"]),
  periodos: z.union([z.literal(2), z.literal(3), z.literal(4)]),
  media_aprovacao: z.number().min(0).max(10),
  media_recuperacao: z.number().min(0).max(10).nullable(),
  pesos_periodo: z.array(z.number().positive()).max(4),
  frequencia_minima: z.number().min(0).max(100),
  conceitos: z.array(z.object({ conceito: z.string().trim().min(1).max(30), minimo: z.number().min(0).max(10) })).max(10),
  parecer_descritivo: z.boolean(),
  casas: z.number().int().min(0).max(2),
});

/** Configuração da escola, com a avaliação do curso por cima quando o curso tem a dele (ex.: infantil com parecer). */
export async function configDaEscola(tx: Tx, tenantId: string, cursoId?: string | null) {
  const c = await tx.selectFrom("esc_config").selectAll().where("tenant_id", "=", tenantId).executeTakeFirst();
  let av: ConfigAvaliacao = { ...CONFIG_AVALIACAO_PADRAO, ...json<Partial<ConfigAvaliacao>>(c?.avaliacao, {}) };
  if (cursoId) {
    const cu = await tx.selectFrom("esc_curso").select("avaliacao").where("tenant_id", "=", tenantId).where("id", "=", cursoId).executeTakeFirst();
    if (cu?.avaliacao) av = { ...av, ...json<Partial<ConfigAvaliacao>>(cu.avaliacao, {}) };
  }
  return {
    avaliacao: av, aviso_falta: c ? c.aviso_falta === 1 : true, recado_whatsapp: c ? c.recado_whatsapp === 1 : true, sabado: c?.sabado === 1,
    // fase 2 (spec 91 §9): padrões = rematrícula com débito só avisa; mural sai direto; resumo diário ligado
    rematricula_bloqueia: c?.rematricula_bloqueia === 1, mural_aprovacao: c?.mural_aprovacao === 1, mural_resumo: c ? c.mural_resumo === 1 : true, inep_codigo: c?.inep_codigo ?? null,
  };
}

export function registrarEscola({ a, rota, corpo, idDaRota }: Contexto, o: { darAcesso: (s: Sessao, clienteId: string) => Promise<{ link: string; login: string; senha_provisoria: string; mensagem: string }> }) {
  const TELA = { tela: "escola" } as const;
  const LER = { telas: ["escola", "escola_horario", "escola_diario", "escola_recados"] } as const;
  const hoje = () => hojeEm("America/Sao_Paulo", a.agora());

  /** Cadastro simples (lista, cria, altera, apaga) de uma tabela da escola. */
  function cadastro<T extends z.ZodObject>(tabela: string, caminho: string, esq: T, o2: { ordem?: string; serializar?: (e: Record<string, unknown>) => Record<string, unknown>; ler?: (r: Record<string, unknown>) => Record<string, unknown>; filtros?: string[]; antes?: (tx: Tx, s: Sessao, e: Record<string, unknown>, id: string | null) => Promise<void> } = {}) {
    const ser = o2.serializar ?? ((e) => e);
    const ler = o2.ler ?? ((r) => r);
    const T = tabela as "esc_sala";
    rota("GET", caminho, LER, async (c) => {
      const s = c.get("sessao");
      const rs = await a.emTenant(s.tenantId, (tx) => {
        let q = tx.selectFrom(T).selectAll().where("tenant_id", "=", s.tenantId).where("apagado_em", "is", null);
        for (const f of o2.filtros ?? []) {
          const v = c.req.query(f);
          if (v) q = q.where(f as "nome", "=", v);
        }
        return q.orderBy((o2.ordem ?? "nome") as "nome").execute();
      });
      return c.json(rs.map((r) => ler(r as Record<string, unknown>)));
    });
    rota("POST", caminho, TELA, async (c) => {
      const s = c.get("sessao");
      const e = (await corpo(c, esq)) as Record<string, unknown>;
      const id = uuidv7();
      await a.emTenant(s.tenantId, async (tx) => {
        await o2.antes?.(tx, s, e, null);
        await tx.insertInto(T).values({ id, tenant_id: s.tenantId, ...ser(e), ...a.controle() } as never).execute();
      });
      return c.json({ id }, 201);
    });
    rota("PATCH", `${caminho}/:id`, TELA, async (c) => {
      const s = c.get("sessao");
      const id = idDaRota(c);
      const e = (await corpo(c, esq.partial())) as Record<string, unknown>;
      await a.emTenant(s.tenantId, async (tx) => {
        await o2.antes?.(tx, s, e, id);
        const n = await tx.updateTable(T).set({ ...ser(e), atualizado_em: a.agora() } as never).where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
        if (!Number(n.numUpdatedRows)) throw naoEncontrado("Cadastro");
      });
      return c.json({ ok: true });
    });
    rota("DELETE", `${caminho}/:id`, TELA, async (c) => {
      const s = c.get("sessao");
      const id = idDaRota(c);
      await a.emTenant(s.tenantId, (tx) => tx.updateTable(T).set({ apagado_em: a.agora(), atualizado_em: a.agora() } as never).where("tenant_id", "=", s.tenantId).where("id", "=", id).execute());
      return c.json({ ok: true });
    });
  }

  // ---------------- configuração (página própria: nota ou conceito) ----------------
  rota("GET", "/v1/escola/config", LER, async (c) => {
    const s = c.get("sessao");
    return c.json(await a.emTenant(s.tenantId, (tx) => configDaEscola(tx, s.tenantId)));
  });
  rota("PUT", "/v1/escola/config", TELA, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({
      avaliacao: EsquemaConfig, aviso_falta: z.boolean(), recado_whatsapp: z.boolean(), sabado: z.boolean(),
      // opcionais: tela antiga que não manda o campo não apaga o que já está gravado
      rematricula_bloqueia: z.boolean().optional(), mural_aprovacao: z.boolean().optional(), mural_resumo: z.boolean().optional(),
      inep_codigo: z.string().regex(/^\d{8}$/, "Código INEP tem 8 dígitos").nullable().optional(),
    }));
    const problemas = validarConfigAvaliacao(e.avaliacao);
    if (problemas.length) throw new ErroApi(422, "avaliacao", problemas.join(" "));
    await a.emTenant(s.tenantId, async (tx) => {
      const ja = await tx.selectFrom("esc_config").select("id").where("tenant_id", "=", s.tenantId).executeTakeFirst();
      const v = {
        avaliacao: JSON.stringify(e.avaliacao), aviso_falta: e.aviso_falta ? 1 : 0, recado_whatsapp: e.recado_whatsapp ? 1 : 0, sabado: e.sabado ? 1 : 0,
        };
      const extra = {
        ...(e.rematricula_bloqueia !== undefined ? { rematricula_bloqueia: e.rematricula_bloqueia ? 1 : 0 } : {}),
        ...(e.mural_aprovacao !== undefined ? { mural_aprovacao: e.mural_aprovacao ? 1 : 0 } : {}),
        ...(e.mural_resumo !== undefined ? { mural_resumo: e.mural_resumo ? 1 : 0 } : {}),
        ...(e.inep_codigo !== undefined ? { inep_codigo: e.inep_codigo } : {}),
      };
      if (ja) await tx.updateTable("esc_config").set({ ...v, ...extra, atualizado_em: a.agora() }).where("id", "=", ja.id).execute();
      else await tx.insertInto("esc_config").values({ id: uuidv7(), tenant_id: s.tenantId, ...v, rematricula_bloqueia: 0, mural_aprovacao: 0, mural_resumo: 1, inep_codigo: null, ...extra, ...a.controle() }).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "escola", acao: "config_avaliacao", entidade: "esc_config", entidadeId: s.tenantId, depois: e });
    });
    return c.json({ ok: true });
  });

  // ---------------- ano letivo ----------------
  const Periodo = z.object({ nome: z.string().trim().min(1).max(40), inicio: Data, fim: Data });
  cadastro("esc_ano", "/v1/escola/anos", z.object({ nome: z.string().trim().min(1).max(60), inicio: Data, fim: Data, periodos: z.array(Periodo).max(6), sem_aula: z.array(Data).max(200), minutos_por_dia: z.number().int().min(0).max(900), situacao: z.enum(["aberto", "fechado"]).default("aberto") }), {
    ordem: "inicio",
    serializar: (e) => ({ ...e, ...(e.periodos ? { periodos: JSON.stringify(e.periodos) } : {}), ...(e.sem_aula ? { sem_aula: JSON.stringify(e.sem_aula) } : {}) }),
    ler: (r) => ({ ...r, periodos: json(r.periodos as string, []), sem_aula: json(r.sem_aula as string, []) }),
    antes: async (_tx, _s, e) => {
      if (e.inicio && e.fim && (e.fim as string) < (e.inicio as string)) throw new ErroApi(422, "datas", "O fim do ano letivo vem antes do início.");
    },
  });
  /** Conta da LDB: dias letivos e horas do calendário. */
  rota("GET", "/v1/escola/anos/:id/calendario", LER, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const ano = await tx.selectFrom("esc_ano").selectAll().where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
      if (!ano) throw naoEncontrado("Ano letivo");
      const cfg = await configDaEscola(tx, s.tenantId);
      const livre = c.req.query("livre") === "1";
      const dias = contarDiasLetivos(ano.inicio, ano.fim, { sabado: cfg.sabado, semAula: json<string[]>(ano.sem_aula, []) });
      return { dias_letivos: dias, ...conferirCalendario({ diasLetivos: dias, minutosPorDia: ano.minutos_por_dia, livre }) };
    });
    return c.json(r);
  });

  // ---------------- cursos, séries, disciplinas, grade ----------------
  cadastro("esc_curso", "/v1/escola/cursos", z.object({ nome: z.string().trim().min(1).max(80), nivel: z.enum(NIVEIS), creditos_total: z.number().int().min(0).nullable().default(null), creditos_min: z.number().int().min(0).nullable().default(null), creditos_max: z.number().int().min(0).nullable().default(null), avaliacao: EsquemaConfig.nullable().default(null) }), {
    serializar: (e) => ({ ...e, ...("avaliacao" in e ? { avaliacao: e.avaliacao ? JSON.stringify(e.avaliacao) : null } : {}) }),
    ler: (r) => ({ ...r, avaliacao: json(r.avaliacao as string, null) }),
    antes: async (_tx, _s, e) => {
      if (e.avaliacao) {
        const p = validarConfigAvaliacao(e.avaliacao as ConfigAvaliacao);
        if (p.length) throw new ErroApi(422, "avaliacao", p.join(" "));
      }
    },
  });
  cadastro("esc_serie", "/v1/escola/series", z.object({ curso_id: z.uuid(), nome: z.string().trim().min(1).max(60), ordem: z.number().int().min(0).max(99), mensalidade: z.number().int().min(0).nullable().default(null) }), { ordem: "ordem", filtros: ["curso_id"] });
  cadastro("esc_disciplina", "/v1/escola/disciplinas", z.object({
    curso_id: z.uuid().nullable().default(null), nome: z.string().trim().min(1).max(80), sigla: z.string().trim().max(12).nullable().default(null), creditos: z.number().int().min(0).max(40).default(0), carga_horaria: z.number().int().min(0).nullable().default(null),
    semestre: z.number().int().min(0).max(20).default(0), optativa: z.boolean().default(false), pre_requisitos: z.array(z.uuid()).max(20).default([]), tipo_sala: z.string().trim().max(30).nullable().default(null), pesada: z.boolean().default(false),
  }), {
    filtros: ["curso_id"],
    serializar: (e) => ({ ...e, ...("optativa" in e ? { optativa: e.optativa ? 1 : 0 } : {}), ...("pesada" in e ? { pesada: e.pesada ? 1 : 0 } : {}), ...("pre_requisitos" in e ? { pre_requisitos: JSON.stringify(e.pre_requisitos) } : {}) }),
    ler: (r) => ({ ...r, optativa: r.optativa === 1, pesada: r.pesada === 1, pre_requisitos: json(r.pre_requisitos as string, []) }),
    antes: async (tx, s, e, id) => {
      if (!e.pre_requisitos || !(e.pre_requisitos as string[]).length) return;
      // sem ciclo na matriz (A pede B que pede A)
      const ds = await tx.selectFrom("esc_disciplina").select(["id", "nome", "pre_requisitos"]).where("tenant_id", "=", s.tenantId).where("apagado_em", "is", null).execute();
      const lista: DisciplinaCurso[] = ds.map((d) => ({ id: d.id, nome: d.nome, creditos: 0, semestre: 0, pre_requisitos: d.id === id ? (e.pre_requisitos as string[]) : json<string[]>(d.pre_requisitos, []) }));
      if (!id) lista.push({ id: "nova", nome: (e.nome as string) ?? "nova", creditos: 0, semestre: 0, pre_requisitos: e.pre_requisitos as string[] });
      const ciclo = cicloDePreRequisito(lista);
      if (ciclo) {
        const nome = new Map(lista.map((d) => [d.id, d.nome]));
        throw new ErroApi(422, "ciclo", `Pré-requisito em círculo: ${ciclo.map((x) => nome.get(x) ?? x).join(" → ")}.`);
      }
    },
  });
  rota("GET", "/v1/escola/series/:id/grade", LER, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    return c.json(await a.emTenant(s.tenantId, (tx) => tx.selectFrom("esc_grade").select(["disciplina_id", "aulas_semana"]).where("tenant_id", "=", s.tenantId).where("serie_id", "=", id).where("apagado_em", "is", null).execute()));
  });
  rota("PUT", "/v1/escola/series/:id/grade", TELA, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.array(z.object({ disciplina_id: z.uuid(), aulas_semana: z.number().int().min(0).max(40) })).max(60));
    await a.emTenant(s.tenantId, async (tx) => {
      await tx.deleteFrom("esc_grade").where("tenant_id", "=", s.tenantId).where("serie_id", "=", id).execute();
      for (const g of e.filter((x) => x.aulas_semana > 0)) await tx.insertInto("esc_grade").values({ id: uuidv7(), tenant_id: s.tenantId, serie_id: id, disciplina_id: g.disciplina_id, aulas_semana: g.aulas_semana, ...a.controle() }).execute();
    });
    return c.json({ ok: true });
  });
  /** Matriz do curso (faculdade): disciplinas por semestre com pré-requisitos e o total de créditos. */
  rota("GET", "/v1/escola/cursos/:id/matriz", LER, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const ds = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("esc_disciplina").selectAll().where("tenant_id", "=", s.tenantId).where("curso_id", "=", id).where("apagado_em", "is", null).orderBy("semestre").orderBy("nome").execute());
    const lista = ds.map((d) => ({ id: d.id, nome: d.nome, sigla: d.sigla, creditos: d.creditos, semestre: d.semestre, optativa: d.optativa === 1, pre_requisitos: json<string[]>(d.pre_requisitos, []) }));
    return c.json({ disciplinas: lista, creditos_obrigatorios: lista.filter((d) => !d.optativa).reduce((t, d) => t + d.creditos, 0) });
  });

  // ---------------- salas, tempos, professores ----------------
  cadastro("esc_sala", "/v1/escola/salas", z.object({ nome: z.string().trim().min(1).max(60), capacidade: z.number().int().min(0).nullable().default(null), tipo: z.string().trim().max(30).nullable().default(null) }));
  cadastro("esc_tempo", "/v1/escola/tempos", z.object({ turno: z.enum(["manha", "tarde", "noite", "integral"]), ordem: z.number().int().min(1).max(16), inicio: Hora, fim: Hora }), {
    ordem: "ordem",
    filtros: ["turno"],
    antes: async (_tx, _s, e) => {
      if (e.inicio && e.fim && (e.fim as string) <= (e.inicio as string)) throw new ErroApi(422, "horas", "O fim da aula vem antes do início.");
    },
  });
  cadastro("esc_professor", "/v1/escola/professores", z.object({
    usuario_id: z.uuid().nullable().default(null), nome: z.string().trim().min(1).max(80), telefone: z.string().trim().max(30).nullable().default(null), email: z.email().nullable().default(null),
    max_semana: z.number().int().min(0).max(80).nullable().default(null), max_dia: z.number().int().min(0).max(16).nullable().default(null), indisponivel: Slots.default([]), evitar: Slots.default([]), ativo: z.boolean().default(true),
  }), {
    serializar: (e) => ({ ...e, ...("indisponivel" in e ? { indisponivel: JSON.stringify(e.indisponivel) } : {}), ...("evitar" in e ? { evitar: JSON.stringify(e.evitar) } : {}), ...("ativo" in e ? { ativo: e.ativo ? 1 : 0 } : {}) }),
    ler: (r) => ({ ...r, indisponivel: json(r.indisponivel as string, []), evitar: json(r.evitar as string, []), ativo: r.ativo === 1 }),
  });

  // ---------------- turmas ----------------
  cadastro("esc_turma", "/v1/escola/turmas", z.object({
    ano_id: z.uuid(), curso_id: z.uuid().nullable().default(null), serie_id: z.uuid().nullable().default(null), nome: z.string().trim().min(1).max(60), turno: z.enum(["manha", "tarde", "noite", "integral"]),
    capacidade: z.number().int().min(0).nullable().default(null), sala_id: z.uuid().nullable().default(null), sem_janela: z.boolean().default(true), oferta: z.boolean().default(false), mensalidade: z.number().int().min(0).nullable().default(null),
  }), {
    filtros: ["ano_id", "serie_id", "curso_id"],
    serializar: (e) => ({ ...e, ...("sem_janela" in e ? { sem_janela: e.sem_janela ? 1 : 0 } : {}), ...("oferta" in e ? { oferta: e.oferta ? 1 : 0 } : {}) }),
    ler: (r) => ({ ...r, sem_janela: r.sem_janela === 1, oferta: r.oferta === 1 }),
  });
  rota("GET", "/v1/escola/turmas/:id/disciplinas", LER, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const r = await a.emTenant(s.tenantId, (tx) =>
      tx.selectFrom("esc_turma_disciplina as td").innerJoin("esc_disciplina as d", "d.id", "td.disciplina_id").leftJoin("esc_professor as p", "p.id", "td.professor_id")
        .select(["td.id", "td.disciplina_id", "d.nome as disciplina", "td.professor_id", "p.nome as professor", "td.aulas_semana", "td.dupla"])
        .where("td.tenant_id", "=", s.tenantId).where("td.turma_id", "=", id).where("td.apagado_em", "is", null).orderBy("d.nome").execute(),
    );
    return c.json(r.map((x) => ({ ...x, dupla: x.dupla === 1 })));
  });
  rota("PUT", "/v1/escola/turmas/:id/disciplinas", TELA, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.array(z.object({ disciplina_id: z.uuid(), professor_id: z.uuid().nullable(), aulas_semana: z.number().int().min(0).max(40), dupla: z.boolean().default(false) })).max(60));
    await a.emTenant(s.tenantId, async (tx) => {
      const ja = await tx.selectFrom("esc_turma_disciplina").select(["id", "disciplina_id"]).where("tenant_id", "=", s.tenantId).where("turma_id", "=", id).execute();
      const porDisc = new Map(ja.map((x) => [x.disciplina_id, x.id]));
      const manter = new Set<string>();
      for (const d of e) {
        const v = { professor_id: d.professor_id, aulas_semana: d.aulas_semana, dupla: d.dupla ? 1 : 0, apagado_em: null, atualizado_em: a.agora() };
        const atual = porDisc.get(d.disciplina_id);
        // o id da linha fica (o diário e as notas apontam para ele)
        if (atual) await tx.updateTable("esc_turma_disciplina").set(v).where("id", "=", atual).execute();
        else await tx.insertInto("esc_turma_disciplina").values({ id: uuidv7(), tenant_id: s.tenantId, turma_id: id, disciplina_id: d.disciplina_id, professor_id: d.professor_id, aulas_semana: d.aulas_semana, dupla: d.dupla ? 1 : 0, ...a.controle() }).execute();
        manter.add(d.disciplina_id);
      }
      for (const x of ja) if (!manter.has(x.disciplina_id)) await tx.updateTable("esc_turma_disciplina").set({ apagado_em: a.agora(), atualizado_em: a.agora() }).where("id", "=", x.id).execute();
    });
    return c.json({ ok: true });
  });
  /** Preenche as disciplinas da turma pela grade curricular da série (o professor a coordenação escolhe depois). */
  rota("POST", "/v1/escola/turmas/:id/da-grade", TELA, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const n = await a.emTenant(s.tenantId, async (tx) => {
      const t = await tx.selectFrom("esc_turma").select(["serie_id"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).executeTakeFirst();
      if (!t?.serie_id) throw new ErroApi(422, "sem_serie", "A turma não tem série; cadastre as disciplinas à mão.");
      const g = await tx.selectFrom("esc_grade").select(["disciplina_id", "aulas_semana"]).where("tenant_id", "=", s.tenantId).where("serie_id", "=", t.serie_id).where("apagado_em", "is", null).execute();
      const ja = new Set((await tx.selectFrom("esc_turma_disciplina").select("disciplina_id").where("turma_id", "=", id).where("apagado_em", "is", null).execute()).map((x) => x.disciplina_id));
      let n2 = 0;
      for (const x of g)
        if (!ja.has(x.disciplina_id)) {
          await tx.insertInto("esc_turma_disciplina").values({ id: uuidv7(), tenant_id: s.tenantId, turma_id: id, disciplina_id: x.disciplina_id, professor_id: null, aulas_semana: x.aulas_semana, dupla: 0, ...a.controle() }).execute();
          n2++;
        }
      return n2;
    });
    return c.json({ criadas: n });
  });

  // ---------------- matrícula ----------------
  const NovaMatricula = z.object({
    turma_id: z.uuid(),
    aluno_id: z.uuid().optional(),
    aluno: z.object({ nome: z.string().trim().min(2).max(120), telefone: z.string().trim().max(30).nullable().default(null), email: z.email().nullable().default(null), documento: z.string().trim().max(20).nullable().default(null) }).optional(),
    mensalidade: z.object({ valor: z.number().int().min(0), dia_vencimento: z.number().int().min(1).max(28), forma: z.enum(["boleto", "pix", "cartao", "dinheiro"]).default("boleto"), inicio: Data, meses: z.number().int().min(1).max(60).default(12) }).nullable().default(null),
    desconto_pct: z.number().int().min(0).max(100).default(0),
    bolsa_pct: z.number().int().min(0).max(100).default(0),
    motivo_desconto: z.string().trim().max(120).nullable().default(null),
    dar_acesso: z.boolean().default(true),
    /** matricular mesmo com mensalidade atrasada (a escola decide) */
    forcar: z.boolean().default(false),
  });
  /** Matrícula (mensalidade pela recorrência). Usada pela secretaria, pela rematrícula online e pela matrícula nova. */
  async function matricularTx(tx: Tx, s: { tenantId: string; usuarioId: string; loja?: string | null }, e: z.infer<typeof NovaMatricula>) {
    const t = await tx.selectFrom("esc_turma").selectAll().where("tenant_id", "=", s.tenantId).where("id", "=", e.turma_id).where("apagado_em", "is", null).executeTakeFirst();
    if (!t) throw naoEncontrado("Turma");
    let alunoId = e.aluno_id ?? null;
    if (alunoId) {
      const cl = await tx.selectFrom("cliente").select("id").where("tenant_id", "=", s.tenantId).where("id", "=", alunoId).where("apagado_em", "is", null).executeTakeFirst();
      if (!cl) throw naoEncontrado("Aluno");
    } else {
      alunoId = uuidv7();
      const al = e.aluno!;
      await tx.insertInto("cliente").values({ id: alunoId, tenant_id: s.tenantId, nome: al.nome, documento: al.documento, telefone: al.telefone, email: al.email, endereco_json: null, limite_credito: 0, bloqueado: 0, observacao: "Aluno", ativo: 1, busca: `${al.nome} ${al.documento ?? ""} ${al.telefone ?? ""}`.toLowerCase(), ...a.controle() }).execute();
    }
    const ja = await tx.selectFrom("esc_matricula").select("id").where("tenant_id", "=", s.tenantId).where("turma_id", "=", t.id).where("aluno_id", "=", alunoId).where("situacao", "=", "ativa").where("apagado_em", "is", null).executeTakeFirst();
    if (ja) throw new ErroApi(409, "ja_matriculado", "O aluno já está matriculado nesta turma.");
    if (t.capacidade != null) {
      const n = await tx.selectFrom("esc_matricula").select((eb) => eb.fn.countAll<number>().as("n")).where("tenant_id", "=", s.tenantId).where("turma_id", "=", t.id).where("situacao", "=", "ativa").where("apagado_em", "is", null).executeTakeFirstOrThrow();
      if (Number(n.n) >= t.capacidade) throw new ErroApi(409, "turma_cheia", "A turma está cheia.");
    }
    // rematrícula com mensalidade atrasada: avisa; a escola decide
    const atrasado = await tx.selectFrom("titulo_receber").select(["id"]).where("tenant_id", "=", s.tenantId).where("cliente_id", "=", alunoId).where("status", "=", "aberto").where("vencimento", "<", hoje()).executeTakeFirst();
    if (atrasado && !e.forcar) throw new ErroApi(409, "inadimplente", "O aluno tem mensalidade atrasada. Confirme para matricular assim mesmo.");
    const num = await tx.selectFrom("esc_matricula").select((eb) => eb.fn.max("numero").as("m")).where("tenant_id", "=", s.tenantId).executeTakeFirst();
    const id = uuidv7();
    let recorrenciaId: string | null = null;
    const mens = e.mensalidade;
    if (mens && mens.valor > 0) {
      const valor = Math.round((mens.valor * (100 - e.desconto_pct - e.bolsa_pct)) / 100);
      if (valor > 0) {
        recorrenciaId = uuidv7();
        const loja = s.loja ?? (await tx.selectFrom("loja").select("id").where("tenant_id", "=", s.tenantId).executeTakeFirstOrThrow()).id;
        const fim = (() => {
          const d = new Date(`${mens.inicio}T12:00:00Z`);
          d.setUTCMonth(d.getUTCMonth() + mens.meses - 1);
          return d.toISOString().slice(0, 10);
        })();
        await tx.insertInto("recorrencia").values({ id: recorrenciaId, tenant_id: s.tenantId, loja_id: loja, cliente_id: alunoId, descricao: `Mensalidade ${t.nome}`, valor, periodicidade: "mensal", dia_vencimento: mens.dia_vencimento, forma: mens.forma, status: "ativa", inicio: mens.inicio, fim, proximo_vencimento: primeiroVencimento(mens.inicio, mens.dia_vencimento), produto_id: null, observacao: e.motivo_desconto ? `Desconto: ${e.motivo_desconto}` : null, cancelada_em: null, shape: null, shape_ate: null, shape_link: null, ...a.controle() }).execute();
        await gerarTitulosRecorrentes(a, tx, s.tenantId, recorrenciaId);
      }
    }
    await tx.insertInto("esc_matricula").values({ id, tenant_id: s.tenantId, ano_id: t.ano_id, aluno_id: alunoId, turma_id: t.id, numero: Number(num?.m ?? 0) + 1, situacao: "ativa", recorrencia_id: recorrenciaId, desconto_pct: e.desconto_pct, bolsa_pct: e.bolsa_pct, motivo_desconto: e.motivo_desconto, data: hoje(), encerrada_em: null, ...a.controle() }).execute();
    await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "escola", acao: "matricular", entidade: "esc_matricula", entidadeId: id, depois: { turma: t.nome, desconto_pct: e.desconto_pct, bolsa_pct: e.bolsa_pct } });
    return { id, aluno_id: alunoId, recorrencia_id: recorrenciaId, numero: Number(num?.m ?? 0) + 1 };
  }
  rota("POST", "/v1/escola/matriculas", TELA, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, NovaMatricula);
    if (!e.aluno_id && !e.aluno) throw new ErroApi(422, "aluno", "Escolha o aluno ou cadastre um novo.");
    if (e.desconto_pct + e.bolsa_pct > 100) throw new ErroApi(422, "desconto", "Desconto e bolsa somados passam de 100%.");
    const r = await a.emTenant(s.tenantId, (tx) => matricularTx(tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, loja: s.acesso.lojas[0] ?? null }, e));
    // um login por aluno (área do aluno): só se o aluno ainda não tem e há contato
    let acesso = null;
    if (e.dar_acesso) {
      const tem = await a.semTenant((tx) => tx.selectFrom("area_cliente").select("id").where("tenant_id", "=", s.tenantId).where("cliente_id", "=", r.aluno_id).executeTakeFirst());
      if (!tem) acesso = await o.darAcesso(s, r.aluno_id).catch(() => null);
    }
    return c.json({ ...r, acesso }, 201);
  });

  rota("GET", "/v1/escola/matriculas", LER, async (c) => {
    const s = c.get("sessao");
    const turma = c.req.query("turma_id");
    const aluno = c.req.query("aluno_id");
    const r = await a.emTenant(s.tenantId, (tx) => {
      let q = tx.selectFrom("esc_matricula as m").innerJoin("cliente as cl", "cl.id", "m.aluno_id").innerJoin("esc_turma as t", "t.id", "m.turma_id")
        .select(["m.id", "m.numero", "m.situacao", "m.aluno_id", "cl.nome as aluno", "cl.telefone", "m.turma_id", "t.nome as turma", "m.ano_id", "m.desconto_pct", "m.bolsa_pct", "m.recorrencia_id", "m.data"])
        .where("m.tenant_id", "=", s.tenantId).where("m.apagado_em", "is", null);
      if (turma) q = q.where("m.turma_id", "=", turma);
      if (aluno) q = q.where("m.aluno_id", "=", aluno);
      return q.orderBy("cl.nome").execute();
    });
    return c.json(r);
  });
  /** Trancar, transferir, cancelar ou concluir: a mensalidade para junto (a recorrência é cancelada). */
  rota("PATCH", "/v1/escola/matriculas/:id", TELA, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ situacao: z.enum(SITUACOES_MATRICULA) }));
    await a.emTenant(s.tenantId, async (tx) => {
      const m = await tx.selectFrom("esc_matricula").selectAll().where("tenant_id", "=", s.tenantId).where("id", "=", id).executeTakeFirst();
      if (!m) throw naoEncontrado("Matrícula");
      await tx.updateTable("esc_matricula").set({ situacao: e.situacao, encerrada_em: e.situacao === "ativa" ? null : a.agora(), atualizado_em: a.agora() }).where("id", "=", id).execute();
      if (e.situacao !== "ativa" && m.recorrencia_id) await tx.updateTable("recorrencia").set({ status: "cancelada", cancelada_em: a.agora(), atualizado_em: a.agora() }).where("id", "=", m.recorrencia_id).where("status", "=", "ativa").execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "escola", acao: "matricula_situacao", entidade: "esc_matricula", entidadeId: id, antes: { situacao: m.situacao }, depois: { situacao: e.situacao } });
    });
    return c.json({ ok: true });
  });

  /** Declaração de matrícula (e de frequência): dados para a página de impressão com o cabeçalho da escola. */
  rota("GET", "/v1/escola/matriculas/:id/declaracao", TELA, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const m = await tx.selectFrom("esc_matricula as m").innerJoin("cliente as cl", "cl.id", "m.aluno_id").innerJoin("esc_turma as t", "t.id", "m.turma_id").innerJoin("esc_ano as an", "an.id", "m.ano_id")
        .select(["m.numero", "m.situacao", "m.data", "m.aluno_id", "cl.nome as aluno", "cl.documento", "t.nome as turma", "t.turno", "an.nome as ano"]).where("m.tenant_id", "=", s.tenantId).where("m.id", "=", id).executeTakeFirst();
      if (!m) throw naoEncontrado("Matrícula");
      const emp = await tx.selectFrom("tenant").select(["nome", "documento"]).where("id", "=", s.tenantId).executeTakeFirstOrThrow();
      const loja = await tx.selectFrom("loja").selectAll().where("tenant_id", "=", s.tenantId).executeTakeFirst();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "escola", acao: "declaracao_matricula", entidade: "esc_matricula", entidadeId: id });
      return { escola: emp.nome, cnpj: emp.documento, endereco: (loja as { endereco?: string | null } | undefined)?.endereco ?? null, ...m, emitida: hoje() };
    });
    return c.json(r);
  });

  /** Boletim do aluno no ano: por disciplina, a média de cada período, a frequência e a situação. */
  rota("GET", "/v1/escola/alunos/:id/boletim", LER, async (c) => {
    const s = c.get("sessao");
    return c.json(await boletimDoAluno(s.tenantId, idDaRota(c), c.req.query("ano_id") ?? null));
  });

  async function boletimDoAluno(tenantId: string, alunoId: string, anoId: string | null) {
    return a.emTenant(tenantId, async (tx) => {
      let qm = tx.selectFrom("esc_matricula as m").innerJoin("esc_turma as t", "t.id", "m.turma_id").select(["m.id", "m.turma_id", "m.ano_id", "m.situacao", "t.nome as turma", "t.curso_id", "t.serie_id"]).where("m.tenant_id", "=", tenantId).where("m.aluno_id", "=", alunoId).where("m.apagado_em", "is", null);
      if (anoId) qm = qm.where("m.ano_id", "=", anoId);
      const mats = await qm.execute();
      const out = [];
      for (const m of mats) {
        let cursoId = m.curso_id;
        if (!cursoId && m.serie_id) cursoId = (await tx.selectFrom("esc_serie").select("curso_id").where("id", "=", m.serie_id).executeTakeFirst())?.curso_id ?? null;
        const cfg = (await configDaEscola(tx, tenantId, cursoId)).avaliacao;
        const tds = await tx.selectFrom("esc_turma_disciplina as td").innerJoin("esc_disciplina as d", "d.id", "td.disciplina_id").select(["td.id", "d.nome", "d.creditos"]).where("td.turma_id", "=", m.turma_id).where("td.apagado_em", "is", null).orderBy("d.nome").execute();
        const disciplinas = [];
        for (const td of tds) {
          const avs = await tx.selectFrom("esc_avaliacao").selectAll().where("tenant_id", "=", tenantId).where("td_id", "=", td.id).where("apagado_em", "is", null).execute();
          const notas = avs.length ? await tx.selectFrom("esc_nota").selectAll().where("tenant_id", "=", tenantId).where("matricula_id", "=", m.id).where("avaliacao_id", "in", avs.map((x) => x.id)).execute() : [];
          const nota = new Map(notas.map((n) => [n.avaliacao_id, n]));
          const valor = (avId: string) => {
            const n = nota.get(avId);
            if (!n) return null;
            if (n.valor != null) return n.valor / 100;
            return n.conceito ? notaDoConceito(n.conceito, cfg.conceitos) : null;
          };
          const medias: (number | null)[] = [];
          for (let p = 1; p <= cfg.periodos; p++) medias.push(mediaDoPeriodo(avs.filter((x) => x.periodo === p && x.final !== 1).map((x) => ({ nota: valor(x.id), peso: x.peso, recuperacao: x.recuperacao === 1 })), cfg.casas));
          const final = avs.find((x) => x.final === 1);
          const aulas = await tx.selectFrom("esc_aula_dada").select("id").where("tenant_id", "=", tenantId).where("td_id", "=", td.id).where("chamada_feita", "=", 1).execute();
          const faltas = aulas.length ? await tx.selectFrom("esc_frequencia").select((eb) => eb.fn.countAll<number>().as("n")).where("tenant_id", "=", tenantId).where("matricula_id", "=", m.id).where("aula_id", "in", aulas.map((x) => x.id)).where("presenca", "=", "F").where("justificada", "=", 0).executeTakeFirstOrThrow() : { n: 0 };
          const sit = situacaoNaDisciplina(cfg, { medias, aulas_dadas: aulas.length, faltas: Number(faltas.n), recuperacao_final: final ? valor(final.id) : null });
          const pareceres = notas.filter((n) => n.parecer).map((n) => n.parecer!);
          disciplinas.push({ td_id: td.id, disciplina: td.nome, creditos: td.creditos, medias, ...sit, aulas_dadas: aulas.length, faltas: Number(faltas.n), pareceres });
        }
        out.push({ matricula_id: m.id, turma: m.turma, ano_id: m.ano_id, situacao_matricula: m.situacao, tipo: cfg.tipo, parecer: cfg.parecer_descritivo, disciplinas });
      }
      return out;
    });
  }

  return { boletimDoAluno, matricularTx };
}
