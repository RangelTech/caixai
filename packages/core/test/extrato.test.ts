import { describe, expect, it } from "vitest";
import { diaDoCredito, montarExtrato } from "../src/index.js";

describe("fluxo de caixa como extrato (spec 81 itens 35, 36 e 80)", () => {
  it("saldo dia a dia a partir do saldo inicial, realizado e previsto separados, dia negativo destacado", () => {
    const e = montarExtrato(100000, [
      { data: "2026-12-03", valor: 50000, descricao: "Vendas no Pix", previsto: false },
      { data: "2026-12-03", valor: -20000, descricao: "Aluguel", previsto: false },
      { data: "2026-12-18", valor: -200000, descricao: "Fornecedor", previsto: true },
      { data: "2026-12-10", valor: 30000, descricao: "Parcela João", previsto: true },
      { data: "2026-12-10", valor: 0, descricao: "zero some", previsto: true },
    ]);
    expect(e.dias.map((d) => [d.dia, d.saldo])).toEqual([
      ["2026-12-03", 130000],
      ["2026-12-10", 160000],
      ["2026-12-18", -40000],
    ]);
    expect(e.totais).toEqual({ entra: 50000, sai: 20000, entra_previsto: 30000, sai_previsto: 200000, saldo_final: -40000 });
    expect(e.negativos).toEqual([{ dia: "2026-12-18", falta: 40000 }]);
    expect(e.dias[0]!.lancamentos.map((l) => l.descricao)).toEqual(["Vendas no Pix", "Aluguel"]);
    expect(e.dias[1]!.lancamentos).toHaveLength(1);
  });

  it("cartão cai depois: crédito D+30, débito D+1, dinheiro e Pix no dia", () => {
    const p = { credito: 30, debito: 1 };
    expect(diaDoCredito("2026-12-03", "cartao_credito", p)).toBe("2027-01-02");
    expect(diaDoCredito("2026-12-03", "cartao_debito", p)).toBe("2026-12-04");
    expect(diaDoCredito("2026-12-03", "pix", p)).toBe("2026-12-03");
    expect(diaDoCredito("2026-12-03", "vale_refeicao", { credito: 2, debito: 1 })).toBe("2026-12-05");
  });
});
