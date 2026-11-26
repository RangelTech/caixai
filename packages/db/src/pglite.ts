import { Kysely, PostgresDialect } from "kysely";
import type { Banco } from "./esquema.js";

/**
 * Kysely sobre PGlite (Postgres em WASM), para testes e desenvolvimento sem Docker.
 * PGlite tem uma conexão só; o Kysely serializa as transações nela.
 */
interface PGliteLike {
  query<T>(sql: string, params?: unknown[]): Promise<{ rows: T[]; affectedRows?: number }>;
  close(): Promise<void>;
}

export function kyselyPglite(pgl: PGliteLike): Kysely<Banco> {
  let fila: Promise<void> = Promise.resolve();
  const cliente = {
    async query(sql: string, params: unknown[]) {
      const r = await pgl.query<Record<string, unknown>>(sql, params);
      const comando = /^\s*(\w+)/.exec(sql)?.[1]?.toUpperCase() ?? "SELECT";
      // bigint do Postgres vem como bigint/string no PGlite: normaliza para number, igual ao driver pg da nuvem
      const rows = r.rows.map((linha) => {
        const o: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(linha)) o[k] = typeof v === "bigint" ? Number(v) : v;
        return o;
      });
      return { rows, rowCount: r.affectedRows ?? rows.length, command: comando };
    },
    release() {},
  };
  const pool = {
    async connect() {
      // uma conexão por vez (PGlite é single-connection)
      let liberar!: () => void;
      const anterior = fila;
      fila = new Promise<void>((r) => (liberar = r));
      await anterior;
      return { ...cliente, release: () => liberar() };
    },
    async end() {
      await pgl.close();
    },
  };
  return new Kysely<Banco>({ dialect: new PostgresDialect({ pool: pool as never }) });
}
