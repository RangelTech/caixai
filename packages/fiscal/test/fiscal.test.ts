import { describe, expect, it } from "vitest";
import {
  CRT,
  ErroFiscal,
  REFORMA_2026,
  calcularItem,
  calcularNota,
  cfopPara,
  chaveEmBlocos,
  chaveValida,
  dvModulo11,
  lerChave,
  montarChave,
  sortearCNF,
  type ContextoCalculo,
  type ItemEntrada,
  type PerfilTributario,
} from "../src/index.js";

describe("chave de acesso", () => {
  it("confere o dígito do exemplo do manual da NF-e", () => {
    expect(dvModulo11("5206043300991100250655012000000780026730161")).toBe(5);
    expect(chaveValida("52060433009911002506550120000007800267301615")).toBe(true);
    expect(chaveValida("52060433009911002506550120000007800267301614")).toBe(false);
  });

  it("monta, valida e desmonta", () => {
    const c = montarChave({ uf: "GO", ano: 2026, mes: 11, cnpj: "65.505.647/0001-10", modelo: 65, serie: 1, numero: 123, tpEmis: 9, cNF: 87654321 });
    expect(c).toHaveLength(44);
    expect(c.startsWith("522611655056470001106500100000012398765432")).toBe(true);
    expect(chaveValida(c)).toBe(true);
    expect(lerChave(c)).toMatchObject({ uf: "GO", ano: 2026, mes: 11, cnpj: "65505647000110", modelo: 65, serie: 1, numero: 123, tpEmis: 9, cNF: 87654321 });
    expect(chaveEmBlocos(c).split(" ")).toHaveLength(11);
  });

  it("recusa entrada errada", () => {
    const base = { uf: "GO", ano: 2026, mes: 1, cnpj: "65505647000110", modelo: 55 as const, serie: 1, numero: 5, tpEmis: 1 as const, cNF: 5 };
    expect(() => montarChave(base)).toThrow(/cNF/);
    expect(() => montarChave({ ...base, uf: "XX", cNF: 1 })).toThrow(/UF/);
    expect(() => montarChave({ ...base, cnpj: "123", cNF: 1 })).toThrow(/CNPJ/);
    const seq = [0.00000005, 0.00000007];
    expect(sortearCNF(5, () => seq.shift()!)).toBe(7);
  });
});

const simplesTributado: PerfilTributario = { icms: "tributado", aliq_icms_bp: 1900, pis_cofins: "tributado" };
const item = (perfil: PerfilTributario, extra: Partial<ItemEntrada> = {}): ItemEntrada => ({ ncm: "22021000", origem: 0, quantidade: 3000, valor_unitario: 599, perfil, ...extra });
const ctx = (regime: ContextoCalculo["regime"], extra: Partial<ContextoCalculo> = {}): ContextoCalculo => ({ regime, operacao: "venda", destino: "interna", ...extra });

describe("CFOP por operação", () => {
  const t: PerfilTributario = { icms: "tributado", pis_cofins: "tributado" };
  it("escolhe pelo destino, ST e produção própria", () => {
    expect(cfopPara("venda", "interna", t)).toBe("5102");
    expect(cfopPara("venda", "interestadual", t)).toBe("6102");
    expect(cfopPara("venda", "interna", { ...t, producao_propria: true })).toBe("5101");
    expect(cfopPara("venda", "interna", { ...t, icms: "st_anterior" })).toBe("5405");
    expect(cfopPara("venda", "interna", { ...t, icms: "substituto" })).toBe("5403");
    expect(cfopPara("venda", "exterior", t)).toBe("7102");
    expect(cfopPara("devolucao_compra", "interestadual", t)).toBe("6202");
    expect(cfopPara("devolucao_venda", "interna", t)).toBe("1202");
    expect(cfopPara("devolucao_venda", "interna", { ...t, icms: "st_anterior" })).toBe("1411");
    expect(cfopPara("transferencia", "interna", t)).toBe("5152");
    expect(cfopPara("remessa", "interestadual", t)).toBe("6949");
  });
});

