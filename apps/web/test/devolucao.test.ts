import { describe, expect, it } from "vitest";
import { itensParaDevolver, lerQtd, qtdTexto } from "../src/telas/Devolucao";

const itens = [
  { n: 1, codigo: "A", descricao: "Refri", unidade: "UN", quantidade: 6000, valor: 3300 },
  { n: 2, codigo: "B", descricao: "Queijo", unidade: "KG", quantidade: 1250, valor: 5000 },
];

describe("devolução: escolha de itens", () => {
  it("lê e escreve quantidade em milésimos", () => {
    expect(lerQtd("1,5")).toBe(1500);
    expect(lerQtd("0")).toBe(0);
    expect(lerQtd("abc")).toBeNull();
    expect(lerQtd("-1")).toBeNull();
    expect(qtdTexto(1250)).toBe("1,25");
  });
  it("sem mudança é devolução total (sem lista)", () => {
    expect(itensParaDevolver(itens, {})).toEqual({});
    expect(itensParaDevolver(itens, { 1: "6", 2: "1,25" })).toEqual({});
  });
  it("parcial manda só o que volta; zero tira o item", () => {
    expect(itensParaDevolver(itens, { 1: "2", 2: "0" })).toEqual({ itens: [{ n: 1, quantidade: 2000 }] });
    expect(itensParaDevolver(itens, { 2: "0,5" })).toEqual({ itens: [{ n: 1, quantidade: 6000 }, { n: 2, quantidade: 500 }] });
  });
  it("barra quantidade maior que a da nota, inválida ou nada escolhido", () => {
    expect(itensParaDevolver(itens, { 1: "7" }).erro).toMatch(/só 6 UN/);
    expect(itensParaDevolver(itens, { 2: "x" }).erro).toMatch(/inválida/);
    expect(itensParaDevolver(itens, { 1: "0", 2: "0" }).erro).toMatch(/pelo menos um/);
  });
});

describe("inutilização", () => {
  it("texto da faixa", async () => {
    const { faixaTexto } = await import("../src/telas/Inutilizacao");
    expect(faixaTexto(12, 12)).toBe("nº 12");
    expect(faixaTexto(12, 15)).toBe("nº 12 a 15");
  });
});
