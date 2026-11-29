import { describe, expect, it } from "vitest";
import { conferirJornada, dentroDaJornada, horaBrDe, horariosLivres, inicioDoDiaBr, transicaoAgendaValida, type Jornada } from "../src/agenda.js";

const J: Jornada = { "1": [["08:00", "12:00"], ["14:00", "16:00"]] }; // segunda
const SEG = "2026-11-30"; // segunda-feira
const h = (t: string) => inicioDoDiaBr(SEG) + (Number(t.slice(0, 2)) * 60 + Number(t.slice(3))) * 60_000;

describe("agenda: horários livres", () => {
  it("grade de 30 min, serviço de 60 min, respeitando almoço e ocupados", () => {
    const livres = horariosLivres({ jornada: J, dia: SEG, duracaoMin: 60, intervaloMin: 30, ocupados: [{ inicio: h("09:00"), fim: h("10:00") }], agora: 0, antecedenciaMin: 0 }).map(horaBrDe);
    expect(livres).toEqual(["08:00", "10:00", "10:30", "11:00", "14:00", "14:30", "15:00"]);
  });
  it("antecedência mínima corta o que já passou ou está perto", () => {
    const livres = horariosLivres({ jornada: J, dia: SEG, duracaoMin: 30, intervaloMin: 30, ocupados: [], agora: h("10:10"), antecedenciaMin: 60 }).map(horaBrDe);
    expect(livres[0]).toBe("11:30");
  });
  it("dia sem jornada não tem horário", () => {
    expect(horariosLivres({ jornada: J, dia: "2026-11-29", duracaoMin: 30, intervaloMin: 15, ocupados: [], agora: 0, antecedenciaMin: 0 })).toEqual([]);
  });
  it("dentro da jornada e conferência da jornada", () => {
    expect(dentroDaJornada(J, h("11:30"), h("12:00"))).toBe(true);
    expect(dentroDaJornada(J, h("11:30"), h("12:30"))).toBe(false);
    expect(conferirJornada({ "1": [["08:00", "12:00"], ["11:00", "13:00"]] })).toMatch(/cruzam/);
    expect(conferirJornada({ "1": [["18:00", "08:00"]] })).toMatch(/inválido/);
    expect(conferirJornada(J)).toBeNull();
  });
  it("status: cancelado e concluído não voltam", () => {
    expect(transicaoAgendaValida("marcado", "confirmado")).toBe(true);
    expect(transicaoAgendaValida("cancelado", "marcado")).toBe(false);
    expect(transicaoAgendaValida("em_atendimento", "concluido")).toBe(true);
  });
});
