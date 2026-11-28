import { defineConfig } from "vitest/config";

// o teste sobe um PGlite (Postgres em WASM) e roda o DDL inteiro no beforeAll: no runner do CI passa de 10 s
export default defineConfig({
  test: { hookTimeout: 120_000, testTimeout: 60_000 },
});
