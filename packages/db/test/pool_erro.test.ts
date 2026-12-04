import { describe, expect, it } from "vitest";
import { kyselyPostgres } from "../src/postgres.js";

describe("pool do Postgres", () => {
  it("conexão ociosa que cai não derruba o processo (ouvinte de erro no pool)", async () => {
    const { db, pool } = kyselyPostgres("postgres://ninguem:x@127.0.0.1:1/nada");
    expect(pool.listenerCount("error")).toBeGreaterThan(0);
    expect(() => pool.emit("error", new Error("terminating connection due to administrator command"))).not.toThrow();
    await db.destroy();
  });
});
