import { BASE, ErroApi, token } from "../api";
import type { ContextoIa } from "./contexto";

export interface MensagemChat {
  id: string;
  papel: "usuario" | "ia";
  texto: string;
  erro?: boolean;
  /** O que a IA executou nesta resposta (ações com "feito: ..."). */
  feitos?: string[];
  /** Arquivos que a pessoa mandou junto com a pergunta (só os nomes, para mostrar). */
  anexos?: string[];
  /** Planilhas que a IA gerou nesta resposta (botão de baixar; o link vale 1 hora). */
  arquivos?: { nome: string; url: string }[];
  /** O agente assumiu esta resposta (o laço rápido não resolveu, ou a conversa já estava com ele). */
  agente?: EstadoAgente;
  /** Resposta rápida que o agente substituiu (fica recolhida). */
  rascunho?: string;
}

export interface EstadoAgente {
  estado: "trabalhando" | "concluido";
  motivo?: string;
  fila?: number | null;
  passos: string[];
  inicio: number;
  segundos?: number;
}

export type EventoIa =
  | { tipo: "inicio"; conversa_id: string; caminho?: "conversa" | "laco" | "agente" }
  | { tipo: "texto"; t: string }
  | { tipo: "consulta"; resumo: string }
  | { tipo: "agente"; fase: "assumiu" | "continuando" | "fila" | "trabalhando" | "passo" | "resposta"; motivo?: string; posicao?: number; texto?: string }
  | { tipo: "ping" }
  | { tipo: "fim" }
  | { tipo: "erro"; mensagem: string };

/** Aplica um evento do agente ao estado da mensagem (puro, para testar). */
export function aplicarAgente(m: MensagemChat, e: Extract<EventoIa, { tipo: "agente" }>, agora = Date.now()): MensagemChat {
  const atual: EstadoAgente = m.agente ?? { estado: "trabalhando", passos: [], inicio: agora };
  switch (e.fase) {
    case "assumiu":
      // a resposta rápida sai da frente (fica recolhida) e o agente começa
      // planilha da resposta rápida sai junto com ela (o que foi gravado de verdade, "feitos", fica)
      return { ...m, arquivos: [], ...(m.texto.trim() ? { rascunho: m.texto.trim() } : {}), texto: "", agente: { estado: "trabalhando", passos: [], inicio: agora, ...(e.motivo ? { motivo: e.motivo } : {}) } };
    case "continuando":
      return { ...m, agente: { ...atual, estado: "trabalhando" } };
    case "fila":
      return { ...m, agente: { ...atual, fila: e.posicao ?? null } };
    case "trabalhando":
      return { ...m, agente: { ...atual, fila: null } };
    case "passo":
      if (!e.texto || atual.passos.at(-1) === e.texto) return { ...m, agente: { ...atual, fila: null } };
      return { ...m, agente: { ...atual, fila: null, passos: [...atual.passos, e.texto] } };
    case "resposta":
      return { ...m, agente: { ...atual, estado: "concluido", fila: null, segundos: Math.max(1, Math.round((agora - atual.inicio) / 1000)) } };
  }
}

/** Lê eventos SSE de um texto acumulado; devolve os eventos completos e o que sobrou. */
export function lerEventos(acumulado: string): { eventos: EventoIa[]; resto: string } {
  const blocos = acumulado.split("\n\n");
  const resto = blocos.pop() ?? "";
  const eventos: EventoIa[] = [];
  for (const b of blocos) {
    const dados = b
      .split("\n")
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).trim())
      .join("");
    if (!dados) continue;
    try {
      eventos.push(JSON.parse(dados) as EventoIa);
    } catch {
      /* bloco quebrado: ignora */
    }
  }
  return { eventos, resto };
}

/** Pergunta à IA e chama `aoEvento` a cada pedaço da resposta. */
export async function perguntar(o: { mensagem: string; conversaId: string | null; contexto: ContextoIa | null; aoEvento: (e: EventoIa) => void; sinal?: AbortSignal; arquivos?: { nome: string; base64: string }[] }) {
  const ctx = o.contexto ? { tela: o.contexto.tela, titulo: o.contexto.titulo, ...(o.contexto.dados !== undefined ? { dados: o.contexto.dados } : {}) } : null;
  const r = await fetch(`${BASE}/v1/ia/perguntar`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token.ler() ?? ""}` },
    body: JSON.stringify({ mensagem: o.mensagem, ...(o.conversaId ? { conversa_id: o.conversaId } : {}), contexto: ctx, ...(o.arquivos?.length ? { arquivos: o.arquivos } : {}) }),
    ...(o.sinal ? { signal: o.sinal } : {}),
  });
  if (!r.ok || !r.body) {
    const j = (await r.json().catch(() => null)) as { erro?: string; mensagem?: string } | null;
    throw new ErroApi(r.status, j?.erro ?? "falha", j?.mensagem ?? "A IA não respondeu.");
  }
  const leitor = r.body.getReader();
  const dec = new TextDecoder();
  let acumulado = "";
  for (;;) {
    const { value, done } = await leitor.read();
    if (done) break;
    acumulado += dec.decode(value, { stream: true });
    const { eventos, resto } = lerEventos(acumulado);
    acumulado = resto;
    eventos.forEach(o.aoEvento);
  }
  if (acumulado.trim()) lerEventos(`${acumulado}\n\n`).eventos.forEach(o.aoEvento);
}
