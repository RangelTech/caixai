import { describe, expect, it } from "vitest";
import { custoUnitario, gerarNota, lerNotaCompra, type DadosNota } from "../src/index.js";

const fornecedor: DadosNota["emitente"] = {
  cnpj: "11222333000181",
  razao: "Distribuidora Bebidas & Cia",
  fantasia: "Bebidas Cia",
  ie: "10.111.222-3",
  regime: "presumido",
  endereco: { logradouro: "Rua 9", numero: "1", bairro: "Centro", cMun: "5208707", municipio: "Goiania", uf: "GO", cep: "74000000" },
};

export function notaDeCompra(extra: Partial<DadosNota> = {}) {
  const { xml, chave } = gerarNota({
    ambiente: 2,
    modelo: 55,
    serie: 1,
    numero: 8812,
    cNF: 1234,
    dhEmi: "2026-11-20T10:00:00-03:00",
    emitente: fornecedor,
    destinatario: { cnpj: "65505647000110", nome: "Mercadinho", indIEDest: 1, ie: "101234567", endereco: fornecedor.endereco },
    itens: [
      { codigo: "CX-COCA", descricao: "Refrigerante lata 350ml cx c/12", gtin: "7894900011517", unidade: "CX", entrada: { ncm: "22021000", cest: "0300700", origem: 0, quantidade: 10000, valor_unitario: 3600, desconto: 1000, perfil: { icms: "st_anterior", pis_cofins: "monofasico" } } },
      { codigo: "ARZ5", descricao: "Arroz tipo 1 5kg", unidade: "UN", entrada: { ncm: "10063021", origem: 0, quantidade: 20000, valor_unitario: 2290, perfil: { icms: "tributado", aliq_icms_bp: 1200, pis_cofins: "aliquota_zero" } } },
    ],
    pagamentos: [{ tPag: "15", valor: 80800 }],
    ...extra,
  });
  // duplicatas (cobr) ficam entre transp e pag
  const comCobr = xml.replace("<pag>", "<cobr><fat><nFat>8812</nFat><vOrig>808.00</vOrig><vLiq>808.00</vLiq></fat><dup><nDup>001</nDup><dVenc>2026-12-20</dVenc><vDup>404.00</vDup></dup><dup><nDup>002</nDup><dVenc>2027-01-19</dVenc><vDup>404.00</vDup></dup></cobr><pag>");
  return { xml: `<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">${comCobr}<protNFe versao="4.00"><infProt><cStat>100</cStat></infProt></protNFe></nfeProc>`, chave };
}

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
