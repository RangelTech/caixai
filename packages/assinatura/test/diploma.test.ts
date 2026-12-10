import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { assinarDocumentacaoAcademica, gerarCertificadoDeTeste, textoParaPdf, verificarXml, xmlDocumentacaoAcademica, type DadosDocumentacaoMec } from "../src/index.js";

/** lxml (Python) para validar no XSD oficial do MEC, quando a máquina tem. */
const temLxml = (() => {
  try {
    execFileSync(process.env.PYTHON ?? "python", ["-c", "import lxml"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

describe("diploma digital (spec 91 §9.7): documentação acadêmica v1.05 do MEC", () => {
  it("gera, assina (reitor, secretário e IES), confere cada assinatura e adulterar invalida", async () => {
    const pdf = Buffer.from(await textoParaPdf("RG", "Documento de identidade digitalizado para teste.", { emissor: "Faculdade", codigo: "x" })).toString("base64");
    const end = { logradouro: "Avenida T-63", numero: "1000", bairro: "Setor Bueno", codigo_municipio: "5208707", municipio: "Goiânia", uf: "GO", cep: "74230-100" };
    
    const d = {
      diplomado: { id: "2027001", nome: "Bia Martins", sexo: "F", nacionalidade: "Brasileira", naturalidade: { codigo_municipio: "5208707", municipio: "Goiânia", uf: "GO" }, cpf: "529.982.247-25", rg: { numero: "1234567", uf: "GO", orgao: "SSP" }, nascimento: "2002-04-10", genitores: [{ nome: "Carla Martins", sexo: "F" }] },
      curso: { nome: "Sistemas de Informação", codigo_emec: 123456, modalidade: "Presencial", titulo: "Bacharel", grau: "Bacharelado", endereco: end, autorizacao: { tipo: "Portaria", numero: "100", data: "2015-02-01" }, reconhecimento: { tipo: "Portaria", numero: "200", data: "2019-03-01" } },
      ies: { nome: "Faculdade Horizonte", codigo_mec: 9999, cnpj: "11.222.333/0001-81", endereco: end, credenciamento: { tipo: "Portaria", numero: "50", data: "2014-01-10" } },
      conclusao: { data_conclusao: "2027-12-10", data_colacao: "2027-12-20", data_expedicao: "2028-01-15" },
      historico: { codigo_curriculo: "SI-2023", disciplinas: [{ codigo: "CALC1", nome: "Cálculo I", periodo: "2024.1", carga_horas: 60, nota: 8.5, situacao: "aprovado", docente: { nome: "Rui Almeida", titulacao: "Doutorado" } }, { codigo: "PROG1", nome: "Programação", periodo: "2024.1", carga_horas: 80, nota: 9, situacao: "aprovado", docente: { nome: "Sol Prado", titulacao: "Mestrado" } }], carga_integralizada: 3000, carga_curso: 3000, ingresso: { data: "2024-02-05", forma: "Enem" }, emitido_em: new Date("2028-01-15T13:00:00Z"), enade: [{ condicao: "Concluinte", edicao: 2027 }] },
      documentos: [{ tipo: "DocumentoIdentidadeDoAluno", pdf_base64: pdf }],
    };
    const g = xmlDocumentacaoAcademica(d as DadosDocumentacaoMec);
    expect(g.idDiploma).toMatch(/^Dip\d{44}$/);
    expect(g.idRequisicao).toMatch(/^ReqDip\d{44}$/);
    const ass = assinarDocumentacaoAcademica(g.xml, g, [gerarCertificadoDeTeste("REITOR TESTE"), gerarCertificadoDeTeste("SECRETARIO TESTE")], gerarCertificadoDeTeste("FACULDADE HORIZONTE:11222333000181"), new Date("2028-01-15T13:00:00Z"));
    expect(verificarXml(ass).map((x) => x.valida)).toEqual([true, true, true]);
    expect(verificarXml(ass.replace("<Nota>8.50</Nota>", "<Nota>9.50</Nota>")).map((x) => x.valida)).toEqual([true, true, false]); // histórico mexido: a IES pega
    expect(verificarXml(ass.replace("Bia Martins", "Bia Martinz")).every((x) => !x.valida)).toBe(true); // diplomado mexido: todos pegam
    if (temLxml) {
      const dir = mkdtempSync(join(tmpdir(), "dip-"));
      writeFileSync(join(dir, "d.xml"), ass);
      const r = execFileSync(process.env.PYTHON ?? "python", [resolve(__dirname, "../xsd/validar.py"), join(dir, "d.xml")], { encoding: "utf8" });
      expect(r.trim()).toBe("VALIDO");
    }
  }, 60_000);
});
