import { describe, expect, it } from "vitest";
import { acimaDoPmc, alocarLotes, conferirReceita344, diasParaVencer } from "../src/farmacia.js";

const lotes = [
  { lote_id: "l1", lote: "A100", validade: "2027-06-30", saldo: 5_000 },
  { lote_id: "l2", lote: "A090", validade: "2026-12-31", saldo: 3_000 },
  { lote_id: "l3", lote: "A050", validade: "2026-11-30", saldo: 4_000 },
];

describe("farmácia (spec 73 §8.5)", () => {
  it("FEFO: sai primeiro o lote válido que vence primeiro, pulando o vencido", () => {
    expect(alocarLotes(lotes, 4_000, "2026-12-01")).toEqual({ saidas: [{ lote_id: "l2", quantidade: 3_000 }, { lote_id: "l1", quantidade: 1_000 }], resto: 0, vencido: null });
  });
  it("só sobrou lote vencido: aponta o vencido para bloquear", () => {
    const r = alocarLotes(lotes, 9_000, "2026-12-01");
    expect(r.resto).toBe(1_000);
    expect(r.vencido?.lote).toBe("A050");
  });
  it("sem lote nenhum: o resto sai sem lote (não bloqueia)", () => {
    expect(alocarLotes([], 2_000, "2026-12-01")).toEqual({ saidas: [], resto: 2_000, vencido: null });
  });
  it("PMC e dias para vencer", () => {
    expect(acimaDoPmc(2590, 2480)).toBe(true);
    expect(acimaDoPmc(2480, 2480)).toBe(false);
    expect(acimaDoPmc(9999, null)).toBe(false);
    expect(diasParaVencer("2026-12-31", "2026-12-01")).toBe(30);
    expect(diasParaVencer("2026-11-30", "2026-12-01")).toBe(-1);
  });
  it("receita: campos e validade (antibiótico 10 dias)", () => {
    const r = { prescritor: "Dra. Ana Lima", conselho: "CRM", numero_conselho: "12345", uf_conselho: "GO", data_receita: "2026-11-25", paciente: "João Silva" };
    expect(conferirReceita344(r, "ANTIMICROBIANO", "2026-12-01")).toBeNull();
    expect(conferirReceita344({ ...r, data_receita: "2026-11-15" }, "ANTIMICROBIANO", "2026-12-01")).toMatch(/vencida/);
    expect(conferirReceita344({ ...r, data_receita: "2026-11-15" }, "C1", "2026-12-01")).toBeNull();
    expect(conferirReceita344({ ...r, conselho: "XYZ" }, "C1", "2026-12-01")).toMatch(/Conselho/);
  });
});
