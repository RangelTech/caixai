import { describe, expect, it } from "vitest";
import { GeradorUuidv7, ehUuid, msDoUuidv7 } from "../src/id.js";

const uuidv7 = (ms?: number) => new GeradorUuidv7().gerar(ms);
import { ErroRelogio, RelogioHibrido, comparar, desserializar, serializar } from "../src/relogio.js";

describe("uuidv7", () => {
  it("formato e versão 7", () => {
    const id = uuidv7();
    expect(ehUuid(id)).toBe(true);
    expect(id[14]).toBe("7");
  });
  it("guarda o tempo", () => expect(msDoUuidv7(uuidv7(1_764_000_000_000))).toBe(1_764_000_000_000));
  it("ordenado e único mesmo no mesmo ms", () => {
    const g = new GeradorUuidv7();
    const ids = Array.from({ length: 5000 }, () => g.gerar(1_764_000_000_123));
    expect(new Set(ids).size).toBe(ids.length);
    expect([...ids].sort()).toEqual(ids);
  });
  it("não volta no tempo quando o relógio volta", () => {
    const g = new GeradorUuidv7();
    const a = g.gerar(2_000_000_000_000);
    const b = g.gerar(1_000_000_000_000);
    expect(b > a).toBe(true);
  });
});

describe("RelogioHibrido", () => {
  it("monotônico com relógio parado", () => {
    const r = new RelogioHibrido("a", () => 1000);
    const x = r.tick();
    const y = r.tick();
    expect(comparar(x, y)).toBeLessThan(0);
  });
  it("monotônico com relógio voltando", () => {
    let t = 5000;
    const r = new RelogioHibrido("a", () => t);
    const x = r.tick();
    t = 1000;
    expect(comparar(x, r.tick())).toBeLessThan(0);
  });
  it("evento recebido fica antes do próximo local", () => {
    const a = new RelogioHibrido("a", () => 1000);
    const b = new RelogioHibrido("b", () => 900); // b atrasado
    const ea = a.tick();
    b.receber(ea);
    expect(comparar(ea, b.tick())).toBeLessThan(0);
  });
  it("recusa relógio remoto absurdo", () => {
    const r = new RelogioHibrido("a", () => 0);
    expect(() => r.receber({ ms: 10 * 60 * 1000, contador: 0, no: "x" })).toThrow(ErroRelogio);
  });
  it("serialização ordena igual à comparação", () => {
    const hs = [
      { ms: 2, contador: 0, no: "a" },
      { ms: 1, contador: 9, no: "b" },
      { ms: 1, contador: 9, no: "a" },
      { ms: 1, contador: 10, no: "a" },
    ];
    const porTexto = hs.map(serializar).sort().map(desserializar);
    expect(porTexto).toEqual([...hs].sort(comparar));
  });
  it("nó inválido", () => expect(() => new RelogioHibrido("a-b")).toThrow(ErroRelogio));
});
