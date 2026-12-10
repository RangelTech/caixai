/**
 * Área dos pais (spec 91 §9.2): responsável (um `cliente`) ligado a um ou mais alunos. O responsável entra pela mesma
 * área do cliente (spec 90) e escolhe o filho. `financeiro` vê mensalidades; `pedagogico` vê notas, faltas e recados e
 * recebe os avisos no WhatsApp. Sem chat com o professor: falar com o professor é marcar reunião (agenda).
 * Também guarda a autorização de uso de imagem (mural da turma, §9.3).
 */
import { uuidv7 } from "@caixai/core";
import type { Tx } from "@caixai/db";
import { z } from "zod";
import type { Contexto, Sessao } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { auditar } from "../servicos/empresa.js";

export const TERMO_IMAGEM_VERSAO = "2026-12";

export const PARENTESCOS = ["mae", "pai", "avo", "tio", "responsavel_legal", "outro"] as const;

/** Quem a sessão da área vê: o próprio aluno (se tem matrícula) e os filhos de quem é responsável. */
export async function alunosDaArea(tx: Tx, tenantId: string, clienteId: string) {
  const proprio = await tx.selectFrom("esc_matricula").select("id").where("tenant_id", "=", tenantId).where("aluno_id", "=", clienteId).where("situacao", "=", "ativa").where("apagado_em", "is", null).executeTakeFirst();
  const filhos = await tx.selectFrom("esc_responsavel as r").innerJoin("cliente as cl", "cl.id", "r.aluno_id")
    .select(["r.aluno_id", "cl.nome", "r.financeiro", "r.pedagogico", "r.parentesco"])
    .where("r.tenant_id", "=", tenantId).where("r.responsavel_id", "=", clienteId).where("r.ativo", "=", 1).where("r.apagado_em", "is", null).orderBy("cl.nome").execute();
  const lista: { aluno_id: string; nome: string; papel: "aluno" | "responsavel"; financeiro: boolean; pedagogico: boolean }[] = [];
  if (proprio) {
    const eu = await tx.selectFrom("cliente").select("nome").where("id", "=", clienteId).executeTakeFirst();
    lista.push({ aluno_id: clienteId, nome: eu?.nome ?? "", papel: "aluno", financeiro: true, pedagogico: true });
  }
  for (const f of filhos) if (f.aluno_id !== clienteId) lista.push({ aluno_id: f.aluno_id, nome: f.nome, papel: "responsavel", financeiro: f.financeiro === 1, pedagogico: f.pedagogico === 1 });
  return lista;
}

/** Telefones que recebem os avisos do aluno: responsáveis pedagógicos ativos; sem nenhum, o telefone do próprio aluno. */
export async function destinatariosDoAluno(tx: Tx, tenantId: string, alunoId: string) {
  const rs = await tx.selectFrom("esc_responsavel as r").innerJoin("cliente as cl", "cl.id", "r.responsavel_id")
    .select(["cl.id", "cl.telefone"]).where("r.tenant_id", "=", tenantId).where("r.aluno_id", "=", alunoId).where("r.ativo", "=", 1).where("r.pedagogico", "=", 1).where("r.apagado_em", "is", null).execute();
  const comTel = rs.filter((r) => r.telefone);
  if (comTel.length) return comTel.map((r) => ({ cliente_id: r.id, telefone: r.telefone }));
  const al = await tx.selectFrom("cliente").select(["id", "telefone"]).where("tenant_id", "=", tenantId).where("id", "=", alunoId).executeTakeFirst();
  return al ? [{ cliente_id: al.id, telefone: al.telefone }] : [];
}

/** Aluno com autorização de imagem registrada como "sim". */
export async function autorizadosImagem(tx: Tx, tenantId: string, alunos: string[]) {
  if (!alunos.length) return new Set<string>();
  const rs = await tx.selectFrom("esc_autorizacao_imagem").select("aluno_id").where("tenant_id", "=", tenantId).where("aluno_id", "in", alunos).where("autorizado", "=", 1).where("apagado_em", "is", null).execute();
  return new Set(rs.map((r) => r.aluno_id));
}

