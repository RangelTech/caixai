/**
 * DANFSe (Documento Auxiliar da NFS-e Nacional) em PDF A4, a partir do XML da NFS-e devolvido pela Sefin.
 * O ambiente de teste da Sefin não entrega o DANFSe oficial (501), então o Gesthor gera o seu com os dados da NFS-e
 * e o endereço de consulta pública pela chave.
 */
import { PDFDocument, StandardFonts, degrees, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { valorTag } from "./sefaz.js";

const cent = (v: string | null) => (v ? Math.round(Number(v) * 100) : 0);
const des = (t: string | null) => (t ?? "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
const doc = (d: string) => (d.length === 14 ? d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5") : d.length === 11 ? d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4") : d);
const moeda = (c: number) => `R$ ${(c / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const dataHora = (iso: string) => (iso.length >= 19 ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)} ${iso.slice(11, 19)}` : iso);
const data = (iso: string) => (iso.length >= 10 ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : iso);

export const CONSULTA_PUBLICA_NFSE = "https://www.nfse.gov.br/consultapublica";

export function dadosDanfse(xml: string) {
  const inf = valorTag(xml, "infNFSe");
  const chave = /Id="NFS(\d{50})"/.exec(xml)?.[1];
  if (!inf || !chave) throw new Error("XML sem NFS-e");
  const dps = valorTag(inf, "infDPS") ?? "";
  const emit = valorTag(inf, "emit") ?? "";
  const end = valorTag(emit, "enderNac") ?? "";
  const toma = valorTag(dps, "toma") ?? "";
  const tEnd = valorTag(toma, "end") ?? "";
  const serv = valorTag(dps, "serv") ?? "";
  const vals = valorTag(inf, "valores") ?? "";
  const valsDps = valorTag(dps, "valores") ?? "";
  const tribMun = valorTag(valsDps, "tribMun") ?? "";
  const fed = valorTag(valsDps, "tribFed") ?? "";
  return {
    chave,
    numero: valorTag(inf, "nNFSe") ?? "",
    dhProc: valorTag(inf, "dhProc") ?? "",
    competencia: valorTag(dps, "dCompet") ?? "",
    serieDps: valorTag(dps, "serie") ?? "",
    numeroDps: valorTag(dps, "nDPS") ?? "",
    homologacao: valorTag(dps, "tpAmb") === "2",
    municipio: des(valorTag(inf, "xLocEmi")),
    localPrestacao: des(valorTag(inf, "xLocPrestacao")),
    localIncidencia: des(valorTag(inf, "xLocIncid")),
    emitente: {
      nome: des(valorTag(emit, "xNome")),
      doc: valorTag(emit, "CNPJ") ?? valorTag(emit, "CPF") ?? "",
      im: valorTag(emit, "IM"),
      endereco: `${des(valorTag(end, "xLgr"))}, ${valorTag(end, "nro") ?? ""} - ${des(valorTag(end, "xBairro"))} - ${valorTag(end, "UF") ?? ""} - CEP ${valorTag(end, "CEP") ?? ""}`,
      fone: valorTag(emit, "fone"),
      email: des(valorTag(emit, "email")),
    },
    tomador: toma
      ? { nome: des(valorTag(toma, "xNome")), doc: valorTag(toma, "CNPJ") ?? valorTag(toma, "CPF") ?? "", endereco: tEnd ? `${des(valorTag(tEnd, "xLgr"))}, ${valorTag(tEnd, "nro") ?? ""} - ${des(valorTag(tEnd, "xBairro"))}` : "" }
      : null,
    servico: { codigo: valorTag(serv, "cTribNac") ?? "", descricaoCodigo: des(valorTag(inf, "xTribNac")), nbs: valorTag(serv, "cNBS"), descricao: des(valorTag(serv, "xDescServ")) },
    simples: valorTag(dps, "opSimpNac"),
    valores: {
      servico: cent(valorTag(valsDps, "vServ")),
      bc: cent(valorTag(vals, "vBC")),
      aliquota: valorTag(vals, "pAliqAplic") ?? valorTag(tribMun, "pAliq"),
      iss: cent(valorTag(vals, "vISSQN")),
      issRetido: valorTag(tribMun, "tpRetISSQN") === "2",
      pis: cent(valorTag(fed, "vPis")),
      cofins: cent(valorTag(fed, "vCofins")),
      irrf: cent(valorTag(fed, "vRetIRRF")),
      csll: cent(valorTag(fed, "vRetCSLL")),
      cp: cent(valorTag(fed, "vRetCP")),
      liquido: cent(valorTag(vals, "vLiq")),
    },
  };
}

