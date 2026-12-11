/**
 * Combo de planejamento do Sócio (spec 94 §10): o modelo forte para pedido difícil, foto e o que o dia a dia não resolveu.
 * Um combo só no 9Router vale para todas as empresas: o Lucas troca os modelos lá e a mudança vale na hora. A chave dele fica
 * aqui; o agente de cada empresa fala com o modelo através do Gesthor (token curto da tarefa), nunca com a chave.
 * O gasto é medido por empresa e limitado a uma parte da mensalidade; passou, a empresa segue no modelo do dia a dia.
 */
import type { Armazem } from "@caixai/db";
import { PLANOS, uuidv7 } from "@caixai/core";
import { modeloOpenAi, type ModeloIa } from "./ia.js";

export interface OpcoesPlanejador {
  /** Base do 9Router, ex.: http://llm-gateway:20128 */
  url: string;
  chave: string;
  combo: string;
  /** Combo leve (ex.: Haiku) que entra quando o modelo do dia a dia (Qwen) falha. Mesma chave. */
  comboLeve?: string;
  /** Parte da mensalidade que pode virar gasto com o modelo forte (padrão 12%). */
  parteDaMensalidade?: number;
  /** R$ por US$ (padrão 5,5). */
  dolar?: number;
  /** US$ por milhão de tokens: entrada, saída, escrita e leitura de cache (padrão: a tabela por modelo). */
  precos?: { entrada: number; saida: number; cacheEscrita: number; cacheLeitura: number };
  fetch?: typeof fetch;
}

export interface UsoTokens { entrada: number; saida: number; cacheEscrita: number; cacheLeitura: number }

type Precos = { entrada: number; saida: number; cacheEscrita: number; cacheLeitura: number };
/** US$ por milhão de tokens, tabela da API da Anthropic em 11/12/2026. Modelo que não está aqui conta como Sonnet. */
const SONNET: Precos = { entrada: 2, saida: 10, cacheEscrita: 2.5, cacheLeitura: 0.1 };
const PRECOS: [RegExp, Precos][] = [
  [/haiku-5-5/i, { entrada: 0.1, saida: 0.5, cacheEscrita: 0.125, cacheLeitura: 0.01 }],
  [/haiku/i, { entrada: 1, saida: 5, cacheEscrita: 1.25, cacheLeitura: 0.1 }],
  [/opus/i, { entrada: 4, saida: 20, cacheEscrita: 5, cacheLeitura: 0.2 }],
];
/** A IA da casa não é cobrada por token. */
const DA_CASA = /(^|\/)(rt-|hermes|qwen|casa)/i;

/** Gasto em décimos de milésimo de dólar (inteiro, para somar no banco). */
export function custoDoUso(modelo: string, u: UsoTokens, precos?: Precos): number {
  if (!modelo || DA_CASA.test(modelo)) return 0;
  const p = precos ?? PRECOS.find(([re]) => re.test(modelo))?.[1] ?? SONNET;
  return Math.ceil((u.entrada * p.entrada + u.saida * p.saida + u.cacheEscrita * p.cacheEscrita + u.cacheLeitura * p.cacheLeitura) / 100);
}

/** Junta o uso que vem espalhado nos eventos do formato Anthropic (message_start e message_delta) ou no JSON inteiro. */
export function lerUsoAnthropic(textoResposta: string): { modelo: string; uso: UsoTokens } {
  const uso: UsoTokens = { entrada: 0, saida: 0, cacheEscrita: 0, cacheLeitura: 0 };
  let modelo = "";
  const somar = (j: unknown) => {
    const x = j as { model?: string; usage?: Record<string, number>; message?: { model?: string; usage?: Record<string, number> } };
    modelo = x.message?.model ?? x.model ?? modelo;
    for (const g of [x.message?.usage, x.usage]) {
      if (!g) continue;
      uso.entrada = Math.max(uso.entrada, g.input_tokens ?? 0);
      uso.saida = Math.max(uso.saida, g.output_tokens ?? 0);
      uso.cacheEscrita = Math.max(uso.cacheEscrita, g.cache_creation_input_tokens ?? 0);
      uso.cacheLeitura = Math.max(uso.cacheLeitura, g.cache_read_input_tokens ?? 0);
    }
  };
  const t = textoResposta.trim();
  if (t.startsWith("{")) {
    try {
      somar(JSON.parse(t));
    } catch {
      /* resposta cortada */
    }
    return { modelo, uso };
  }
  for (const l of t.split("\n")) {
    if (!l.startsWith("data:") || !l.includes("usage")) continue;
    try {
      somar(JSON.parse(l.slice(5)));
    } catch {
      /* linha parcial */
    }
  }
  return { modelo, uso };
}