export async function gravarAutorizacaoImagem(a: Contexto["a"], tx: Tx, tenantId: string, alunoId: string, autorizado: boolean, por: string | null) {
  const ja = await tx.selectFrom("esc_autorizacao_imagem").select("id").where("tenant_id", "=", tenantId).where("aluno_id", "=", alunoId).executeTakeFirst();
  const v = { autorizado: autorizado ? 1 : 0, autorizado_por: por, termo_versao: TERMO_IMAGEM_VERSAO, em: a.agora() };
  if (ja) await tx.updateTable("esc_autorizacao_imagem").set({ ...v, apagado_em: null, atualizado_em: a.agora() }).where("id", "=", ja.id).execute();
  else await tx.insertInto("esc_autorizacao_imagem").values({ id: uuidv7(), tenant_id: tenantId, aluno_id: alunoId, ...v, ...a.controle() }).execute();
}

const Responsavel = z.object({
  cliente_id: z.uuid().nullable().default(null),
  nome: z.string().trim().min(2).max(120).optional(),
  telefone: z.string().trim().max(30).nullable().default(null),
  email: z.email().nullable().default(null),
  documento: z.string().trim().max(20).nullable().default(null),
  parentesco: z.enum(PARENTESCOS).default("responsavel_legal"),
  financeiro: z.boolean().default(true),
  pedagogico: z.boolean().default(true),
  pode_buscar: z.boolean().default(false),
  dar_acesso: z.boolean().default(true),
});

