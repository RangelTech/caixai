import { describe, expect, it } from "vitest";
import {
  CONFIG_AVALIACAO_PADRAO, cicloDePreRequisito, coeficienteRendimento, conceitoDaNota, conferirCalendario, conferirGradeDoAluno, contarDiasLetivos, custoHorario,
  diagnosticarHorario, disciplinasLiberadas, integralizacao, mediaDoPeriodo, notaDoConceito, situacaoNaDisciplina, validarConfigAvaliacao, verificarHorario,
  type AlocacaoHorario, type ConfigAvaliacao, type DisciplinaCurso, type InstanciaHorario,
} from "../src/index.js";

/** 2 turmas, 2 professores, 2 dias × 3 tempos. */
const inst: InstanciaHorario = {
  dias: 2,
  tempos: 3,
  turmas: [{ id: "6A", nome: "6º A", sem_janela: true }, { id: "6B", nome: "6º B" }],
  professores: [{ id: "ana", nome: "Ana", indisponivel: [5], max_dia: 3 }, { id: "beto", nome: "Beto" }],
  salas: [{ id: "lab", nome: "Laboratório", tipo: "laboratorio" }],
  aulas: [
    { id: "mat6A", turma: "6A", disciplina: "mat", nome: "Matemática", professor: "ana", quantidade: 3 },
    { id: "cie6A", turma: "6A", disciplina: "cie", nome: "Ciências", professor: "beto", quantidade: 1, tipo_sala: "laboratorio" },
    { id: "mat6B", turma: "6B", disciplina: "mat", nome: "Matemática", professor: "ana", quantidade: 2 },
  ],
};
const boa: AlocacaoHorario[] = [
  { aula: "mat6A", slot: 0, sala: null }, { aula: "mat6A", slot: 1, sala: null }, { aula: "cie6A", slot: 2, sala: "lab" }, { aula: "mat6A", slot: 3, sala: null },
  { aula: "mat6B", slot: 2, sala: null }, { aula: "mat6B", slot: 4, sala: null },
];

describe("horário: verificador independente das regras fortes (spec 91 §4.2)", () => {
  it("grade válida passa sem conflito", () => {
    expect(verificarHorario(inst, boa)).toEqual([]);
  });
  it("professor em duas turmas ao mesmo tempo", () => {
    const r = verificarHorario(inst, boa.map((x) => (x.aula === "mat6B" && x.slot === 2 ? { ...x, slot: 0 } : x)));
    expect(r.map((c) => c.regra)).toContain("professor_duas_aulas");
    expect(r.find((c) => c.regra === "professor_duas_aulas")!.mensagem).toBe("Ana está em duas turmas na segunda, 1ª aula (6º A e 6º B).");
  });
  it("indisponível, quantidade errada, sala errada, janela e travada", () => {
    const r = verificarHorario({ ...inst, travadas: [{ aula: "cie6A", slot: 2 }] }, [
      { aula: "mat6A", slot: 0, sala: null }, { aula: "mat6A", slot: 2, sala: null }, { aula: "cie6A", slot: 5, sala: null }, { aula: "mat6B", slot: 5, sala: null },
    ]).map((c) => c.regra);
    expect(r).toEqual(expect.arrayContaining(["professor_indisponivel", "quantidade", "sala_errada", "turma_com_janela", "travada_movida"]));
  });
  it("turma com duas aulas no mesmo horário e sala dupla", () => {
    const r = verificarHorario(inst, [...boa, { aula: "mat6A", slot: 2, sala: "lab" }]).map((c) => c.regra);
    expect(r).toEqual(expect.arrayContaining(["turma_duas_aulas", "sala_duas_turmas", "quantidade"]));
  });
  it("carga por dia e disciplina demais no dia", () => {
    const i2: InstanciaHorario = { ...inst, professores: [{ id: "ana", nome: "Ana", max_dia: 1 }, { id: "beto", nome: "Beto" }] };
    const r = verificarHorario(i2, boa).map((c) => c.regra);
    expect(r).toContain("professor_carga_dia");
    const r3 = verificarHorario({ ...inst, aulas: inst.aulas.map((a) => (a.id === "mat6A" ? { ...a, max_dia: 1 } : a)) }, boa).map((c) => c.regra);
    expect(r3).toContain("disciplina_dia");
  });
  it("regras fracas: janelas do professor e concentração", () => {
    const c = custoHorario(inst, boa);
    expect(c.janelas).toBe(0);
    expect(custoHorario(inst, boa.map((x) => (x.aula === "mat6B" && x.slot === 4 ? { ...x, slot: 5 } : x))).janelas).toBe(1);
  });
  it("diagnóstico aponta o que trava antes de rodar", () => {
    const d = diagnosticarHorario({ ...inst, professores: [{ id: "ana", nome: "Ana", max_semana: 4 }, { id: "beto", nome: "Beto" }], salas: [] });
    expect(d).toContain("Ana tem 5 aulas na grade e a carga máxima é 4.");
    expect(d).toContain('Não há sala do tipo "laboratorio" cadastrada.');
  });
});

