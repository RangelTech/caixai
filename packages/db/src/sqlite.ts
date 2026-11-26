import { Kysely, SqliteDialect, type SqliteDatabase, type SqliteStatement } from "kysely";
import { gerarDdl } from "./ddl.js";
import type { Banco } from "./esquema.js";

/**
 * Banco local do instalado. Aceita o `node:sqlite` (Node 24, testes e desenvolvimento)
 * e o `bun:sqlite` (servidor local compilado). Os dois têm `prepare/all/run`, mas não
 * o `reader` do better-sqlite3 que o Kysely usa; o adaptador abaixo resolve isso.
 */

interface StatementNativo {
  all(...params: unknown[]): unknown[];
  run(...params: unknown[]): { changes: number | bigint; lastInsertRowid: number | bigint };
  iterate?(...params: unknown[]): IterableIterator<unknown>;
}

export interface SqliteNativo {
  prepare(sql: string): StatementNativo;
  exec(sql: string): unknown;
  close(): void;
}

const RE_LEITURA = /^\s*(select|with|pragma|explain)\b|\breturning\b/i;

function adaptar(db: SqliteNativo): SqliteDatabase {
  return {
    close: () => db.close(),
    prepare(sql: string): SqliteStatement {
      const st = db.prepare(sql);
      return {
        reader: RE_LEITURA.test(sql),
        all: (params: ReadonlyArray<unknown>) => st.all(...params),
        run: (params: ReadonlyArray<unknown>) => {
          const r = st.run(...params);
          return { changes: r.changes, lastInsertRowid: r.lastInsertRowid };
        },
        iterate: (params: ReadonlyArray<unknown>) => (st.iterate ? st.iterate(...params) : st.all(...params)[Symbol.iterator]()),
      } as SqliteStatement;
    },
  };
}

/** Configuração para PC de caixa: WAL (durável em queda de energia), chaves estrangeiras, espera em lock. */
export function prepararSqlite(db: SqliteNativo): void {
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA synchronous = NORMAL");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec("PRAGMA busy_timeout = 5000");
}

export function migrarSqlite(db: SqliteNativo): void {
  for (const sql of gerarDdl("sqlite")) db.exec(sql);
}

export function kyselySqlite(db: SqliteNativo): Kysely<Banco> {
  return new Kysely<Banco>({ dialect: new SqliteDialect({ database: adaptar(db) }) });
}

/** Abre o banco local com `node:sqlite` (Node 22.5+). */
export async function abrirSqliteNode(caminho: string): Promise<{ nativo: SqliteNativo; db: Kysely<Banco> }> {
  const { DatabaseSync } = await import("node:sqlite");
  const nativo = new DatabaseSync(caminho) as unknown as SqliteNativo;
  prepararSqlite(nativo);
  migrarSqlite(nativo);
  return { nativo, db: kyselySqlite(nativo) };
}

/** Abre o banco local com `bun:sqlite` (servidor local compilado com `bun build --compile`). */
export async function abrirSqliteBun(caminho: string): Promise<{ nativo: SqliteNativo; db: Kysely<Banco> }> {
  const modulo = "bun:sqlite";
  const { Database } = (await import(/* @vite-ignore */ modulo)) as { Database: new (c: string, o?: { create?: boolean }) => SqliteNativo };
  const nativo = new Database(caminho, { create: true });
  prepararSqlite(nativo);
  migrarSqlite(nativo);
  return { nativo, db: kyselySqlite(nativo) };
}

/** Escolhe o driver do ambiente: Bun no instalado, Node no desenvolvimento e nos testes. */
export function abrirSqlite(caminho: string): Promise<{ nativo: SqliteNativo; db: Kysely<Banco> }> {
  return "Bun" in globalThis ? abrirSqliteBun(caminho) : abrirSqliteNode(caminho);
}
