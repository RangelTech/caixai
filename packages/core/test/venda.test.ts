import { describe, expect, it } from "vitest";
import { ErroVenda, calcularVenda, conferirCrediario, conferirPagamentos, exigeAutorizacaoDesconto, parcelasCrediario, resumoCaixa, valorEfetivo } from "../src/venda.js";

describe("totais da venda", () => {
  it("itens por unidade e por peso", () => {
    const t = calcularVenda([
      { precoUnitario: 949, quantidade: 2000 },
      { precoUnitario: 1990, quantidade: 347 }, // 0,347 kg de pão = 6,91 (6,9053)
    ]);
    expect(t.itens.map((i) => i.total)).toEqual([1898, 691]);
    expect(t.total).toBe(2589);
  });
  it("etiqueta da balança com preço: total é o da etiqueta", () => {
    const t = calcularVenda([{ precoUnitario: 1990, quantidade: 696, totalFixo: 1385 }]);
    expect(t.total).toBe(1385);
  });
  it("desconto da venda rateado sem perder centavo", () => {
    const t = calcularVenda([{ precoUnitario: 1000, quantidade: 1000 }, { precoUnitario: 333, quantidade: 1000 }, { precoUnitario: 1, quantidade: 1000 }], 100);
    expect(t.itens.reduce((a, i) => a + i.descontoRateado, 0)).toBe(100);
    expect(t.total).toBe(1234);
    expect(t.itens.reduce((a, i) => a + i.total, 0)).toBe(t.total);
  });
  it("desconto por item e da venda juntos", () => {
    const t = calcularVenda([{ precoUnitario: 1000, quantidade: 1000, desconto: 100 }], 50);
    expect(t).toMatchObject({ subtotal: 1000, descontoItens: 100, descontoVenda: 50, descontoTotal: 150, total: 850 });
  });
  it("recusas", () => {
    expect(() => calcularVenda([])).toThrow(ErroVenda);
    expect(() => calcularVenda([{ precoUnitario: 100, quantidade: 0 }])).toThrow(ErroVenda);
    expect(() => calcularVenda([{ precoUnitario: 100, quantidade: 1000, desconto: 101 }])).toThrow(ErroVenda);
    expect(() => calcularVenda([{ precoUnitario: 100, quantidade: 1000 }], 101)).toThrow(ErroVenda);
  });
  it("teto de desconto", () => {
    const t = calcularVenda([{ precoUnitario: 10000, quantidade: 1000 }], 1000); // 10%
    expect(exigeAutorizacaoDesconto(t, 1000)).toBe(false);
    expect(exigeAutorizacaoDesconto(t, 999)).toBe(true);
    expect(exigeAutorizacaoDesconto(calcularVenda([{ precoUnitario: 1, quantidade: 1000 }]), 0)).toBe(false);
  });
});

describe("pagamentos", () => {
  it("dinheiro com troco", () => expect(conferirPagamentos(2589, [{ forma: "dinheiro", valor: 5000 }])).toEqual({ troco: 2411, recebido: 5000 }));
  it("misto: cartão + dinheiro com troco", () => expect(conferirPagamentos(2589, [{ forma: "cartao_debito", valor: 2000 }, { forma: "dinheiro", valor: 1000 }]).troco).toBe(411));
  it("cartão não passa do total", () => expect(() => conferirPagamentos(2589, [{ forma: "pix", valor: 3000 }])).toThrow(/não podem passar/));
  it("falta receber", () => expect(() => conferirPagamentos(2589, [{ forma: "dinheiro", valor: 2000 }])).toThrow(/Falta receber 5,89/));
  it("sem pagamento e valor zero", () => {
    expect(() => conferirPagamentos(100, [])).toThrow(ErroVenda);
    expect(() => conferirPagamentos(100, [{ forma: "dinheiro", valor: 0 }])).toThrow(ErroVenda);
  });
  it("valor efetivo tira o troco do dinheiro", () => {
    const m = valorEfetivo([{ forma: "cartao_debito", valor: 2000 }, { forma: "dinheiro", valor: 1000 }], 411);
    expect(m.get("dinheiro")).toBe(589);
    expect(m.get("cartao_debito")).toBe(2000);
  });
});

describe("crediário", () => {
  it("parcelas mensais somam o total e ajustam fim de mês", () => {
    const p = parcelasCrediario(10000, 3, "2026-01-31");
    expect(p.map((x) => x.valor)).toEqual([3334, 3333, 3333]);
    expect(p.map((x) => x.vencimento)).toEqual(["2026-01-31", "2026-02-28", "2026-03-31"]);
  });
  it("intervalo em dias", () => expect(parcelasCrediario(1000, 2, "2026-12-20", 15).map((x) => x.vencimento)).toEqual(["2026-12-20", "2027-01-04"]));
  it("limite", () => {
    expect(conferirCrediario({ bloqueado: false, limite: 50000, emAberto: 30000 }, 20000)).toBeNull();
    expect(conferirCrediario({ bloqueado: false, limite: 50000, emAberto: 30000 }, 20001)).toContain("disponível 200,00");
    expect(conferirCrediario({ bloqueado: true, limite: 50000, emAberto: 0 }, 1)).toContain("bloqueado");
    expect(conferirCrediario({ bloqueado: false, limite: 0, emAberto: 0 }, 1)).toContain("sem limite");
  });
  it("parcelas inválidas", () => {
    expect(() => parcelasCrediario(100, 0, "2026-01-01")).toThrow(ErroVenda);
    expect(() => parcelasCrediario(100, 2, "01/01/2026")).toThrow(ErroVenda);
  });
});

describe("caixa do dia", () => {
  it("dinheiro esperado na gaveta", () => {
    const r = resumoCaixa(10000, [{ tipo: "suprimento", valor: 5000 }, { tipo: "sangria", valor: 20000 }], [
      { forma: "dinheiro", valor: 30000 },
      { forma: "pix", valor: 12000 },
    ]);
    expect(r.dinheiroEsperado).toBe(25000);
    expect(r.porForma.pix).toBe(12000);
  });
});
