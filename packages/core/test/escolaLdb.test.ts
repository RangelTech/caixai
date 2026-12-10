import { describe, expect, it } from "vitest";
import { conferenciasLdb, idadeEm, type EntradaLdb } from "../src/index.js";

const base: EntradaLdb = { anos: [], series: [], matriculas: [], disciplinas_sem_aula: [], professores_sem_formacao: [] };

describe("conferências da LDB (spec 91 §9.4): só avisam", () => {
  it("idade completa respeita mês e dia", () => {
    expect(idadeEm("2021-03-31", "2027-03-31")).toBe(6);
    expect(idadeEm("2021-04-01", "2027-03-31")).toBe(5);
  });
  it("calendário curto e carga baixa geram dois avisos; curso livre não", () => {
    const r = conferenciasLdb({ ...base, anos: [{ id: "a", nome: "2027", dias_letivos: 190, minutos_por_dia: 250, niveis: ["fundamental"] }, { id: "b", nome: "Inglês", dias_letivos: 40, minutos_por_dia: 60, niveis: ["livre"] }] });
    expect(r.map((x) => x.codigo)).toEqual(["dias_letivos", "carga_anual"]);
    expect(r[0]!.titulo).toContain("190");
    expect(r[1]!.titulo).toContain("791,7");
  });
  it("faculdade: só os 200 dias (sem mínimo de horas anual)", () => {
    expect(conferenciasLdb({ ...base, anos: [{ id: "a", nome: "2027.1", dias_letivos: 100, minutos_por_dia: 200, niveis: ["superior"] }] }).map((x) => x.codigo)).toEqual(["dias_letivos"]);
  });
  it("ensino médio abaixo de 1.000 h pela grade", () => {
    const r = conferenciasLdb({ ...base, series: [{ id: "s", nome: "1ª série", nivel: "medio", aulas_semana: 25, minutos_aula: 50, dias_letivos: 200 }, { id: "t", nome: "2ª série", nivel: "medio", aulas_semana: 30, minutos_aula: 50, dias_letivos: 200 }] });
    expect(r.map((x) => x.alvo.nome)).toEqual(["1ª série"]);
  });
  it("frequência: 75% no fundamental, 60% no infantil, só depois de 10 aulas", () => {
    const m = { turma: "T", serie_ordem: 3, serie_nome: "3º", nascimento: null, ano_inicio: "2027-02-01" };
    const r = conferenciasLdb({ ...base, matriculas: [
      { ...m, id: "1", aluno: "Ana", nivel: "fundamental", aulas: 100, faltas: 26 },
      { ...m, id: "2", aluno: "Bia", nivel: "fundamental", aulas: 100, faltas: 25 },
      { ...m, id: "3", aluno: "Caio", nivel: "infantil", aulas: 100, faltas: 39 },
      { ...m, id: "4", aluno: "Duda", nivel: "infantil", aulas: 100, faltas: 41 },
      { ...m, id: "5", aluno: "Edu", nivel: "fundamental", aulas: 5, faltas: 5 },
      { ...m, id: "6", aluno: "Fê", nivel: "livre", aulas: 100, faltas: 90 },
    ] });
    expect(r.map((x) => x.alvo.nome)).toEqual(["Ana", "Duda"]);
  });
  it("idade de corte do 1º ano e da pré-escola", () => {
    const m = { turma: "T", ano_inicio: "2027-02-01", aulas: 0, faltas: 0 };
    const r = conferenciasLdb({ ...base, matriculas: [
      { ...m, id: "1", aluno: "Novo", nivel: "fundamental", serie_ordem: 1, serie_nome: "1º ano", nascimento: "2021-05-10" },
      { ...m, id: "2", aluno: "Certo", nivel: "fundamental", serie_ordem: 1, serie_nome: "1º ano", nascimento: "2021-03-31" },
      { ...m, id: "3", aluno: "Pequeno", nivel: "infantil", serie_ordem: 4, serie_nome: "Pré I", nascimento: "2023-06-01" },
    ] });
    expect(r.map((x) => x.alvo.nome)).toEqual(["Novo", "Pequeno"]);
  });
  it("disciplina sem aula e professor sem formação viram avisos com o que fazer", () => {
    const r = conferenciasLdb({ ...base, disciplinas_sem_aula: [{ turma_id: "t", turma: "6º A", disciplina: "Artes" }], professores_sem_formacao: [{ id: "p", nome: "Beto" }] });
    expect(r.map((x) => x.codigo)).toEqual(["disciplina_sem_aula", "professor_sem_formacao"]);
    expect(r.every((x) => x.o_que_fazer.length > 10)).toBe(true);
  });
});
