import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** Todos os .ts/.tsx de src. */
function arquivos(d: string): string[] {
  return readdirSync(d).flatMap((n) => {
    const p = join(d, n);
    return statSync(p).isDirectory() ? arquivos(p) : /\.tsx?$/.test(n) ? [p] : [];
  });
}

describe("efeitos do React", () => {
  // no Chrome/Edge novo scrollIntoView devolve Promise: useEffect(() => x()) vira cleanup inválido e derruba a tela na desmontagem
  it("useEffect sempre com corpo em bloco (nunca devolve o valor de uma expressão)", () => {
    const ruins = arquivos(join(__dirname, "..", "src")).flatMap((f) =>
      readFileSync(f, "utf8")
        .split("\n")
        .map((l, i) => [l, i + 1] as const)
        .filter(([l]) => /use(Layout)?Effect\(\(\) => [^{]/.test(l))
        .map(([, i]) => `${f}:${i}`),
    );
    expect(ruins).toEqual([]);
  });
});
