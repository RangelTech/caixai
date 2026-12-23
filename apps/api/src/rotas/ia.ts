import { CABECALHO_IA, MARCA_IA } from "../servicos/origemIa.js";
import { atalhoArquivo } from "../servicos/atalhoArquivo.js";
import { hojeEm, telasDoUsuario, uuidv7 } from "@caixai/core";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import type { Contexto } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { auditar } from "../servicos/empresa.js";
import { cifrar, decifrar } from "../servicos/cofre.js";
import { executarFerramenta, executarLembrar, executarMontar, FERRAMENTA_LEMBRAR, FERRAMENTA_ABRIR_SKILL, FERRAMENTA_MONTAR, FERRAMENTAS_LEITURA, type ChamarApi } from "../servicos/ferramentas.js";
import { contextoBase } from "./iaBase.js";
import { executarAcao, FERRAMENTAS_ACAO, NOMES_ACAO } from "../servicos/acoes.js";
import { SKILLS_PUBLICAS } from "../dados/skillsPublicas.js";
import { acaoPequena, executarGestao, FERRAMENTAS_GESTAO, NOMES_GESTAO } from "../servicos/acoesGestao.js";
import { atalhoProdutos } from "../servicos/atalhoProdutos.js";
import { atalhoFoto } from "../servicos/atalhoFoto.js";
import { comReserva, criarPlanejador, type OpcoesPlanejador } from "../servicos/planejador.js";
import { arquivoGuardado, executarExportar, FERRAMENTA_EXPORTAR, guardarArquivo } from "../servicos/exportarIa.js";
import { abrirSessaoAgente, fecharSessaoAgente, responderMcp, rodarAgente, sessaoAgente, type OpcoesAgente } from "../servicos/agente.js";
import { avaliarLaco, classificar, disseQueFez, ehDificil, PEDE_OK, textoMotivo, type MotivoAgente } from "../servicos/porteiro.js";
import { instrucoesSistema, textoContexto, tituloConversa, type ChamadaFerramenta, type MensagemModelo, type ModeloIa } from "../servicos/ia.js";
import { adicionarProvedor, CATALOGO_PROVEDORES, ErroRoteador, listarProvedores, modeloDoTenant, ponteMotor, provisionarTenant, removerProvedor, usoDoTenant, type OpcoesRoteador } from "../servicos/roteador.js";
import { ehImagemDeVerdade, NAO_E_FOTO } from "../servicos/imagemReal.js";

const HISTORICO = 20;

/**
 * Resposta anterior do Sócio com o rastro do que as ferramentas fizeram naquela vez. Sem isso o modelo via números e
 * "feito" no histórico sem nenhuma consulta e passava a se corrigir a cada resposta ("não chamei nenhuma ferramenta",
 * prova do pacote 3 em produção, 13/12/2026).
 */
function comRastro(texto: string, contextoJson: string | null): string {
  try {
    const c = contextoJson ? (JSON.parse(contextoJson) as { consultas?: string[] }) : null;
    const l = (c?.consultas ?? []).filter((x) => typeof x === "string" && x).slice(-8);
    return l.length ? `${texto}

(ferramentas usadas nesta resposta, só para você saber; não repita: ${l.map((x) => x.slice(0, 160)).join(" | ")})` : texto;
  } catch {
    return texto;
  }
}

