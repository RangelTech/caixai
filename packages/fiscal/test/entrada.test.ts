import { describe, expect, it } from "vitest";
import { custoUnitario, lerNotaCompra } from "../src/index.js";
import { notaDeCompra } from "./compra.js";

describe("nota de compra (XML do fornecedor)", () => {
  it("lê fornecedor, itens com custo real, duplicatas e situação", () => {
    const { xml, chave } = notaDeCompra();
    const n = lerNotaCompra(xml);
    expect(n).toMatchObject({ chave, modelo: 55, serie: 1, numero: 8812, emissao: "2026-11-20", total: 80800, autorizada: true });
    expect(n.emitente).toMatchObject({ cnpj: "11222333000181", nome: "Distribuidora Bebidas & Cia", ie: "101112223" });
    expect(n.destinatario.cnpj).toBe("65505647000110");
    expect(n.itens).toHaveLength(2);
    expect(n.itens[0]).toMatchObject({ n: 1, codigo: "CX-COCA", ean: "7894900011517", unidade: "CX", quantidade: 10000, vProd: 36000, vDesc: 1000, total: 35000, ncm: "22021000", cest: "0300700" });
    expect(n.itens[1]).toMatchObject({ n: 2, ean: null, quantidade: 20000, total: 45800 });
    expect(n.duplicatas).toEqual([
      { numero: "001", vencimento: "2026-12-20", valor: 40400 },
      { numero: "002", vencimento: "2027-01-19", valor: 40400 },
    ]);
  });

  it("custo na nossa unidade com fator de conversão (caixa com 12)", () => {
    expect(custoUnitario({ total: 35000, quantidade: 10000 }, 12000)).toEqual({ quantidade: 120000, custo: 292 });
    expect(custoUnitario({ total: 45800, quantidade: 20000 })).toEqual({ quantidade: 20000, custo: 2290 });
  });

  it("recusa o que não é NF-e", () => {
    expect(() => lerNotaCompra("<html/>")).toThrow(/não é o XML/);
  });
});
