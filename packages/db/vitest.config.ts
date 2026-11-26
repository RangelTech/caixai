import { defineConfig } from "vitest/config";

// PGlite sobe o Postgres em WASM e roda o DDL inteiro no beforeAll; com várias suítes em paralelo passa de 10 s.
export default defineConfig({
  test: { hookTimeout: 120_000, testTimeout: 60_000 },
});
