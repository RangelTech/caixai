import { PGlite } from "@electric-sql/pglite";
import { uuidv7 } from "@caixai/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ESQUEMA, abrirSqliteNode, colunasDe, emTenant, gerarDdl, kyselyPostgres, migrarPostgres, type NomeTabela } from "../src/index.js";

const agora = 1_764_000_000_000;
const controle = { criado_em: agora, atualizado_em: agora, versao: "000001764000000-00000-t1", apagado_em: null, origem: null, sinc: null };

describe("DDL", () => {
  it("toda tabela por tenant tem tenant_id; toda tabela tem id", () => {
    for (const n of Object.keys(ESQUEMA) as NomeTabela[]) {
      const cols = colunasDe(n);
      expect(cols.id, n).toBeDefined();
      if (ESQUEMA[n].porTenant) expect(cols.tenant_id, n).toBeDefined();
    }
  });
  it("Postgres força RLS em toda tabela por tenant", () => {
    const ddl = gerarDdl("postgres").join("\n");
    for (const n of Object.keys(ESQUEMA) as NomeTabela[]) {
      if (ESQUEMA[n].porTenant) expect(ddl).toContain(`ALTER TABLE "${n}" FORCE ROW LEVEL SECURITY`);
    }
  });
  it("SQLite não tem nada de Postgres", () => {
    const ddl = gerarDdl("sqlite").join("\n");
    expect(ddl).not.toMatch(/POLICY|ROLE|GRANT|bigint|uuid /);
  });
});

describe("SQLite (instalado)", () => {
  it("cria, grava e lê com os mesmos tipos", async () => {
    const { db, nativo } = await abrirSqliteNode(":memory:");
    const tenant = uuidv7();
    await db.insertInto("tenant").values({ id: tenant, nome: "Mercadinho Bom Preço", documento: null, plano: null, ativo: 1, demonstracao: 0, ...controle }).execute();
    const u = uuidv7();
    await db
      .insertInto("usuario")
      .values({ id: u, tenant_id: tenant, nome: "Ana", email: "ana@x.com", senha_hash: null, pin_hash: null, dono: 1, ativo: 1, ...controle })
      .execute();
    const lido = await db.selectFrom("usuario").selectAll().where("id", "=", u).executeTakeFirstOrThrow();
    expect(lido.dono).toBe(1);
    expect(lido.criado_em).toBe(agora);
    expect(typeof lido.criado_em).toBe("number");
    // e-mail único por empresa
    await expect(
      db.insertInto("usuario").values({ ...lido, id: uuidv7() }).execute(),
    ).rejects.toThrow();
    // booleano só aceita 0/1
    expect(() => nativo.exec(`UPDATE usuario SET dono = 2`)).toThrow();
    await db.destroy();
  });
  it("migração é idempotente", async () => {
    const { db, nativo } = await abrirSqliteNode(":memory:");
    for (const s of gerarDdl("sqlite")) nativo.exec(s);
    await db.destroy();
  });
});

describe("Postgres: RLS isola empresas (PGlite)", () => {
  let pgl: PGlite;
  const t1 = uuidv7();
  const t2 = uuidv7();
  beforeAll(async () => {
    pgl = new PGlite();
    for (const s of gerarDdl("postgres")) await pgl.exec(s);
    for (const [t, nome] of [[t1, "A"], [t2, "B"]] as const) {
      await pgl.query(`INSERT INTO tenant (id, nome, criado_em, atualizado_em, versao) VALUES ($1, $2, 0, 0, 'v')`, [t, nome]);
      await pgl.query(`INSERT INTO loja (id, tenant_id, nome, criado_em, atualizado_em, versao) VALUES ($1, $2, $3, 0, 0, 'v')`, [uuidv7(), t, `Loja ${nome}`]);
    }
  });
  afterAll(async () => pgl.close());

  const comoApp = async (tenant: string | null, fn: () => Promise<unknown>) => {
    await pgl.exec("BEGIN");
    try {
      await pgl.exec("SET LOCAL ROLE caixai_app");
      if (tenant) await pgl.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenant]);
      return await fn();
    } finally {
      await pgl.exec("ROLLBACK");
    }
  };

  it("cada empresa só vê a sua loja", async () => {
    const r = (await comoApp(t1, () => pgl.query<{ nome: string }>(`SELECT nome FROM loja`))) as { rows: { nome: string }[] };
    expect(r.rows.map((x) => x.nome)).toEqual(["Loja A"]);
  });
  it("sem tenant na transação: zero linhas", async () => {
    const r = (await comoApp(null, () => pgl.query(`SELECT * FROM loja`))) as { rows: unknown[] };
    expect(r.rows).toHaveLength(0);
  });
  it("não grava em outra empresa", async () => {
    await expect(
      comoApp(t1, () => pgl.query(`INSERT INTO loja (id, tenant_id, nome, criado_em, atualizado_em, versao) VALUES ($1, $2, 'invasora', 0, 0, 'v')`, [uuidv7(), t2])),
    ).rejects.toThrow(/row-level security/);
  });
});

// Postgres real (CI): PG_URL=postgres://... pnpm test
describe.runIf(!!process.env.PG_URL)("Postgres real: emTenant", () => {
  it("isola e migra idempotente", async () => {
    const { db, pool } = kyselyPostgres(process.env.PG_URL as string);
    await migrarPostgres(db);
    await migrarPostgres(db);
    const t1 = uuidv7();
    const t2 = uuidv7();
    for (const t of [t1, t2]) await db.insertInto("tenant").values({ id: t, nome: t, documento: null, plano: null, ativo: 1, demonstracao: 0, ...controle }).execute();
    await emTenant(db, t1, (tx) => tx.insertInto("loja").values({ id: uuidv7(), tenant_id: t1, nome: "L1", cnpj: null, ie: null, im: null, regime: null, endereco_json: null, telefone: null, ativa: 1, ...controle }).execute());
    const vistas = await emTenant(db, t2, (tx) => tx.selectFrom("loja").selectAll().where("tenant_id", "=", t1).execute());
    expect(vistas).toHaveLength(0);
    await pool.end();
  });
});

describe("migração de colunas novas", () => {
  it("SQLite: tabela antiga ganha as colunas que faltam", async () => {
    const { DatabaseSync } = await import("node:sqlite");
    const nativo = new DatabaseSync(":memory:");
    // tabela como era numa versão antiga (sem coluna nova)
    nativo.exec(`CREATE TABLE "categoria" ("id" text PRIMARY KEY, "tenant_id" text NOT NULL, "nome" text NOT NULL)`);
    const { migrarSqlite } = await import("../src/sqlite.js");
    migrarSqlite(nativo as never);
    migrarSqlite(nativo as never); // idempotente
    const cols = (nativo.prepare(`PRAGMA table_info("categoria")`).all() as { name: string }[]).map((c) => c.name);
    expect(cols).toEqual(expect.arrayContaining(["ordem", "versao", "sinc", "apagado_em"]));
  });
  it("Postgres: ADD COLUMN IF NOT EXISTS em tabela antiga", async () => {
    const pgl = new PGlite();
    await pgl.exec(`CREATE TABLE "categoria" ("id" uuid PRIMARY KEY, "tenant_id" uuid NOT NULL, "nome" text NOT NULL)`);
    for (const s of gerarDdl("postgres")) await pgl.exec(s);
    const r = await pgl.query<{ column_name: string }>(`SELECT column_name FROM information_schema.columns WHERE table_name = 'categoria'`);
    expect(r.rows.map((x) => x.column_name)).toEqual(expect.arrayContaining(["ordem", "versao", "sinc"]));
    await pgl.close();
  });
});
