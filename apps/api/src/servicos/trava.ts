import type { Tx } from "@caixai/db";
import { PostgresAdapter, sql } from "kysely";

/**
 * Serializa a numeração sequencial (venda, pedido, comanda, OS, compra) dentro da transação.
 * Sem isso, dois caixas fechando ao mesmo tempo leem o mesmo max(numero) e gravam número repetido.
 * No Postgres usa um advisory lock que solta sozinho no fim da transação; no SQLite as gravações
 * já são serializadas pelo próprio banco, então não faz nada.
 */
export async function travarSequencia(tx: Tx, ...partes: (string | number | null | undefined)[]): Promise<void> {
  if (!(tx.getExecutor().adapter instanceof PostgresAdapter)) return;
  const chave = partes.map((p) => String(p ?? "")).join(":");
  await sql`select pg_advisory_xact_lock(hashtext(${chave}))`.execute(tx);
}
