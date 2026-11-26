import { describe, expect, it } from "vitest";
import { cnpjValido, cpfValido, digitoGtin, documentoValido, gtinValido, lerEtiquetaBalanca, margem, normalizarCodigo, textoBusca, validarMovimento, validarProduto } from "../src/cadastro.js";

describe("GTIN", () => {
  it.each(["7891000315507", "7894900011517", "96385074", "036000291452", "17891000315504"])("válido %s", (c) => expect(gtinValido(c)).toBe(true));
  it.each(["7891000315508", "789100031550", "abc", "1234567"])("inválido %s", (c) => expect(gtinValido(c)).toBe(false));
  it("dígito", () => expect(digitoGtin("789100031550")).toBe(7));
  it("normaliza", () => expect(normalizarCodigo(" 789-1000 31550.7 ")).toBe("7891000315507"));
});

describe("etiqueta de balança", () => {
  const comDv = (doze: string) => doze + digitoGtin(doze);
  it("preço embutido (código 5 + valor 6)", () => {
    expect(lerEtiquetaBalanca(comDv("200123001385"))).toEqual({ codigoProduto: "00123", preco: 1385 });
  });
  it("peso embutido", () => {
    expect(lerEtiquetaBalanca(comDv("200123000347"), { digitosCodigo: 5, valor: "peso" })).toEqual({ codigoProduto: "00123", peso: 347 });
  });
  it("código de 4 dígitos", () => {
    expect(lerEtiquetaBalanca(comDv("212340001500"), { digitosCodigo: 4, valor: "preco" })).toEqual({ codigoProduto: "1234", preco: 1500 });
  });
  it("não é etiqueta: EAN normal, dígito errado", () => {
    expect(lerEtiquetaBalanca("7891000315507")).toBeNull();
    expect(lerEtiquetaBalanca("2001230013850")).toBeNull();
  });
});

describe("documentos", () => {
  it("CPF", () => {
    expect(cpfValido("529.982.247-25")).toBe(true);
    expect(cpfValido("529.982.247-24")).toBe(false);
    expect(cpfValido("111.111.111-11")).toBe(false);
  });
  it("CNPJ", () => {
    expect(cnpjValido("11.222.333/0001-81")).toBe(true);
    expect(cnpjValido("11.222.333/0001-82")).toBe(false);
    expect(cnpjValido("00000000000000")).toBe(false);
  });
  it("documento", () => {
    expect(documentoValido("52998224725")).toBe(true);
    expect(documentoValido("11222333000181")).toBe(true);
    expect(documentoValido("123")).toBe(false);
  });
});

describe("busca", () => {
  it("sem acento e minúsculo", () => expect(textoBusca("Pão Francês", null, "  KG ")).toBe("pao frances kg"));
});

describe("produto", () => {
  const base = { descricao: "Pão francês", tipo: "produto" as const, unidade: "KG", porPeso: true, preco: 1990, custo: 900, codigos: ["7891000315507"], ncm: "19052090" };
  it("ok", () => expect(validarProduto(base)).toEqual([]));
  it("problemas", () => {
    const p = validarProduto({ ...base, descricao: " ", unidade: "UN", ncm: "123", codigos: ["7891000315508", "abc", "ABC"] });
    expect(p.map((x) => x.campo).sort()).toEqual(["codigos", "codigos", "descricao", "ncm", "unidade"]);
  });
  it("serviço por peso não", () => expect(validarProduto({ ...base, tipo: "servico" }).map((x) => x.campo)).toContain("porPeso"));
  it("margem", () => {
    expect(margem(1000, 600)).toBe(4000);
    expect(margem(1000, null)).toBeNull();
    expect(margem(0, 10)).toBeNull();
  });
});

describe("movimento de estoque", () => {
  it.each([
    ["entrada", 1000, null],
    ["entrada", -1, "soma"],
    ["venda", -500, null],
    ["venda", 500, "tira"],
    ["ajuste", -3000, null],
    ["ajuste", 0, "inválida"],
    ["roubo", 1, "inválido"],
  ])("%s %s", (t, q, esperado) => {
    const r = validarMovimento(t, q);
    if (esperado === null) expect(r).toBeNull();
    else expect(r).toContain(esperado);
  });
});
