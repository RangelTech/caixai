import { describe, expect, it } from "vitest";
import { margemDoPreco, precoPelaMargem } from "../src/telas/Produtos";

describe("preço e lucro do produto", () => {
  it("custo + lucro % = preço (e o caminho de volta)", () => {
    expect(precoPelaMargem(1000, 50)).toBe(1500);
    expect(precoPelaMargem(899, 30)).toBe(1169);
    expect(margemDoPreco(1000, 1500)).toBe(50);
    expect(margemDoPreco(1000, 950)).toBe(-5);
    expect(margemDoPreco(0, 1500)).toBeNull();
  });
});
