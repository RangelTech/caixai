import { createHash } from "node:crypto";

/**
 * Trilha de evidências da assinatura (spec 92 §4.2): cada evento leva o hash do anterior. Mudar, tirar ou trocar a ordem
 * de qualquer evento quebra a cadeia. Eventos só entram, nunca mudam.
 */
export interface EventoAssinatura {
  /** ordem dentro do envelope (0, 1, 2...) */
  seq: number;
  tipo: string;
  /** milissegundos (hora do servidor) */
  em: number;
  signatario_id: string | null;
  dados: Record<string, unknown>;
  hash_anterior: string;
  hash: string;
}

export const sha256 = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");

/** JSON com as chaves em ordem: o mesmo objeto dá sempre o mesmo texto (e o mesmo hash). */
export function jsonCanonico(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return `[${v.map(jsonCanonico).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${jsonCanonico(o[k])}`).join(",")}}`;
}

export const HASH_INICIAL = "0".repeat(64);

export function hashDoEvento(e: Omit<EventoAssinatura, "hash">): string {
  return sha256(jsonCanonico({ seq: e.seq, tipo: e.tipo, em: e.em, signatario_id: e.signatario_id, dados: e.dados, hash_anterior: e.hash_anterior }));
}

/** Monta o próximo evento da cadeia. */
export function proximoEvento(anterior: Pick<EventoAssinatura, "seq" | "hash"> | null, e: { tipo: string; em: number; signatario_id: string | null; dados: Record<string, unknown> }): EventoAssinatura {
  const base = { seq: anterior ? anterior.seq + 1 : 0, tipo: e.tipo, em: e.em, signatario_id: e.signatario_id, dados: e.dados, hash_anterior: anterior?.hash ?? HASH_INICIAL };
  return { ...base, hash: hashDoEvento(base) };
}

/** Confere a cadeia inteira. Devolve o índice do primeiro evento quebrado, ou null se está íntegra. */
export function verificarCadeia(eventos: readonly EventoAssinatura[]): number | null {
  let ant = HASH_INICIAL;
  for (let i = 0; i < eventos.length; i++) {
    const e = eventos[i]!;
    if (e.seq !== i || e.hash_anterior !== ant || hashDoEvento(e) !== e.hash) return i;
    ant = e.hash;
  }
  return null;
}
