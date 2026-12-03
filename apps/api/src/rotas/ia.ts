import { hojeEm, telasDoUsuario, uuidv7 } from "@caixai/core";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import type { Contexto } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { auditar } from "../servicos/empresa.js";
import { cifrar, decifrar } from "../servicos/cofre.js";
import { executarFerramenta, executarLembrar, executarMontar, FERRAMENTA_LEMBRAR, FERRAMENTA_MONTAR, FERRAMENTAS_LEITURA, type ChamarApi } from "../servicos/ferramentas.js";
import { contextoBase } from "./iaBase.js";
import { executarAcao, FERRAMENTAS_ACAO, NOMES_ACAO } from "../servicos/acoes.js";
import { arquivoGuardado, executarExportar, FERRAMENTA_EXPORTAR } from "../servicos/exportarIa.js";
import { instrucoesSistema, textoContexto, tituloConversa, type ChamadaFerramenta, type MensagemModelo, type ModeloIa } from "../servicos/ia.js";
import { adicionarProvedor, CATALOGO_PROVEDORES, ErroRoteador, listarProvedores, modeloDoTenant, ponteMotor, provisionarTenant, removerProvedor, usoDoTenant, type OpcoesRoteador } from "../servicos/roteador.js";

const HISTORICO = 20;

