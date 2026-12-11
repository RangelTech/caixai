import { describe, expect, it } from "vitest";
import { cpfValido, gerarArquivoCenso, gerarIdentificacao, latin1, LEIAUTE_CENSO, lerRetornoCenso, montarCenso, textoCenso, type EntradaCenso, type Valores } from "../src/index.js";

/** Escola privada em atividade, com o questionário de infraestrutura respondido (registro 10). */
const r10 = (): Valores => {
  const v: Valores = {};
  for (const f of LEIAUTE_CENSO.registros.find((r) => r.tipo === "10")!.campos) if (f.obg === "s" && f.dominio && "0" in f.dominio) v[f.n] = "0";
  Object.assign(v, { 3: "1", 9: "1", 10: "0", 17: "1", 18: "1", 24: "1", 28: "1", 32: "1", 37: "1", 41: "1", 81: "1", 91: "6", 93: "6", 94: "2", 95: "1", 96: "1", 111: "1", 115: "0", 117: "1", 118: "2", 121: "2", 139: "1", 147: "1", 160: "0", 164: "0", 174: "1", 180: "1", 181: "0" });
  return v;
};
const entrada = (): EntradaCenso => ({
  escola: {
    ref: { alvo: "escola", id: "esc", nome: "Colégio Horizonte" },
    r00: { 2: "52012345", 3: "1", 4: "2026-02-02", 5: "2026-12-11", 6: "Colégio Horizonte", 7: "74520070", 8: "5208707", 9: "05", 10: "Av. Rio Grande do Sul", 19: "1", 20: "7", 21: "4", 26: "1", 27: "0", 28: "0", 29: "0", 30: "0", 31: "0", 32: "1", 33: "0", 34: "0", 49: "1", 51: "0" },
    r10: r10(),
  },
  turmas: [{ ref: { alvo: "turma", id: "t1", nome: "3º A" }, codigo: "T1", r20: { 5: "3º A", 6: "1", 8: "07:00-12:00", 9: "07:00-12:00", 14: "6", 21: "0", 22: "0", 24: "16", 28: "1", 29: "0", 41: "1", 44: "1", 66: "0" } }],
  pessoas: [
    { ref: { alvo: "aluno", id: "a1", nome: "Ana" }, codigo: "A1", r30: { 6: "Ana Clara Souza", 7: "2019-03-10", 8: "1", 9: "Marta Souza", 11: "2", 12: "3", 14: "1", 15: "76", 16: "5208707", 17: "0", 29: "0", 51: "76" }, docencias: [], matriculas: [{ turma: "T1", v: { 21: "1", 22: "0" } }] },
    { ref: { alvo: "professor", id: "p1", nome: "Paula" }, codigo: "P1", r30: { 5: "52998224725", 6: "Paula Ribeiro", 7: "1990-05-01", 8: "0", 11: "2", 12: "1", 14: "1", 15: "76", 16: "5208707", 17: "0", 56: "7", 57: "1", 109: "1" }, gestor: { 5: "1", 6: "1" }, docencias: [{ turma: "T1", v: { 7: "1", 9: "3" } }], matriculas: [] },
  ],
});

