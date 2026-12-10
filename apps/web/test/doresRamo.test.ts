import { describe, expect, it } from "vitest";
import { DORES_RAMO } from "../src/site/doresRamo";
import { RAMOS } from "../src/site/ramos";

describe("três dores por página de ramo (spec 89 §4.3)", () => {
  it("todo ramo tem exatamente três dores completas, sem jargão no título", () => {
    for (const r of RAMOS) {
      const d = DORES_RAMO[r.id];
      expect(d, r.id).toBeDefined();
      expect(d).toHaveLength(3);
      for (const x of d!) {
        expect(x.dor.length && x.como.length && x.fim.length, `${r.id}: ${x.dor}`).toBeTruthy();
        expect(/\b(PDV|ERP|NFC-e|TEF|conciliação)\b/.test(x.dor), `${r.id}: jargão no título "${x.dor}"`).toBe(false);
      }
    }
  });
});
