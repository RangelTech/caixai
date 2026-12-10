/**
 * Horário de aula (spec 91 §4): monta o problema do ano/turno, chama o serviço apartado do gerador (OR-Tools CP-SAT),
 * confere a grade com o verificador independente do core e guarda como rascunho. Ajuste à mão é conferido na hora
 * (não deixa pôr professor em duas turmas). Só grade sem conflito é publicada; a publicada vale para a área do aluno e
 * para "Minhas aulas" do professor.
 * Faculdade: turmas ofertadas do mesmo curso e semestre viram um grupo (as obrigatórias do semestre não se chocam).
 */
import { custoHorario, diagnosticarHorario, nomeDoSlot, uuidv7, verificarHorario, type AlocacaoHorario, type InstanciaHorario } from "@caixai/core";
import type { Tx } from "@caixai/db";
import { z } from "zod";
import type { Contexto } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { auditar } from "../servicos/empresa.js";
import type { ModeloIa } from "../servicos/ia.js";
import { configDaEscola } from "./escola.js";

export interface OpcoesHorario {
  /** Serviço `apps/horario` (rede interna). Sem ele, o gerador avisa que não está ligado. */
  url: string;
  token?: string;
  fetch?: typeof fetch;
}

export const TURNOS = ["manha", "tarde", "noite", "integral"] as const;
const json = <T>(t: string | null | undefined, p: T): T => {
  try {
    return t ? (JSON.parse(t) as T) : p;
  } catch {
    return p;
  }
};

/** "manha-4-1" → slot da grade do turno (dia * tempos + ordem - 1). */
export const slotDaMarca = (marca: string, turno: string, tempos: number): number | null => {
  const m = /^(manha|tarde|noite|integral)-([0-6])-(\d{1,2})$/.exec(marca);
  if (!m || m[1] !== turno) return null;
  const ordem = Number(m[3]);
  if (ordem < 1 || ordem > tempos) return null;
  return Number(m[2]) * tempos + ordem - 1;
};

