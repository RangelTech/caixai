import { BASE, ErroApi, token } from "../api";
import type { ContextoIa } from "./contexto";

export interface MensagemChat {
  id: string;
  papel: "usuario" | "ia";
  texto: string;
  erro?: boolean;
  /** O que a IA executou nesta resposta (ações com "feito: ..."). */
  feitos?: string[];
  /** Planilhas que a IA gerou nesta resposta (botão de baixar; o link vale 1 hora). */
  arquivos?: { nome: string; url: string }[];
}

export type EventoIa = { tipo: "inicio"; conversa_id: string } | { tipo: "texto"; t: string } | { tipo: "consulta"; resumo: string } | { tipo: "fim" } | { tipo: "erro"; mensagem: string };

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
export async function perguntar(o: { mensagem: string; conversaId: string | null; contexto: ContextoIa | null; aoEvento: (e: EventoIa) => void; sinal?: AbortSignal }) {
  const ctx = o.contexto ? { tela: o.contexto.tela, titulo: o.contexto.titulo, ...(o.contexto.dados !== undefined ? { dados: o.contexto.dados } : {}) } : null;
  const r = await fetch(`${BASE}/v1/ia/perguntar`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token.ler() ?? ""}` },
    body: JSON.stringify({ mensagem: o.mensagem, ...(o.conversaId ? { conversa_id: o.conversaId } : {}), contexto: ctx }),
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