const MM = 72 / 25.4;
const seguro = (t: string) => t.replace(/[^\x20-\x7E\xA0-\xFF]/g, "?");

export async function gerarDanfsePdf(xml: string): Promise<Uint8Array> {
  const d = dadosDanfse(xml);
  const pdf = await PDFDocument.create();
  pdf.setTitle(`DANFSe ${d.numero}`);
  pdf.setProducer("Gesthor");
  const f = await pdf.embedFont(StandardFonts.Helvetica);
  const fb = await pdf.embedFont(StandardFonts.HelveticaBold);
  const pg = pdf.addPage([210 * MM, 297 * MM]);
  const M = 10 * MM;
  const L = 210 * MM - 2 * M;
  let y = 297 * MM - M;

  const texto = (p: PDFPage, t: string, x: number, yy: number, tam: number, fonte: PDFFont = f, larg?: number) => {
    let s = seguro(t);
    if (larg) while (s.length > 1 && fonte.widthOfTextAtSize(s, tam) > larg) s = s.slice(0, -1);
    p.drawText(s, { x, y: yy, size: tam, font: fonte, color: rgb(0, 0, 0) });
  };
  const caixa = (rot: string, val: string, x: number, w: number, h = 9 * MM) => {
    pg.drawRectangle({ x, y: y - h, width: w, height: h, borderColor: rgb(0.3, 0.3, 0.3), borderWidth: 0.5 });
    texto(pg, rot.toUpperCase(), x + 2, y - 7, 5.5, fb);
    texto(pg, val, x + 2, y - h + 4, 8.5, f, w - 4);
  };
  const secao = (t: string) => {
    y -= 4 * MM;
    pg.drawRectangle({ x: M, y: y - 5 * MM, width: L, height: 5 * MM, color: rgb(0.92, 0.92, 0.92) });
    texto(pg, t, M + 2, y - 3.6 * MM, 7.5, fb);
    y -= 5 * MM;
  };
  const paragrafo = (t: string, tam = 8.5) => {
    const palavras = seguro(t).split(/\s+/);
    let linha = "";
    for (const p of palavras) {
      const n = linha ? `${linha} ${p}` : p;
      if (f.widthOfTextAtSize(n, tam) > L - 6) {
        y -= tam + 3;
        texto(pg, linha, M + 3, y, tam);
        linha = p;
      } else linha = n;
    }
    if (linha) {
      y -= tam + 3;
      texto(pg, linha, M + 3, y, tam);
    }
    y -= 4;
  };

  if (d.homologacao) pg.drawText("SEM VALOR JURIDICO", { x: 30 * MM, y: 110 * MM, size: 50, font: fb, color: rgb(0.88, 0.88, 0.88), rotate: degrees(35) });

  // cabeçalho
  texto(pg, "DANFSe", M, y - 6 * MM, 18, fb);
  texto(pg, "Documento Auxiliar da Nota Fiscal de Serviço Eletrônica", M, y - 10.5 * MM, 8.5);
  texto(pg, `NFS-e nº ${d.numero}`, M + L * 0.62, y - 5 * MM, 12, fb);
  texto(pg, `Emitida em ${dataHora(d.dhProc)}`, M + L * 0.62, y - 9.5 * MM, 8.5);
  texto(pg, `Competência ${data(d.competencia)} · DPS ${d.serieDps}/${d.numeroDps}`, M + L * 0.62, y - 13.5 * MM, 8);
  y -= 17 * MM;
  caixa("Chave de acesso", d.chave.replace(/(\d{5})(?=\d)/g, "$1 "), M, L);
  y -= 9 * MM;
  texto(pg, `Consulte a autenticidade em ${CONSULTA_PUBLICA_NFSE} informando a chave de acesso.`, M, y - 4 * MM, 7.5);
  y -= 6 * MM;
  if (d.homologacao) {
    texto(pg, "NFS-e EMITIDA EM AMBIENTE DE HOMOLOGAÇÃO (PRODUÇÃO RESTRITA) - SEM VALOR JURÍDICO", M, y - 4 * MM, 8, fb);
    y -= 6 * MM;
  }

  secao("PRESTADOR DO SERVIÇO");
  caixa("Nome / razão social", d.emitente.nome, M, L * 0.65);
  caixa("CNPJ / CPF", doc(d.emitente.doc), M + L * 0.65, L * 0.35);
  y -= 9 * MM;
  caixa("Endereço", d.emitente.endereco, M, L * 0.65);
  caixa("Inscrição municipal", d.emitente.im ?? "-", M + L * 0.65, L * 0.35);
  y -= 9 * MM;
  caixa("Município", d.municipio, M, L * 0.4);
  caixa("Telefone", d.emitente.fone ?? "-", M + L * 0.4, L * 0.25);
  caixa("Simples Nacional", d.simples === "3" ? "Optante (ME/EPP)" : d.simples === "2" ? "MEI" : "Não optante", M + L * 0.65, L * 0.35);
  y -= 9 * MM;

  secao("TOMADOR DO SERVIÇO");
  if (d.tomador) {
    caixa("Nome / razão social", d.tomador.nome, M, L * 0.65);
    caixa("CNPJ / CPF", doc(d.tomador.doc), M + L * 0.65, L * 0.35);
    y -= 9 * MM;
    if (d.tomador.endereco) {
      caixa("Endereço", d.tomador.endereco, M, L);
      y -= 9 * MM;
    }
  } else {
    texto(pg, "Tomador não identificado.", M + 3, y - 5 * MM, 8.5);
    y -= 7 * MM;
  }

  secao("SERVIÇO PRESTADO");
  caixa("Código de tributação nacional", `${d.servico.codigo} - ${d.servico.descricaoCodigo}`, M, L * 0.75);
  caixa("NBS", d.servico.nbs ?? "-", M + L * 0.75, L * 0.25);
  y -= 9 * MM;
  caixa("Local da prestação", d.localPrestacao, M, L * 0.5);
  caixa("Local de incidência do ISS", d.localIncidencia || "-", M + L * 0.5, L * 0.5);
  y -= 9 * MM;
  texto(pg, "DESCRIÇÃO", M + 2, y - 4 * MM, 6, fb);
  y -= 4 * MM;
  paragrafo(d.servico.descricao);

  secao("VALORES");
  const v = d.valores;
  const linha1: [string, string][] = [["Valor do serviço", moeda(v.servico)], ["Base de cálculo ISS", v.bc ? moeda(v.bc) : "-"], ["Alíquota ISS", v.aliquota ? `${v.aliquota}%` : "-"], ["Valor do ISS", v.iss ? moeda(v.iss) : "-"]];
  linha1.forEach(([r, x], i) => caixa(r, x, M + (i * L) / 4, L / 4));
  y -= 9 * MM;
  const linha2: [string, string][] = [["ISS retido", v.issRetido ? "Sim" : "Não"], ["PIS / COFINS", v.pis || v.cofins ? `${moeda(v.pis)} / ${moeda(v.cofins)}` : "-"], ["Retenções IRRF/CSLL/CP", v.irrf || v.csll || v.cp ? moeda(v.irrf + v.csll + v.cp) : "-"], ["VALOR LÍQUIDO", moeda(v.liquido || v.servico)]];
  linha2.forEach(([r, x], i) => caixa(r, x, M + (i * L) / 4, L / 4));
  y -= 12 * MM;
  texto(pg, "Gerado pelo Gesthor a partir do XML da NFS-e Nacional autorizada pela Sefin Nacional.", M, y, 7);
  return pdf.save();
}
