import { Kysely, PostgresDialect, sql, type Transaction } from "kysely";
import pg from "pg";
import { PAPEL_APP, gerarDdl } from "./ddl.js";
import type { Banco } from "./esquema.js";

// bigint do Postgres (dinheiro, momento) volta como number: todos os valores do Gesthor cabem em 2^53.
pg.types.setTypeParser(20, (v: string) => {
  const n = Number(v);
  if (!Number.isSafeInteger(n)) throw new Error(`bigint fora do intervalo seguro: ${v}`);
  return n;
});

export function kyselyPostgres(url: string, max = 10): { db: Kysely<Banco>; pool: pg.Pool } {
  const pool = new pg.Pool({ connectionString: url, max, application_name: "caixai" });
  // conexão parada que o Postgres derruba (reinício do banco, rede): sem este ouvinte o Node trata como erro não
  // tratado e o processo cai (medido em 04/12 na VM caixai-prod). A conexão morta sai do pool e a próxima é nova.
  pool.on("error", (e) => console.error("postgres: conexão ociosa caiu:", e.message));
  return { db: new Kysely<Banco>({ dialect: new PostgresDialect({ pool }) }), pool };
}

export async function migrarPostgres(db: Kysely<Banco>): Promise<void> {
  await db.transaction().execute(async (tx) => {
    for (const s of gerarDdl("postgres")) await sql.raw(s).execute(tx);
  });
}

const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * O ÚNICO jeito de ler ou gravar dado de empresa na nuvem (lição do erp-saas):
 * abre a transação, assume o papel da aplicação e fixa o tenant NA MESMA transação.
 * Fora daqui, o RLS devolve zero linha em silêncio.
 */
export async function emTenant<T>(db: Kysely<Banco>, tenantId: string, fn: (tx: Transaction<Banco>) => Promise<T>): Promise<T> {
  if (!RE_UUID.test(tenantId)) throw new Error("tenant inválido");
  return db.transaction().execute(async (tx) => {
    await sql.raw(`SET LOCAL ROLE ${PAPEL_APP}`).execute(tx);
    await sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`.execute(tx);
    return fn(tx);
  });
}
