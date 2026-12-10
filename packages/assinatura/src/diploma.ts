import { createHash } from "node:crypto";
import { assinarXades, type CertXml } from "./xades.js";

/**
 * Diploma digital (spec 91 §9.7 e spec 92 §5): XML da Documentação Acadêmica para Emissão e Registro, leiaute MEC v1.05
 * (targetNamespace https://portal.mec.gov.br/diplomadigital/arquivos-em-xsd, raiz DocumentacaoAcademicaRegistro,
 * RegistroReq com DadosDiploma, DadosPrivadosDiplomado, DocumentacaoComprobatoria). A faculdade sem autonomia é a
 * EMISSORA: gera e assina este arquivo; a REGISTRADORA (universidade/RNP) registra e emite o XML do diploma.
 * Validado contra os XSD oficiais baixados do gov.br (com os namespaces xs/ds corrigidos para http, ver xsd/LEIAME).
 */

export const NS_MEC = "https://portal.mec.gov.br/diplomadigital/arquivos-em-xsd";

export interface EnderecoMec { logradouro: string; numero?: string | null; bairro: string; codigo_municipio: string; municipio: string; uf: string; cep: string }
export interface AtoMec { tipo: "Parecer" | "Resolução" | "Decreto" | "Portaria" | "Deliberação" | "Lei Federal" | "Lei Estadual" | "Lei Municipal" | "Ato Próprio"; numero: string; data: string }
export interface DisciplinaHistorico { codigo: string; nome: string; periodo: string; carga_horas: number; nota: number | null; situacao: "aprovado" | "reprovado" | "pendente"; docente: { nome: string; titulacao: "Tecnólogo" | "Graduação" | "Especialização" | "Mestrado" | "Doutorado" } }
export interface DadosDocumentacaoMec {
  diplomado: { id: string; nome: string; sexo: "F" | "M"; nacionalidade: string; naturalidade: { codigo_municipio: string; municipio: string; uf: string }; cpf: string; rg: { numero: string; uf: string; orgao?: string | null }; nascimento: string; genitores: { nome: string; sexo: "F" | "M" }[] };
  curso: { nome: string; codigo_emec: number; modalidade: "Presencial" | "EAD"; titulo: "Licenciado" | "Tecnólogo" | "Bacharel" | "Médico"; grau: "Tecnólogo" | "Bacharelado" | "Licenciatura" | "Curso sequencial"; endereco: EnderecoMec; autorizacao: AtoMec; reconhecimento: AtoMec };
  ies: { nome: string; codigo_mec: number; cnpj: string; endereco: EnderecoMec; credenciamento: AtoMec };
  conclusao: { data_conclusao: string; data_colacao: string; data_expedicao: string };
  historico: { codigo_curriculo: string; disciplinas: DisciplinaHistorico[]; carga_integralizada: number; carga_curso: number; ingresso: { data: string; forma: "Vestibular" | "Enem" | "Avaliação Seriada" | "Seleção Simplificada" | "Transferência Ex Officio" | "Decisão judicial" }; emitido_em: Date; enade: { condicao: "Ingressante" | "Concluinte"; edicao: number }[] };
  documentos: { tipo: "DocumentoIdentidadeDoAluno" | "ProvaConclusaoEnsinoMedio" | "ProvaColacao" | "CertidaoNascimento" | "Outros"; pdf_base64: string }[];
}

const esc = (t: string | number) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const so = (t: string) => t.replace(/\D/g, "");
/** 44 dígitos estáveis a partir dos dados (o leiaute pede Dip + 44 números e ReqDip + 44 números). */
export const digitos44 = (semente: string) => BigInt(`0x${createHash("sha256").update(semente).digest("hex")}`).toString().padStart(44, "0").slice(-44);

function endereco(tag: string, e: EnderecoMec) {
  return `<${tag}><Logradouro>${esc(e.logradouro)}</Logradouro>${e.numero ? `<Numero>${esc(e.numero)}</Numero>` : ""}<Bairro>${esc(e.bairro)}</Bairro><CodigoMunicipio>${so(e.codigo_municipio)}</CodigoMunicipio><NomeMunicipio>${esc(e.municipio)}</NomeMunicipio><UF>${esc(e.uf)}</UF><CEP>${so(e.cep)}</CEP></${tag}>`;
}
const ato = (tag: string, a: AtoMec) => `<${tag}><Tipo>${esc(a.tipo)}</Tipo><Numero>${esc(a.numero)}</Numero><Data>${a.data}</Data></${tag}>`;

