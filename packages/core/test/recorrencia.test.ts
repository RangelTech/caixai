import { describe, expect, it } from "vitest";
import { primeiroVencimento, proximoVencimento, situacaoRecorrente, vencimentosAGerar } from "../src/recorrencia.js";

describe("cobrança recorrente (spec 73 §9.6)", () => {
  it("primeiro vencimento: no mês se o dia não passou, senão no seguinte", () => {
    expect(primeiroVencimento("2026-12-01", 10)).toBe("2026-12-10");
    expect(primeiroVencimento("2026-12-15", 10)).toBe("2027-01-10");
    expect(primeiroVencimento("2026-12-10", 10)).toBe("2026-12-10");
  });
  it("próximo por periodicidade, virando o ano", () => {
    expect(proximoVencimento("2026-12-10", "mensal", 10)).toBe("2027-01-10");
    expect(proximoVencimento("2026-11-05", "trimestral", 5)).toBe("2027-02-05");
    expect(proximoVencimento("2026-03-28", "anual", 28)).toBe("2027-03-28");
  });
  it("gera só até a antecedência e respeita o fim do contrato", () => {
    expect(vencimentosAGerar({ proximo: "2026-12-10", ate: "2026-12-11", periodicidade: "mensal", dia: 10 })).toEqual({ vencimentos: ["2026-12-10"], proximo: "2027-01-10" });
    // sistema ficou parado 3 meses: gera os atrasados de uma vez
    expect(vencimentosAGerar({ proximo: "2026-09-10", ate: "2026-12-11", periodicidade: "mensal", dia: 10 }).vencimentos).toEqual(["2026-09-10", "2026-10-10", "2026-11-10", "2026-12-10"]);
    expect(vencimentosAGerar({ proximo: "2026-12-10", ate: "2027-06-01", fim: "2027-01-31", periodicidade: "mensal", dia: 10 }).vencimentos).toEqual(["2026-12-10", "2027-01-10"]);
  });
  it("situação para a catraca: em dia, atrasado na tolerância, bloqueado depois", () => {
    expect(situacaoRecorrente(null, "2026-12-01")).toEqual({ situacao: "em_dia", dias_atraso: 0 });
    expect(situacaoRecorrente("2026-11-28", "2026-12-01")).toEqual({ situacao: "atrasado", dias_atraso: 3 });
    expect(situacaoRecorrente("2026-11-20", "2026-12-01").situacao).toBe("bloqueado");
  });
});