describe("Educacenso — leiaute oficial 2026", () => {
  it("o descritor bate com a contagem oficial de campos de cada registro", () => {
    const n = Object.fromEntries(LEIAUTE_CENSO.registros.map((r) => [r.tipo, r.campos.length]));
    expect(n).toEqual({ "00": 53, "10": 187, "20": 66, "30": 110, "40": 7, "50": 38, "60": 33 });
    expect(LEIAUTE_CENSO.situacao).toBe("oficial");
    expect(LEIAUTE_CENSO.tabelas.etapas["16"]).toMatch(/3/);
  });

  it("escola completa não tem pendência; arquivo na ordem do Inep, campos certos, maiúsculo, sem acento, termina em 99|", () => {
    const { linhas, problemas } = montarCenso(entrada());
    expect(problemas).toEqual([]);
    const txt = gerarArquivoCenso(linhas);
    const ls = txt.trimEnd().split("\r\n");
    expect(ls.map((l) => l.slice(0, 2))).toEqual(["00", "10", "20", "30", "30", "40", "50", "60", "99"]);
    expect(ls.at(-1)).toBe("99|");
    const contagem: Record<string, number> = { "00": 53, "10": 187, "20": 66, "30": 110, "40": 7, "50": 38, "60": 33 };
    for (const l of ls.slice(0, -1)) expect(l.split("|").length).toBe(contagem[l.slice(0, 2)]);
    expect(txt).toContain("|COLEGIO HORIZONTE|");
    expect(txt).toContain("|ANA CLARA SOUZA|10/03/2019|1|MARTA SOUZA|");
    expect(txt).not.toMatch(/[a-zà-ú]/);
    // turma de etapa 16 ganha a etapa agregada 302 sozinha
    expect(ls[2]!.split("|")[22]).toBe("302");
  });

  it("limpa o que o Inep manda deixar nulo e aponta o que falta", () => {
    const e = entrada();
    e.pessoas[0]!.r30 = { ...e.pessoas[0]!.r30, 13: "123", 18: "1", 12: "9" }; // povo indígena sem cor 5; deficiência sem marcar 17
    e.pessoas[0]!.matriculas[0]!.v = { 22: "1" }; // usa transporte e não diz qual
    const { linhas, problemas } = montarCenso(e);
    const ana = linhas.find((l) => l.tipo === "30" && l.ref.id === "a1")!;
    expect(ana.campos[12]).toBe(""); // campo 13 limpo
    expect(ana.campos[17]).toBe(""); // campo 18 limpo
    const msgs = problemas.map((p) => `${p.registro}.${p.campo ?? "-"} ${p.mensagem}`);
    expect(msgs).toContain('30.12 valor "9" fora da lista');
    expect(msgs).toContain("60.23 falta");
    expect(msgs.some((m) => m.includes("tipo de veículo"))).toBe(true);
  });

  it("regras entre registros: turma sem aluno/professor, sem gestor, CPF inválido", () => {
    const e = entrada();
    e.pessoas[1]!.gestor = null;
    e.pessoas[1]!.r30["5"] = "12345678900";
    e.pessoas[0]!.matriculas = [];
    const m = montarCenso(e).problemas.map((p) => p.mensagem);
    expect(m).toContain("Turma sem aluno matriculado (o Inep exige pelo menos um)");
    expect(m).toContain("Informe o(a) diretor(a) ou gestor(a) da escola");
    expect(m).toContain("CPF inválido");
  });

  it("identificação, retorno e texto", () => {
    expect(textoCenso("João D'Ávila  Çã")).toBe("JOAO D AVILA CA");
    expect(cpfValido("529.982.247-25")).toBe(true);
    expect(cpfValido("111.111.111-11")).toBe(false);
    const id = gerarIdentificacao([{ codigo: "A1", nome: "Ana Clara", nascimento: "2019-03-10", filiacao1: "Márta", municipio_nascimento: "5208707" }]);
    expect(id).toBe("A1|||ANA CLARA|10/03/2019|MARTA||5208707|\r\n");
    expect(id.split("|").length).toBe(9);
    const r = lerRetornoCenso("A1|||ANA CLARA|10/03/2019|MARTA||5208707|123456789012\r\n30|52012345|P1|987654321098|x\r\n20|52012345|T1|1234567|3A\r\nlixo");
    expect(r).toEqual([{ tipo: "30", codigo: "A1", inep_id: "123456789012" }, { tipo: "30", codigo: "P1", inep_id: "987654321098" }, { tipo: "20", codigo: "T1", inep_id: "1234567" }]);
    expect([...latin1("A|Ç")]).toEqual([65, 124, 199]);
  });
});