/** Monta o problema do gerador a partir do cadastro (o mesmo JSON do core e do serviço Python). */
export async function montarInstancia(tx: Tx, tenantId: string, anoId: string, turno: string) {
  const cfg = await configDaEscola(tx, tenantId);
  const tempos = await tx.selectFrom("esc_tempo").select(["ordem", "inicio", "fim"]).where("tenant_id", "=", tenantId).where("turno", "=", turno).where("apagado_em", "is", null).orderBy("ordem").execute();
  const turmas = await tx.selectFrom("esc_turma").selectAll().where("tenant_id", "=", tenantId).where("ano_id", "=", anoId).where("turno", "=", turno).where("apagado_em", "is", null).execute();
  const tds = turmas.length
    ? await tx.selectFrom("esc_turma_disciplina as td").innerJoin("esc_disciplina as d", "d.id", "td.disciplina_id")
      .select(["td.id", "td.turma_id", "td.disciplina_id", "td.professor_id", "td.aulas_semana", "td.dupla", "d.nome", "d.tipo_sala", "d.pesada", "d.semestre", "d.optativa", "d.curso_id"])
      .where("td.tenant_id", "=", tenantId).where("td.turma_id", "in", turmas.map((t) => t.id)).where("td.apagado_em", "is", null).execute()
    : [];
  const profIds = [...new Set(tds.map((x) => x.professor_id).filter((x): x is string => !!x))];
  const profs = profIds.length ? await tx.selectFrom("esc_professor").selectAll().where("tenant_id", "=", tenantId).where("id", "in", profIds).execute() : [];
  const salas = await tx.selectFrom("esc_sala").select(["id", "nome", "tipo"]).where("tenant_id", "=", tenantId).where("apagado_em", "is", null).execute();
  const dias = cfg.sabado ? 6 : 5;
  const nT = tempos.length;
  const pendencias: string[] = [];
  if (!nT) pendencias.push("Cadastre os tempos de aula deste turno.");
  for (const td of tds) if (!td.professor_id) pendencias.push(`${td.nome} (${turmas.find((t) => t.id === td.turma_id)?.nome}): sem professor.`);
  const grupoDe = new Map<string, string>();
  const turmasInst: InstanciaHorario["turmas"] = [];
  for (const t of turmas) {
    if (t.oferta === 1) {
      // faculdade/curso livre: obrigatória do mesmo curso e semestre = um grupo de alunos
      const td = tds.find((x) => x.turma_id === t.id);
      const g = td && td.optativa !== 1 && td.curso_id && td.semestre ? `grupo:${td.curso_id}:${td.semestre}` : t.id;
      grupoDe.set(t.id, g);
      if (!turmasInst.some((x) => x.id === g)) turmasInst.push({ id: g, nome: g.startsWith("grupo:") ? `${td!.semestre}º semestre` : t.nome, sem_janela: false, sala: null });
    } else {
      grupoDe.set(t.id, t.id);
      turmasInst.push({ id: t.id, nome: t.nome, sem_janela: t.sem_janela === 1, sala: t.sala_id });
    }
  }
  const inst: InstanciaHorario = {
    dias,
    tempos: nT,
    turmas: turmasInst,
    professores: profs.map((p) => ({
      id: p.id,
      nome: p.nome,
      indisponivel: json<string[]>(p.indisponivel, []).map((m) => slotDaMarca(m, turno, nT)).filter((x): x is number => x != null),
      evitar: json<string[]>(p.evitar, []).map((m) => slotDaMarca(m, turno, nT)).filter((x): x is number => x != null),
      max_semana: p.max_semana,
      max_dia: p.max_dia,
    })),
    salas: salas.map((s) => ({ id: s.id, nome: s.nome, tipo: s.tipo })),
    aulas: tds.filter((x) => x.professor_id && x.aulas_semana > 0).map((x) => ({
      id: x.id,
      turma: grupoDe.get(x.turma_id) ?? x.turma_id,
      disciplina: x.disciplina_id,
      nome: `${x.nome}${grupoDe.get(x.turma_id) !== x.turma_id ? ` (${turmas.find((t) => t.id === x.turma_id)?.nome})` : ""}`,
      professor: x.professor_id!,
      quantidade: x.aulas_semana,
      tipo_sala: x.tipo_sala,
      pesada: x.pesada === 1,
      dupla: x.dupla === 1,
    })),
  };
  return { inst, tempos, pendencias };
}

