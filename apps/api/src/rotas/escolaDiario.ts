/**
 * Diário de classe (spec 91 §3.3): minhas aulas do dia (do horário publicado), chamada com aviso de falta no WhatsApp
 * (a escola pode desligar), conteúdo e tarefa, avaliações e notas (nota de 0 a 10, conceito ou parecer, conforme a
 * configuração da escola). Recados com confirmação de leitura e ocorrências (restritas à secretaria/coordenação).
 * O professor só lança nas aulas dele; secretaria e coordenação (tela "escola") lançam em qualquer uma.
 */
import { hojeEm, mediaDoPeriodo, notaDoConceito, situacaoNaDisciplina, uuidv7 } from "@caixai/core";
import type { Tx } from "@caixai/db";
import { z } from "zod";
import type { Contexto, Sessao } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { destinatariosDoAluno } from "./escolaPais.js";
import { auditar } from "../servicos/empresa.js";
import { configDaEscola } from "./escola.js";
import { aulasPublicadas } from "./escolaHorario.js";

const Data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const DIAS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
/** 0 = segunda (como no horário). */
export const diaDaSemana = (data: string) => (new Date(`${data}T12:00:00Z`).getUTCDay() + 6) % 7;
const ddmm = (data: string) => `${data.slice(8, 10)}/${data.slice(5, 7)}`;