describe("cálculo por regime", () => {
  it("Simples: CSOSN 102, sem destaque, PIS/COFINS 49", () => {
    const r = calcularItem(ctx("simples"), item(simplesTributado));
    expect(r).toMatchObject({ cfop: "5102", vProd: 1797, vItem: 1797 });
    expect(r.icms).toMatchObject({ csosn: "102", vBC: 0, vICMS: 0 });
    expect(r.pis).toMatchObject({ cst: "49", v: 0 });
    expect(r.ibscbs).toBeNull();
  });

  it("Simples com crédito: CSOSN 101 e valor do crédito", () => {
    const r = calcularItem(ctx("simples"), item({ ...simplesTributado, credito_sn_bp: 125 }));
    expect(r.icms).toMatchObject({ csosn: "101", pCredSN: 125, vCredICMSSN: 22 });
  });

  it("MEI usa CRT 4 e CSOSN", () => {
    expect(CRT.mei).toBe(4);
    expect(calcularItem(ctx("mei"), item(simplesTributado)).icms.csosn).toBe("102");
  });

  it("ST já recolhida: CSOSN 500 / CST 60 e exige CEST", () => {
    const st: PerfilTributario = { icms: "st_anterior", pis_cofins: "monofasico" };
    expect(() => calcularItem(ctx("simples"), item(st))).toThrow(ErroFiscal);
    const r = calcularItem(ctx("simples"), item(st, { cest: "0300700" }));
    expect(r).toMatchObject({ cfop: "5405" });
    expect(r.icms.csosn).toBe("500");
    expect(r.pis.cst).toBe("04");
    expect(calcularItem(ctx("presumido"), item(st, { cest: "0300700" })).icms.cst).toBe("60");
  });

  it("Presumido: ICMS destacado, PIS 0,65% e COFINS 3% sem o ICMS na base", () => {
    const r = calcularItem(ctx("presumido"), item(simplesTributado, { desconto: 97 }));
    // 3 x 5,99 = 17,97 - 0,97 = 17,00; ICMS 19% = 3,23; base PIS/COFINS 13,77
    expect(r.icms).toMatchObject({ cst: "00", vBC: 1700, pICMS: 1900, vICMS: 323 });
    expect(r.pis).toMatchObject({ cst: "01", vBC: 1377, p: 65, v: 9 });
    expect(r.cofins).toMatchObject({ cst: "01", vBC: 1377, p: 300, v: 41 });
  });

  it("Real: PIS 1,65% e COFINS 7,6%; redução de base vira CST 20", () => {
    const r = calcularItem(ctx("real"), item({ icms: "reducao", aliq_icms_bp: 1900, reducao_bc_bp: 3333, pis_cofins: "tributado" }, { valor_unitario: 10000, quantidade: 1000 }));
    expect(r.icms).toMatchObject({ cst: "20", vBC: 6667, pRedBC: 3333, vICMS: 1267 });
    expect(r.pis).toMatchObject({ vBC: 8733, v: 144 });
    expect(r.cofins).toMatchObject({ v: 664 });
  });

  it("excesso de sublimite informa CST (não CSOSN)", () => {
    const r = calcularItem(ctx("simples_excesso"), item(simplesTributado));
    expect(r.icms.cst).toBe("00");
    expect(r.icms.csosn).toBeUndefined();
    expect(r.pis.cst).toBe("49");
  });

  it("interestadual usa 12%, e importado 4%", () => {
    const c = ctx("presumido", { destino: "interestadual" });
    expect(calcularItem(c, item(simplesTributado)).icms.pICMS).toBe(1200);
    expect(calcularItem(c, item(simplesTributado, { origem: 1 })).icms.pICMS).toBe(400);
  });

  it("substituto retém ICMS-ST pela MVA", () => {
    const sub: PerfilTributario = { icms: "substituto", aliq_icms_bp: 1900, mva_bp: 4000, aliq_icms_st_bp: 1900, pis_cofins: "tributado" };
    const r = calcularItem(ctx("presumido"), item(sub, { cest: "0300700", valor_unitario: 10000, quantidade: 1000 }));
    // base ST 140,00; ICMS ST 26,60 - próprio 19,00 = 7,60
    expect(r.cfop).toBe("5403");
    expect(r.icms).toMatchObject({ cst: "10", vICMS: 1900, vBCST: 14000, vICMSST: 760 });
    expect(r.vItem).toBe(10760);
  });

  it("IBS/CBS de 2026 só no regime normal", () => {
    const r = calcularItem(ctx("real", { reforma: REFORMA_2026 }), item(simplesTributado, { valor_unitario: 10000, quantidade: 1000 }));
    expect(r.ibscbs).toMatchObject({ vBC: 10000, vCBS: 90, vIBSUF: 10, vIBSMun: 0 });
    expect(calcularItem(ctx("simples", { reforma: REFORMA_2026 }), item(simplesTributado)).ibscbs).toBeNull();
  });

  it("recusa NCM errado, alíquota faltando e desconto maior que o item", () => {
    expect(() => calcularItem(ctx("simples"), item(simplesTributado, { ncm: "2202" }))).toThrow(/NCM/);
    expect(() => calcularItem(ctx("presumido"), item({ icms: "tributado", pis_cofins: "tributado" }))).toThrow(/alíquota/);
    expect(() => calcularItem(ctx("simples"), item(simplesTributado, { desconto: 5000 }))).toThrow(/desconto/);
  });
});

describe("nota inteira", () => {
  it("soma os totais e o valor aproximado dos tributos", () => {
    const perfil = { ...simplesTributado, aprox_federal_bp: 1345, aprox_estadual_bp: 1900 };
    const n = calcularNota(ctx("presumido"), [item(perfil), item(perfil, { quantidade: 1000, valor_unitario: 1000, frete: 500 })]);
    expect(n).toMatchObject({ crt: 3, idDest: 1 });
    expect(n.totais).toMatchObject({ vProd: 2797, vFrete: 500, vBC: 3297, vICMS: 341 + 285, vNF: 3297 });
    expect(n.totais.vPIS).toBe(n.itens[0]!.pis.v + n.itens[1]!.pis.v);
    expect(n.totais.vTotTrib).toBe(583 + 487);
    expect(() => calcularNota(ctx("simples"), [])).toThrow(/sem itens/);
  });
});
