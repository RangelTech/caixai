import { describe, expect, it } from "vitest";
import { PADROES_CODE128, code128C, dadosDanfe, gerarDanfePdf } from "../src/index.js";
import { notaDeCompra } from "./compra.js";

describe("Code 128-C", () => {
  it("tabela consistente (11 módulos por símbolo, 13 no stop)", () => {
    expect(PADROES_CODE128).toHaveLength(107);
    PADROES_CODE128.forEach((p, i) => expect([...p].reduce((s, c) => s + Number(c), 0), `símbolo ${i}`).toBe(i === 106 ? 13 : 11));
    expect(new Set(PADROES_CODE128).size).toBe(107);
  });
  it("chave de 44 dígitos: start C, 22 pares, checksum e stop", () => {
    const b = code128C("12".repeat(22));
    // 1 start + 22 dados + 1 checksum = 24 símbolos de 6 barras + stop de 7
    expect(b).toHaveLength(24 * 6 + 7);
    expect(b.slice(0, 6).join("")).toBe("211232");
    // checksum: (105 + 12 * (1 + ... + 22)) % 103 = (105 + 12 * 253) % 103 = 3141 % 103 = 51
    expect(b.slice(23 * 6, 24 * 6).join("")).toBe(PADROES_CODE128[51]);
    expect(() => code128C("123")).toThrow();
  });
});

describe("DANFE A4", () => {
  it("lê o XML e gera PDF", async () => {
    const { xml } = notaDeCompra();
    const d = dadosDanfe(xml);
    expect(d).toMatchObject({ numero: 8812, serie: 1, tpNF: "1", homologacao: true, modFrete: "9" });
    expect(d.emitente).toMatchObject({ nome: "Distribuidora Bebidas & Cia", cnpj: "11222333000181" });
    expect(d.itens[0]).toMatchObject({ codigo: "CX-COCA", cst: "060", cfop: "5405", qtd: 10, vProd: 36000 });
    expect(d.duplicatas).toHaveLength(2);
    const pdf = await gerarDanfePdf(xml);
    expect(Buffer.from(pdf.subarray(0, 5)).toString()).toBe("%PDF-");
    expect(pdf.length).toBeGreaterThan(3000);
  });
});
