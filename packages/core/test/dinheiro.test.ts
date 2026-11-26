import { describe, expect, it } from "vitest";
import { ErroValor, deTexto, dividirArredondando, formatar, formatarQuantidade, percentual, ratear, totalItem } from "../src/dinheiro.js";

describe("totalItem", () => {
  it("unidade inteira", () => expect(totalItem(799, 3000)).toBe(2397));
  it("peso: 0,347 kg a R$ 39,90/kg = R$ 13,85 (13,8453 arredonda)", () => expect(totalItem(3990, 347)).toBe(1385));
  it("meio centavo arredonda para cima", () => expect(totalItem(1, 500)).toBe(1));
  it("abaixo de meio fica", () => expect(totalItem(1, 499)).toBe(0));
  it("devolução (quantidade negativa) arredonda simétrico", () => expect(totalItem(3990, -347)).toBe(-1385));
  it("recusa float", () => expect(() => totalItem(7.99, 1000)).toThrow(ErroValor));
});

describe("dividirArredondando", () => {
  it("simétrico em negativos", () => {
    expect(dividirArredondando(5, 2)).toBe(3);
    expect(dividirArredondando(-5, 2)).toBe(-3);
    expect(dividirArredondando(4, 3)).toBe(1);
  });
  it("divisão por zero", () => expect(() => dividirArredondando(1, 0)).toThrow(ErroValor));
});

describe("percentual", () => {
  it("10% de R$ 19,99 = R$ 2,00", () => expect(percentual(1999, 1000)).toBe(200));
  it("2,5% de R$ 100,00", () => expect(percentual(10000, 250)).toBe(250));
});

describe("ratear", () => {
  it("não perde centavo", () => {
    const r = ratear(100, [1, 1, 1]);
    expect(r.reduce((a, b) => a + b, 0)).toBe(100);
    expect(r).toEqual([34, 33, 33]);
  });
  it("proporcional ao peso", () => expect(ratear(1000, [3000, 1000])).toEqual([750, 250]));
  it("negativo", () => expect(ratear(-100, [1, 1, 1]).reduce((a, b) => a + b, 0)).toBe(-100));
  it("pesos zerados dividem igual", () => expect(ratear(10, [0, 0])).toEqual([5, 5]));
  it("propriedade: soma sempre bate", () => {
    for (let i = 0; i < 500; i++) {
      const pesos = Array.from({ length: 1 + (i % 9) }, (_, k) => ((i * 7919 + k * 104729) % 100000));
      const total = (i * 2654435761) % 1_000_000;
      expect(ratear(total, pesos).reduce((a, b) => a + b, 0)).toBe(total);
    }
  });
  it("sem itens", () => {
    expect(ratear(0, [])).toEqual([]);
    expect(() => ratear(1, [])).toThrow(ErroValor);
  });
});

describe("deTexto e formatar", () => {
  it.each([
    ["12,34", 1234],
    ["1.234,5", 123450],
    ["R$ 7", 700],
    ["0,05", 5],
    ["-3,10", -310],
    ["1234", 123400],
  ])("%s", (t, c) => expect(deTexto(t)).toBe(c));
  it.each(["12.34", "abc", "1,234", ""])("recusa %s", (t) => expect(() => deTexto(t)).toThrow(ErroValor));
  it("formata em reais", () => expect(formatar(123456).replace(/\s/g, " ")).toBe("R$ 1.234,56"));
  it("quantidade", () => {
    expect(formatarQuantidade(3000)).toBe("3");
    expect(formatarQuantidade(347, true)).toBe("0,347");
    expect(formatarQuantidade(1500)).toBe("1,5");
  });
});