export function registrarIa({ a, rota, corpo, idDaRota, assinatura }: Contexto, modeloFixo: ModeloIa | null, roteador: (OpcoesRoteador & { chaveCofre: Uint8Array }) | null = null, interno: ((r: Request) => Promise<Response>) | null = null) {
  /** O modelo da empresa: no 9Router, a chave de consumo dela (criada no primeiro uso); sem roteador, o modelo fixo. */
  const provisionando = new Map<string, Promise<ModeloIa>>();
  async function modeloDa(tenantId: string): Promise<ModeloIa | null> {
    // IA custa: só com teste em vigor ou assinatura em dia (o cliente pirata offline não chega aqui)
    await assinatura.exigir(tenantId, "ia");
    if (!roteador) return modeloFixo;
    const r = roteador;
    const salvo = await a.emTenant(tenantId, (tx) => tx.selectFrom("ia_roteador").select(["chave_cifrada", "combo"]).where("tenant_id", "=", tenantId).executeTakeFirst());
    if (salvo) return modeloDoTenant(r, decifrar(r.chaveCofre, salvo.chave_cifrada).toString("utf8"), salvo.combo);
    // duas perguntas ao mesmo tempo no primeiro uso dividem o mesmo provisionamento
    let p = provisionando.get(tenantId);
    if (!p) {
      p = (async () => {
        const nome = (await a.emTenant(tenantId, (tx) => tx.selectFrom("tenant").select("nome").where("id", "=", tenantId).executeTakeFirst()))?.nome ?? tenantId;
        const { chave, combo } = await provisionarTenant(r, tenantId, nome);
        await a.emTenant(tenantId, (tx) => tx.insertInto("ia_roteador").values({ id: uuidv7(), tenant_id: tenantId, chave_cifrada: cifrar(r.chaveCofre, chave), combo, momento: a.agora(), ...a.controle() }).execute());
        return modeloDoTenant(r, chave, combo);
      })().finally(() => provisionando.delete(tenantId));
      provisionando.set(tenantId, p);
    }
    return p;
  }

  // ---------------- IA > Provedores: o dono liga os provedores dele; a IA da casa fica de reserva ----------------
  function exigirRoteador() {
    if (!roteador) throw new ErroApi(503, "sem_roteador", "Os provedores próprios ficam disponíveis quando a IA da empresa estiver ligada.");
    return roteador;
  }
  function soDono(s: { acesso: { dono?: boolean } }) {
    if (!s.acesso.dono) throw new ErroApi(403, "so_dono", "Só o dono da empresa liga ou desliga provedores de IA.");
  }
  async function comRoteador<T>(f: () => Promise<T>): Promise<T> {
    try {
      return await f();
    } catch (err) {
      if (err instanceof ErroApi) throw err;
      console.error("ia provedores:", err instanceof Error ? err.message : err);
      if (err instanceof ErroRoteador && /respondeu 400/.test(err.message)) throw new ErroApi(422, "provedor_recusado", "O provedor não aceitou os dados. Confira a chave e o modelo.");
      throw new ErroApi(503, "ia_indisponivel", "Não consegui falar com a central de IA agora. Tente de novo em instantes.");
    }
  }

  /** Planilha gerada pela IA (link aleatório, vale 1 hora). Pública: o navegador baixa sem o cabeçalho de login. */
  rota("GET", "/v1/ia/arquivo/:token", { publica: true }, async (c) => {
    const g = arquivoGuardado(c.req.param("token") ?? "");
    if (!g) throw new ErroApi(404, "arquivo_expirado", "Esse arquivo expirou. Peça de novo para a IA.");
    return new Response(g.dados as BodyInit, { headers: { "content-type": g.tipo, "content-disposition": `attachment; filename="${g.nome}"`, "cache-control": "no-store" } });
  });

  rota("GET", "/v1/ia/provedores", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    soDono(s);
    const r = exigirRoteador();
    return comRoteador(async () => {
      await modeloDa(s.tenantId);
      return c.json({ catalogo: CATALOGO_PROVEDORES, provedores: await listarProvedores(r, s.tenantId), reserva: "IA da casa (Rangel Tech)" });
    });
  });

  rota("POST", "/v1/ia/provedores", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    soDono(s);
    const r = exigirRoteador();
    const e = await corpo(
      c,
      z.object({
        provedor: z.enum(CATALOGO_PROVEDORES.map((p) => p.id) as [string, ...string[]]),
        chave: z.string().trim().min(10, "Cole a chave de API do provedor.").max(400),
        modelo: z.string().trim().max(120).optional(),
      }),
    );
    return comRoteador(async () => {
      await modeloDa(s.tenantId);
      const novo = await adicionarProvedor(r, s.tenantId, { provedor: e.provedor, chave: e.chave, modelo: e.modelo ?? null });
      await a.emTenant(s.tenantId, (tx) => auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "ia", acao: "ligar_provedor", entidade: "ia_provedor", entidadeId: novo.id ?? e.provedor, depois: { provedor: e.provedor, modelo: e.modelo ?? null } }));
      return c.json({ ok: true, id: novo.id }, 201);
    });
  });

  rota("DELETE", "/v1/ia/provedores/:id", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    soDono(s);
    const r = exigirRoteador();
    const id = c.req.param("id") ?? "";
    if (!/^[A-Za-z0-9_-]{6,80}$/.test(id)) throw naoEncontrado("Provedor");
    return comRoteador(async () => {
      try {
        await removerProvedor(r, s.tenantId, id);
      } catch (err) {
        if (err instanceof ErroRoteador && /não encontrado/.test(err.message)) throw naoEncontrado("Provedor");
        throw err;
      }
      await a.emTenant(s.tenantId, (tx) => auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "ia", acao: "desligar_provedor", entidade: "ia_provedor", entidadeId: id, depois: null }));
      return c.body(null, 204);
    });
  });

  // Tela nativa de provedores (igual à do Cérebro Pro): a tela fala com /v1/ia/motor/<rota do 9Router>, a API repassa
  // ao 9Router compartilhado no tenant da empresa. Só o dono; só as rotas de provedores, nós compatíveis e OAuth.
  for (const metodo of ["GET", "POST", "PUT", "DELETE"] as const) {
    rota(metodo, "/v1/ia/motor/*", { autenticado: true }, async (c) => {
      const s = c.get("sessao");
      soDono(s);
      const r = exigirRoteador();
      const url = new URL(c.req.url);
      const caminho = url.pathname.replace(/^\/v1\/ia\/motor\//, "").replace(/\/$/, "");
      let bruto: unknown;
      if (metodo !== "GET") {
        try {
          bruto = await c.req.json();
        } catch {
          bruto = undefined;
        }
      }
      return comRoteador(async () => {
        await modeloDa(s.tenantId);
        const res = await ponteMotor(r, s.tenantId, metodo, caminho, url.search, bruto);
        if (metodo !== "GET" && res.status < 300 && !/\/(test|validate|authorize|device-code)$/.test(caminho))
          await a.emTenant(s.tenantId, (tx) => auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "ia", acao: `provedor_${metodo.toLowerCase()}`, entidade: "ia_provedor", entidadeId: caminho.slice(0, 120), depois: null }));
        return c.json(res.json as object, res.status as 200);
      });
    });
  }

  /** Uso da IA no mês (para a cota do plano). */
  rota("GET", "/v1/ia/uso", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    if (!roteador) return c.json({ perguntas: null, tokens: null, custo: null, fonte: "sem_roteador" });
    const hoje = new Date(a.agora());
    const desde = new Date(Date.UTC(hoje.getUTCFullYear(), hoje.getUTCMonth(), 1)).toISOString();
    try {
      return c.json({ ...(await usoDoTenant(roteador, s.tenantId, desde, new Date(a.agora() + 1000).toISOString())), desde, fonte: "9router" });
    } catch {
      return c.json({ perguntas: null, tokens: null, custo: null, desde, fonte: "indisponivel" });
    }
  });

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
    let modelo: ModeloIa | null;
    try {
      modelo = await modeloDa(s.tenantId);
    } catch (err) {
      if (err instanceof ErroApi) throw err; // assinatura vencida e afins: a mensagem certa para a pessoa
      console.error("ia roteador:", err instanceof Error ? err.message : err);
      throw new ErroApi(503, "ia_indisponivel", "A IA está se preparando para a sua empresa. Tente de novo em instantes.");
    }
    if (!modelo) throw new ErroApi(503, "ia_desligada", "A IA não está ligada neste servidor.");
    const m = modelo;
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
      const base = await contextoBase(tx, s.tenantId, "assistente", e.mensagem, s.usuarioId);
      return { convId, anteriores: anteriores.reverse(), usuario: u?.nome ?? "", empresa: t?.nome ?? "", base };
    });

    const mensagens: MensagemModelo[] = [
      { role: "system", content: instrucoesSistema({ empresa: prep.empresa, usuario: prep.usuario, hoje: hojeEm("America/Sao_Paulo", a.agora()), telas, contexto: textoContexto(e.contexto ?? null, telas) }) + (prep.base ? `\n\n${prep.base}` : "") },
      ...prep.anteriores.map((m) => ({ role: m.papel === "usuario" ? ("user" as const) : ("assistant" as const), content: m.texto })),
      { role: "user", content: e.mensagem },
    ];

    // ferramentas (leitura e ação): chamam a API com o token de quem pergunta (permissão por tela vale igual)
    const autorizacao = c.req.header("authorization") ?? "";
    const chamar: ChamarApi = async (caminho, metodo = "GET", corpo) => {
      const r = await interno!(
        new Request(`http://interno${caminho}`, {
          method: metodo,
          headers: { authorization: autorizacao, ...(corpo !== undefined ? { "content-type": "application/json" } : {}) },
          ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}),
        }),
      );
      const t = await r.text();
      let json: unknown = null;
      try {
        json = t ? JSON.parse(t) : null;
      } catch {
        json = t.slice(0, 200);
      }
      return { status: r.status, json };
    };
    const ferramentas = interno ? [...FERRAMENTAS_LEITURA, ...FERRAMENTAS_ACAO, FERRAMENTA_EXPORTAR, FERRAMENTA_LEMBRAR, FERRAMENTA_MONTAR] : undefined;

    return streamSSE(c, async (sse) => {
      await sse.writeSSE({ data: JSON.stringify({ tipo: "inicio", conversa_id: prep.convId }) });
      let texto = "";
      const consultas: string[] = [];
      const parar = new AbortController();
      sse.onAbort(() => parar.abort());
      try {
        // até 8 rodadas: o modelo pede consultas/ações, o Caixaí executa e devolve, o modelo responde. Na última ele
        // responde com o que já tem (sem ferramenta), para nunca terminar em "agora preciso consultar…".
        const RODADAS = 8;
        for (let rodada = 0; rodada < RODADAS; rodada++) {
          const pedidas: ChamadaFerramenta[] = [];
          const ultima = rodada === RODADAS - 1;
          if (ultima) mensagens.push({ role: "system", content: "Responda agora ao usuário com o que já consultou. Não peça mais consultas; se faltou algum dado, diga qual." });
          for await (const pedaco of m.responder(mensagens, parar.signal, ultima ? undefined : ferramentas)) {
            if (typeof pedaco === "string") {
              texto += pedaco;
              await sse.writeSSE({ data: JSON.stringify({ tipo: "texto", t: pedaco }) });
            } else pedidas.push(pedaco);
          }
          if (!pedidas.length) break;
          // o texto desta rodada ("vou consultar…") e o da próxima ficam em parágrafos separados
          if (texto.trim() && !texto.endsWith("\n\n")) {
            texto += "\n\n";
            await sse.writeSSE({ data: JSON.stringify({ tipo: "texto", t: "\n\n" }) });
          }
          mensagens.push({ role: "assistant", content: "", tool_calls: pedidas.map((p, i) => ({ id: p.id || `chamada_${rodada}_${i}`, type: "function" as const, function: { name: p.nome, arguments: p.argumentos || "{}" } })) });
          for (const [i, p] of pedidas.entries()) {
            const r = p.nome === "lembrar" ? await executarLembrar(p.argumentos, chamar) : p.nome === "montar_relatorio" ? await executarMontar(p.argumentos, chamar) : p.nome === "exportar_lista" ? await executarExportar(p.argumentos, chamar, s.tenantId) : NOMES_ACAO.has(p.nome) ? await executarAcao(p.nome, p.argumentos, chamar) : await executarFerramenta(p.nome, p.argumentos, chamar);
            consultas.push(r.resumo);
            await sse.writeSSE({ data: JSON.stringify({ tipo: "consulta", resumo: r.resumo }) });
            mensagens.push({ role: "tool", tool_call_id: p.id || `chamada_${rodada}_${i}`, content: r.conteudo });
          }
        }
      } catch (err) {
        if (!texto) {
          await sse.writeSSE({ data: JSON.stringify({ tipo: "erro", mensagem: "A IA não respondeu agora. Tente de novo em instantes." }) });
          console.error("ia:", err instanceof Error ? err.message : err);
          return;
        }
      }
      // o provedor fechou sem dizer nada (travou e caiu): avisa em vez de deixar a conversa muda
      if (!texto.trim()) {
        await sse.writeSSE({ data: JSON.stringify({ tipo: "erro", mensagem: "A IA não respondeu agora. Tente de novo em instantes." }) });
        console.error("ia: resposta vazia do provedor");
        return;
      }
      await a.emTenant(s.tenantId, async (tx) => {
        await tx.insertInto("ia_mensagem").values({ id: uuidv7(), tenant_id: s.tenantId, conversa_id: prep.convId, papel: "ia", texto, contexto_json: consultas.length ? JSON.stringify({ consultas }) : null, momento: a.agora(), ...a.controle() }).execute();
        await tx.updateTable("ia_conversa").set({ atualizada_em: a.agora() }).where("id", "=", prep.convId).execute();
      });
      await sse.writeSSE({ data: JSON.stringify({ tipo: "fim" }) });
    });
  });
  return { modeloDa };
}