export function registrarEscolaDiario({ a, rota, corpo, idDaRota, whatsapp }: Contexto) {
  const DIARIO = { telas: ["escola_diario", "escola"] } as const;
  const RECADOS = { telas: ["escola_recados", "escola"] } as const;
  const hoje = () => hojeEm("America/Sao_Paulo", a.agora());
  const ehGestao = (s: Sessao) => !!s.acesso.dono || s.acesso.perfis.some((p) => p.telas.includes("escola"));

  async function professorDa(tx: Tx, s: Sessao) {
    return tx.selectFrom("esc_professor").select(["id", "nome"]).where("tenant_id", "=", s.tenantId).where("usuario_id", "=", s.usuarioId).where("apagado_em", "is", null).executeTakeFirst();
  }
  /** A turma-disciplina, conferindo se o professor pode lançar nela. */
  async function tdPermitida(tx: Tx, s: Sessao, tdId: string) {
    const td = await tx.selectFrom("esc_turma_disciplina as td").innerJoin("esc_turma as t", "t.id", "td.turma_id").innerJoin("esc_disciplina as d", "d.id", "td.disciplina_id")
      .select(["td.id", "td.turma_id", "td.professor_id", "t.nome as turma", "t.curso_id", "t.serie_id", "d.nome as disciplina"]).where("td.tenant_id", "=", s.tenantId).where("td.id", "=", tdId).where("td.apagado_em", "is", null).executeTakeFirst();
    if (!td) throw naoEncontrado("Aula");
    if (!ehGestao(s)) {
      const p = await professorDa(tx, s);
      if (!p || p.id !== td.professor_id) throw new ErroApi(403, "nao_e_sua", "Esta aula é de outro professor.");
    }
    return td;
  }
  async function cursoDaTurma(tx: Tx, t: { curso_id: string | null; serie_id: string | null }) {
    if (t.curso_id) return t.curso_id;
    if (!t.serie_id) return null;
    return (await tx.selectFrom("esc_serie").select("curso_id").where("id", "=", t.serie_id).executeTakeFirst())?.curso_id ?? null;
  }
  const alunosDaTurma = (tx: Tx, tenantId: string, turmaId: string) =>
    tx.selectFrom("esc_matricula as m").innerJoin("cliente as cl", "cl.id", "m.aluno_id").select(["m.id as matricula_id", "m.aluno_id", "cl.nome as aluno", "cl.telefone", "m.numero"]).where("m.tenant_id", "=", tenantId).where("m.turma_id", "=", turmaId).where("m.situacao", "=", "ativa").where("m.apagado_em", "is", null).orderBy("cl.nome").execute();

  // ---------------- minhas aulas ----------------
  rota("GET", "/v1/escola/minhas-aulas", DIARIO, async (c) => {
    const s = c.get("sessao");
    const data = Data.catch(hoje()).parse(c.req.query("data") ?? hoje());
    const r = await a.emTenant(s.tenantId, async (tx) => {
      let profId = c.req.query("professor_id") ?? null;
      if (!profId || !ehGestao(s)) profId = (await professorDa(tx, s))?.id ?? null;
      if (!profId) return { professor: null, data, aulas: [] };
      const dia = diaDaSemana(data);
      const aulas = (await aulasPublicadas(tx, s.tenantId, { professorId: profId })).filter((x) => x.dia === dia).sort((x, y) => (x.inicio ?? "").localeCompare(y.inicio ?? "") || x.ordem - y.ordem);
      const dadas = aulas.length ? await tx.selectFrom("esc_aula_dada").select(["td_id", "tempo", "chamada_feita", "conteudo"]).where("tenant_id", "=", s.tenantId).where("data", "=", data).where("td_id", "in", aulas.map((x) => x.td_id)).execute() : [];
      const feita = new Map(dadas.map((d) => [`${d.td_id}:${d.tempo}`, d]));
      const prof = await tx.selectFrom("esc_professor").select("nome").where("id", "=", profId).executeTakeFirst();
      return { professor: prof?.nome ?? null, data, dia: DIAS[(dia + 1) % 7], aulas: aulas.map((x) => ({ ...x, chamada_feita: feita.get(`${x.td_id}:${x.ordem}`)?.chamada_feita === 1, conteudo: feita.get(`${x.td_id}:${x.ordem}`)?.conteudo ?? null })) };
    });
    return c.json(r);
  });

  // ---------------- chamada, conteúdo e tarefa ----------------
  rota("GET", "/v1/escola/chamada", DIARIO, async (c) => {
    const s = c.get("sessao");
    const q = z.object({ td_id: z.uuid(), data: Data, tempo: z.coerce.number().int().min(1).max(16) }).parse({ td_id: c.req.query("td_id"), data: c.req.query("data"), tempo: c.req.query("tempo") });
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const td = await tdPermitida(tx, s, q.td_id);
      const alunos = await alunosDaTurma(tx, s.tenantId, td.turma_id);
      const aula = await tx.selectFrom("esc_aula_dada").selectAll().where("tenant_id", "=", s.tenantId).where("td_id", "=", td.id).where("data", "=", q.data).where("tempo", "=", q.tempo).executeTakeFirst();
      const fr = aula ? await tx.selectFrom("esc_frequencia").select(["matricula_id", "presenca", "justificada"]).where("tenant_id", "=", s.tenantId).where("aula_id", "=", aula.id).execute() : [];
      const pres = new Map(fr.map((f) => [f.matricula_id, f]));
      return { turma: td.turma, disciplina: td.disciplina, data: q.data, tempo: q.tempo, conteudo: aula?.conteudo ?? "", tarefa: aula?.tarefa ?? "", chamada_feita: aula?.chamada_feita === 1, alunos: alunos.map((al) => ({ ...al, presenca: pres.get(al.matricula_id)?.presenca ?? "P", justificada: pres.get(al.matricula_id)?.justificada === 1 })) };
    });
    return c.json(r);
  });

  rota("PUT", "/v1/escola/chamada", DIARIO, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ td_id: z.uuid(), data: Data, tempo: z.number().int().min(1).max(16), conteudo: z.string().max(4000).default(""), tarefa: z.string().max(4000).default(""), presencas: z.array(z.object({ matricula_id: z.uuid(), presenca: z.enum(["P", "F", "A"]), justificada: z.boolean().default(false) })).max(200) }));
    if (e.data > hoje()) throw new ErroApi(422, "futuro", "Não dá para fazer a chamada de uma aula que ainda não aconteceu.");
    const avisar: { cliente_id: string; telefone: string | null; aluno: string; disciplina: string }[] = [];
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const td = await tdPermitida(tx, s, e.td_id);
      const prof = await professorDa(tx, s);
      const matriculas = new Map((await alunosDaTurma(tx, s.tenantId, td.turma_id)).map((x) => [x.matricula_id, x]));
      for (const p of e.presencas) if (!matriculas.has(p.matricula_id)) throw new ErroApi(422, "aluno_fora", "Um dos alunos não está matriculado nesta turma.");
      let aula = await tx.selectFrom("esc_aula_dada").select("id").where("tenant_id", "=", s.tenantId).where("td_id", "=", td.id).where("data", "=", e.data).where("tempo", "=", e.tempo).executeTakeFirst();
      if (aula) await tx.updateTable("esc_aula_dada").set({ conteudo: e.conteudo || null, tarefa: e.tarefa || null, chamada_feita: 1, professor_id: prof?.id ?? null, atualizado_em: a.agora() }).where("id", "=", aula.id).execute();
      else {
        aula = { id: uuidv7() };
        await tx.insertInto("esc_aula_dada").values({ id: aula.id, tenant_id: s.tenantId, td_id: td.id, data: e.data, tempo: e.tempo, conteudo: e.conteudo || null, tarefa: e.tarefa || null, professor_id: prof?.id ?? null, chamada_feita: 1, ...a.controle() }).execute();
      }
      const ja = new Map((await tx.selectFrom("esc_frequencia").select(["id", "matricula_id", "avisado"]).where("tenant_id", "=", s.tenantId).where("aula_id", "=", aula.id).execute()).map((f) => [f.matricula_id, f]));
      const cfg = await configDaEscola(tx, s.tenantId);
      for (const p of e.presencas) {
        const f = ja.get(p.matricula_id);
        const precisaAvisar = p.presenca === "F" && !p.justificada && cfg.aviso_falta && (!f || f.avisado !== 1);
        if (f) await tx.updateTable("esc_frequencia").set({ presenca: p.presenca, justificada: p.justificada ? 1 : 0, ...(precisaAvisar ? { avisado: 1 } : {}), atualizado_em: a.agora() }).where("id", "=", f.id).execute();
        else await tx.insertInto("esc_frequencia").values({ id: uuidv7(), tenant_id: s.tenantId, aula_id: aula.id, matricula_id: p.matricula_id, presenca: p.presenca, justificada: p.justificada ? 1 : 0, avisado: precisaAvisar ? 1 : 0, ...a.controle() }).execute();
        if (precisaAvisar) {
          const al = matriculas.get(p.matricula_id)!;
          // vai para os responsáveis pedagógicos (spec 91 §9.2); sem responsável, para o telefone do aluno
          for (const d of await destinatariosDoAluno(tx, s.tenantId, al.aluno_id)) avisar.push({ cliente_id: d.cliente_id, telefone: d.telefone, aluno: al.aluno, disciplina: td.disciplina });
        }
      }
      return { aula_id: aula.id, faltas: e.presencas.filter((p) => p.presenca === "F").length };
    });
    // aviso de falta pelo WhatsApp da escola (fora da transação; sem WhatsApp conectado, não sai)
    let avisados = 0;
    for (const x of avisar) if (await whatsapp.avisar(s.tenantId, x.cliente_id, x.telefone, `Aviso da escola: ${x.aluno.split(" ")[0]} faltou na aula de ${x.disciplina} hoje (${ddmm(e.data)}).`).catch(() => false)) avisados++;
    return c.json({ ...r, avisados });
  });

  // ---------------- avaliações e notas ----------------
  rota("GET", "/v1/escola/diario/:td/avaliacoes", DIARIO, async (c) => {
    const s = c.get("sessao");
    const td = z.uuid().parse(c.req.param("td"));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      await tdPermitida(tx, s, td);
      return tx.selectFrom("esc_avaliacao").selectAll().where("tenant_id", "=", s.tenantId).where("td_id", "=", td).where("apagado_em", "is", null).orderBy("periodo").orderBy("data").execute();
    });
    return c.json(r.map((x) => ({ ...x, recuperacao: x.recuperacao === 1, final: x.final === 1 })));
  });
  rota("POST", "/v1/escola/diario/:td/avaliacoes", DIARIO, async (c) => {
    const s = c.get("sessao");
    const td = z.uuid().parse(c.req.param("td"));
    const e = await corpo(c, z.object({ periodo: z.number().int().min(1).max(4), nome: z.string().trim().min(1).max(60), peso: z.number().int().min(1).max(10).default(1), data: Data.nullable().default(null), recuperacao: z.boolean().default(false), final: z.boolean().default(false) }));
    const id = uuidv7();
    await a.emTenant(s.tenantId, async (tx) => {
      const t = await tdPermitida(tx, s, td);
      const cfg = (await configDaEscola(tx, s.tenantId, await cursoDaTurma(tx, t))).avaliacao;
      if (e.periodo > cfg.periodos) throw new ErroApi(422, "periodo", `A escola usa ${cfg.periodos} períodos.`);
      await tx.insertInto("esc_avaliacao").values({ id, tenant_id: s.tenantId, td_id: td, periodo: e.periodo, nome: e.nome, peso: e.peso, data: e.data, recuperacao: e.recuperacao ? 1 : 0, final: e.final ? 1 : 0, ...a.controle() }).execute();
    });
    return c.json({ id }, 201);
  });
  rota("DELETE", "/v1/escola/avaliacoes/:id", DIARIO, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    await a.emTenant(s.tenantId, async (tx) => {
      const av = await tx.selectFrom("esc_avaliacao").select(["td_id"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).executeTakeFirst();
      if (!av) throw naoEncontrado("Avaliação");
      await tdPermitida(tx, s, av.td_id);
      await tx.updateTable("esc_avaliacao").set({ apagado_em: a.agora(), atualizado_em: a.agora() }).where("id", "=", id).execute();
    });
    return c.json({ ok: true });
  });

  /** Lança as notas de uma avaliação: nota (0 a 10), conceito ou parecer, conforme a configuração. */
  rota("PUT", "/v1/escola/avaliacoes/:id/notas", DIARIO, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.array(z.object({ matricula_id: z.uuid(), valor: z.number().min(0).max(10).nullable().optional(), conceito: z.string().trim().max(30).nullable().optional(), parecer: z.string().trim().max(4000).nullable().optional() })).max(200));
    await a.emTenant(s.tenantId, async (tx) => {
      const av = await tx.selectFrom("esc_avaliacao").select(["td_id"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
      if (!av) throw naoEncontrado("Avaliação");
      const td = await tdPermitida(tx, s, av.td_id);
      const cfg = (await configDaEscola(tx, s.tenantId, await cursoDaTurma(tx, td))).avaliacao;
      const mats = new Set((await alunosDaTurma(tx, s.tenantId, td.turma_id)).map((x) => x.matricula_id));
      for (const n of e) {
        if (!mats.has(n.matricula_id)) throw new ErroApi(422, "aluno_fora", "Um dos alunos não está matriculado nesta turma.");
        if (n.conceito && cfg.tipo === "conceito" && notaDoConceito(n.conceito, cfg.conceitos) == null) throw new ErroApi(422, "conceito", `Conceito "${n.conceito}" não existe na configuração da escola.`);
        const v = { valor: n.valor != null ? Math.round(n.valor * 100) : null, conceito: n.conceito ?? null, parecer: n.parecer ?? null };
        const ja = await tx.selectFrom("esc_nota").select("id").where("tenant_id", "=", s.tenantId).where("avaliacao_id", "=", id).where("matricula_id", "=", n.matricula_id).executeTakeFirst();
        if (ja) await tx.updateTable("esc_nota").set({ ...v, atualizado_em: a.agora() }).where("id", "=", ja.id).execute();
        else await tx.insertInto("esc_nota").values({ id: uuidv7(), tenant_id: s.tenantId, avaliacao_id: id, matricula_id: n.matricula_id, ...v, ...a.controle() }).execute();
      }
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "escola_diario", acao: "lancar_notas", entidade: "esc_avaliacao", entidadeId: id, depois: { quantidade: e.length } });
    });
    return c.json({ ok: true });
  });

  /** Mapa de notas da turma na disciplina: cada aluno com as notas, a média de cada período e a situação. */
  rota("GET", "/v1/escola/diario/:td/notas", DIARIO, async (c) => {
    const s = c.get("sessao");
    const tdId = z.uuid().parse(c.req.param("td"));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const td = await tdPermitida(tx, s, tdId);
      const cfg = (await configDaEscola(tx, s.tenantId, await cursoDaTurma(tx, td))).avaliacao;
      const alunos = await alunosDaTurma(tx, s.tenantId, td.turma_id);
      const avs = await tx.selectFrom("esc_avaliacao").selectAll().where("tenant_id", "=", s.tenantId).where("td_id", "=", td.id).where("apagado_em", "is", null).orderBy("periodo").execute();
      const notas = avs.length ? await tx.selectFrom("esc_nota").selectAll().where("tenant_id", "=", s.tenantId).where("avaliacao_id", "in", avs.map((x) => x.id)).execute() : [];
      const aulas = await tx.selectFrom("esc_aula_dada").select("id").where("tenant_id", "=", s.tenantId).where("td_id", "=", td.id).where("chamada_feita", "=", 1).execute();
      const faltas = aulas.length ? await tx.selectFrom("esc_frequencia").select(["matricula_id"]).where("tenant_id", "=", s.tenantId).where("aula_id", "in", aulas.map((x) => x.id)).where("presenca", "=", "F").where("justificada", "=", 0).execute() : [];
      const nFaltas = new Map<string, number>();
      for (const f of faltas) nFaltas.set(f.matricula_id, (nFaltas.get(f.matricula_id) ?? 0) + 1);
      const valorDe = (n: (typeof notas)[number] | undefined) => (!n ? null : n.valor != null ? n.valor / 100 : n.conceito ? notaDoConceito(n.conceito, cfg.conceitos) : null);
      return {
        turma: td.turma,
        disciplina: td.disciplina,
        config: cfg,
        avaliacoes: avs.map((x) => ({ id: x.id, periodo: x.periodo, nome: x.nome, peso: x.peso, recuperacao: x.recuperacao === 1, final: x.final === 1 })),
        alunos: alunos.map((al) => {
          const minhas = new Map(notas.filter((n) => n.matricula_id === al.matricula_id).map((n) => [n.avaliacao_id, n]));
          const medias: (number | null)[] = [];
          for (let p = 1; p <= cfg.periodos; p++) medias.push(mediaDoPeriodo(avs.filter((x) => x.periodo === p && x.final !== 1).map((x) => ({ nota: valorDe(minhas.get(x.id)), peso: x.peso, recuperacao: x.recuperacao === 1 })), cfg.casas));
          const final = avs.find((x) => x.final === 1);
          const sit = situacaoNaDisciplina(cfg, { medias, aulas_dadas: aulas.length, faltas: nFaltas.get(al.matricula_id) ?? 0, recuperacao_final: final ? valorDe(minhas.get(final.id)) : null });
          return { matricula_id: al.matricula_id, aluno: al.aluno, notas: Object.fromEntries([...minhas].map(([k, n]) => [k, { valor: n.valor != null ? n.valor / 100 : null, conceito: n.conceito, parecer: n.parecer }])), medias, faltas: nFaltas.get(al.matricula_id) ?? 0, ...sit };
        }),
      };
    });
    return c.json(r);
  });

  // ---------------- recados ----------------
  async function destinatarios(tx: Tx, tenantId: string, alvo: string, alvoId: string | null) {
    let q = tx.selectFrom("esc_matricula as m").innerJoin("cliente as cl", "cl.id", "m.aluno_id").select(["m.aluno_id", "cl.telefone", "cl.nome"]).where("m.tenant_id", "=", tenantId).where("m.situacao", "=", "ativa").where("m.apagado_em", "is", null);
    if (alvo === "turma") q = q.where("m.turma_id", "=", alvoId!);
    if (alvo === "aluno") q = q.where("m.aluno_id", "=", alvoId!);
    const rs = await q.execute();
    return [...new Map(rs.map((r) => [r.aluno_id, r])).values()];
  }
  /** Cada aluno → responsáveis pedagógicos (ou o próprio aluno); quem é responsável de dois irmãos recebe uma vez só. */
  async function enviosDe(tx: Tx, tenantId: string, alunos: { aluno_id: string }[]) {
    const porCliente = new Map<string, { aluno_id: string; telefone: string | null }>();
    for (const al of alunos) for (const d of await destinatariosDoAluno(tx, tenantId, al.aluno_id)) if (!porCliente.has(d.cliente_id)) porCliente.set(d.cliente_id, { aluno_id: d.cliente_id, telefone: d.telefone });
    return [...porCliente.values()];
  }
  rota("POST", "/v1/escola/recados", RECADOS, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ titulo: z.string().trim().min(1).max(120), texto: z.string().trim().min(1).max(4000), alvo: z.enum(["escola", "turma", "aluno"]), alvo_id: z.uuid().nullable().default(null), whatsapp: z.boolean().default(true) }));
    if (e.alvo !== "escola" && !e.alvo_id) throw new ErroApi(422, "alvo", "Escolha a turma ou o aluno.");
    const id = uuidv7();
    const { dest, cfg } = await a.emTenant(s.tenantId, async (tx) => {
      if (!ehGestao(s)) {
        // professor: só para as turmas em que dá aula (ou alunos delas)
        if (e.alvo === "escola") throw new ErroApi(403, "so_gestao", "Recado para a escola toda é da secretaria ou da coordenação.");
        const p = await professorDa(tx, s);
        const minhas = p ? (await tx.selectFrom("esc_turma_disciplina").select("turma_id").where("tenant_id", "=", s.tenantId).where("professor_id", "=", p.id).where("apagado_em", "is", null).execute()).map((x) => x.turma_id) : [];
        const turmaAlvo = e.alvo === "turma" ? e.alvo_id! : (await tx.selectFrom("esc_matricula").select("turma_id").where("tenant_id", "=", s.tenantId).where("aluno_id", "=", e.alvo_id!).where("situacao", "=", "ativa").execute()).map((x) => x.turma_id).find((t) => minhas.includes(t));
        if (!turmaAlvo || !minhas.includes(turmaAlvo)) throw new ErroApi(403, "nao_e_sua", "Você só manda recado para as suas turmas.");
      }
      const alunosDest = await destinatarios(tx, s.tenantId, e.alvo, e.alvo_id);
      const dest = { alunos: alunosDest.length, envios: await enviosDe(tx, s.tenantId, alunosDest) };
      const cfg = await configDaEscola(tx, s.tenantId);
      await tx.insertInto("esc_recado").values({ id, tenant_id: s.tenantId, autor_id: s.usuarioId, titulo: e.titulo, texto: e.texto, alvo: e.alvo, alvo_id: e.alvo_id, whatsapp: e.whatsapp && cfg.recado_whatsapp ? 1 : 0, enviados: 0, ...a.controle() }).execute();
      return { dest, cfg };
    });
    let enviados = 0;
    if (e.whatsapp && cfg.recado_whatsapp) {
      for (const d of dest.envios) if (await whatsapp.avisar(s.tenantId, d.aluno_id, d.telefone, `*${e.titulo}*\n${e.texto}\n\n(recado da escola; confirme a leitura na área da escola)`).catch(() => false)) enviados++;
      await a.emTenant(s.tenantId, (tx) => tx.updateTable("esc_recado").set({ enviados }).where("id", "=", id).execute());
    }
    return c.json({ id, destinatarios: dest.alunos, enviados_whatsapp: enviados }, 201);
  });
  rota("GET", "/v1/escola/recados", RECADOS, async (c) => {
    const s = c.get("sessao");
    const r = await a.emTenant(s.tenantId, async (tx) => {
      let q = tx.selectFrom("esc_recado").selectAll().where("tenant_id", "=", s.tenantId).where("apagado_em", "is", null);
      if (!ehGestao(s)) q = q.where("autor_id", "=", s.usuarioId);
      const rs = await q.orderBy("criado_em", "desc").limit(200).execute();
      const out = [];
      for (const x of rs) {
        const total = (await destinatarios(tx, s.tenantId, x.alvo, x.alvo_id)).length;
        const lidos = await tx.selectFrom("esc_recado_leitura").select((eb) => eb.fn.countAll<number>().as("n")).where("tenant_id", "=", s.tenantId).where("recado_id", "=", x.id).executeTakeFirstOrThrow();
        out.push({ id: x.id, titulo: x.titulo, texto: x.texto, alvo: x.alvo, alvo_id: x.alvo_id, criado_em: x.criado_em, enviados_whatsapp: x.enviados, total, lidos: Number(lidos.n) });
      }
      return out;
    });
    return c.json(r);
  });
  rota("GET", "/v1/escola/recados/:id/leituras", RECADOS, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const x = await tx.selectFrom("esc_recado").selectAll().where("tenant_id", "=", s.tenantId).where("id", "=", id).executeTakeFirst();
      if (!x) throw naoEncontrado("Recado");
      const dest = await destinatarios(tx, s.tenantId, x.alvo, x.alvo_id);
      const lidos = new Map((await tx.selectFrom("esc_recado_leitura").select(["aluno_id", "lido_em"]).where("tenant_id", "=", s.tenantId).where("recado_id", "=", id).execute()).map((l) => [l.aluno_id, l.lido_em]));
      return dest.map((d) => ({ aluno_id: d.aluno_id, aluno: d.nome, lido_em: lidos.get(d.aluno_id) ?? null }));
    });
    return c.json(r);
  });

  // ---------------- ocorrências ----------------
  rota("POST", "/v1/escola/matriculas/:id/ocorrencias", DIARIO, async (c) => {
    const s = c.get("sessao");
    const mId = idDaRota(c);
    const e = await corpo(c, z.object({ tipo: z.enum(["disciplinar", "saude", "pedagogica", "elogio"]), texto: z.string().trim().min(1).max(4000), restrita: z.boolean().default(true), visivel_aluno: z.boolean().default(false) }));
    const id = uuidv7();
    await a.emTenant(s.tenantId, async (tx) => {
      const m = await tx.selectFrom("esc_matricula").select(["turma_id"]).where("tenant_id", "=", s.tenantId).where("id", "=", mId).executeTakeFirst();
      if (!m) throw naoEncontrado("Matrícula");
      if (!ehGestao(s)) {
        const p = await professorDa(tx, s);
        const dele = p && (await tx.selectFrom("esc_turma_disciplina").select("id").where("turma_id", "=", m.turma_id).where("professor_id", "=", p.id).where("apagado_em", "is", null).executeTakeFirst());
        if (!dele) throw new ErroApi(403, "nao_e_sua", "Este aluno não é das suas turmas.");
      }
      // saúde é sempre restrita
      await tx.insertInto("esc_ocorrencia").values({ id, tenant_id: s.tenantId, matricula_id: mId, tipo: e.tipo, texto: e.texto, restrita: e.tipo === "saude" || e.restrita ? 1 : 0, autor_id: s.usuarioId, visivel_aluno: e.tipo === "saude" ? 0 : e.visivel_aluno ? 1 : 0, ...a.controle() }).execute();
    });
    return c.json({ id }, 201);
  });
  rota("GET", "/v1/escola/matriculas/:id/ocorrencias", DIARIO, async (c) => {
    const s = c.get("sessao");
    const mId = idDaRota(c);
    const r = await a.emTenant(s.tenantId, (tx) => {
      let q = tx.selectFrom("esc_ocorrencia").selectAll().where("tenant_id", "=", s.tenantId).where("matricula_id", "=", mId).where("apagado_em", "is", null);
      if (!ehGestao(s)) q = q.where((eb) => eb.or([eb("restrita", "=", 0), eb("autor_id", "=", s.usuarioId)]));
      return q.orderBy("criado_em", "desc").execute();
    });
    return c.json(r.map((x) => ({ ...x, restrita: x.restrita === 1, visivel_aluno: x.visivel_aluno === 1 })));
  });
}
