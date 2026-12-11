/**
 * Agente de IA (spec 86 §8): o harness (Claude Code nesta 1ª versão) roda no contêiner `caixai-agente` e só mexe no Gesthor
 * pelo servidor MCP daqui. Quem garante o escopo é o Gesthor, não o agente:
 *  - cada tarefa recebe um token curto (empresa + usuário + conversa, 30 min) guardado só na memória deste processo;
 *  - ler_banco: SELECT na transação da empresa com o papel caixai_ia_leitor (RLS: só a empresa; sem colunas de senha/token),
 *    só leitura, 15 s, 300 linhas. Só para o dono (outros perfis leem pela API, que respeita as telas);
 *  - chamar_api: a API do Gesthor com o login de quem pediu (permissão por tela, regra fiscal e auditoria valem igual);
 *    gravação só com confirmado=true (depois do "sim"), e cada gravação fica registrada para conferir "disse que fez".
 */
import { randomBytes } from "node:crypto";
import { sql, type Kysely } from "kysely";
import { PAPEL_IA, type Banco } from "@caixai/db";
import type { ChamarApi } from "./ferramentas.js";

export interface AcaoAgente {
  metodo: string;
  caminho: string;
  status: number;
}

export interface SessaoAgente {
  tenantId: string;
  usuarioId: string;
  conversaId: string;
  dono: boolean;
  expira: number;
  chamar: ChamarApi;
  acoes: AcaoAgente[];
  previas: number;
  leituras: number;
  /** A tarefa pode usar o combo de planejamento (o token vale como chave em /v1/ia/modelo). */
  planejar?: boolean;
}

const SESSOES = new Map<string, SessaoAgente>();
const VALIDADE = 60 * 60_000; // tarefa grande (cadastrar centenas de produtos) leva tempo

export function abrirSessaoAgente(s: Omit<SessaoAgente, "expira" | "acoes" | "previas" | "leituras">, agora = Date.now()): string {
  for (const [k, v] of SESSOES) if (v.expira < agora) SESSOES.delete(k);
  const token = randomBytes(32).toString("base64url");
  SESSOES.set(token, { ...s, expira: agora + VALIDADE, acoes: [], previas: 0, leituras: 0 });
  return token;
}

export function sessaoAgente(token: string, agora = Date.now()): SessaoAgente | null {
  const s = SESSOES.get(token);
  if (!s || s.expira < agora) return null;
  return s;
}

export function fecharSessaoAgente(token: string) {
  SESSOES.delete(token);
}

// ---------------- ler_banco ----------------

const PROIBIDO = /(;|--|\/\*|set_config|current_setting|\breset\b|\bset\b|\bpg_|dblink|\bcopy\b|\binsert\b|\bupdate\b|\bdelete\b|\bdrop\b|\balter\b|\bcreate\b|\bgrant\b|\brevoke\b|\btruncate\b|\bcall\b|\blo_|\bvacuum\b|\banalyze\b|\blisten\b|\bnotify\b|\block\b|\bexecute\b|\bprepare\b|\binto\b)/i;

/** Só uma consulta SELECT/WITH, sem nada que mude estado ou escape da transação. Devolve o motivo da recusa, ou null. */
export function recusaConsulta(consulta: string): string | null {
  const q = consulta.trim().replace(/;\s*$/, "");
  if (!q) return "Consulta vazia.";
  if (q.length > 8000) return "Consulta grande demais.";
  if (!/^(select|with)\b/i.test(q)) return "Só SELECT (ou WITH ... SELECT).";
  if (PROIBIDO.test(q)) return "Recusado: só leitura simples, sem comandos nem funções de sistema, sem comentários.";
  return null;
}

