import { hojeEm, telasDoUsuario, uuidv7 } from "@caixai/core";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import type { Contexto } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { instrucoesSistema, textoContexto, tituloConversa, type MensagemModelo, type ModeloIa } from "../servicos/ia.js";

const HISTORICO = 20;

export function registrarIa({ a, rota, corpo, idDaRota }: Contexto, modelo: ModeloIa | null) {
  rota("GET", "/v1/ia/conversas", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    const r = await a.emTenant(s.tenantId, (tx) =>
      tx.selectFrom("ia_conversa").select(["id", "titulo", "tela", "atualizada_em"]).where("tenant_id", "=", s.tenantId).where("usuario_id", "=", s.usuarioId).where("apagado_em", "is", null).orderBy("atualizada_em", "desc").limit(50).execute(),
    );
    return c.json(r);
  });

  rota("GET", "/v1/ia/conversas/:id", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const conv = await tx.selectFrom("ia_conversa").select(["id", "titulo", "tela"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).where("usuario_id", "=", s.usuarioId).where("apagado_em", "is", null).executeTakeFirst();
      if (!conv) return null;
      const msgs = await tx.selectFrom("ia_mensagem").select(["id", "papel", "texto", "momento"]).where("tenant_id", "=", s.tenantId).where("conversa_id", "=", id).orderBy("momento").orderBy("id").execute();
      return { ...conv, mensagens: msgs };
    });
    if (!r) throw naoEncontrado("Conversa");
    return c.json(r);
  });

  rota("DELETE", "/v1/ia/conversas/:id", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    await a.emTenant(s.tenantId, async (tx) => {
      const ctl = a.controle();
      const r = await tx.updateTable("ia_conversa").set({ apagado_em: a.agora(), atualizado_em: ctl.atualizado_em, versao: ctl.versao }).where("tenant_id", "=", s.tenantId).where("id", "=", id).where("usuario_id", "=", s.usuarioId).executeTakeFirst();
      if (!r.numUpdatedRows) throw naoEncontrado("Conversa");
    });
    return c.body(null, 204);
  });

  /** Pergunta (nova conversa ou continuação). Resposta em fluxo (SSE): inicio → texto… → fim (ou erro). */
  rota("POST", "/v1/ia/perguntar", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    if (!modelo) throw new ErroApi(503, "ia_desligada", "A IA não está ligada neste servidor.");
    const e = await corpo(
      c,
      z.object({
        conversa_id: z.uuid().optional(),
        mensagem: z.string().trim().min(1, "Escreva a pergunta.").max(4000),
        contexto: z.object({ tela: z.string().max(40), titulo: z.string().max(120).optional(), dados: z.unknown().optional() }).nullable().optional(),
      }),
    );
    const telas = [...telasDoUsuario(s.acesso)];
    const prep = await a.emTenant(s.tenantId, async (tx) => {
      let convId = e.conversa_id;
      if (convId) {
        const conv = await tx.selectFrom("ia_conversa").select("id").where("tenant_id", "=", s.tenantId).where("id", "=", convId).where("usuario_id", "=", s.usuarioId).where("apagado_em", "is", null).executeTakeFirst();
        if (!conv) throw naoEncontrado("Conversa");
      } else {
        convId = uuidv7();
        await tx.insertInto("ia_conversa").values({ id: convId, tenant_id: s.tenantId, usuario_id: s.usuarioId, titulo: tituloConversa(e.mensagem), tela: e.contexto?.tela ?? null, momento: a.agora(), atualizada_em: a.agora(), ...a.controle() }).execute();
      }
      const anteriores = await tx.selectFrom("ia_mensagem").select(["papel", "texto"]).where("tenant_id", "=", s.tenantId).where("conversa_id", "=", convId).orderBy("momento", "desc").orderBy("id", "desc").limit(HISTORICO).execute();
      await tx
        .insertInto("ia_mensagem")
        .values({ id: uuidv7(), tenant_id: s.tenantId, conversa_id: convId, papel: "usuario", texto: e.mensagem, contexto_json: e.contexto ? JSON.stringify({ tela: e.contexto.tela, titulo: e.contexto.titulo }) : null, momento: a.agora(), ...a.controle() })
        .execute();
      const u = await tx.selectFrom("usuario").select("nome").where("id", "=", s.usuarioId).executeTakeFirst();
      const t = await tx.selectFrom("tenant").select("nome").where("id", "=", s.tenantId).executeTakeFirst();
      return { convId, anteriores: anteriores.reverse(), usuario: u?.nome ?? "", empresa: t?.nome ?? "" };
    });

    const mensagens: MensagemModelo[] = [
      { role: "system", content: instrucoesSistema({ empresa: prep.empresa, usuario: prep.usuario, hoje: hojeEm("America/Sao_Paulo", a.agora()), telas, contexto: textoContexto(e.contexto ?? null, telas) }) },
      ...prep.anteriores.map((m) => ({ role: m.papel === "usuario" ? ("user" as const) : ("assistant" as const), content: m.texto })),
      { role: "user", content: e.mensagem },
    ];

    return streamSSE(c, async (sse) => {
      await sse.writeSSE({ data: JSON.stringify({ tipo: "inicio", conversa_id: prep.convId }) });
      let texto = "";
      const parar = new AbortController();
      sse.onAbort(() => parar.abort());
      try {
        for await (const pedaco of modelo.responder(mensagens, parar.signal)) {
          texto += pedaco;
          await sse.writeSSE({ data: JSON.stringify({ tipo: "texto", t: pedaco }) });
        }
      } catch (err) {
        if (!texto) {
          await sse.writeSSE({ data: JSON.stringify({ tipo: "erro", mensagem: "A IA não respondeu agora. Tente de novo em instantes." }) });
          console.error("ia:", err instanceof Error ? err.message : err);
          return;
        }
      }
      await a.emTenant(s.tenantId, async (tx) => {
        await tx.insertInto("ia_mensagem").values({ id: uuidv7(), tenant_id: s.tenantId, conversa_id: prep.convId, papel: "ia", texto, contexto_json: null, momento: a.agora(), ...a.controle() }).execute();
        await tx.updateTable("ia_conversa").set({ atualizada_em: a.agora() }).where("id", "=", prep.convId).execute();
      });
      await sse.writeSSE({ data: JSON.stringify({ tipo: "fim" }) });
    });
  });
}
