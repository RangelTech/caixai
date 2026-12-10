import { execFileSync } from "node:child_process";
import { createSign } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { gerarCertificadoDeTeste, textoParaPdf, verificarXml } from "@caixai/assinatura";
import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

const temLxml = (() => {
  try {
    execFileSync(process.env.PYTHON ?? "python", ["-c", "import lxml"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

/** Diploma digital (spec 91 §9.7): dados do MEC, A3 dos dirigentes pelo app (preparar → assinar → concluir), e-CNPJ da IES. */
describe("diploma digital", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk = "";
  const ids: Record<string, string> = {};
  const ies = gerarCertificadoDeTeste("FACULDADE HORIZONTE:11222333000181");
  const req = async (m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const t = await r.text();
    let json: any = null;
    try {
      json = t ? JSON.parse(t) : null;
    } catch {
      json = null;
    }
    return { status: r.status, json, texto: t };
  };
  const criar = async (c: string, b: unknown) => {
    const r = await req("POST", c, b);
    expect(r.status, `${c} ${r.texto}`).toBe(201);
    return r.json.id as string;
  };
  const end = { logradouro: "Avenida T-63", numero: "1000", bairro: "Setor Bueno", codigo_municipio: "5208707", municipio: "Goiânia", uf: "GO", cep: "74230-100" };

  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem" });
    app = criarApp(a, { permiteCadastro: true, diploma: { certificadoIes: ies } });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Faculdade Horizonte", nome: "Reitora Lia", email: "lia@fh.edu", senha: "senha-forte-1" }) })).json()).token;
    const ano = await criar("/v1/escola/anos", { nome: "2027.2", inicio: "2027-08-01", fim: "2027-12-10", periodos: [], sem_aula: [], minutos_por_dia: 200 });
    ids.curso = await criar("/v1/escola/cursos", { nome: "Sistemas de Informação", nivel: "superior", creditos_total: 8, creditos_max: 8 });
    const calc = await criar("/v1/escola/disciplinas", { curso_id: ids.curso, nome: "Cálculo I", creditos: 4, semestre: 1 });
    const prof = await criar("/v1/escola/professores", { nome: "Dr. Rui Almeida" });
    const t = await criar("/v1/escola/turmas", { ano_id: ano, curso_id: ids.curso, nome: "Cálculo I - N1", turno: "noite", capacidade: 40, oferta: true });
    await req("PUT", `/v1/escola/turmas/${t}/disciplinas`, [{ disciplina_id: calc, professor_id: prof, aulas_semana: 4 }]);
    const m = await req("POST", "/v1/escola/matriculas", { turma_id: t, aluno: { nome: "Bia Martins", documento: "529.982.247-25" }, dar_acesso: false });
    ids.aluno = m.json.aluno_id;
  }, 60_000);
  afterAll(async () => {
    await a.fechar();
  });

  it("sem os dados do MEC, diz exatamente o que falta e não gera nada", async () => {
    const pdf = Buffer.from(await textoParaPdf("RG", "Documento de identidade digitalizado para teste.", { emissor: "FH", codigo: "x" })).toString("base64");
    ids.pdf = pdf;
    const corpo = { aluno_id: ids.aluno, curso_id: ids.curso, rg: { numero: "1234567", uf: "GO", orgao: "SSP" }, naturalidade: { codigo_municipio: "5208707", municipio: "Goiânia", uf: "GO" }, conclusao: { data_conclusao: "2027-12-10", data_colacao: "2027-12-20", data_expedicao: "2028-01-15" }, ingresso: { data: "2024-02-05", forma: "Enem" }, enade: [{ condicao: "Concluinte", edicao: 2027 }], documentos: [{ tipo: "DocumentoIdentidadeDoAluno", pdf_base64: pdf }] };
    ids.corpo = JSON.stringify(corpo);
    const r = await req("POST", "/v1/escola/diplomas", corpo);
    expect(r.status).toBe(422);
    expect(r.json.mensagem).toContain("Dados da faculdade no MEC");
    expect(r.json.mensagem).toContain("Data de nascimento do aluno");
  });

  it("com os dados, gera; dois dirigentes assinam pelo app (A3 simulado); a IES fecha; o XML passa no XSD oficial", async () => {
    expect((await req("PUT", "/v1/escola/diploma/ies", { nome: "Faculdade Horizonte", codigo_mec: 9999, cnpj: "11222333000181", endereco: end, credenciamento: { tipo: "Portaria", numero: "50", data: "2014-01-10" } })).status).toBe(200);
    expect((await req("PUT", `/v1/escola/diploma/curso/${ids.curso}`, { codigo_emec: 123456, modalidade: "Presencial", titulo: "Bacharel", grau: "Bacharelado", endereco: end, autorizacao: { tipo: "Portaria", numero: "100", data: "2015-02-01" }, reconhecimento: { tipo: "Portaria", numero: "200", data: "2019-03-01" }, codigo_curriculo: "SI-2023", carga_horaria: 3000 })).status).toBe(200);
    expect((await req("PUT", `/v1/escola/educacenso/aluno/${ids.aluno}`, { nascimento: "2002-04-10", sexo: "2", mae: "Carla Martins" })).status).toBe(200);
    const g = await req("POST", "/v1/escola/diplomas", JSON.parse(ids.corpo!));
    expect(g.status, g.texto).toBe(201);
    const id = g.json.id;
    expect((await req("POST", `/v1/escola/diplomas/${id}/fechar`)).json.erro).toBe("sem_dirigentes");
    for (const nome of ["REITORA LIA:11111111111", "SECRETARIO RUI:22222222222"]) {
      const c = gerarCertificadoDeTeste(nome); // no app instalado é o A3 do Windows; aqui a chave de teste faz o papel do token
      const p = await req("POST", `/v1/escola/diplomas/${id}/preparar`, { cert_pem: c.certPem });
      expect(p.status, p.texto).toBe(200);
      const valor = createSign("RSA-SHA256").update(Buffer.from(p.json.assinar_base64, "base64")).sign(c.chavePem, "base64");
      const cc = await req("POST", `/v1/escola/diplomas/${id}/concluir`, { assinatura_base64: valor });
      expect(cc.status, cc.texto).toBe(200);
    }
    // assinatura de outro certificado é recusada
    const intruso = gerarCertificadoDeTeste("INTRUSO");
    const p2 = await req("POST", `/v1/escola/diplomas/${id}/preparar`, { cert_pem: gerarCertificadoDeTeste("CERTO").certPem });
    expect((await req("POST", `/v1/escola/diplomas/${id}/concluir`, { assinatura_base64: createSign("RSA-SHA256").update(Buffer.from(p2.json.assinar_base64, "base64")).sign(intruso.chavePem, "base64") })).json.erro).toBe("assinatura_invalida");
    const f = await req("POST", `/v1/escola/diplomas/${id}/fechar`);
    expect(f.status, f.texto).toBe(200);
    expect(f.json.assinaturas).toBe(4);
    const lista = (await req("GET", "/v1/escola/diplomas")).json;
    expect(lista[0]).toMatchObject({ aluno: "Bia Martins", estado: "assinado" });
    expect(lista[0].assinantes).toEqual(["REITORA LIA:11111111111", "SECRETARIO RUI:22222222222", "FACULDADE HORIZONTE:11222333000181 (IES)"]);
    const xml = (await req("GET", `/v1/escola/diplomas/${id}/xml`)).texto;
    expect(verificarXml(xml).every((x) => x.valida)).toBe(true);
    expect(xml).toContain("<NomeDisciplina>Cálculo I</NomeDisciplina>");
    if (temLxml) {
      const dir = mkdtempSync(join(tmpdir(), "dip-"));
      writeFileSync(join(dir, "d.xml"), xml);
      expect(execFileSync(process.env.PYTHON ?? "python", [resolve(__dirname, "../../../packages/assinatura/xsd/validar.py"), join(dir, "d.xml")], { encoding: "utf8" }).trim()).toBe("VALIDO");
    }
    expect((await req("PATCH", `/v1/escola/diplomas/${id}`, { estado: "registrado", codigo_validacao: "1234.5678.ABCD" })).status).toBe(200);
  }, 60_000);
});