export function registrarEscolaHorario({ a, rota, corpo, idDaRota }: Contexto, o: { horario: OpcoesHorario | null; modeloDa?: (tenantId: string) => Promise<ModeloIa | null> }) {
  const TELA = { tela: "escola_horario" } as const;
  const LER = { telas: ["escola", "escola_horario", "escola_diario"] } as const;

  rota("GET", "/v1/escola/horario/instancia", TELA, async (c) => {
    const s = c.get("sessao");
    const q = z.object({ ano_id: z.uuid(), turno: z.enum(TURNOS) }).parse({ ano_id: c.req.query("ano_id"), turno: c.req.query("turno") });
    const r = await a.emTenant(s.tenantId, (tx) => montarInstancia(tx, s.tenantId, q.ano_id, q.turno));
    return c.json({ ...r, diagnostico: diagnosticarHorario(r.inst) });
  });

  /** Gera pelo serviço apartado; o resultado só é guardado depois de passar pelo verificador do core. */
  rota("POST", "/v1/escola/horario/gerar", TELA, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ ano_id: z.uuid(), turno: z.enum(TURNOS), tempo_max_s: z.number().int().min(5).max(120).default(60), base_versao_id: z.uuid().nullable().default(null), nome: z.string().trim().max(60).nullable().default(null) }));
    if (!o.horario) throw new ErroApi(503, "sem_gerador", "O gerador de horário não está ligado neste servidor.");
    const { inst, pendencias } = await a.emTenant(s.tenantId, (tx) => montarInstancia(tx, s.tenantId, e.ano_id, e.turno));
    if (!inst.tempos || !inst.aulas.length) throw new ErroApi(422, "incompleto", pendencias[0] ?? "Cadastre as turmas, as disciplinas e os professores antes de gerar.");
    // aulas travadas da versão base (a coordenação travou; o gerador não mexe)
    if (e.base_versao_id) {
      const tr = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("esc_horario_aula").select(["td_id", "slot", "sala_id"]).where("tenant_id", "=", s.tenantId).where("versao_id", "=", e.base_versao_id!).where("travada", "=", 1).execute());
      inst.travadas = tr.map((x) => ({ aula: x.td_id, slot: x.slot, sala: x.sala_id }));
    }
    const diag = diagnosticarHorario(inst);
    if (diag.length) throw new ErroApi(422, "impossivel", `Não dá para montar o horário: ${diag.join(" ")}`, { travas: diag, pendencias });
    let r: Response;
    try {
      r = await (o.horario.fetch ?? fetch)(`${o.horario.url.replace(/\/$/, "")}/resolver`, { method: "POST", headers: { "content-type": "application/json", ...(o.horario.token ? { "x-horario-token": o.horario.token } : {}) }, body: JSON.stringify({ instancia: inst, tempo_max_s: e.tempo_max_s }), signal: AbortSignal.timeout((e.tempo_max_s + 60) * 1000) });
    } catch {
      throw new ErroApi(503, "gerador_fora", "O gerador de horário não respondeu. Tente de novo em instantes.");
    }
    if (r.status === 429) throw new ErroApi(429, "gerador_ocupado", "O gerador está ocupado com outra escola. Tente em instantes.");
    if (!r.ok) throw new ErroApi(503, "gerador_falhou", "O gerador de horário falhou. Tente de novo.");
    const res = (await r.json()) as { situacao: string; alocacoes: AlocacaoHorario[]; custo: Record<string, number>; travas: string[]; segundos: number; mensagem: string };
    if (res.situacao === "inviavel") throw new ErroApi(422, "impossivel", `Não existe horário com todas as regras. O que trava: ${res.travas.join("; ") || "regras demais juntas"}.`, { travas: res.travas });
    if (res.situacao !== "otimo" && res.situacao !== "viavel") throw new ErroApi(422, "sem_solucao", res.mensagem || "Não achou um horário no tempo limite.");
    // o verificador independente tem a última palavra
    const conflitos = verificarHorario(inst, res.alocacoes);
    if (conflitos.length) throw new ErroApi(503, "gerador_errou", "O horário gerado não passou na conferência e não foi salvo.", { conflitos });
    const custo = custoHorario(inst, res.alocacoes);
    const id = uuidv7();
    await a.emTenant(s.tenantId, async (tx) => {
      const n = await tx.selectFrom("esc_horario_versao").select((eb) => eb.fn.countAll<number>().as("n")).where("tenant_id", "=", s.tenantId).where("ano_id", "=", e.ano_id).executeTakeFirstOrThrow();
      await tx.insertInto("esc_horario_versao").values({ id, tenant_id: s.tenantId, ano_id: e.ano_id, nome: e.nome ?? `Versão ${Number(n.n) + 1}`, situacao: "rascunho", turno: e.turno, custo: JSON.stringify({ ...custo, otimo: res.situacao === "otimo", segundos: res.segundos }), mensagem: null, gerado_em: a.agora(), publicado_em: null, ...a.controle() }).execute();
      const travadas = new Set((inst.travadas ?? []).map((t) => `${t.aula}:${t.slot}`));
      for (const x of res.alocacoes) await tx.insertInto("esc_horario_aula").values({ id: uuidv7(), tenant_id: s.tenantId, versao_id: id, td_id: x.aula, slot: x.slot, sala_id: x.sala, travada: travadas.has(`${x.aula}:${x.slot}`) ? 1 : 0, ...a.controle() }).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "escola_horario", acao: "gerar_horario", entidade: "esc_horario_versao", entidadeId: id, depois: { turno: e.turno, aulas: res.alocacoes.length, custo } });
    });
    return c.json({ id, situacao: res.situacao, custo, segundos: res.segundos }, 201);
  });

  rota("GET", "/v1/escola/horario/versoes", LER, async (c) => {
    const s = c.get("sessao");
    const ano = c.req.query("ano_id");
    const r = await a.emTenant(s.tenantId, (tx) => {
      let q = tx.selectFrom("esc_horario_versao").select(["id", "nome", "situacao", "turno", "custo", "gerado_em", "publicado_em", "ano_id"]).where("tenant_id", "=", s.tenantId).where("apagado_em", "is", null);
      if (ano) q = q.where("ano_id", "=", ano);
      return q.orderBy("gerado_em", "desc").execute();
    });
    return c.json(r.map((v) => ({ ...v, custo: json(v.custo, null) })));
  });

  /** Uma versão: a grade, os nomes e a conferência das regras (sempre recalculada). */
  async function versaoCompleta(tenantId: string, id: string) {
    return a.emTenant(tenantId, async (tx) => {
      const v = await tx.selectFrom("esc_horario_versao").selectAll().where("tenant_id", "=", tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
      if (!v) throw naoEncontrado("Versão do horário");
      const { inst, tempos } = await montarInstancia(tx, tenantId, v.ano_id, v.turno ?? "manha");
      const aulas = await tx.selectFrom("esc_horario_aula").select(["id", "td_id", "slot", "sala_id", "travada"]).where("tenant_id", "=", tenantId).where("versao_id", "=", id).execute();
      const aloc = aulas.map((x) => ({ aula: x.td_id, slot: x.slot, sala: x.sala_id }));
      const tds = aulas.length ? await tx.selectFrom("esc_turma_disciplina as td").innerJoin("esc_disciplina as d", "d.id", "td.disciplina_id").innerJoin("esc_turma as t", "t.id", "td.turma_id").leftJoin("esc_professor as p", "p.id", "td.professor_id").select(["td.id", "d.nome as disciplina", "t.id as turma_id", "t.nome as turma", "p.id as professor_id", "p.nome as professor"]).where("td.id", "in", [...new Set(aulas.map((x) => x.td_id))]).execute() : [];
      const porTd = new Map(tds.map((t) => [t.id, t]));
      const salas = new Map(inst.salas.map((x) => [x.id, x.nome]));
      return {
        versao: { ...v, custo: json(v.custo, null) },
        dias: inst.dias,
        tempos: tempos.map((t) => ({ ordem: t.ordem, inicio: t.inicio, fim: t.fim })),
        aulas: aulas.map((x) => ({ ...(porTd.get(x.td_id) ?? {}), id: x.id, td_id: x.td_id, slot: x.slot, dia: Math.floor(x.slot / inst.tempos), ordem: (x.slot % inst.tempos) + 1, sala_id: x.sala_id, sala: x.sala_id ? (salas.get(x.sala_id) ?? null) : null, travada: x.travada === 1 })),
        conflitos: verificarHorario(inst, aloc),
        custo: custoHorario(inst, aloc),
      };
    });
  }
  rota("GET", "/v1/escola/horario/versoes/:id", LER, async (c) => {
    const s = c.get("sessao");
    return c.json(await versaoCompleta(s.tenantId, idDaRota(c)));
  });

  /** Ajuste à mão: move (e/ou trava) uma aula. Conferido na hora: com conflito, nada muda e a resposta diz qual. */
  rota("PATCH", "/v1/escola/horario/versoes/:id/aulas/:aula", TELA, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const aulaId = z.uuid().parse(c.req.param("aula"));
    const e = await corpo(c, z.object({ slot: z.number().int().min(0).max(111).optional(), sala_id: z.uuid().nullable().optional(), travada: z.boolean().optional() }));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const v = await tx.selectFrom("esc_horario_versao").selectAll().where("tenant_id", "=", s.tenantId).where("id", "=", id).executeTakeFirst();
      if (!v) throw naoEncontrado("Versão do horário");
      if (v.situacao === "publicado") throw new ErroApi(409, "publicado", "Esta versão está publicada. Faça uma cópia para ajustar.");
      const aulas = await tx.selectFrom("esc_horario_aula").select(["id", "td_id", "slot", "sala_id"]).where("tenant_id", "=", s.tenantId).where("versao_id", "=", id).execute();
      const alvo = aulas.find((x) => x.id === aulaId);
      if (!alvo) throw naoEncontrado("Aula");
      const novo = { slot: e.slot ?? alvo.slot, sala: e.sala_id !== undefined ? e.sala_id : alvo.sala_id };
      const { inst } = await montarInstancia(tx, s.tenantId, v.ano_id, v.turno ?? "manha");
      const antes = verificarHorario(inst, aulas.map((x) => ({ aula: x.td_id, slot: x.slot, sala: x.sala_id }))).length;
      const depois = verificarHorario(inst, aulas.map((x) => (x.id === aulaId ? { aula: x.td_id, slot: novo.slot, sala: novo.sala } : { aula: x.td_id, slot: x.slot, sala: x.sala_id })));
      // a mudança não pode criar conflito novo
      if (depois.length > antes) throw new ErroApi(409, "conflito", depois.map((x) => x.mensagem).join(" "), { conflitos: depois });
      await tx.updateTable("esc_horario_aula").set({ slot: novo.slot, sala_id: novo.sala, ...(e.travada !== undefined ? { travada: e.travada ? 1 : 0 } : {}), atualizado_em: a.agora() }).where("id", "=", aulaId).execute();
      return { ok: true, onde: nomeDoSlot(inst, novo.slot) };
    });
    return c.json(r);
  });

  /** Publica: só sem conflito. A publicada anterior do mesmo ano e turno volta a rascunho. */
  rota("POST", "/v1/escola/horario/versoes/:id/publicar", TELA, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const v = await versaoCompleta(s.tenantId, id);
    if (v.conflitos.length) throw new ErroApi(409, "conflito", `Ainda há ${v.conflitos.length} conflito(s): ${v.conflitos[0]!.mensagem}`, { conflitos: v.conflitos });
    if (!v.aulas.length) throw new ErroApi(422, "vazio", "Esta versão não tem aulas.");
    await a.emTenant(s.tenantId, async (tx) => {
      await tx.updateTable("esc_horario_versao").set({ situacao: "rascunho", publicado_em: null, atualizado_em: a.agora() }).where("tenant_id", "=", s.tenantId).where("ano_id", "=", v.versao.ano_id).where("turno", "=", v.versao.turno).where("situacao", "=", "publicado").execute();
      await tx.updateTable("esc_horario_versao").set({ situacao: "publicado", publicado_em: a.agora(), atualizado_em: a.agora() }).where("id", "=", id).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "escola_horario", acao: "publicar_horario", entidade: "esc_horario_versao", entidadeId: id });
    });
    return c.json({ ok: true });
  });

  // ---------------- o Sócio traduz a regra dita em português (spec 91 §1.3) ----------------
  const Acao = z.object({ tipo: z.enum(["indisponivel", "evitar", "max_dia", "max_semana"]), professor_id: z.uuid(), marcas: z.array(z.string().regex(/^(manha|tarde|noite|integral)-[0-6]-([1-9]|1[0-6])$/)).max(120).default([]), valor: z.number().int().min(0).max(80).nullable().default(null) });
  /** Entende a regra e devolve uma PROPOSTA (nada muda até a coordenação aplicar). */
  rota("POST", "/v1/escola/horario/regra", TELA, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ texto: z.string().trim().min(3).max(1000) }));
    const modelo = o.modeloDa ? await o.modeloDa(s.tenantId) : null;
    if (!modelo) throw new ErroApi(503, "sem_ia", "O Sócio ainda não está ligado neste servidor.");
    const { profs, turnos } = await a.emTenant(s.tenantId, async (tx) => ({
      profs: await tx.selectFrom("esc_professor").select(["id", "nome"]).where("tenant_id", "=", s.tenantId).where("apagado_em", "is", null).execute(),
      turnos: await tx.selectFrom("esc_tempo").select(["turno", "ordem", "inicio"]).where("tenant_id", "=", s.tenantId).where("apagado_em", "is", null).orderBy("turno").orderBy("ordem").execute(),
    }));
    const sistema = [
      "Você traduz regras de horário escolar ditas em português para JSON. Responda SÓ com um objeto JSON, sem texto fora dele.",
      'Formato: {"acoes":[{"tipo":"indisponivel|evitar|max_dia|max_semana","professor_id":"<id>","marcas":["<turno>-<dia>-<ordem>"],"valor":<número ou null>}],"explicacao":"<uma frase em português>"}',
      "Marca de horário: turno (manha, tarde, noite, integral) - dia (0 = segunda ... 4 = sexta, 5 = sábado) - ordem da aula (1 = primeira). Ex.: sexta na 1ª aula da manhã = manha-4-1.",
      "indisponivel = o professor não pode dar aula naqueles horários; evitar = prefere não (o gerador tenta); max_dia/max_semana = limite de aulas (use valor, marcas vazio).",
      "Dia inteiro: liste todas as aulas daquele turno no dia. Se não entender ou o professor não existir, devolva acoes vazio e explique.",
      `Professores: ${JSON.stringify(profs)}`,
      `Tempos de aula por turno: ${JSON.stringify(turnos)}`,
    ].join("\n");
    let txt = "";
    for await (const p of modelo.responder([{ role: "system", content: sistema }, { role: "user", content: e.texto }])) if (typeof p === "string") txt += p;
    const m = /\{[\s\S]*\}/.exec(txt);
    let bruto: { acoes?: unknown[]; explicacao?: string } = {};
    try {
      bruto = m ? JSON.parse(m[0]) : {};
    } catch {
      bruto = {};
    }
    const validos = new Set(profs.map((p) => p.id));
    const acoes = (bruto.acoes ?? []).map((x) => Acao.safeParse(x)).filter((r) => r.success && validos.has(r.data.professor_id)).map((r) => r.data!);
    const nome = new Map(profs.map((p) => [p.id, p.nome]));
    return c.json({ acoes: acoes.map((x) => ({ ...x, professor: nome.get(x.professor_id) })), explicacao: typeof bruto.explicacao === "string" ? bruto.explicacao.slice(0, 400) : acoes.length ? "" : "Não entendi a regra. Diga o nome do professor e o dia ou a aula." });
  });
  /** Aplica a proposta confirmada: junta as marcas na disponibilidade do professor ou ajusta o limite. */
  rota("POST", "/v1/escola/horario/regra/aplicar", TELA, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ acoes: z.array(Acao).min(1).max(20) }));
    await a.emTenant(s.tenantId, async (tx) => {
      for (const x of e.acoes) {
        const p = await tx.selectFrom("esc_professor").select(["id", "indisponivel", "evitar"]).where("tenant_id", "=", s.tenantId).where("id", "=", x.professor_id).where("apagado_em", "is", null).executeTakeFirst();
        if (!p) throw naoEncontrado("Professor");
        if (x.tipo === "indisponivel" || x.tipo === "evitar") {
          const atual = json<string[]>(x.tipo === "indisponivel" ? p.indisponivel : p.evitar, []);
          const novo = JSON.stringify([...new Set([...atual, ...x.marcas])]);
          await tx.updateTable("esc_professor").set({ ...(x.tipo === "indisponivel" ? { indisponivel: novo } : { evitar: novo }), atualizado_em: a.agora() }).where("id", "=", p.id).execute();
        } else await tx.updateTable("esc_professor").set({ ...(x.tipo === "max_dia" ? { max_dia: x.valor } : { max_semana: x.valor }), atualizado_em: a.agora() }).where("id", "=", p.id).execute();
      }
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "escola_horario", acao: "regra_socio", entidade: "esc_professor", entidadeId: e.acoes[0]!.professor_id, depois: e.acoes });
    });
    return c.json({ ok: true, aplicadas: e.acoes.length });
  });

  /** Cópia de uma versão (para ajustar a publicada sem mexer no que os alunos veem). */
  rota("POST", "/v1/escola/horario/versoes/:id/copiar", TELA, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const novo = uuidv7();
    await a.emTenant(s.tenantId, async (tx) => {
      const v = await tx.selectFrom("esc_horario_versao").selectAll().where("tenant_id", "=", s.tenantId).where("id", "=", id).executeTakeFirst();
      if (!v) throw naoEncontrado("Versão do horário");
      await tx.insertInto("esc_horario_versao").values({ id: novo, tenant_id: s.tenantId, ano_id: v.ano_id, nome: `${v.nome} (cópia)`, situacao: "rascunho", turno: v.turno, custo: v.custo, mensagem: null, gerado_em: a.agora(), publicado_em: null, ...a.controle() }).execute();
      const aulas = await tx.selectFrom("esc_horario_aula").selectAll().where("tenant_id", "=", s.tenantId).where("versao_id", "=", id).execute();
      for (const x of aulas) await tx.insertInto("esc_horario_aula").values({ id: uuidv7(), tenant_id: s.tenantId, versao_id: novo, td_id: x.td_id, slot: x.slot, sala_id: x.sala_id, travada: x.travada, ...a.controle() }).execute();
    });
    return c.json({ id: novo }, 201);
  });
}

