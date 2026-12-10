/**
 * Educacenso (spec 91 §9.6): junta escola, turmas, alunos e professores no leiaute (core/educacenso.ts), mostra o que
 * falta pessoa por pessoa, gera o arquivo de migração e lê de volta os IDs que o Inep devolve.
 */
import { conferirCenso, DOMINIOS_CENSO, ETAPAS_CENSO, gerarArquivoCenso, LEIAUTE_REFERENCIA, lerRetornoCenso, uuidv7, type LinhaCenso } from "@caixai/core";
import type { Tx } from "@caixai/db";
import { z } from "zod";
import type { Contexto } from "../contexto.js";
import { ErroApi } from "../erros.js";
import { auditar } from "../servicos/empresa.js";
import { configDaEscola } from "./escola.js";

type Alvo = "aluno" | "professor" | "turma";
/** Código da pessoa/turma na escola: estável e curto (o leiaute limita o tamanho). */
export const codigoCenso = (id: string) => id.replace(/-/g, "").slice(-20).toUpperCase();
const json = <T>(t: string | null | undefined, p: T): T => {
  try {
    return t ? (JSON.parse(t) as T) : p;
  } catch {
    return p;
  }
};

async function montar(tx: Tx, tenantId: string, anoId: string | null) {
  const cfg = await configDaEscola(tx, tenantId);
  const ano = anoId
    ? await tx.selectFrom("esc_ano").selectAll().where("tenant_id", "=", tenantId).where("id", "=", anoId).executeTakeFirst()
    : await tx.selectFrom("esc_ano").selectAll().where("tenant_id", "=", tenantId).where("situacao", "=", "aberto").where("apagado_em", "is", null).orderBy("inicio", "desc").executeTakeFirst();
  if (!ano) throw new ErroApi(422, "ano", "Cadastre o ano letivo antes.");
  const censo = new Map((await tx.selectFrom("esc_censo").select(["alvo", "alvo_id", "dados", "inep_id"]).where("tenant_id", "=", tenantId).where("apagado_em", "is", null).execute()).map((x) => [`${x.alvo}:${x.alvo_id}`, { dados: json<Record<string, string>>(x.dados, {}), inep_id: x.inep_id }]));
  const de = (alvo: Alvo, id: string) => censo.get(`${alvo}:${id}`) ?? { dados: {} as Record<string, string>, inep_id: null };
  const turmas = await tx.selectFrom("esc_turma").select(["id", "nome", "turno", "curso_id", "serie_id"]).where("tenant_id", "=", tenantId).where("ano_id", "=", ano.id).where("apagado_em", "is", null).orderBy("nome").execute();
  const tempos = await tx.selectFrom("esc_tempo").select(["turno", "inicio", "fim"]).where("tenant_id", "=", tenantId).where("apagado_em", "is", null).execute();
  const horas = (turno: string) => {
    const t = tempos.filter((x) => x.turno === turno).sort((a, b) => a.inicio.localeCompare(b.inicio));
    return { hora_inicio: t[0]?.inicio ?? "", hora_fim: t.at(-1)?.fim ?? "" };
  };
  const linhas: LinhaCenso[] = [{ tipo: "00", ref: { alvo: "escola", id: tenantId, nome: "Escola" }, valores: { inep_escola: cfg.inep_codigo, inicio: ano.inicio, fim: ano.fim } }];
  for (const t of turmas) {
    const c = de("turma", t.id);
    linhas.push({ tipo: "20", ref: { alvo: "turma", id: t.id, nome: t.nome }, valores: { inep_escola: cfg.inep_codigo, codigo: codigoCenso(t.id), inep_id: c.inep_id, nome: t.nome, mediacao: c.dados.mediacao ?? "1", ...horas(t.turno), etapa: c.dados.etapa } });
  }
  const ids = turmas.map((t) => t.id);
  const mats = ids.length ? await tx.selectFrom("esc_matricula as m").innerJoin("cliente as cl", "cl.id", "m.aluno_id").select(["m.aluno_id", "m.turma_id", "cl.nome", "cl.documento"]).where("m.tenant_id", "=", tenantId).where("m.turma_id", "in", ids).where("m.situacao", "=", "ativa").where("m.apagado_em", "is", null).orderBy("cl.nome").execute() : [];
  const vistos = new Set<string>();
  for (const m of mats) {
    const c = de("aluno", m.aluno_id);
    if (!vistos.has(m.aluno_id)) {
      vistos.add(m.aluno_id);
      linhas.push({ tipo: "30", ref: { alvo: "aluno", id: m.aluno_id, nome: m.nome }, valores: { inep_escola: cfg.inep_codigo, codigo: codigoCenso(m.aluno_id), inep_id: c.inep_id, cpf: m.documento, nome: m.nome, ...c.dados } });
    }
    linhas.push({ tipo: "60", ref: { alvo: "aluno", id: m.aluno_id, nome: m.nome }, valores: { inep_escola: cfg.inep_codigo, pessoa: codigoCenso(m.aluno_id), turma: codigoCenso(m.turma_id), transporte: c.dados.transporte ?? "0" } });
  }
  const tds = ids.length ? await tx.selectFrom("esc_turma_disciplina as td").innerJoin("esc_professor as p", "p.id", "td.professor_id").select(["p.id", "p.nome", "td.turma_id"]).where("td.tenant_id", "=", tenantId).where("td.turma_id", "in", ids).where("td.apagado_em", "is", null).execute() : [];
  const profs = new Map<string, { nome: string; turmas: Set<string> }>();
  for (const x of tds) {
    const p = profs.get(x.id) ?? { nome: x.nome, turmas: new Set<string>() };
    p.turmas.add(x.turma_id);
    profs.set(x.id, p);
  }
  for (const [id, p] of profs) {
    const c = de("professor", id);
    linhas.push({ tipo: "30", ref: { alvo: "professor", id, nome: p.nome }, valores: { inep_escola: cfg.inep_codigo, codigo: codigoCenso(id), inep_id: c.inep_id, nome: p.nome, ...c.dados, escolaridade: c.dados.escolaridade } });
    for (const t of p.turmas) linhas.push({ tipo: "50", ref: { alvo: "professor", id, nome: p.nome }, valores: { inep_escola: cfg.inep_codigo, pessoa: codigoCenso(id), turma: codigoCenso(t), funcao: "1" } });
  }
  return { ano, linhas, de };
}

