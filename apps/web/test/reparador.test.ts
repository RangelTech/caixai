import { describe, expect, it } from "vitest";
import { corpoPecaOs } from "../src/telas/Reparador";

describe("assistente do reparador: peça sugerida vai para a OS", () => {
  it("manda a quantidade em milésimos (1 jogo = 1000)", () => {
    expect(corpoPecaOs({ produto: { id: "p1" }, quantidade: 1 })).toEqual({ produto_id: "p1", quantidade: 1000 });
    expect(corpoPecaOs({ produto: { id: "p1" }, quantidade: 2 }).quantidade).toBe(2000);
  });
  it("nunca manda menos que 1 unidade", () => {
    expect(corpoPecaOs({ produto: { id: "p1" }, quantidade: 0.2 }).quantidade).toBe(1000);
  });
});
