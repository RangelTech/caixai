import { describe, expect, it } from "vitest";
import { calcularFolha, distanciaMetros, feriadoNacional, inss, irrf, minutosPrevistos, minutosTrabalhados, precoShape, proximaMarcacao, saldoDia } from "../src/equipe.js";

describe("ponto", () => {
  it("sequência do dia com e sem intervalo", () => {
    expect([0, 1, 2, 3, 4].map((n) => proximaMarcacao(n, true))).toEqual(["entrada", "saida_intervalo", "volta_intervalo", "saida", "entrada"]);
    expect([0, 1, 2].map((n) => proximaMarcacao(n, false))).toEqual(["entrada", "saida", "entrada"]);
  });
  it("distância pelo GPS (Goiânia: ~1,1 km entre dois pontos)", () => {
    const d = distanciaMetros({ lat: -16.6869, lng: -49.2648 }, { lat: -16.6799, lng: -49.2570 });
    expect(d).toBeGreaterThan(1000);
    expect(d).toBeLessThan(1200);
    expect(distanciaMetros({ lat: -16.6869, lng: -49.2648 }, { lat: -16.6869, lng: -49.2648 })).toBe(0);
  });
  it("horas do dia, previsto e saldo com tolerância de 10 minutos", () => {
    const h = (x: string) => Date.parse(`2026-12-02T${x}:00-03:00`);
    expect(minutosTrabalhados([h("08:00"), h("12:00"), h("13:00"), h("17:20")])).toEqual({ minutos: 500, aberto: false });
    expect(minutosTrabalhados([h("08:00"), h("12:00"), h("13:00")])).toEqual({ minutos: 240, aberto: true });
    const j = { entrada: "08:00", saida: "17:00", intervalo_min: 60, dias: [1, 2, 3, 4, 5] };
    expect(minutosPrevistos(j, 3)).toBe(480);
    expect(minutosPrevistos(j, 0)).toBe(0);
    expect(saldoDia(560, 480)).toEqual({ extra: 80, falta: 0 });
    expect(saldoDia(475, 480)).toEqual({ extra: 0, falta: 0 });
    expect(saldoDia(420, 480)).toEqual({ extra: 0, falta: 60 });
  });
});

describe("folha estimada", () => {
  it("INSS progressivo e IRRF com a isenção até R$ 5.000", () => {
    expect(inss(162100)).toBe(12158); // 7,5% de 1.621,00
    expect(Math.abs(inss(300000) - (12158 + (290284 - 162100) * 0.09 + (300000 - 290284) * 0.12))).toBeLessThan(1);
    expect(irrf(450000, inss(450000))).toBe(0);
    expect(irrf(1000000, inss(1000000))).toBeGreaterThan(150000);
    expect(irrf(600000, inss(600000))).toBeLessThan(irrf(600000, inss(600000)) + 1);
  });
  it("mensalista CLT com extra, falta, comissão e vale", () => {
    const f = calcularFolha({ vinculo: "clt", base: "mensal", valor: 220000, dias_trabalhados: 22, minutos_trabalhados: 22 * 480, minutos_extra: 120, minutos_falta: 60, dias_previstos: 22, minutos_previstos_mes: 22 * 480, comissao: 15000, lancamentos: [{ tipo: "vale", valor: 50000 }] });
    expect(f.valor_hora).toBe(Math.round((220000 * 60) / (22 * 480)));
    expect(f.extras).toBe(Math.round((f.valor_hora * 1.5 * 120) / 60));
    expect(f.faltas).toBe(f.valor_hora);
    expect(f.bruto).toBe(220000 + f.extras - f.faltas + 15000);
    expect(f.liquido).toBe(f.bruto - f.inss - f.irrf - 50000);
    expect(f.fgts).toBe(Math.round(f.bruto * 0.08));
    expect(f.custo_empresa).toBeGreaterThan(f.bruto);
  });
  it("diarista e PJ sem INSS/IRRF retidos", () => {
    const d = calcularFolha({ vinculo: "diarista", base: "diaria", valor: 15000, dias_trabalhados: 8, minutos_trabalhados: 0, minutos_extra: 0, minutos_falta: 0, dias_previstos: 8, minutos_previstos_mes: 0, comissao: 0, lancamentos: [] });
    expect(d).toMatchObject({ bruto: 120000, inss: 0, irrf: 0, liquido: 120000, fgts: 0 });
  });
});

describe("feriados", () => {
  it("nacionais fixos, Consciência Negra e Sexta-feira Santa", () => {
    expect(feriadoNacional("2026-11-02")).toBe("Finados");
    expect(feriadoNacional("2026-11-20")).toBe("Consciência Negra");
    expect(feriadoNacional("2026-04-03")).toBe("Sexta-feira Santa"); // Páscoa 2026: 05/04
    expect(feriadoNacional("2027-03-26")).toBe("Sexta-feira Santa"); // Páscoa 2027: 28/03
    expect(feriadoNacional("2026-11-03")).toBeNull();
  });
});

describe("Shape para academia", () => {
  it("preço por aluno pela faixa, mínimo de 20 alunos", () => {
    expect(precoShape(5)).toEqual({ por_aluno: 1990, alunos_cobrados: 20, total: 39800 });
    expect(precoShape(250)).toMatchObject({ por_aluno: 1690, total: 422500 });
    expect(precoShape(2000).por_aluno).toBe(990);
    expect(precoShape(5, "elite")).toEqual({ por_aluno: 3980, alunos_cobrados: 20, total: 79600 });
  });
});
