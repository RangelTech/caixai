import { describe, expect, it } from "vitest";
import { diasAtraso, encargos, hojeEm, situacao } from "../src/receber.js";

describe("contas a receber", () => {
  it("dias de atraso", () => {
    expect(diasAtraso("2026-11-10", "2026-11-10")).toBe(0);
    expect(diasAtraso("2026-11-10", "2026-11-25")).toBe(15);
    expect(diasAtraso("2026-11-30", "2026-11-25")).toBe(0);
  });
  it("multa 2% + juros 1% ao mês pró-rata", () => {
    // R$ 100 com 15 dias de atraso: multa 2,00 + juros 0,50
    expect(encargos(10000, "2026-11-10", "2026-11-25")).toEqual({ atraso: 15, multa: 200, juros: 50 });
  });
  it("sem atraso, sem encargo; carência respeitada", () => {
    expect(encargos(10000, "2026-11-25", "2026-11-25")).toEqual({ atraso: 0, multa: 0, juros: 0 });
    expect(encargos(10000, "2026-11-20", "2026-11-25", { multaPb: 200, jurosMesPb: 100, carenciaDias: 5 })).toMatchObject({ multa: 0, juros: 0 });
  });
  it("situação", () => {
    expect(situacao({ status: "aberto", valor: 100, pago: 100, vencimento: "2026-01-01" }, "2026-11-25")).toBe("pago");
    expect(situacao({ status: "aberto", valor: 100, pago: 50, vencimento: "2026-01-01" }, "2026-11-25")).toBe("vencido");
    expect(situacao({ status: "aberto", valor: 100, pago: 0, vencimento: "2026-12-01" }, "2026-11-25")).toBe("aberto");
    expect(situacao({ status: "cancelado", valor: 100, pago: 0, vencimento: "2026-12-01" }, "2026-11-25")).toBe("cancelado");
  });
  it("hoje no fuso de Brasília (23h30 UTC-3 ainda é o mesmo dia)", () => {
    expect(hojeEm("America/Sao_Paulo", Date.UTC(2026, 10, 26, 2, 30))).toBe("2026-11-25");
  });
});