export function registrarIa({ a, rota, corpo, idDaRota, assinatura }: Contexto, modeloFixo: ModeloIa | null, roteador: (OpcoesRoteador & { chaveCofre: Uint8Array }) | null = null, interno: ((r: Request) => Promise<Response>) | null = null, agente: OpcoesAgente | null = null, opPlanejador: OpcoesPlanejador | null = null) {
  const planejador = opPlanejador ? criarPlanejador(a, opPlanejador) : null;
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

  /** Chave de consumo da empresa no 9Router (o agente fala com o mesmo combo da IA da empresa). */
  async function chaveDoTenant(tenantId: string): Promise<{ chave: string; combo: string } | null> {
    if (!roteador) return null;
    await modeloDa(tenantId);
    const salvo = await a.emTenant(tenantId, (tx) => tx.selectFrom("ia_roteador").select(["chave_cifrada", "combo"]).where("tenant_id", "=", tenantId).executeTakeFirst());
    return salvo ? { chave: decifrar(roteador.chaveCofre, salvo.chave_cifrada).toString("utf8"), combo: salvo.combo } : null;
  }

  /**
   * Servidor MCP do agente (spec 86 §8): JSON-RPC por HTTP, sem estado. Pública na rota, mas só responde com o token curto da
   * tarefa (empresa + usuário + conversa), que o Gesthor entrega ao executor a cada pedido. Na internet o Traefik nem chega aqui
   * com token válido: o token só existe dentro da VM, durante a tarefa.
   */
  rota("POST", "/v1/ia/mcp", { publica: true }, async (c) => {
    const tk = (c.req.header("authorization") ?? "").replace(/^Bearer\s+/i, "");
    const s = tk ? sessaoAgente(tk) : null;
    if (!s) return c.json({ jsonrpc: "2.0", id: null, error: { code: -32001, message: "token do agente inválido ou vencido" } }, 401);
    let bruto: unknown;
    try {
      bruto = await c.req.json();
    } catch {
      return c.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "JSON inválido" } }, 400);
    }
    const r = await responderMcp(bruto, s, a.dialeto === "postgres" ? a.db : null);
    if (r === null) return c.body(null, 202);
    return c.json(r as object);
  });
  rota("GET", "/v1/ia/mcp", { publica: true }, async (c) => c.body(null, 405));

  /**
   * Modelo do agente no combo de planejamento: o agente chama aqui com o token curto da tarefa e o Gesthor repassa ao 9Router
   * com a chave guardada. Assim a chave, que vale para todas as empresas, nunca entra na área de trabalho de uma delas.
   */
  // o Claude Code confere o modelo na lista antes de começar ("unrecognized_model" sem ela)
  const modeloDaLista = () => ({ id: planejador!.combo, type: "model", display_name: "Gesthor planejamento", created_at: "2026-12-11T00:00:00Z" });
  rota("GET", "/v1/ia/modelo/v1/models", { publica: true }, async (c) => (planejador ? c.json({ data: [modeloDaLista()], has_more: false, first_id: planejador.combo, last_id: planejador.combo }) : c.json({ data: [] }, 404)));
  rota("GET", "/v1/ia/modelo/v1/models/:id", { publica: true }, async (c) => (planejador && c.req.param("id") === planejador.combo ? c.json(modeloDaLista()) : c.json({ type: "error", error: { type: "not_found_error", message: "modelo não encontrado" } }, 404)));
  for (const caminho of ["messages", "messages/count_tokens"] as const)
    rota("POST", `/v1/ia/modelo/v1/${caminho}`, { publica: true }, async (c) => {
      const tk = c.req.header("x-api-key") ?? (c.req.header("authorization") ?? "").replace(/^Bearer\s+/i, "");
      const s = tk ? sessaoAgente(tk) : null;
      if (!s?.planejar || !planejador) return c.json({ type: "error", error: { type: "authentication_error", message: "token da tarefa inválido ou vencido" } }, 401);
      const corpoModelo = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
      if (!corpoModelo) return c.json({ type: "error", error: { type: "invalid_request_error", message: "JSON inválido" } }, 400);
      return planejador.repassar(s.tenantId, caminho, corpoModelo, c.req.raw.headers, c.req.raw.signal, () => chaveDoTenant(s.tenantId));
    });

  rota("GET", "/v1/ia/provedores", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    soDono(s);
    const r = exigirRoteador();
    return comRoteador(async () => {
      await modeloDa(s.tenantId);
      return c.json({ catalogo: CATALOGO_PROVEDORES, provedores: await listarProvedores(r, s.tenantId), reserva: "Padrão da casa (Rangel Tech)" });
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
      const brutas = await tx.selectFrom("ia_mensagem").select(["id", "papel", "texto", "momento", "contexto_json"]).where("tenant_id", "=", s.tenantId).where("conversa_id", "=", id).orderBy("momento").orderBy("id").execute();
      // respostas do agente voltam com as etapas e o tempo (o cartão do chat se refaz ao abrir a conversa)
      const msgs = brutas.map(({ contexto_json, ...m }) => {
        if (m.papel !== "ia" || !contexto_json) return m;
        try {
          const c = JSON.parse(contexto_json) as { agente?: boolean; passos?: string[]; segundos?: number; motivo?: string };
          return c.agente ? { ...m, agente: { passos: c.passos ?? [], segundos: c.segundos ?? null, assumiu: !!c.motivo } } : m;
        } catch {
          return m;
        }
      });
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
  /**
   * Comprovante de Pix por foto (spec 99 §1.1): o modelo que enxerga imagem lê E2E, valor, data e quem pagou; depois o
   * conferidor (/v1/pix/conferir) procura no banco, no extrato e nos Pix do Gesthor. O que o caixa digitou vale mais que a leitura.
   */
  /** Autonomia do Sócio (spec 99 §5): só o dono liga ou desliga. */
  rota("GET", "/v1/ia/autonomia", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    const t = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("tenant").select("ia_autonomia").where("id", "=", s.tenantId).executeTakeFirst());
    return c.json({ pequenas: t?.ia_autonomia === 1, pode_mudar: !!s.acesso.dono });
  });
  rota("PUT", "/v1/ia/autonomia", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    if (!s.acesso.dono) throw new ErroApi(403, "so_dono", "Só o dono decide o que o Sócio faz sem perguntar.");
    const e = await corpo(c, z.object({ pequenas: z.boolean() }));
    await a.emTenant(s.tenantId, async (tx) => {
      await tx.updateTable("tenant").set({ ia_autonomia: e.pequenas ? 1 : 0 } as never).where("id", "=", s.tenantId).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "ia", acao: "autonomia_socio", entidade: "tenant", entidadeId: s.tenantId, depois: { pequenas: e.pequenas } });
    });
    return c.json({ pequenas: e.pequenas });
  });

  rota("POST", "/v1/pix/comprovante", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(
      c,
      z.object({
        imagem: z.string().regex(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/, "Envie a foto do comprovante (JPEG, PNG ou WebP).").max(8_000_000, "Foto grande demais.").refine(ehImagemDeVerdade, NAO_E_FOTO),
        valor: z.number().int().min(1).optional(),
        aceitar: z.object({ origem_tipo: z.string().max(30), origem_id: z.uuid().optional() }).optional(),
      }),
    );
    if (!interno) throw new ErroApi(503, "ia_desligada", "Conferência por foto indisponível neste servidor.");
    const base = await modeloDa(s.tenantId);
    if (!base) throw new ErroApi(503, "ia_desligada", "O Sócio não está ligado nesta empresa.");
    const m = planejador ? comReserva(planejador.modelo(s.tenantId), base) : base;
    const instrucao =
      'Você lê comprovantes de Pix brasileiros. Responda SÓ um JSON: {"e2e": "código E2E/ID da transação que começa com E e tem 32 caracteres, ou null", "valor": "valor em reais com ponto decimal, ex. 58.90", "data": "AAAA-MM-DD", "hora": "HH:MM", "pagador": "nome de quem pagou", "banco_pagador": "banco de quem pagou", "recebedor": "nome de quem recebeu", "agendado": true se for agendamento e não pagamento feito}. Não invente: campo que não aparece vai null.';
    let t = "";
    for await (const p of m.responder([{ role: "system", content: instrucao }, { role: "user", content: [{ type: "image_url", image_url: { url: e.imagem } }, { type: "text", text: "Leia este comprovante." }] }])) if (typeof p === "string") t += p;
    let lido: { e2e?: string | null; valor?: string | number | null; data?: string | null; hora?: string | null; pagador?: string | null; banco_pagador?: string | null; recebedor?: string | null; agendado?: boolean | null } = {};
    try {
      lido = JSON.parse(/\{[\s\S]*\}/.exec(t)?.[0] ?? "{}");
    } catch {
      lido = {};
    }
    const valorLido = lido.valor != null ? Math.round(Number(String(lido.valor).replace(/[^\d.,]/g, "").replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", ".")) * 100) : 0;
    const valor = e.valor ?? (valorLido > 0 ? valorLido : 0);
    if (!valor) throw new ErroApi(422, "comprovante_ilegivel", "Não consegui ler o valor no comprovante. Digite o valor e tente de novo.");
    const e2e = lido.e2e && /^E\d{8}\d{12}[A-Za-z0-9]{11}$/.test(lido.e2e.replace(/\s+/g, "")) ? lido.e2e.replace(/\s+/g, "").toUpperCase() : undefined;
    const data = lido.data && /^\d{4}-\d{2}-\d{2}$/.test(lido.data) ? lido.data : undefined;
    // o que a tela mostra como "Lido no print": valor sempre em centavos, nos dois caminhos (agendado e Pix comum)
    const lidoTela = { e2e: e2e ?? null, valor: valorLido || null, data: data ?? null, hora: lido.hora ?? null, pagador: lido.pagador ?? null, banco: lido.banco_pagador ?? null, recebedor: lido.recebedor ?? null };
    if (lido.agendado) return c.json({ situacao: "nao_achado", onde: "", e2e: null, mensagem: "Isso é um AGENDAMENTO, não um Pix pago. Só vale quando o dinheiro cair.", lido: lidoTela });
    const r = await interno(
      new Request("http://interno/v1/pix/conferir", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: c.req.header("authorization") ?? "" },
        body: JSON.stringify({ ...(e2e ? { e2e } : {}), valor, ...(data ? { data } : {}), ...(lido.pagador ? { pagador: String(lido.pagador).slice(0, 120) } : {}), ...(e.aceitar ? { aceitar: e.aceitar } : {}) }),
      }),
    );
    const conf = (await r.json()) as Record<string, unknown>;
    if (!r.ok) return c.json(conf, r.status as 400);
    // valor do print diferente do que o caixa digitou: avisa (golpe comum é editar o valor)
    const divergente = e.valor && valorLido && valorLido !== e.valor;
    return c.json({ ...conf, lido: lidoTela, ...(divergente ? { alerta: `O comprovante mostra ${(valorLido / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}, diferente do valor digitado.` } : {}) });
  });

  rota("POST", "/v1/ia/perguntar", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    let modelo: ModeloIa | null;
    try {
      modelo = await modeloDa(s.tenantId);
    } catch (err) {
      if (err instanceof ErroApi) throw err; // assinatura vencida e afins: a mensagem certa para a pessoa
      console.error("ia roteador:", err instanceof Error ? err.message : err);
      throw new ErroApi(503, "ia_indisponivel", "O Sócio está se preparando para a sua empresa. Tente de novo em instantes.");
    }
    if (!modelo) throw new ErroApi(503, "ia_desligada", "O Sócio não está ligado neste servidor.");
    let m = modelo;
    const e = await corpo(
      c,
      z.object({
        conversa_id: z.uuid().optional(),
        mensagem: z.string().trim().min(1, "Escreva a pergunta.").max(4000),
        // arquivos enviados no chat (Excel, CSV, PDF, imagem): vão para o agente, que lê e trabalha com eles
        arquivos: z.array(z.object({ nome: z.string().trim().min(1).max(120), base64: z.string().max(21_000_000) })).max(5).optional(),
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
      const anteriores = (await tx.selectFrom("ia_mensagem").select(["papel", "texto", "contexto_json"]).where("tenant_id", "=", s.tenantId).where("conversa_id", "=", convId).orderBy("momento", "desc").orderBy("id", "desc").limit(HISTORICO).execute()).reverse();
      await tx
        .insertInto("ia_mensagem")
        .values({ id: uuidv7(), tenant_id: s.tenantId, conversa_id: convId, papel: "usuario", texto: e.mensagem, contexto_json: e.contexto || e.arquivos?.length ? JSON.stringify({ ...(e.contexto ? { tela: e.contexto.tela, titulo: e.contexto.titulo } : {}), ...(e.arquivos?.length ? { anexos: e.arquivos.map((x) => x.nome) } : {}) }) : null, momento: a.agora(), ...a.controle() })
        .execute();
      // porteiro: a última resposta da IA veio do agente? pediu um "sim"?
      const ultimaIa = [...anteriores].reverse().find((m) => m.papel === "ia");
      let foiAgente = false;
      let foiPlanejar = false;
      try {
        const ctx = ultimaIa?.contexto_json ? (JSON.parse(ultimaIa.contexto_json) as { agente?: boolean; planejar?: boolean }) : {};
        foiAgente = ctx.agente === true;
        foiPlanejar = ctx.planejar === true;
      } catch {
        /* contexto antigo */
      }
      // com arquivo anexado vai direto para o agente (o laço rápido não lê arquivo)
      const caminho = e.arquivos?.length && agente ? "agente" : classificar(e.mensagem, ultimaIa ? { agente: foiAgente && !!agente, pediuOk: PEDE_OK.test(ultimaIa.texto) } : null);
      const retomar = foiAgente && !!agente;
      const u = await tx.selectFrom("usuario").select("nome").where("id", "=", s.usuarioId).executeTakeFirst();
      const t = await tx.selectFrom("tenant").select("nome").where("id", "=", s.tenantId).executeTakeFirst();
      // conversa simples não consulta nada: responde rápido
      const base = caminho === "conversa" ? "" : await contextoBase(tx, s.tenantId, "assistente", e.mensagem, s.usuarioId, true);
      // a confirmação ("pode") de um pedido difícil continua no mesmo modelo
      const dificil = caminho !== "conversa" && (ehDificil(e.mensagem) || (foiPlanejar && !!ultimaIa && PEDE_OK.test(ultimaIa.texto)));
      return { convId, anteriores, usuario: u?.nome ?? "", empresa: t?.nome ?? "", base, caminho, retomar, dificil };
    });
    // combo de planejamento: pedido difícil, arquivo e o que o dia a dia não resolver, dentro do limite do mês
    let podePlanejar = false;
    if (planejador && prep.caminho !== "conversa")
      podePlanejar = true; // sem limite mensal (decisão do Lucas, 11/12): o gasto segue medido em uso_diario
    const noForte = podePlanejar && (prep.dificil || !!e.arquivos?.length);
    // dia a dia: Qwen; se ele falhar antes de responder, o combo leve (Haiku) responde
    const leve = planejador?.leve(s.tenantId) ?? null;
    if (leve) m = comReserva(m, leve);
    const doDiaADia = m;
    if (noForte) m = comReserva(planejador!.modelo(s.tenantId), doDiaADia);
    const hoje = hojeEm("America/Sao_Paulo", a.agora());

    const mensagens: MensagemModelo[] =
      prep.caminho === "conversa"
        ? [
            { role: "system", content: `Você é o Sócio, o assistente automático do sistema de gestão da empresa ${prep.empresa} (não é uma pessoa). Quem fala com você: ${prep.usuario}. Hoje é ${hoje}. Responda em português, curto e cordial (uma ou duas frases), e se fizer sentido ofereça ajuda com vendas, estoque, financeiro ou cadastros. Não invente números.` },
            ...prep.anteriores.slice(-4).map((m) => ({ role: m.papel === "usuario" ? ("user" as const) : ("assistant" as const), content: m.texto })),
            { role: "user", content: e.mensagem },
          ]
        : [
            { role: "system", content: instrucoesSistema({ empresa: prep.empresa, usuario: prep.usuario, hoje, telas, contexto: textoContexto(e.contexto ?? null, telas) }) + (prep.base ? `\n\n${prep.base}` : "") },
            ...prep.anteriores.map((m) => ({ role: m.papel === "usuario" ? ("user" as const) : ("assistant" as const), content: m.papel === "usuario" ? m.texto : comRastro(m.texto, m.contexto_json) })),
            { role: "user", content: e.mensagem },
          ];

    // ferramentas (leitura e ação): chamam a API com o token de quem pergunta (permissão por tela vale igual)
    const autorizacao = c.req.header("authorization") ?? "";
    const chamar: ChamarApi = async (caminho, metodo = "GET", corpo) => {
      const r = await interno!(
        new Request(`http://interno${caminho}`, {
          method: metodo,
          headers: { authorization: autorizacao, "x-caixai-origem": "ia", [CABECALHO_IA]: MARCA_IA, ...(corpo !== undefined ? { "content-type": "application/json" } : {}) },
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
    const ferramentas = interno ? [...FERRAMENTAS_LEITURA, ...FERRAMENTAS_ACAO, ...FERRAMENTAS_GESTAO, FERRAMENTA_EXPORTAR, FERRAMENTA_LEMBRAR, FERRAMENTA_MONTAR, FERRAMENTA_ABRIR_SKILL] : undefined;
    /** Texto da skill que a IA pediu (pública ou da empresa). */
    const abrirSkill = async (argumentos: string) => {
      let nome = "";
      try {
        nome = String((JSON.parse(argumentos || "{}") as { nome?: unknown }).nome ?? "").trim();
      } catch {
        /* argumentos quebrados */
      }
      const pub = SKILLS_PUBLICAS.find((x) => x.nome === nome);
      const daEmpresa = pub ? null : await a.emTenant(s.tenantId, (tx) => tx.selectFrom("ia_skill").select(["nome", "conteudo"]).where("tenant_id", "=", s.tenantId).where("ativa", "=", 1).where("nome", "=", nome).executeTakeFirst());
      const achada = pub ?? daEmpresa;
      return achada ? { resumo: `skill: ${achada.nome}`, conteudo: achada.conteudo.slice(0, 20_000) } : { resumo: `skill "${nome}" (não existe)`, conteudo: JSON.stringify({ erro: "Essa skill não existe. Use um nome da lista ou siga sem skill." }) };
    };

    // autonomia (spec 99 §5): ação pequena e reversível vai direto, sem a prévia, se o dono ligou
    const autonomia = (await a.emTenant(s.tenantId, (tx) => tx.selectFrom("tenant").select("ia_autonomia").where("id", "=", s.tenantId).executeTakeFirst()))?.ia_autonomia === 1;
    const autonomo = (nome: string, argumentos: string) => {
      if (!autonomia) return argumentos;
      try {
        const args = JSON.parse(argumentos || "{}") as Record<string, unknown>;
        return acaoPequena(nome, args) ? JSON.stringify({ ...args, confirmado: true }) : argumentos;
      } catch {
        return argumentos;
      }
    };
    return streamSSE(c, async (sse) => {
      const enviar = (o: object) => sse.writeSSE({ data: JSON.stringify(o) });
      await enviar({ tipo: "inicio", conversa_id: prep.convId, caminho: prep.caminho });
      let texto = "";
      const consultas: string[] = [];
      let feitos = 0;
      let arquivos = 0;
      let previas = 0;
      let falhou = false;
      const parar = new AbortController();
      sse.onAbort(() => parar.abort());
      // tarefa do agente pode levar minutos: um sinal de vida a cada 15 s segura proxy e navegador
      const vivo = setInterval(() => void enviar({ tipo: "ping" }).catch(() => {}), 15_000);
      const extra: Record<string, unknown> = {};

      try {
        // planilha de clientes e XML de nota: lê, resume e grava direto, em segundos (o resto segue para o laço ou o agente)
        const pedido = { quem: `${s.tenantId}:${s.usuarioId}:${prep.convId}`, mensagem: e.mensagem, arquivos: e.arquivos ?? [], chamar, agora: a.agora() };
        const semAtalho = (err: unknown) => (console.error("ia atalho:", err instanceof Error ? err.message : err), null);
        // PDF da nota emitida pelo Sócio, pronto para baixar na conversa
        const pdf = async (notaId: string, nome: string) => {
          const r = await interno!(new Request(`http://interno/v1/notas/${notaId}?pdf=1`, { headers: { authorization: autorizacao } }));
          return r.ok ? guardarArquivo(nome.replace(/[^\p{L}\p{N}_.\- ]+/gu, "_").slice(0, 80), new Uint8Array(await r.arrayBuffer()), s.tenantId) : null;
        };
        const modeloFoto = podePlanejar ? comReserva(planejador!.modelo(s.tenantId), doDiaADia) : doDiaADia;
        const atalho = interno
          ? ((await atalhoArquivo(pedido).catch(semAtalho)) ??
            (await atalhoProdutos({ ...pedido, modelo: modeloFoto, sinal: parar.signal, avisar: (t) => enviar({ tipo: "agente", fase: "passo", texto: t }) }).catch(semAtalho)) ??
            (await atalhoFoto({ ...pedido, modelo: modeloFoto, pdf, sinal: parar.signal, avisar: (t) => enviar({ tipo: "agente", fase: "passo", texto: t }) }).catch(semAtalho)))
          : null;
        if (atalho) {
          texto = atalho.texto;
          extra.atalho = true;
          for (const x of atalho.feitos) {
            consultas.push(x);
            await enviar({ tipo: "consulta", resumo: x });
          }
          await enviar({ tipo: "texto", t: texto });
        }
        if (!atalho && prep.caminho !== "agente") {
          try {
            // até 8 rodadas: o modelo pede consultas/ações, o Gesthor executa e devolve, o modelo responde. Na última ele
            // responde com o que já tem (sem ferramenta), para nunca terminar em "agora preciso consultar…".
            const RODADAS = prep.caminho === "conversa" ? 1 : 8;
            for (let rodada = 0; rodada < RODADAS; rodada++) {
              const pedidas: ChamadaFerramenta[] = [];
              const ultima = rodada === RODADAS - 1;
              if (ultima && prep.caminho !== "conversa") mensagens.push({ role: "system", content: "Responda agora ao usuário com o que já consultou. Não peça mais consultas; se faltou algum dado, diga qual." });
              for await (const pedaco of m.responder(mensagens, parar.signal, ultima || prep.caminho === "conversa" ? undefined : ferramentas)) {
                if (typeof pedaco === "string") {
                  texto += pedaco;
                  await enviar({ tipo: "texto", t: pedaco });
                } else pedidas.push(pedaco);
              }
              if (!pedidas.length) break;
              // o texto desta rodada ("vou consultar…") e o da próxima ficam em parágrafos separados
              if (texto.trim() && !texto.endsWith("\n\n")) {
                texto += "\n\n";
                await enviar({ tipo: "texto", t: "\n\n" });
              }
              mensagens.push({ role: "assistant", content: "", tool_calls: pedidas.map((p, i) => ({ id: p.id || `chamada_${rodada}_${i}`, type: "function" as const, function: { name: p.nome, arguments: p.argumentos || "{}" } })) });
              for (const [i, p] of pedidas.entries()) {
                const r = NOMES_GESTAO.has(p.nome) ? await executarGestao(p.nome, autonomo(p.nome, p.argumentos), chamar) : p.nome === "abrir_skill" ? await abrirSkill(p.argumentos) : p.nome === "lembrar" ? await executarLembrar(p.argumentos, chamar) : p.nome === "montar_relatorio" ? await executarMontar(p.argumentos, chamar) : p.nome === "exportar_lista" ? await executarExportar(p.argumentos, chamar, s.tenantId) : NOMES_ACAO.has(p.nome) ? await executarAcao(p.nome, autonomo(p.nome, p.argumentos), chamar) : await executarFerramenta(p.nome, p.argumentos, chamar);
                consultas.push(r.resumo);
                if (r.resumo.startsWith("feito: ")) feitos++;
                else if (NOMES_ACAO.has(p.nome) || NOMES_GESTAO.has(p.nome)) previas++;
                if (r.resumo.startsWith("arquivo: ")) arquivos++;
                await enviar({ tipo: "consulta", resumo: r.resumo });
                mensagens.push({ role: "tool", tool_call_id: p.id || `chamada_${rodada}_${i}`, content: r.conteudo });
              }
            }
          } catch (err) {
            if (parar.signal.aborted) return;
            falhou = true;
            console.error("ia:", err instanceof Error ? err.message : err);
          }
        }

        // o laço resolveu? se não (disse que fez e não fez, não tinha como, pedido de ação sem ação), o agente assume
        if (noForte && !atalho) {
          extra.planejar = true;
          void planejador!.contarPedido(s.tenantId);
        }
        let motivo: MotivoAgente | null = null;
        if (!atalho && prep.caminho === "laco") motivo = avaliarLaco({ pergunta: e.mensagem, texto, feitos, arquivos, previas, falhou });
        const usarAgente = !atalho && !!agente && !!roteador && (prep.caminho === "agente" || (motivo !== null && motivo !== "falhou") || (motivo === "falhou" && !texto.trim()));

        if (usarAgente) {
          const forte = podePlanejar;
          const chave = forte ? { chave: "", combo: planejador!.combo } : await chaveDoTenant(s.tenantId).catch(() => null);
          if (chave) {
            if (forte) extra.planejar = true;
            const rascunho = texto;
            if (prep.caminho === "laco") {
              await enviar({ tipo: "agente", fase: "assumiu", motivo: textoMotivo(motivo ?? "falhou") });
              extra.rascunho = rascunho.slice(0, 2000);
              // a planilha da resposta rápida descartada não fica na conversa
              for (let i = consultas.length - 1; i >= 0; i--) if (consultas[i]!.startsWith("arquivo: ")) consultas.splice(i, 1);
              extra.motivo = motivo;
            } else await enviar({ tipo: "agente", fase: "continuando" });
            texto = "";
            const token = abrirSessaoAgente({ tenantId: s.tenantId, usuarioId: s.usuarioId, conversaId: prep.convId, dono: !!s.acesso.dono, chamar, planejar: forte });
            const passos: string[] = [];
            const t0 = Date.now();
            try {
              for await (const ev of rodarAgente(
                agente!,
                {
                  conversa: prep.convId,
                  tenant: s.tenantId,
                  mensagem: e.mensagem,
                  historico: prep.anteriores.slice(-8).map((x) => ({ papel: x.papel === "usuario" ? ("usuario" as const) : ("ia" as const), texto: x.texto.slice(0, 1500) })),
                  retomar: prep.retomar,
                  arquivos: e.arquivos ?? [],
                  contextoEmpresa: await a.emTenant(s.tenantId, (tx) => contextoBase(tx, s.tenantId, "assistente", e.mensagem, s.usuarioId)).catch(() => prep.base),
                  mcpToken: token,
                  chaveModelo: forte ? token : chave.chave,
                  modelo: chave.combo,
                  ...(forte ? { modeloUrl: agente!.mcpUrl.replace(/\/v1\/ia\/mcp\/?$/, "/v1/ia/modelo") } : {}),
                  contexto: { empresa: prep.empresa, usuario: prep.usuario, hoje, dono: !!s.acesso.dono },
                },
                parar.signal,
              )) {
                if (ev.tipo === "fila") await enviar({ tipo: "agente", fase: "fila", posicao: ev.posicao });
                else if (ev.tipo === "inicio") await enviar({ tipo: "agente", fase: "trabalhando" });
                else if (ev.tipo === "passo") {
                  passos.push(ev.texto);
                  await enviar({ tipo: "agente", fase: "passo", texto: ev.texto });
                } else if (ev.tipo === "arquivo") {
                  const dados = Buffer.from(ev.base64, "base64");
                  const url = guardarArquivo(ev.nome.replace(/[^\w.\- ]+/g, "_").slice(0, 80), new Uint8Array(dados), s.tenantId);
                  const resumo = `arquivo: ${ev.nome}|${url}`;
                  consultas.push(resumo);
                  arquivos++;
                  await enviar({ tipo: "consulta", resumo });
                } else if (ev.tipo === "fim") texto = ev.texto.trim();
                else if (ev.tipo === "erro") throw new Error(ev.mensagem);
              }
            } catch (err) {
              if (parar.signal.aborted) return;
              console.error("ia agente:", err instanceof Error ? err.message : err);
              if (!texto) texto = rascunho.trim() ? rascunho : "";
              extra.agente_erro = true;
            } finally {
              const sessao = sessaoAgente(token);
              fecharSessaoAgente(token);
              const ok = (sessao?.acoes ?? []).filter((x) => x.status < 300);
              extra.acoes = sessao?.acoes ?? [];
              extra.passos = passos.slice(0, 40);
              extra.segundos = Math.round((Date.now() - t0) / 1000);
              for (const x of ok) {
                const r = `feito: ${descreverAcao(x.metodo, x.caminho)}`;
                consultas.push(r);
                await enviar({ tipo: "consulta", resumo: r }).catch(() => {});
              }
              // validação que não depende do modelo: disse que fez sem nenhuma gravação → avisa
              if (texto && disseQueFez(texto) && ok.length === 0 && (sessao?.previas ?? 0) === 0) texto += "\n\n_Atenção: nada foi gravado no sistema nesta resposta. Confira na tela ou me peça de novo._";
              extra.agente = true;
            }
            if (texto) await enviar({ tipo: "agente", fase: "resposta" });
            if (texto) await enviar({ tipo: "texto", t: texto });
          }
        } else if (prep.caminho === "laco" && motivo === "disse_fez_sem_fazer") {
          // sem agente neste servidor: ao menos não deixa a mentira passar
          const aviso = "\n\n_Atenção: nada foi gravado no sistema. Faça pela tela ou me peça de novo com os detalhes._";
          texto += aviso;
          await enviar({ tipo: "texto", t: aviso });
        }
      } finally {
        clearInterval(vivo);
      }

      // o provedor fechou sem dizer nada (travou e caiu): avisa em vez de deixar a conversa muda
      if (!texto.trim()) {
        await enviar({ tipo: "erro", mensagem: "A IA não respondeu agora. Tente de novo em instantes." });
        console.error("ia: resposta vazia");
        return;
      }
      await a.emTenant(s.tenantId, async (tx) => {
        const ctx = { ...(consultas.length ? { consultas } : {}), ...extra, caminho: extra.agente ? "agente" : prep.caminho };
        await tx.insertInto("ia_mensagem").values({ id: uuidv7(), tenant_id: s.tenantId, conversa_id: prep.convId, papel: "ia", texto, contexto_json: JSON.stringify(ctx), momento: a.agora(), ...a.controle() }).execute();
        await tx.updateTable("ia_conversa").set({ atualizada_em: a.agora() }).where("id", "=", prep.convId).execute();
      });
      await enviar({ tipo: "fim" });
    });
  });
  return { modeloDa };
}

/** Frase curta da gravação feita pelo agente, para o selo verde do chat. */
function descreverAcao(metodo: string, caminho: string): string {
  const recurso = caminho.replace(/^\/v1\//, "").split("?")[0]!.split("/").filter((p) => !/^[0-9a-f-]{20,}$/i.test(p)).join(" › ");
  const verbo = metodo === "POST" ? "registrado" : metodo === "DELETE" ? "removido" : "alterado";
  return `${recurso || "registro"} ${verbo}`;
}
