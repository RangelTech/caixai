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
  it("reforma: linha de IBS/CBS no cálculo do imposto quando a nota traz IBSCBSTot", async () => {
    const { gerarNota, aliquotasReforma } = await import("../src/index.js");
    const end = { logradouro: "Rua A", numero: "1", bairro: "Centro", cMun: "5208707", municipio: "Goiania", uf: "GO", cep: "74000000" };
    const n = gerarNota({
      ambiente: 2, modelo: 55, serie: 1, numero: 7, cNF: 12345678, dhEmi: "2026-11-26T10:00:00-03:00",
      emitente: { cnpj: "65505647000110", razao: "Loja", ie: "109876543", regime: "real", endereco: end },
      destinatario: { cnpj: "11222333000181", nome: "Cliente", indIEDest: 9, endereco: end },
      itens: [{ codigo: "A", descricao: "Item", unidade: "UN", entrada: { ncm: "22021000", origem: 0, quantidade: 1000, valor_unitario: 10000, perfil: { icms: "tributado", aliq_icms_bp: 1900, pis_cofins: "tributado" } } }],
      pagamentos: [{ tPag: "01", valor: 10000 }],
      reforma: aliquotasReforma(2026),
    });
    const d = dadosDanfe(n.xml);
    // base 100 - ICMS 19 - PIS/COFINS sobre 81 (1,34 + 6,16) = 73,50; CBS 0,9% = 0,66; IBS UF 0,1% = 0,07
    expect(d.ibscbs).toEqual({ vBC: 7350, vIBSUF: 7, vIBSMun: 0, vIBS: 7, vCBS: 66 });
    expect(Buffer.from(await gerarDanfePdf(n.xml)).subarray(0, 5).toString()).toBe("%PDF-");
    expect(dadosDanfe(notaDeCompra().xml).ibscbs).toBeNull();
  });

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