/** Lê o banco como a IA: papel caixai_ia_leitor + empresa fixada + só leitura + 15 s + 300 linhas. */
export async function lerBanco(db: Kysely<Banco>, tenantId: string, consulta: string): Promise<{ linhas: unknown[]; limitado: boolean }> {
  const recusa = recusaConsulta(consulta);
  if (recusa) throw new Error(recusa);
  const q = consulta.trim().replace(/;\s*$/, "");
  return db.transaction().execute(async (tx) => {
    await sql.raw(`SET LOCAL ROLE ${PAPEL_IA}`).execute(tx);
    await sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`.execute(tx);
    await sql.raw(`SET LOCAL transaction_read_only = on`).execute(tx);
    await sql.raw(`SET LOCAL statement_timeout = '15s'`).execute(tx);
    const r = await sql.raw<Record<string, unknown>>(`SELECT * FROM (${q}) AS consulta LIMIT 301`).execute(tx);
    const linhas = r.rows.slice(0, 300).map((l) => Object.fromEntries(Object.entries(l).map(([k, v]) => [k, typeof v === "bigint" ? Number(v) : v])));
    return { linhas, limitado: r.rows.length > 300 };
  });
}

// ---------------- servidor MCP (JSON-RPC por HTTP, sem estado) ----------------

/** Caminhos da API que o agente nunca chama (login, senha, a própria IA, provedores, assinatura). */
const API_FECHADA = /^\/v1\/(ia\/|sessoes|eu\/senha|usuarios\/[^/]+\/(senha|pin)|assinatura|cobranca|exclusivo|painel)/;

interface FerramentaMcp {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

function ferramentas(s: SessaoAgente, comBanco: boolean): FerramentaMcp[] {
  const l: FerramentaMcp[] = [];
  if (comBanco && s.dono)
    l.push({
      name: "ler_banco",
      description:
        "Consulta SQL SÓ DE LEITURA no banco da empresa (Postgres). Uma instrução SELECT (ou WITH ... SELECT), sem ponto e vírgula. A empresa já está filtrada automaticamente: não filtre por tenant_id. Dinheiro em centavos; datas em milissegundos (epoch); quantidade de estoque em milésimos (1 un = 1000). Liste as colunas (SELECT * falha em tabelas com colunas protegidas). Máx. 300 linhas.",
      inputSchema: { type: "object", properties: { sql: { type: "string" } }, required: ["sql"], additionalProperties: false },
    });
  l.push({
    name: "chamar_api",
    description:
      "Chama a API do Gesthor com a permissão do usuário. GET lê. POST/PUT/PATCH/DELETE GRAVAM: chame primeiro SEM confirmado para ver o que vai acontecer, mostre ao usuário em uma frase e pergunte se pode; só depois do 'sim' dele chame de novo com confirmado=true. Caminhos e campos: veja o guia (ROTAS.md). Dinheiro em centavos.",
    inputSchema: {
      type: "object",
      properties: {
        metodo: { type: "string", enum: ["GET", "POST", "PUT", "PATCH", "DELETE"] },
        caminho: { type: "string", description: "Começa com /v1/" },
        corpo: { description: "JSON do corpo (POST/PUT/PATCH)" },
        confirmado: { type: "boolean", description: "true só depois do sim do usuário" },
      },
      required: ["metodo", "caminho"],
      additionalProperties: false,
    },
  });
  return l;
}

type Rpc = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };
const texto = (t: string, erro = false) => ({ content: [{ type: "text", text: t }], ...(erro ? { isError: true } : {}) });

async function chamarFerramenta(s: SessaoAgente, nome: string, args: Record<string, unknown>, db: Kysely<Banco> | null) {
  if (nome === "ler_banco") {
    if (!db || !s.dono) return texto("Leitura do banco indisponível para este usuário. Use chamar_api com GET.", true);
    try {
      const r = await lerBanco(db, s.tenantId, String(args.sql ?? ""));
      s.leituras++;
      return texto(JSON.stringify(r.linhas).slice(0, 60_000) + (r.limitado ? "\n(mais de 300 linhas: refine a consulta)" : ""));
    } catch (e) {
      return texto(`Erro SQL: ${e instanceof Error ? e.message : String(e)}`, true);
    }
  }
  if (nome === "chamar_api") {
    const metodo = String(args.metodo ?? "GET").toUpperCase();
    const caminho = String(args.caminho ?? "");
    if (!/^\/v1\/[A-Za-z0-9_\-/.?=&%:,+]*$/.test(caminho)) return texto("Caminho inválido: use /v1/...", true);
    if (API_FECHADA.test(caminho)) return texto("Essa parte do sistema não é acessível pelo agente.", true);
    if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes(metodo)) return texto("Método inválido.", true);
    if (metodo !== "GET" && args.confirmado !== true) {
      s.previas++;
      return texto(`NÃO gravado ainda. Vai fazer: ${metodo} ${caminho} ${args.corpo !== undefined ? JSON.stringify(args.corpo).slice(0, 600) : ""}\nMostre ao usuário o que vai mudar e pergunte se pode. Só depois do sim chame de novo com confirmado=true.`);
    }
    const r = await s.chamar(caminho, metodo as "GET", metodo === "GET" ? undefined : args.corpo ?? {});
    if (metodo !== "GET") s.acoes.push({ metodo, caminho: caminho.slice(0, 160), status: r.status });
    const corpo = typeof r.json === "string" ? r.json : JSON.stringify(r.json);
    return texto(`HTTP ${r.status}\n${(corpo ?? "").slice(0, 30_000)}`, r.status >= 400);
  }
  return texto(`Ferramenta desconhecida: ${nome}`, true);
}

/** Responde uma mensagem JSON-RPC do MCP (ou um lote). Notificações não têm resposta (null). */
export async function responderMcp(corpo: unknown, s: SessaoAgente, db: Kysely<Banco> | null): Promise<unknown> {
  if (Array.isArray(corpo)) {
    const r = (await Promise.all(corpo.map((c) => responderMcp(c, s, db)))).filter((x) => x !== null);
    return r.length ? r : null;
  }
  const m = (corpo ?? {}) as Rpc;
  if (m.id === undefined || m.id === null) return null; // notificação (initialized, cancelled…)
  const ok = (result: unknown) => ({ jsonrpc: "2.0", id: m.id, result });
  switch (m.method) {
    case "initialize":
      return ok({ protocolVersion: typeof m.params?.protocolVersion === "string" ? m.params.protocolVersion : "2025-06-18", capabilities: { tools: { listChanged: false } }, serverInfo: { name: "caixai", version: "1.0.0" } });
    case "ping":
      return ok({});
    case "tools/list":
      return ok({ tools: ferramentas(s, !!db) });
    case "tools/call": {
      const nome = String(m.params?.name ?? "");
      const args = (m.params?.arguments ?? {}) as Record<string, unknown>;
      try {
        return ok(await chamarFerramenta(s, nome, args, db));
      } catch (e) {
        return ok(texto(`Falhou: ${e instanceof Error ? e.message : String(e)}`, true));
      }
    }
    default:
      return { jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "Método não suportado" } };
  }
}

// ---------------- cliente do executor (contêiner caixai-agente) ----------------

export interface OpcoesAgente {
  /** Executor, ex.: http://caixai-agente:8095 */
  url: string;
  /** Token compartilhado com o executor. */
  token: string;
  /** Endereço do MCP do Gesthor visto de dentro do executor, ex.: http://caixai:8080/v1/ia/mcp */
  mcpUrl: string;
  /** Endereço Anthropic-compatível do 9Router visto do executor, ex.: http://llm-gateway:20128 */
  modeloUrl: string;
  fetch?: typeof fetch;
}

export type EventoAgente =
  | { tipo: "fila"; posicao: number }
  | { tipo: "inicio" }
  | { tipo: "passo"; texto: string }
  | { tipo: "arquivo"; nome: string; base64: string }
  | { tipo: "fim"; texto: string; turnos?: number; segundos?: number }
  | { tipo: "erro"; mensagem: string };

export interface PedidoAgente {
  conversa: string;
  tenant: string;
  mensagem: string;
  historico: { papel: "usuario" | "ia"; texto: string }[];
  retomar: boolean;
  mcpToken: string;
  chaveModelo: string;
  modelo: string;
  contexto: { empresa: string; usuario: string; hoje: string; dono: boolean };
  /** Arquivos que a pessoa mandou no chat (base64). */
  arquivos?: { nome: string; base64: string }[];
  /** Habilidades, conhecimento e memórias da empresa (o mesmo que o laço rápido recebe). */
  contextoEmpresa?: string;
  /** Outro endereço de modelo (o combo de planejamento passa pelo Gesthor). */
  modeloUrl?: string;
}

/** Manda a tarefa ao executor e devolve os eventos (NDJSON) conforme chegam. */
export async function* rodarAgente(o: OpcoesAgente, { modeloUrl, ...p }: PedidoAgente, sinal?: AbortSignal): AsyncGenerator<EventoAgente> {
  const f = o.fetch ?? fetch;
  const r = await f(`${o.url.replace(/\/$/, "")}/tarefa`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${o.token}` },
    body: JSON.stringify({ ...p, mcpUrl: o.mcpUrl, modeloUrl: modeloUrl ?? o.modeloUrl }),
    ...(sinal ? { signal: sinal } : {}),
  });
  if (!r.ok || !r.body) throw new Error(`agente respondeu HTTP ${r.status}`);
  const leitor = r.body.getReader();
  const dec = new TextDecoder();
  let resto = "";
  for (;;) {
    const { value, done } = await leitor.read();
    if (done) break;
    resto += dec.decode(value, { stream: true });
    const linhas = resto.split("\n");
    resto = linhas.pop() ?? "";
    for (const l of linhas) {
      if (!l.trim()) continue;
      try {
        yield JSON.parse(l) as EventoAgente;
      } catch {
        /* linha quebrada */
      }
    }
  }
  if (resto.trim()) {
    try {
      yield JSON.parse(resto) as EventoAgente;
    } catch {
      /* fim quebrado */
    }
  }
}