export function registrarEscolaEducacenso({ a, rota, corpo }: Contexto) {
  const TELA = { tela: "escola" } as const;

  rota("GET", "/v1/escola/educacenso", TELA, async (c) => {
    const s = c.get("sessao");
    return c.json(await a.emTenant(s.tenantId, async (tx) => {
      const { ano, linhas, de } = await montar(tx, s.tenantId, c.req.query("ano_id") ?? null);
      const problemas = conferirCenso(LEIAUTE_REFERENCIA, linhas);
      const pessoas = new Map<string, { alvo: Alvo; id: string; nome: string; dados: Record<string, string>; inep_id: string | null; faltam: number }>();
      for (const l of linhas) {
        if (l.ref.alvo === "escola") continue;
        const k = `${l.ref.alvo}:${l.ref.id}`;
        if (!pessoas.has(k)) pessoas.set(k, { alvo: l.ref.alvo as Alvo, id: l.ref.id, nome: l.ref.nome, ...de(l.ref.alvo as Alvo, l.ref.id), faltam: 0 });
      }
      for (const p of problemas) {
        const x = pessoas.get(`${p.alvo}:${p.id}`);
        if (x) x.faltam++;
      }
      return {
        leiaute: { ano: LEIAUTE_REFERENCIA.ano, versao: LEIAUTE_REFERENCIA.versao, situacao: LEIAUTE_REFERENCIA.situacao },
        ano: { id: ano.id, nome: ano.nome },
        problemas,
        resumo: `${problemas.length} pendência(s) em ${new Set(problemas.map((p) => `${p.alvo}:${p.id}`)).size} cadastro(s)`,
        pessoas: [...pessoas.values()],
        dominios: { ...DOMINIOS_CENSO, etapa: ETAPAS_CENSO },
      };
    }));
  });

  rota("PUT", "/v1/escola/educacenso/:alvo/:id", TELA, async (c) => {
    const s = c.get("sessao");
    const alvo = z.enum(["aluno", "professor", "turma"]).parse(c.req.param("alvo"));
    const id = z.uuid().parse(c.req.param("id"));
    const e = await corpo(c, z.record(z.string().max(40), z.string().max(120).nullable()));
    await a.emTenant(s.tenantId, async (tx) => {
      const ja = await tx.selectFrom("esc_censo").select(["id", "dados"]).where("tenant_id", "=", s.tenantId).where("alvo", "=", alvo).where("alvo_id", "=", id).executeTakeFirst();
      const dados = { ...json<Record<string, string | null>>(ja?.dados, {}), ...e };
      for (const k of Object.keys(dados)) if (dados[k] === null || dados[k] === "") delete dados[k];
      if (ja) await tx.updateTable("esc_censo").set({ dados: JSON.stringify(dados), apagado_em: null, atualizado_em: a.agora() }).where("id", "=", ja.id).execute();
      else await tx.insertInto("esc_censo").values({ id: uuidv7(), tenant_id: s.tenantId, alvo, alvo_id: id, dados: JSON.stringify(dados), inep_id: null, ...a.controle() }).execute();
    });
    return c.json({ ok: true });
  });

  rota("GET", "/v1/escola/educacenso/arquivo", TELA, async (c) => {
    const s = c.get("sessao");
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const { ano, linhas } = await montar(tx, s.tenantId, c.req.query("ano_id") ?? null);
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "escola", acao: "educacenso_arquivo", entidade: "esc_ano", entidadeId: ano.id, depois: { linhas: linhas.length } });
      return { ano, texto: gerarArquivoCenso(LEIAUTE_REFERENCIA, linhas), problemas: conferirCenso(LEIAUTE_REFERENCIA, linhas).length };
    });
    return c.body(new TextEncoder().encode(r.texto), 200, { "content-type": "text/plain; charset=utf-8", "content-disposition": `attachment; filename="educacenso-${r.ano.nome}.txt"`, "x-pendencias": String(r.problemas) });
  });

  /** Arquivo exportado pelo Educacenso: guarda o ID do Inep de cada turma e pessoa. */
  rota("POST", "/v1/escola/educacenso/retorno", TELA, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ texto: z.string().min(5).max(5_000_000) }));
    const ret = lerRetornoCenso(e.texto);
    const r = await a.emTenant(s.tenantId, async (tx) => {
      // casa o código com qualquer turma, aluno (com matrícula) ou professor da escola, de qualquer ano
      const porCodigo = new Map<string, { alvo: Alvo; id: string }>();
      for (const t of await tx.selectFrom("esc_turma").select("id").where("tenant_id", "=", s.tenantId).execute()) porCodigo.set(`20:${codigoCenso(t.id)}`, { alvo: "turma", id: t.id });
      for (const m of await tx.selectFrom("esc_matricula").select("aluno_id").where("tenant_id", "=", s.tenantId).execute()) porCodigo.set(`30:${codigoCenso(m.aluno_id)}`, { alvo: "aluno", id: m.aluno_id });
      for (const p of await tx.selectFrom("esc_professor").select("id").where("tenant_id", "=", s.tenantId).execute()) porCodigo.set(`30:${codigoCenso(p.id)}`, { alvo: "professor", id: p.id });
      let gravados = 0;
      const sem: string[] = [];
      for (const x of ret) {
        const ref = porCodigo.get(`${x.tipo}:${x.codigo}`);
        if (!ref) {
          sem.push(x.codigo);
          continue;
        }
        const ja = await tx.selectFrom("esc_censo").select("id").where("tenant_id", "=", s.tenantId).where("alvo", "=", ref.alvo).where("alvo_id", "=", ref.id).executeTakeFirst();
        if (ja) await tx.updateTable("esc_censo").set({ inep_id: x.inep_id, atualizado_em: a.agora() }).where("id", "=", ja.id).execute();
        else await tx.insertInto("esc_censo").values({ id: uuidv7(), tenant_id: s.tenantId, alvo: ref.alvo, alvo_id: ref.id, dados: "{}", inep_id: x.inep_id, ...a.controle() }).execute();
        gravados++;
      }
      return { lidos: ret.length, gravados, sem_correspondencia: sem };
    });
    return c.json(r);
  });
}
