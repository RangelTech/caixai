import { TODAS_TELAS } from "@caixai/core";
import { describe, expect, it } from "vitest";
import { montarMenu } from "../src/menu";
import { ICONES } from "../src/telas/Layout";

describe("ícones do menu (spec 81 item 1)", () => {
  it("toda tela do catálogo tem ícone próprio", () => {
    expect(TODAS_TELAS.filter((t) => !ICONES[t])).toEqual([]);
  });

  it("nenhum ícone se repete entre os itens do menu", () => {
    const itens = montarMenu(TODAS_TELAS).flatMap((g) => g.itens.map((i) => i.tela));
    const usados = new Map<unknown, string[]>();
    for (const t of itens) usados.set(ICONES[t], [...(usados.get(ICONES[t]) ?? []), t]);
    expect([...usados.values()].filter((ts) => ts.length > 1)).toEqual([]);
  });
});