export function criarPlanejador(a: Armazem, o: OpcoesPlanejador) {
  const f = o.fetch ?? fetch;
  const base = o.url.replace(/\/$/, "");
  const dia = () => new Date(a.agora() - 3 * 3_600_000).toISOString().slice(0, 10);

  async function somar(tenantId: string, recurso: string, n: number) {
    if (n <= 0) return;
    const d = dia();
    await a.semTenant(async (tx) => {
      const r = await tx.selectFrom("uso_diario").select(["id", "quantidade"]).where("tenant_id", "=", tenantId).where("dia", "=", d).where("recurso", "=", recurso).executeTakeFirst();
      if (r) await tx.updateTable("uso_diario").set((eb) => ({ quantidade: eb("quantidade", "+", n) })).where("id", "=", r.id).execute();
      else await tx.insertInto("uso_diario").values({ id: uuidv7(), tenant_id: tenantId, dia: d, recurso, quantidade: n }).execute();
    });
  }
  const registrar = async (tenantId: string, modelo: string, uso: UsoTokens) => {
    try {
      await somar(tenantId, "planejar_custo", custoDoUso(modelo, uso, o.precos));
    } catch (e) {
      console.error("ia planejador: uso", e instanceof Error ? e.message : e);
    }
  };

  return {
    combo: o.combo,
    /** Gasto do mês e limite, em décimos de milésimo de dólar. */
    async situacao(tenantId: string, plano: string | null) {
      const mensal = (PLANOS.find((p) => p.id === plano) ?? PLANOS[0]!).mensal / 100;
      const limite = Math.round(((mensal * (o.parteDaMensalidade ?? 0.12)) / (o.dolar ?? 5.5)) * 10_000);
      const linhas = await a.semTenant((tx) => tx.selectFrom("uso_diario").select("quantidade").where("tenant_id", "=", tenantId).where("recurso", "=", "planejar_custo").where("dia", ">=", `${dia().slice(0, 7)}-01`).execute());
      const gasto = linhas.reduce((t, x) => t + Number(x.quantidade), 0);
      return { gasto, limite, liberado: gasto < limite };
    },
    /** Reserva do dia a dia: só existe com comboLeve configurado. */
    leve(tenantId: string): ModeloIa | null {
      return o.comboLeve ? modeloOpenAi({ url: `${base}/v1`, chave: o.chave, modelo: o.comboLeve, fetch: f, aoUsar: (m, u) => void registrar(tenantId, m, u) }) : null;
    },
    contarPedido: (tenantId: string) => somar(tenantId, "planejar_pedido", 1).catch(() => {}),
    modelo(tenantId: string): ModeloIa {
      return modeloOpenAi({ url: `${base}/v1`, chave: o.chave, modelo: o.combo, fetch: f, aoUsar: (m, u) => void registrar(tenantId, m, u) });
    },
    /** Repassa a chamada do agente (formato Anthropic) ao 9Router com a chave daqui e mede o uso na volta. */
    async repassar(tenantId: string, caminho: string, corpo: Record<string, unknown>, cabecalhos: Headers, sinal?: AbortSignal, reserva?: () => Promise<{ chave: string; combo: string } | null>): Promise<Response> {
      const h: Record<string, string> = { "content-type": "application/json", "x-api-key": o.chave, "anthropic-version": cabecalhos.get("anthropic-version") ?? "2023-06-01" };
      const beta = cabecalhos.get("anthropic-beta");
      if (beta) h["anthropic-beta"] = beta;
      const mandar = (chave: string, combo: string) => f(`${base}/v1/${caminho}`, { method: "POST", headers: { ...h, "x-api-key": chave }, body: JSON.stringify({ ...corpo, model: combo }), ...(sinal ? { signal: sinal } : {}) });
      let r = await mandar(o.chave, o.combo);
      // combo fora (chave recusada, sem crédito, limite, queda): a tarefa segue no modelo do dia a dia da empresa
      if (!r.ok && r.status !== 400 && reserva) {
        const b = await reserva().catch(() => null);
        if (b) {
          console.error(`ia planejador: combo respondeu ${r.status}, usando a reserva`);
          await r.body?.cancel().catch(() => {});
          r = await mandar(b.chave, b.combo);
        }
      }
      const tipo = r.headers.get("content-type") ?? "application/json";
      if (!r.body || !r.ok || caminho !== "messages") return new Response(r.body, { status: r.status, headers: { "content-type": tipo } });
      const [cru, medir] = r.body.tee();
      const para = cru.pipeThrough(semCamuflagem());
      void new Response(medir)
        .text()
        .then((t) => {
          const { modelo, uso } = lerUsoAnthropic(t);
          return registrar(tenantId, modelo, uso);
        })
        .catch(() => {});
      return new Response(para, { status: r.status, headers: { "content-type": tipo, "cache-control": "no-store" } });
    },
  };
}
export type Planejador = ReturnType<typeof criarPlanejador>;

/**
 * O 9Router camufla as ferramentas nas contas de assinatura ("Read" vira "Read_ide") e, no repasse direto do formato
 * Anthropic, não desfaz na volta: o Claude Code recebe "Read_ide" e diz que a ferramenta não existe. Desfaz aqui, linha a linha.
 */
export function tirarCamuflagem(t: string): string {
  return t.replace(/("name"\s*:\s*")([A-Za-z0-9_.:-]+?)_ide"/g, "$1$2\"");
}
function semCamuflagem(): TransformStream<Uint8Array, Uint8Array> {
  const dec = new TextDecoder();
  const enc = new TextEncoder();
  let resto = "";
  return new TransformStream({
    transform(pedaco, ctl) {
      resto += dec.decode(pedaco, { stream: true });
      const fim = resto.lastIndexOf("\n");
      if (fim < 0) return;
      ctl.enqueue(enc.encode(tirarCamuflagem(resto.slice(0, fim + 1))));
      resto = resto.slice(fim + 1);
    },
    flush(ctl) {
      if (resto) ctl.enqueue(enc.encode(tirarCamuflagem(resto + dec.decode())));
    },
  });
}

/** Usa o modelo forte e, se ele cair antes de dizer qualquer coisa, responde com o do dia a dia. */
export function comReserva(forte: ModeloIa, reserva: ModeloIa): ModeloIa {
  return {
    async *responder(mensagens, sinal, ferramentas) {
      let saiu = false;
      try {
        for await (const p of forte.responder(mensagens, sinal, ferramentas)) {
          saiu = true;
          yield p;
        }
        if (saiu) return;
      } catch (e) {
        if (saiu || sinal?.aborted) throw e;
        console.error("ia planejador: usando a reserva:", e instanceof Error ? e.message : e);
      }
      yield* reserva.responder(mensagens, sinal, ferramentas);
    },
  };
}
