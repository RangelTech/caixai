import { describe, expect, it } from "vitest";
import { orcamentoValido, proximoStatus, somarDiasIso, transicaoValida } from "../src/pedido.js";

describe("fluxo do pedido", () => {
  it("transições válidas e inválidas", () => {
    expect(transicaoValida("aberto", "em_separacao")).toBe(true);
    expect(transicaoValida("pronto", "faturado")).toBe(true);
    expect(transicaoValida("faturado", "aberto")).toBe(false);
    expect(transicaoValida("cancelado", "aberto")).toBe(false);
    expect(transicaoValida("entregue", "cancelado")).toBe(false);
    expect(transicaoValida("inventado", "aberto")).toBe(false);
  });
  it("próximo passo", () => {
    expect(proximoStatus("aberto", false)).toBe("em_separacao");
    expect(proximoStatus("pronto", true)).toBe("faturado");
    expect(proximoStatus("entregue", true)).toBeNull();
  });
  it("validade do orçamento", () => {
    expect(somarDiasIso("2026-11-28", 7)).toBe("2026-12-05");
    expect(orcamentoValido("2026-12-05", "2026-12-05")).toBe(true);
    expect(orcamentoValido("2026-12-05", "2026-12-06")).toBe(false);
  });
});
