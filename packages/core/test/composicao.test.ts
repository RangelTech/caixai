import { describe, expect, it } from "vitest";
import { baixaDaReceita, conferirReceita, custoDaReceita, desmontar } from "../src/composicao.js";

describe("produto composto: receita (spec 73 §9.3)", () => {
  const xburguer = [
    { insumo_id: "pao", quantidade: 1000 },
    { insumo_id: "carne", quantidade: 150, perda_bp: 1000 }, // 150 g + 10% de quebra na chapa
    { insumo_id: "queijo", quantidade: 20 },
  ];
  it("vender 2 baixa os insumos com a perda", () => {
    expect(baixaDaReceita(xburguer, 2000)).toEqual([
      { insumo_id: "pao", quantidade: 2000 },
      { insumo_id: "carne", quantidade: 330 },
      { insumo_id: "queijo", quantidade: 40 },
    ]);
  });
  it("custo pela receita e sem custo quando falta um insumo", () => {
    const custos = new Map<string, number | null>([["pao", 80], ["carne", 4000], ["queijo", 5000]]);
    expect(custoDaReceita(xburguer, custos)).toBe(80 + 660 + 100);
    expect(custoDaReceita(xburguer, new Map([["pao", 80], ["carne", null]]))).toBeNull();
  });
  it("não deixa o produto ser insumo dele mesmo nem repetir insumo", () => {
    expect(conferirReceita("x", [{ insumo_id: "x", quantidade: 1 }])).toMatch(/mesmo/);
    expect(conferirReceita("x", [{ insumo_id: "a", quantidade: 1 }, { insumo_id: "a", quantidade: 2 }])).toMatch(/repetido/);
    expect(conferirReceita("x", [{ insumo_id: "a", quantidade: 0 }])).toMatch(/maior/);
    expect(conferirReceita("x", xburguer)).toBeNull();
  });
});

describe("desmontagem com perda (açougue)", () => {
  it("500 kg de traseiro a R$ 20/kg: cortes com o custo rateado por peso e fator, e a perda", () => {
    const r = desmontar(500_000, 2000, [
      { produto_id: "picanha", quantidade: 12_000, fator_bp: 30_000, rendimento_bp: 250 },
      { produto_id: "alcatra", quantidade: 40_000, fator_bp: 15_000 },
      { produto_id: "musculo", quantidade: 60_000, fator_bp: 7_000 },
      { produto_id: "carne_moida", quantidade: 250_000 },
    ]);
    expect(r.quantidade_destinos).toBe(362_000);
    expect(r.perda).toBe(138_000);
    expect(r.perda_bp).toBe(2760);
    expect(r.custo_total).toBe(1_000_000);
    // o custo todo vai para os cortes (a perda fica embutida)
    const repartido = r.destinos.reduce((t, d) => t + (d.custo_unitario! * d.quantidade) / 1000, 0);
    expect(Math.abs(repartido - 1_000_000)).toBeLessThan(200); // arredondamento do custo por kg em centavos
    const pic = r.destinos.find((d) => d.produto_id === "picanha")!;
    const moida = r.destinos.find((d) => d.produto_id === "carne_moida")!;
    expect(pic.custo_unitario! / moida.custo_unitario!).toBeCloseTo(3, 1);
    expect(pic.rendimento_real_bp).toBe(240);
    expect(pic.rendimento_esperado_bp).toBe(250);
  });
  it("recusa cortes que pesam mais que a origem", () => {
    expect(() => desmontar(10_000, 100, [{ produto_id: "a", quantidade: 11_000 }])).toThrow(/mais que a origem/);
  });
  it("origem sem custo: rateia nada, mas registra rendimento e perda", () => {
    const r = desmontar(10_000, null, [{ produto_id: "a", quantidade: 8_000 }]);
    expect(r.custo_total).toBeNull();
    expect(r.destinos[0]!.custo_unitario).toBeNull();
    expect(r.perda).toBe(2_000);
  });
});
