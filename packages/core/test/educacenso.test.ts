import { describe, expect, it } from "vitest";
import { conferirCenso, gerarArquivoCenso, LEIAUTE_REFERENCIA, lerRetornoCenso, type LinhaCenso } from "../src/index.js";

const escola: LinhaCenso = { tipo: "00", ref: { alvo: "escola", id: "e", nome: "Escola" }, valores: { inep_escola: "52012345", inicio: "2027-02-03", fim: "2027-12-15" } };
const aluno = (v: Record<string, string | null>): LinhaCenso => ({ tipo: "30", ref: { alvo: "aluno", id: "a1", nome: "Ana" }, valores: { inep_escola: "52012345", codigo: "A1", nome: "Ana Clara Souza", nascimento: "2019-03-10", sexo: "2", cor_raca: "3", nacionalidade: "1", municipio_nascimento: "5208707", deficiencia: "0", ...v } });

describe("Educacenso (spec 91 §9.6): leiaute como dado, conferência antes de gerar", () => {
  it("lista o que falta e o que está fora do domínio", () => {
    const p = conferirCenso(LEIAUTE_REFERENCIA, [escola, aluno({ cor_raca: "9", municipio_nascimento: null, cpf: "123" })]);
    expect(p.map((x) => `${x.nome}:${x.campo}:${x.mensagem}`)).toEqual(["Ana:CPF:CPF com 11 números", "Ana:Cor/raça:valor \"9\" fora da lista", "Ana:Município de nascimento (código IBGE):falta"]);
    expect(conferirCenso(LEIAUTE_REFERENCIA, [escola, aluno({})])).toEqual([]);
  });
  it("gera uma linha por registro, na ordem do leiaute, data dd/mm/aaaa e sem o delimitador dentro dos valores", () => {
    const txt = gerarArquivoCenso(LEIAUTE_REFERENCIA, [aluno({ nome: "Ana | Clara" }), escola]);
    const [l0, l1] = txt.split("\r\n");
    expect(l0).toBe("00|52012345|03/02/2027|15/12/2027");
    expect(l1!.startsWith("30|52012345|A1||")).toBe(true);
    expect(l1).toContain("|Ana   Clara|10/03/2019|");
  });
  it("lê os IDs que o Inep devolve para turmas e pessoas", () => {
    const r = lerRetornoCenso("00|52012345|03/02/2027|15/12/2027\r\n20|52012345|T1|1234567|3º A|1|07:00|12:00|16\r\n30|52012345|A1|123456789012|||\r\n30|52012345|A2||x");
    expect(r).toEqual([{ tipo: "20", codigo: "T1", inep_id: "1234567" }, { tipo: "30", codigo: "A1", inep_id: "123456789012" }]);
  });
});