/** Monta o XML (sem assinatura) e devolve também os ids dos elementos que serão assinados. */
export function xmlDocumentacaoAcademica(d: DadosDocumentacaoMec): { xml: string; idDiploma: string; idRequisicao: string } {
  const semente = `${d.ies.codigo_mec}:${so(d.diplomado.cpf)}:${d.curso.codigo_emec}:${d.conclusao.data_conclusao}`;
  const idDiploma = `Dip${digitos44(`dip:${semente}`)}`;
  const idRequisicao = `ReqDip${digitos44(`req:${semente}`)}`;
  const dd = d.diplomado;
  const hora = d.historico.emitido_em.toISOString().slice(11, 19);
  const disciplinas = d.historico.disciplinas.map((x) => `<Disciplina><CodigoDisciplina>${esc(x.codigo)}</CodigoDisciplina><NomeDisciplina>${esc(x.nome)}</NomeDisciplina><PeriodoLetivo>${esc(x.periodo)}</PeriodoLetivo><CargaHoraria><HoraRelogio>${x.carga_horas.toFixed(2)}</HoraRelogio></CargaHoraria>${x.nota == null ? "" : `<Nota>${x.nota.toFixed(2)}</Nota>`}${x.situacao === "aprovado" ? "<Aprovado><FormaIntegralizacao>Cursado</FormaIntegralizacao></Aprovado>" : x.situacao === "reprovado" ? "<Reprovado/>" : "<Pendente/>"}<Docentes><Docente><Nome>${esc(x.docente.nome)}</Nome><Titulacao>${esc(x.docente.titulacao)}</Titulacao></Docente></Docentes></Disciplina>`).join("");
  const xml = `<?xml version="1.0" encoding="UTF-8"?><DocumentacaoAcademicaRegistro xmlns="${NS_MEC}"><RegistroReq versao="1.05" id="${idRequisicao}"><DadosDiploma id="${idDiploma}"><Diplomado><ID>${esc(dd.id)}</ID><Nome>${esc(dd.nome)}</Nome><Sexo>${dd.sexo}</Sexo><Nacionalidade>${esc(dd.nacionalidade)}</Nacionalidade><Naturalidade><CodigoMunicipio>${so(dd.naturalidade.codigo_municipio)}</CodigoMunicipio><NomeMunicipio>${esc(dd.naturalidade.municipio)}</NomeMunicipio><UF>${esc(dd.naturalidade.uf)}</UF></Naturalidade><CPF>${so(dd.cpf)}</CPF><RG><Numero>${esc(dd.rg.numero)}</Numero>${dd.rg.orgao ? `<OrgaoExpedidor>${esc(dd.rg.orgao)}</OrgaoExpedidor>` : ""}<UF>${esc(dd.rg.uf)}</UF></RG><DataNascimento>${dd.nascimento}</DataNascimento></Diplomado><DataConclusao>${d.conclusao.data_conclusao}</DataConclusao><DadosCurso><NomeCurso>${esc(d.curso.nome)}</NomeCurso><CodigoCursoEMEC>${d.curso.codigo_emec}</CodigoCursoEMEC><Modalidade>${d.curso.modalidade}</Modalidade><TituloConferido><Titulo>${esc(d.curso.titulo)}</Titulo></TituloConferido><GrauConferido>${esc(d.curso.grau)}</GrauConferido>${endereco("EnderecoCurso", d.curso.endereco)}${ato("Autorizacao", d.curso.autorizacao)}${ato("Reconhecimento", d.curso.reconhecimento)}</DadosCurso><IesEmissora><Nome>${esc(d.ies.nome)}</Nome><CodigoMEC>${d.ies.codigo_mec}</CodigoMEC><CNPJ>${so(d.ies.cnpj)}</CNPJ>${endereco("Endereco", d.ies.endereco)}${ato("Credenciamento", d.ies.credenciamento)}</IesEmissora></DadosDiploma><DadosPrivadosDiplomado><Filiacao>${dd.genitores.map((g) => `<Genitor><Nome>${esc(g.nome)}</Nome><Sexo>${g.sexo}</Sexo></Genitor>`).join("")}</Filiacao><HistoricoEscolar><CodigoCurriculo>${esc(d.historico.codigo_curriculo)}</CodigoCurriculo><ElementosHistorico>${disciplinas}</ElementosHistorico><DataEmissaoHistorico>${d.historico.emitido_em.toISOString().slice(0, 10)}</DataEmissaoHistorico><HoraEmissaoHistorico>${hora}</HoraEmissaoHistorico><SituacaoAtualDiscente><Formado><DataConclusaoCurso>${d.conclusao.data_conclusao}</DataConclusaoCurso><DataColacaoGrau>${d.conclusao.data_colacao}</DataColacaoGrau><DataExpedicaoDiploma>${d.conclusao.data_expedicao}</DataExpedicaoDiploma></Formado></SituacaoAtualDiscente><ENADE>${d.historico.enade.map((e) => `<Habilitado><Condicao>${e.condicao}</Condicao><Edicao>${e.edicao}</Edicao></Habilitado>`).join("")}</ENADE><CargaHorariaCursoIntegralizada><HoraRelogio>${d.historico.carga_integralizada.toFixed(2)}</HoraRelogio></CargaHorariaCursoIntegralizada><CargaHorariaCurso><HoraRelogio>${d.historico.carga_curso.toFixed(2)}</HoraRelogio></CargaHorariaCurso><IngressoCurso><Data>${d.historico.ingresso.data}</Data><FormaAcesso>${esc(d.historico.ingresso.forma)}</FormaAcesso></IngressoCurso></HistoricoEscolar></DadosPrivadosDiplomado><DocumentacaoComprobatoria>${d.documentos.map((x) => `<Documento tipo="${x.tipo}">${x.pdf_base64}</Documento>`).join("")}</DocumentacaoComprobatoria></RegistroReq></DocumentacaoAcademicaRegistro>`;
  return { xml, idDiploma, idRequisicao };
}

/**
 * Assina como a emissora pede: primeiro os DadosDiploma (assinatura dentro deles; no mundo real, os dirigentes com A3
 * pelo app instalado e depois o e-CNPJ da IES), depois a requisição inteira (assinatura no fim da raiz, e-CNPJ da IES).
 */
export function assinarDocumentacaoAcademica(xml: string, ids: { idDiploma: string; idRequisicao: string }, assinantesDiploma: CertXml[], ies: CertXml, quando = new Date()): string {
  let x = xml;
  for (const c of assinantesDiploma) x = assinarXades(x, ids.idDiploma, c, { quando, independente: true });
  return assinarXades(x, ids.idRequisicao, ies, { quando, pai: "DocumentacaoAcademicaRegistro" });
}