/** Aulas publicadas (ano corrente): por turma, por professor ou de um conjunto de turmas. Usado no diário e na área do aluno. */
export async function aulasPublicadas(tx: Tx, tenantId: string, filtro: { turmaIds?: string[]; professorId?: string }) {
  const versoes = await tx.selectFrom("esc_horario_versao").select(["id", "turno", "ano_id"]).where("tenant_id", "=", tenantId).where("situacao", "=", "publicado").where("apagado_em", "is", null).execute();
  if (!versoes.length) return [];
  let q = tx.selectFrom("esc_horario_aula as ha").innerJoin("esc_turma_disciplina as td", "td.id", "ha.td_id").innerJoin("esc_disciplina as d", "d.id", "td.disciplina_id").innerJoin("esc_turma as t", "t.id", "td.turma_id").leftJoin("esc_professor as p", "p.id", "td.professor_id").leftJoin("esc_sala as sa", "sa.id", "ha.sala_id")
    .select(["ha.versao_id", "ha.slot", "td.id as td_id", "td.turma_id", "t.nome as turma", "t.turno", "d.nome as disciplina", "p.id as professor_id", "p.nome as professor", "sa.nome as sala"])
    .where("ha.tenant_id", "=", tenantId).where("ha.versao_id", "in", versoes.map((v) => v.id));
  if (filtro.turmaIds) {
    if (!filtro.turmaIds.length) return [];
    q = q.where("td.turma_id", "in", filtro.turmaIds);
  }
  if (filtro.professorId) q = q.where("td.professor_id", "=", filtro.professorId);
  const rs = await q.execute();
  const tempos = await tx.selectFrom("esc_tempo").select(["turno", "ordem", "inicio", "fim"]).where("tenant_id", "=", tenantId).where("apagado_em", "is", null).execute();
  const porTurno = new Map<string, { ordem: number; inicio: string; fim: string }[]>();
  for (const t of tempos) porTurno.set(t.turno, [...(porTurno.get(t.turno) ?? []), t].sort((x, y) => x.ordem - y.ordem));
  return rs.map((x) => {
    const ts = porTurno.get(x.turno) ?? [];
    const n = ts.length || 1;
    const t = ts[x.slot % n];
    return { ...x, dia: Math.floor(x.slot / n), ordem: (x.slot % n) + 1, inicio: t?.inicio ?? null, fim: t?.fim ?? null };
  });
}