describe("avaliação configurável pela escola (nota ou conceito)", () => {
  it("valida a configuração", () => {
    expect(validarConfigAvaliacao(CONFIG_AVALIACAO_PADRAO)).toEqual([]);
    expect(validarConfigAvaliacao({ ...CONFIG_AVALIACAO_PADRAO, periodos: 3, pesos_periodo: [1, 2] })).toHaveLength(1);
    expect(validarConfigAvaliacao({ ...CONFIG_AVALIACAO_PADRAO, tipo: "conceito", conceitos: [{ conceito: "A", minimo: 8 }, { conceito: "a", minimo: 5 }] })).toEqual(["Cada conceito precisa de um nome diferente.", "Um dos conceitos tem de começar em 0."]);
  });
  it("conceito ↔ nota", () => {
    expect(conceitoDaNota(9.5)).toBe("A");
    expect(conceitoDaNota(6.9)).toBe("C");
    expect(notaDoConceito("B")).toBe(8);
    expect(notaDoConceito("x")).toBeNull();
  });
  it("média do período ponderada; recuperação substitui se maior", () => {
    expect(mediaDoPeriodo([{ nota: 8, peso: 2 }, { nota: 5, peso: 1 }])).toBe(7);
    expect(mediaDoPeriodo([{ nota: 4, peso: 1 }, { nota: 7, peso: 1, recuperacao: true }])).toBe(7);
    expect(mediaDoPeriodo([{ nota: null, peso: 1 }])).toBeNull();
  });
  it("situação: aprovado, recuperação, reprovado por nota e por falta, cursando", () => {
    const c = CONFIG_AVALIACAO_PADRAO;
    expect(situacaoNaDisciplina(c, { medias: [7, 8, 6, 7], aulas_dadas: 80, faltas: 4 })).toMatchObject({ media: 7, situacao: "aprovado", frequencia: 95 });
    expect(situacaoNaDisciplina(c, { medias: [5, 5, 5, 5], aulas_dadas: 80, faltas: 0 }).situacao).toBe("recuperacao");
    expect(situacaoNaDisciplina(c, { medias: [5, 5, 5, 5], aulas_dadas: 80, faltas: 0, recuperacao_final: 6.5 })).toMatchObject({ situacao: "aprovado", media: 6.5 });
    expect(situacaoNaDisciplina(c, { medias: [9, 9, 9, 9], aulas_dadas: 80, faltas: 21 }).situacao).toBe("reprovado_falta");
    expect(situacaoNaDisciplina(c, { medias: [9, null, null, null], aulas_dadas: 20, faltas: 0 }).situacao).toBe("cursando");
    expect(situacaoNaDisciplina({ ...c, media_recuperacao: 3 }, { medias: [2, 2, 2, 2], aulas_dadas: 80, faltas: 0 }).situacao).toBe("reprovado_nota");
    const conc: ConfigAvaliacao = { ...c, tipo: "conceito" };
    expect(situacaoNaDisciplina(conc, { medias: [9, 9, 10, 9], aulas_dadas: 10, faltas: 0 }).conceito).toBe("A");
    expect(situacaoNaDisciplina({ ...c, parecer_descritivo: true }, { medias: [], aulas_dadas: 10, faltas: 5 }).situacao).toBe("parecer");
  });
  it("pesos por período (trimestre 1-2-3)", () => {
    const c: ConfigAvaliacao = { ...CONFIG_AVALIACAO_PADRAO, periodos: 3, pesos_periodo: [1, 2, 3] };
    expect(situacaoNaDisciplina(c, { medias: [4, 6, 8], aulas_dadas: 10, faltas: 0 }).media).toBe(6.7);
  });
});

