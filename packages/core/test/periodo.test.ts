import { describe, expect, it } from "vitest";
import { dentroDoPeriodo, filtroTitulos, periodoDoAtalho, vencimentoFolha, diaUtilAteOuAntes } from "../src/index.js";

describe("filtro de data dos títulos (spec 81 item 34)", () => {
  // 03/12/2026 é quinta-feira
  const hoje = "2026-12-03";
  it("atalhos", () => {
    expect(periodoDoAtalho("hoje", hoje)).toEqual({ de: hoje, ate: hoje });
    expect(periodoDoAtalho("amanha", hoje)).toEqual({ de: "2026-12-04", ate: "2026-12-04" });
    expect(periodoDoAtalho("semana", hoje)).toEqual({ de: hoje, ate: "2026-12-06" });
    expect(periodoDoAtalho("mes", hoje)).toEqual({ de: "2026-12-01", ate: "2026-12-31" });
    expect(periodoDoAtalho("proximo_mes", hoje)).toEqual({ de: "2027-01-01", ate: "2027-01-31" });
    expect(periodoDoAtalho("vencidos", hoje)).toEqual({ de: null, ate: "2026-12-02" });
    expect(periodoDoAtalho("semana", "2026-12-06")).toEqual({ de: "2026-12-06", ate: "2026-12-06" });
  });
  it("query: atalho manda; vencidos força vencimento; datas inválidas caem", () => {
    expect(filtroTitulos({ atalho: "vencidos", campo: "pagamento" }, hoje)).toEqual({ de: null, ate: "2026-12-02", campo: "vencimento", soVencidos: true });
    expect(filtroTitulos({ de: "2026-12-01", ate: "x", campo: "emissao" }, hoje)).toEqual({ de: "2026-12-01", ate: null, campo: "emissao", soVencidos: false });
    expect(filtroTitulos({}, hoje)).toEqual({ de: null, ate: null, campo: "vencimento", soVencidos: false });
  });
  it("dentro do período pela data escolhida", () => {
    const f = filtroTitulos({ de: "2026-12-01", ate: "2026-12-05", campo: "pagamento" }, hoje);
    expect(dentroDoPeriodo(f, { vencimento: "2026-11-01", pagamento: "2026-12-02", emissao: "2026-10-01" })).toBe(true);
    expect(dentroDoPeriodo(f, { vencimento: "2026-12-02", pagamento: null, emissao: "2026-12-02" })).toBe(false);
    expect(dentroDoPeriodo(filtroTitulos({}, hoje), { vencimento: "2020-01-01", pagamento: null, emissao: "2020-01-01" })).toBe(true);
  });
});

describe("vencimento da folha (spec 81 item 32)", () => {
  it("dia 5 do mês seguinte, recuando para dia útil", () => {
    // 05/12/2026 é sábado -> sexta 04/12
    expect(vencimentoFolha("2026-11", null)).toBe("2026-12-04");
    // 05/01/2027 é terça
    expect(vencimentoFolha("2026-12", 5)).toBe("2027-01-05");
    // dia 31 em fevereiro vira o último dia (28/02/2027, domingo) -> sexta 26/02
    expect(vencimentoFolha("2027-01", 31)).toBe("2027-02-26");
    // 01/01 é feriado e 31/12/2026 é quinta
    expect(diaUtilAteOuAntes("2027-01-01")).toBe("2026-12-31");
  });
});
