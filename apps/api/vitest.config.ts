import { defineConfig } from "vitest/config";

// PGlite sobe o Postgres em WASM e roda o DDL inteiro no beforeAll; com várias suítes em paralelo passa de 10 s.
export default defineConfig({
  // o teste de desempenho mede tempo: roda sozinho (pnpm --filter @caixai/api test:desempenho), sem disputar CPU com as outras suítes
  // cada suíte sobe um PGlite (WASM) e carrega a tabela de NCM: muitos em paralelo estouram a memória da máquina
  test: { maxWorkers: 3, hookTimeout: 120_000, testTimeout: 60_000, exclude: ["**/node_modules/**", "**/dist/**", ...(process.env.CAIXAI_DESEMPENHO ? [] : ["test/desempenho.test.ts"])] },
});