describe("calendário (LDB art. 24)", () => {
  it("200 dias e 800 horas", () => {
    expect(conferirCalendario({ diasLetivos: 200, minutosPorDia: 250 })).toEqual({ horas: 833.3, ok: true, avisos: [] });
    expect(conferirCalendario({ diasLetivos: 190, minutosPorDia: 240 }).avisos).toHaveLength(2);
    expect(conferirCalendario({ diasLetivos: 40, minutosPorDia: 60, livre: true }).ok).toBe(true);
  });
  it("conta dias úteis sem feriados", () => {
    expect(contarDiasLetivos("2027-02-01", "2027-02-07")).toBe(5);
    expect(contarDiasLetivos("2027-02-01", "2027-02-07", { sabado: true, semAula: ["2027-02-03"] })).toBe(5);
  });
});

describe("faculdade: o aluno monta a grade", () => {
  const disc: DisciplinaCurso[] = [
    { id: "calc1", nome: "Cálculo I", creditos: 4, pre_requisitos: [], semestre: 1 },
    { id: "calc2", nome: "Cálculo II", creditos: 4, pre_requisitos: ["calc1"], semestre: 2 },
    { id: "prog", nome: "Programação", creditos: 4, pre_requisitos: [], semestre: 1 },
    { id: "etica", nome: "Ética", creditos: 2, pre_requisitos: [], semestre: 0, optativa: true },
  ];
  it("pré-requisito, choque, vaga, créditos e já aprovada", () => {
    const r = conferirGradeDoAluno({
      disciplinas: disc,
      aprovadas: ["prog"],
      creditos_max: 6,
      tempos: 4,
      escolhidas: [
        { id: "t1", disciplina: "calc2", slots: [0, 1], vagas: 40, ocupadas: 10 },
        { id: "t2", disciplina: "etica", slots: [1], vagas: 30, ocupadas: 30 },
        { id: "t3", disciplina: "prog", slots: [8], vagas: 30, ocupadas: 1 },
      ],
    }).map((p) => p.tipo);
    expect(r).toEqual(expect.arrayContaining(["pre_requisito", "choque", "sem_vaga", "ja_aprovada", "creditos_max"]));
    expect(conferirGradeDoAluno({ disciplinas: disc, aprovadas: ["calc1"], tempos: 4, escolhidas: [{ id: "t1", disciplina: "calc2", slots: [0, 1], vagas: 40, ocupadas: 0 }] })).toEqual([]);
  });
  it("liberadas, coeficiente, integralização e ciclo na matriz", () => {
    expect(disciplinasLiberadas(disc, ["calc1"]).map((d) => d.id)).toEqual(["prog", "calc2", "etica"]);
    expect(coeficienteRendimento([{ nota: 8, creditos: 4, situacao: "aprovado" }, { nota: 4, creditos: 2, situacao: "reprovado" }, { nota: null, creditos: 4, situacao: "trancado" }])).toBe(6.67);
    expect(integralizacao(disc, ["calc1", "prog"])).toEqual({ feitos: 8, total: 12, percentual: 66.7 });
    expect(cicloDePreRequisito(disc)).toBeNull();
    expect(cicloDePreRequisito([...disc, { id: "x", nome: "X", creditos: 1, pre_requisitos: ["y"], semestre: 1 }, { id: "y", nome: "Y", creditos: 1, pre_requisitos: ["x"], semestre: 1 }])).toEqual(["x", "y", "x"]);
  });
});
