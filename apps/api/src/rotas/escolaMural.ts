/**
 * Mural da turma (spec 91 §9.3): o professor posta fotos da turma; aparecem só para os alunos e responsáveis DAQUELA
 * turma, que curtem, comentam e baixam. Imagem de criança: aluno marcado na foto sem autorização de uso de imagem
 * TRAVA a publicação (única trava da fase 2; risco jurídico da escola). Nada público: a foto só sai com sessão válida e
 * conferência da turma. Padrão: post sai direto; a escola pode exigir aprovação da coordenação.
 */
import { uuidv7 } from "@caixai/core";
import type { Tx } from "@caixai/db";
import { z } from "zod";
import type { Contexto, Sessao } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { auditar } from "../servicos/empresa.js";
import { configDaEscola } from "./escola.js";
import { alunosDaArea, autorizadosImagem } from "./escolaPais.js";
import { ehImagemDeVerdade, NAO_E_FOTO } from "../servicos/imagemReal.js";

type Area = { id: string; tenant_id: string; cliente_id: string };
const FOTO = z.string().regex(/^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/, "Foto inválida.").max(700_000, "Foto grande demais: reduza antes de enviar.").refine(ehImagemDeVerdade, NAO_E_FOTO);

export function registrarEscolaMural({ a, rota, corpo, idDaRota }: Contexto, o: { exigirSessao: (token: string, sessao: string | undefined) => Promise<Area> }) {
  const EQUIPE = { telas: ["escola", "escola_diario", "escola_recados"] } as const;
  const ehGestao = (s: Sessao) => !!s.acesso.dono || s.acesso.perfis.some((p) => p.telas.includes("escola"));

  /** Turmas em que a pessoa da equipe pode postar: gestão, todas; professor, as dele. */
  async function turmasDaEquipe(tx: Tx, s: Sessao): Promise<Set<string> | "todas"> {
    if (ehGestao(s)) return "todas";
    const p = await tx.selectFrom("esc_professor").select("id").where("tenant_id", "=", s.tenantId).where("usuario_id", "=", s.usuarioId).where("apagado_em", "is", null).executeTakeFirst();
    if (!p) return new Set();
    return new Set((await tx.selectFrom("esc_turma_disciplina").select("turma_id").where("tenant_id", "=", s.tenantId).where("professor_id", "=", p.id).where("apagado_em", "is", null).execute()).map((x) => x.turma_id));
  }

  async function montarPosts(tx: Tx, tenantId: string, filtro: { turmas: string[]; estados: string[] }, leitor: string | null) {
    if (!filtro.turmas.length) return [];
    const ps = await tx.selectFrom("esc_post as p").innerJoin("esc_turma as t", "t.id", "p.turma_id").leftJoin("usuario as u", "u.id", "p.autor_id")
      .select(["p.id", "p.turma_id", "t.nome as turma", "p.legenda", "p.estado", "p.publicado_em", "p.criado_em", "u.nome as autor"])
      .where("p.tenant_id", "=", tenantId).where("p.turma_id", "in", filtro.turmas).where("p.estado", "in", filtro.estados).where("p.apagado_em", "is", null)
      .orderBy("p.criado_em", "desc").limit(30).execute();
    if (!ps.length) return [];
    const ids = ps.map((p) => p.id);
    const midias = await tx.selectFrom("esc_post_midia").select(["id", "post_id", "ordem"]).where("tenant_id", "=", tenantId).where("post_id", "in", ids).where("apagado_em", "is", null).orderBy("ordem").execute();
    const curt = await tx.selectFrom("esc_curtida").select(["post_id", "leitor_id"]).where("tenant_id", "=", tenantId).where("post_id", "in", ids).execute();
    const coms = await tx.selectFrom("esc_comentario").select(["id", "post_id", "nome", "texto", "leitor_id", "usuario_id", "criado_em"]).where("tenant_id", "=", tenantId).where("post_id", "in", ids).where("apagado_em", "is", null).orderBy("criado_em").execute();
    return ps.map((p) => ({
      ...p,
      autor: p.autor ?? "Escola",
      fotos: midias.filter((m) => m.post_id === p.id).map((m) => m.id),
      curtidas: curt.filter((c) => c.post_id === p.id).length,
      eu_curti: !!leitor && curt.some((c) => c.post_id === p.id && c.leitor_id === leitor),
      comentarios: coms.filter((c) => c.post_id === p.id).map((c) => ({ id: c.id, nome: c.nome, texto: c.texto, criado_em: c.criado_em, meu: !!leitor && c.leitor_id === leitor, da_escola: !!c.usuario_id })),
    }));
  }

  // ---------------- equipe ----------------
  rota("GET", "/v1/escola/mural", EQUIPE, async (c) => {
    const s = c.get("sessao");
    return c.json(await a.emTenant(s.tenantId, async (tx) => {
      const pode = await turmasDaEquipe(tx, s);
      const pedida = c.req.query("turma_id");
      let turmas = pode === "todas" ? (await tx.selectFrom("esc_turma").select("id").where("tenant_id", "=", s.tenantId).where("apagado_em", "is", null).execute()).map((t) => t.id) : [...pode];
      if (pedida) turmas = turmas.filter((t) => t === pedida);
      return montarPosts(tx, s.tenantId, { turmas, estados: ["publicado", "aguardando"] }, null);
    }));
  });

  rota("POST", "/v1/escola/mural", EQUIPE, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ turma_id: z.uuid(), legenda: z.string().trim().max(1000).default(""), fotos: z.array(FOTO).min(1, "Escolha pelo menos uma foto.").max(6, "Até 6 fotos por post."), marcados: z.array(z.uuid()).max(60).default([]) }));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const pode = await turmasDaEquipe(tx, s);
      if (pode !== "todas" && !pode.has(e.turma_id)) throw new ErroApi(403, "nao_e_sua", "Você só posta nas suas turmas.");
      const daTurma = new Map((await tx.selectFrom("esc_matricula as m").innerJoin("cliente as cl", "cl.id", "m.aluno_id").select(["m.aluno_id", "cl.nome"]).where("m.tenant_id", "=", s.tenantId).where("m.turma_id", "=", e.turma_id).where("m.situacao", "=", "ativa").where("m.apagado_em", "is", null).execute()).map((x) => [x.aluno_id, x.nome]));
      for (const m of e.marcados) if (!daTurma.has(m)) throw new ErroApi(422, "fora_da_turma", "Um dos alunos marcados não é desta turma.");
      // TRAVA: aluno sem autorização de imagem não aparece no mural
      const ok = await autorizadosImagem(tx, s.tenantId, e.marcados);
      const sem = e.marcados.filter((m) => !ok.has(m)).map((m) => daTurma.get(m)!);
      if (sem.length) throw new ErroApi(422, "sem_autorizacao_imagem", `Sem autorização de uso de imagem: ${sem.join(", ")}. Troque a foto ou tire a marcação.`);
      const cfg = await configDaEscola(tx, s.tenantId);
      const estado = cfg.mural_aprovacao && !ehGestao(s) ? "aguardando" : "publicado";
      const id = uuidv7();
      await tx.insertInto("esc_post").values({ id, tenant_id: s.tenantId, turma_id: e.turma_id, autor_id: s.usuarioId, legenda: e.legenda || null, estado, publicado_em: estado === "publicado" ? a.agora() : null, ...a.controle() }).execute();
      let ordem = 0;
      for (const f of e.fotos) await tx.insertInto("esc_post_midia").values({ id: uuidv7(), tenant_id: s.tenantId, post_id: id, ordem: ordem++, mime: f.slice(5, f.indexOf(";")), conteudo: f, ...a.controle() }).execute();
      for (const m of e.marcados) await tx.insertInto("esc_post_marcacao").values({ id: uuidv7(), tenant_id: s.tenantId, post_id: id, aluno_id: m }).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "escola", acao: "mural_post", entidade: "esc_post", entidadeId: id, depois: { turma_id: e.turma_id, fotos: e.fotos.length, marcados: e.marcados.length, estado } });
      return { id, estado };
    });
    return c.json(r, 201);
  });

  rota("POST", "/v1/escola/mural/:id/aprovar", { tela: "escola" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    await a.emTenant(s.tenantId, async (tx) => {
      const n = await tx.updateTable("esc_post").set({ estado: "publicado", publicado_em: a.agora(), atualizado_em: a.agora() }).where("tenant_id", "=", s.tenantId).where("id", "=", id).where("estado", "=", "aguardando").executeTakeFirst();
      if (!Number(n.numUpdatedRows)) throw naoEncontrado("Post aguardando");
    });
    return c.json({ ok: true });
  });

  rota("DELETE", "/v1/escola/mural/:id", EQUIPE, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    await a.emTenant(s.tenantId, async (tx) => {
      const p = await tx.selectFrom("esc_post").select(["turma_id", "autor_id"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
      if (!p) throw naoEncontrado("Post");
      if (!ehGestao(s) && p.autor_id !== s.usuarioId) throw new ErroApi(403, "nao_e_seu", "Só quem postou ou a coordenação apaga.");
      await tx.updateTable("esc_post").set({ estado: "apagado", apagado_em: a.agora(), atualizado_em: a.agora() }).where("id", "=", id).execute();
    });
    return c.json({ ok: true });
  });

  rota("DELETE", "/v1/escola/mural/comentarios/:id", EQUIPE, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    await a.emTenant(s.tenantId, async (tx) => {
      const cm = await tx.selectFrom("esc_comentario as cm").innerJoin("esc_post as p", "p.id", "cm.post_id").select(["p.turma_id"]).where("cm.tenant_id", "=", s.tenantId).where("cm.id", "=", id).executeTakeFirst();
      if (!cm) throw naoEncontrado("Comentário");
      const pode = await turmasDaEquipe(tx, s);
      if (pode !== "todas" && !pode.has(cm.turma_id)) throw new ErroApi(403, "nao_e_sua", "Comentário de outra turma.");
      await tx.updateTable("esc_comentario").set({ apagado_em: a.agora(), atualizado_em: a.agora() }).where("id", "=", id).execute();
    });
    return c.json({ ok: true });
  });

  /** Foto para a equipe (a tela da escola usa o token do usuário no cabeçalho e mostra como blob). */
  rota("GET", "/v1/escola/mural/midia/:id", EQUIPE, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const m = await a.emTenant(s.tenantId, async (tx) => {
      const x = await tx.selectFrom("esc_post_midia as m").innerJoin("esc_post as p", "p.id", "m.post_id").select(["m.conteudo", "p.turma_id"]).where("m.tenant_id", "=", s.tenantId).where("m.id", "=", id).where("m.apagado_em", "is", null).executeTakeFirst();
      if (!x) throw naoEncontrado("Foto");
      const pode = await turmasDaEquipe(tx, s);
      if (pode !== "todas" && !pode.has(x.turma_id)) throw new ErroApi(403, "nao_e_sua", "Foto de outra turma.");
      return x.conteudo;
    });
    return enviarFoto(c, m, false);
  });

  // ---------------- área dos pais e do aluno ----------------
  async function contextoArea(c: { req: { param(n: string): string | undefined; header(n: string): string | undefined; query(n: string): string | undefined } }) {
    // a foto vem por <img src>, que não manda cabeçalho: a sessão pode vir em ?s=
    const ar = await o.exigirSessao(c.req.param("token") ?? "", c.req.header("x-area-sessao") ?? c.req.query("s"));
    return a.emTenant(ar.tenant_id, async (tx) => {
      const lista = await alunosDaArea(tx, ar.tenant_id, ar.cliente_id);
      const alvo = lista.find((x) => x.aluno_id === c.req.query("aluno")) ?? lista[0];
      if (!alvo) throw new ErroApi(404, "sem_matricula", "Você não tem matrícula ativa nesta escola.");
      const turmas = (await tx.selectFrom("esc_matricula").select("turma_id").where("tenant_id", "=", ar.tenant_id).where("aluno_id", "=", alvo.aluno_id).where("situacao", "=", "ativa").where("apagado_em", "is", null).execute()).map((x) => x.turma_id);
      const eu = await tx.selectFrom("cliente").select("nome").where("id", "=", ar.cliente_id).executeTakeFirst();
      return { ar, alvo, turmas, nome: eu?.nome ?? "Família" };
    });
  }
  async function postDaArea(tx: Tx, tenantId: string, postId: string, turmas: string[]) {
    const p = await tx.selectFrom("esc_post").select(["id", "turma_id"]).where("tenant_id", "=", tenantId).where("id", "=", postId).where("estado", "=", "publicado").where("apagado_em", "is", null).executeTakeFirst();
    if (!p || !turmas.includes(p.turma_id)) throw naoEncontrado("Post");
    return p;
  }

  rota("GET", "/v1/publico/area/:token/escola/mural", { publica: true }, async (c) => {
    const x = await contextoArea(c);
    return c.json(await a.emTenant(x.ar.tenant_id, (tx) => montarPosts(tx, x.ar.tenant_id, { turmas: x.turmas, estados: ["publicado"] }, x.ar.cliente_id)));
  });

  rota("GET", "/v1/publico/area/:token/escola/mural/midia/:id", { publica: true }, async (c) => {
    const x = await contextoArea(c);
    const id = z.uuid().parse(c.req.param("id"));
    const m = await a.emTenant(x.ar.tenant_id, async (tx) => {
      const r = await tx.selectFrom("esc_post_midia as m").innerJoin("esc_post as p", "p.id", "m.post_id").select(["m.conteudo", "p.turma_id", "p.estado"]).where("m.tenant_id", "=", x.ar.tenant_id).where("m.id", "=", id).where("m.apagado_em", "is", null).where("p.apagado_em", "is", null).executeTakeFirst();
      if (!r || r.estado !== "publicado" || !x.turmas.includes(r.turma_id)) throw new ErroApi(403, "fora_da_turma", "Esta foto não é da turma do seu filho.");
      return r.conteudo;
    });
    return enviarFoto(c, m, c.req.query("baixar") === "1");
  });

  rota("POST", "/v1/publico/area/:token/escola/mural/:id/curtir", { publica: true }, async (c) => {
    const x = await contextoArea(c);
    const id = z.uuid().parse(c.req.param("id"));
    const r = await a.emTenant(x.ar.tenant_id, async (tx) => {
      await postDaArea(tx, x.ar.tenant_id, id, x.turmas);
      const ja = await tx.selectFrom("esc_curtida").select("id").where("post_id", "=", id).where("leitor_id", "=", x.ar.cliente_id).executeTakeFirst();
      if (ja) await tx.deleteFrom("esc_curtida").where("id", "=", ja.id).execute();
      else await tx.insertInto("esc_curtida").values({ id: uuidv7(), tenant_id: x.ar.tenant_id, post_id: id, leitor_id: x.ar.cliente_id, em: a.agora() }).execute();
      return { curti: !ja };
    });
    return c.json(r);
  });

  rota("POST", "/v1/publico/area/:token/escola/mural/:id/comentarios", { publica: true }, async (c) => {
    const x = await contextoArea(c);
    const id = z.uuid().parse(c.req.param("id"));
    const e = await corpo(c, z.object({ texto: z.string().trim().min(1, "Escreva o comentário.").max(500) }));
    const cid = uuidv7();
    await a.emTenant(x.ar.tenant_id, async (tx) => {
      await postDaArea(tx, x.ar.tenant_id, id, x.turmas);
      await tx.insertInto("esc_comentario").values({ id: cid, tenant_id: x.ar.tenant_id, post_id: id, leitor_id: x.ar.cliente_id, usuario_id: null, nome: x.nome.split(" ")[0] ?? "Família", texto: e.texto, denunciado: 0, ...a.controle() }).execute();
    });
    return c.json({ id: cid }, 201);
  });

  rota("DELETE", "/v1/publico/area/:token/escola/mural/comentarios/:id", { publica: true }, async (c) => {
    const x = await contextoArea(c);
    const id = z.uuid().parse(c.req.param("id"));
    await a.emTenant(x.ar.tenant_id, async (tx) => {
      const n = await tx.updateTable("esc_comentario").set({ apagado_em: a.agora(), atualizado_em: a.agora() }).where("tenant_id", "=", x.ar.tenant_id).where("id", "=", id).where("leitor_id", "=", x.ar.cliente_id).executeTakeFirst();
      if (!Number(n.numUpdatedRows)) throw naoEncontrado("Comentário");
    });
    return c.json({ ok: true });
  });

  rota("POST", "/v1/publico/area/:token/escola/mural/comentarios/:id/denunciar", { publica: true }, async (c) => {
    const x = await contextoArea(c);
    const id = z.uuid().parse(c.req.param("id"));
    await a.emTenant(x.ar.tenant_id, (tx) => tx.updateTable("esc_comentario").set({ denunciado: 1, atualizado_em: a.agora() }).where("tenant_id", "=", x.ar.tenant_id).where("id", "=", id).execute());
    return c.json({ ok: true });
  });
}

/** Devolve a foto (data URL guardada) como imagem; `baixar` pede para salvar. Sem cache público. */
function enviarFoto(c: { body: (b: Uint8Array, s: number, h: Record<string, string>) => Response }, dataUrl: string, baixar: boolean) {
  const mime = dataUrl.slice(5, dataUrl.indexOf(";"));
  const bytes = Buffer.from(dataUrl.slice(dataUrl.indexOf(",") + 1), "base64");
  const ext = mime.split("/")[1] ?? "jpg";
  return c.body(new Uint8Array(bytes), 200, { "content-type": mime, "cache-control": "private, max-age=3600", ...(baixar ? { "content-disposition": `attachment; filename="foto-da-turma.${ext}"` } : {}) });
}