export function registrarEscolaPais({ a, rota, corpo, idDaRota }: Contexto, o: { darAcesso: (s: Sessao, clienteId: string) => Promise<{ link: string; login: string; senha_provisoria: string; mensagem: string }> }) {
  const TELA = { tela: "escola" } as const;
  const LER = { telas: ["escola", "escola_diario", "escola_recados"] } as const;

  async function alunoExiste(tx: Tx, tenantId: string, id: string) {
    const cl = await tx.selectFrom("cliente").select(["id", "nome"]).where("tenant_id", "=", tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
    if (!cl) throw naoEncontrado("Aluno");
    return cl;
  }

  rota("GET", "/v1/escola/alunos/:id/responsaveis", LER, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    return c.json(await a.emTenant(s.tenantId, async (tx) => {
      await alunoExiste(tx, s.tenantId, id);
      const rs = await tx.selectFrom("esc_responsavel as r").innerJoin("cliente as cl", "cl.id", "r.responsavel_id")
        .select(["r.id", "r.responsavel_id", "cl.nome", "cl.telefone", "cl.email", "cl.documento", "r.parentesco", "r.financeiro", "r.pedagogico", "r.pode_buscar", "r.ativo"])
        .where("r.tenant_id", "=", s.tenantId).where("r.aluno_id", "=", id).where("r.apagado_em", "is", null).orderBy("cl.nome").execute();
      const img = await tx.selectFrom("esc_autorizacao_imagem").select(["autorizado", "em", "termo_versao"]).where("tenant_id", "=", s.tenantId).where("aluno_id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
      return {
        responsaveis: rs.map((r) => ({ ...r, financeiro: r.financeiro === 1, pedagogico: r.pedagogico === 1, pode_buscar: r.pode_buscar === 1, ativo: r.ativo === 1 })),
        imagem: img ? { autorizado: img.autorizado === 1, em: img.em, termo_versao: img.termo_versao } : null,
        pais_ligados: rs.length === 0 || rs.some((r) => r.ativo === 1),
      };
    }));
  });

  rota("POST", "/v1/escola/alunos/:id/responsaveis", TELA, async (c) => {
    const s = c.get("sessao");
    const alunoId = idDaRota(c);
    const e = await corpo(c, Responsavel);
    if (!e.cliente_id && !e.nome) throw new ErroApi(422, "nome", "Informe o nome do responsável ou escolha um cliente.");
    const r = await a.emTenant(s.tenantId, async (tx) => {
      await alunoExiste(tx, s.tenantId, alunoId);
      let respId = e.cliente_id;
      if (respId) {
        await alunoExiste(tx, s.tenantId, respId);
      } else {
        // mesmo documento ou telefone de quem já é cliente: reaproveita (irmãos com o mesmo pai)
        const doc = e.documento?.replace(/\D/g, "") || null;
        const ja = doc ? await tx.selectFrom("cliente").select("id").where("tenant_id", "=", s.tenantId).where("documento", "=", doc).where("apagado_em", "is", null).executeTakeFirst() : null;
        respId = ja?.id ?? uuidv7();
        if (!ja) await tx.insertInto("cliente").values({ id: respId, tenant_id: s.tenantId, nome: e.nome!, documento: doc, telefone: e.telefone, email: e.email, endereco_json: null, limite_credito: 0, bloqueado: 0, observacao: "Responsável", ativo: 1, busca: `${e.nome} ${doc ?? ""} ${e.telefone ?? ""}`.toLowerCase(), ...a.controle() }).execute();
      }
      if (respId === alunoId) throw new ErroApi(422, "mesmo", "O responsável não pode ser o próprio aluno.");
      const ja = await tx.selectFrom("esc_responsavel").select("id").where("tenant_id", "=", s.tenantId).where("aluno_id", "=", alunoId).where("responsavel_id", "=", respId).executeTakeFirst();
      const v = { parentesco: e.parentesco, financeiro: e.financeiro ? 1 : 0, pedagogico: e.pedagogico ? 1 : 0, pode_buscar: e.pode_buscar ? 1 : 0, ativo: 1 };
      const id = ja?.id ?? uuidv7();
      if (ja) await tx.updateTable("esc_responsavel").set({ ...v, apagado_em: null, atualizado_em: a.agora() }).where("id", "=", ja.id).execute();
      else await tx.insertInto("esc_responsavel").values({ id, tenant_id: s.tenantId, aluno_id: alunoId, responsavel_id: respId, ...v, ...a.controle() }).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "escola", acao: "responsavel_ligado", entidade: "cliente", entidadeId: alunoId, depois: { responsavel_id: respId, ...v } });
      return { id, responsavel_id: respId };
    });
    const acesso = e.dar_acesso ? await o.darAcesso(s, r.responsavel_id) : null;
    return c.json({ ...r, acesso }, 201);
  });

  rota("PATCH", "/v1/escola/responsaveis/:id", TELA, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ parentesco: z.enum(PARENTESCOS), financeiro: z.boolean(), pedagogico: z.boolean(), pode_buscar: z.boolean(), ativo: z.boolean() }).partial());
    const v: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(e)) v[k] = typeof x === "boolean" ? (x ? 1 : 0) : x;
    await a.emTenant(s.tenantId, async (tx) => {
      const n = await tx.updateTable("esc_responsavel").set({ ...v, atualizado_em: a.agora() }).where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
      if (!Number(n.numUpdatedRows)) throw naoEncontrado("Responsável");
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "escola", acao: "responsavel_alterado", entidade: "esc_responsavel", entidadeId: id, depois: v });
    });
    return c.json({ ok: true });
  });

  rota("DELETE", "/v1/escola/responsaveis/:id", TELA, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    await a.emTenant(s.tenantId, (tx) => tx.updateTable("esc_responsavel").set({ apagado_em: a.agora(), atualizado_em: a.agora() }).where("tenant_id", "=", s.tenantId).where("id", "=", id).execute());
    return c.json({ ok: true });
  });

  /** Aluno maior de idade pode pedir: a escola desliga (ou religa) o acesso de todos os responsáveis dele. */
  rota("PUT", "/v1/escola/alunos/:id/pais", TELA, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ ligado: z.boolean() }));
    await a.emTenant(s.tenantId, async (tx) => {
      await alunoExiste(tx, s.tenantId, id);
      await tx.updateTable("esc_responsavel").set({ ativo: e.ligado ? 1 : 0, atualizado_em: a.agora() }).where("tenant_id", "=", s.tenantId).where("aluno_id", "=", id).where("apagado_em", "is", null).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "escola", acao: e.ligado ? "pais_ligados" : "pais_desligados", entidade: "cliente", entidadeId: id, depois: e });
    });
    return c.json({ ok: true });
  });

  /** A secretaria registra a autorização de uso de imagem (papel assinado ou decisão do responsável). */
  rota("PUT", "/v1/escola/alunos/:id/imagem", TELA, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ autorizado: z.boolean() }));
    await a.emTenant(s.tenantId, async (tx) => {
      await alunoExiste(tx, s.tenantId, id);
      await gravarAutorizacaoImagem(a, tx, s.tenantId, id, e.autorizado, null);
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "escola", acao: "autorizacao_imagem", entidade: "cliente", entidadeId: id, depois: e });
    });
    return c.json({ ok: true });
  });
}
