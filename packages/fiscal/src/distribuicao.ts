/**
 * Notas contra o CNPJ (spec 81 item 40): Distribuição DF-e do Ambiente Nacional (NFeDistribuicaoDFe) e manifestação do
 * destinatário (ciência, confirmação, desconhecimento, operação não realizada) na RecepcaoEvento do AN (cOrgao 91).
 * Usa o mesmo certificado A1 da emissão. Regra da SEFAZ: buscar pelo último NSU; sem documento novo (cStat 137),
 * esperar 1 hora antes de perguntar de novo (senão 656, consumo indevido).
 */
import { gunzipSync } from "node:zlib";
import { CODIGO_UF } from "./chave.js";
import type { CertificadoA1 } from "./certificado.js";
import { assinarXml } from "./assinatura.js";
import { transporteHttps, valorTag, type Transporte } from "./sefaz.js";
import { NS_NFE, esc, limpar } from "./xml.js";

const URL_DIST = { 1: "https://www1.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx", 2: "https://hom1.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx" } as const;
const URL_EVENTO_AN = { 1: "https://www.nfe.fazenda.gov.br/NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx", 2: "https://hom1.nfe.fazenda.gov.br/NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx" } as const;

export interface DocumentoDistribuido {
  nsu: string;
  /** resNFe = resumo (antes da ciência); procNFe = XML completo; resEvento/procEvento = eventos */
  tipo: "resumo" | "completa" | "evento" | "outro";
  chave: string | null;
  emitenteCnpj: string | null;
  emitenteNome: string | null;
  numero: number | null;
  serie: number | null;
  emissao: string | null;
  valor: number | null;
  /** 1 autorizada, 2 denegada, 3 cancelada (no resumo) */
  situacao: string | null;
  xml: string;
}

export interface RespostaDistribuicao {
  cStat: string | null;
  xMotivo: string | null;
  ultNSU: string;
  maxNSU: string;
  documentos: DocumentoDistribuido[];
}

const so = (t: string) => t.replace(/\D/g, "");
const centavos = (v: string | null) => (v ? Math.round(Number(v) * 100) : null);

/** Lê um documento descompactado da distribuição. */
export function lerDocumentoDistribuido(nsu: string, schema: string, xml: string): DocumentoDistribuido {
  const t = (n: string) => valorTag(xml, n);
  const tipo = schema.startsWith("resNFe") ? "resumo" : schema.startsWith("procNFe") ? "completa" : /Evento/.test(schema) ? "evento" : "outro";
  const emit = /<emit>([\s\S]*?)<\/emit>/.exec(xml)?.[1] ?? xml;
  const chave = t("chNFe") ?? (/Id="NFe(\d{44})"/.exec(xml)?.[1] ?? null);
  return {
    nsu,
    tipo,
    chave,
    emitenteCnpj: valorTag(emit, "CNPJ") ?? valorTag(emit, "CPF"),
    emitenteNome: valorTag(emit, "xNome"),
    numero: t("nNF") ? Number(t("nNF")) : null,
    serie: t("serie") ? Number(t("serie")) : null,
    emissao: (t("dhEmi") ?? "").slice(0, 10) || null,
    valor: centavos(t("vNF")),
    situacao: t("cSitNFe"),
    xml,
  };
}

/** Lê o retDistDFeInt (cada docZip vem em base64 com gzip). */
export function lerRetornoDistribuicao(resp: string): RespostaDistribuicao {
  const ret = /<retDistDFeInt[\s\S]*?<\/retDistDFeInt>/.exec(resp)?.[0] ?? resp;
  const docs: DocumentoDistribuido[] = [];
  const re = /<docZip\s+NSU="(\d+)"\s+schema="([^"]+)"\s*>([^<]+)<\/docZip>/g;
  for (let m = re.exec(ret); m; m = re.exec(ret)) {
    let xml = "";
    try {
      xml = gunzipSync(Buffer.from(m[3]!, "base64")).toString("utf8");
    } catch {
      continue;
    }
    docs.push(lerDocumentoDistribuido(m[1]!, m[2]!, xml));
  }
  return { cStat: valorTag(ret, "cStat"), xMotivo: valorTag(ret, "xMotivo"), ultNSU: valorTag(ret, "ultNSU") ?? "000000000000000", maxNSU: valorTag(ret, "maxNSU") ?? "000000000000000", documentos: docs };
}

export interface ClienteDistribuicao {
  /** UF do interessado (cUFAutor) */
  uf: string;
  ambiente: 1 | 2;
  cert: Pick<CertificadoA1, "pfx" | "senha" | "chavePem" | "certPem">;
  transporte?: Transporte;
}

/** Busca o próximo lote depois do último NSU (até 50 documentos por chamada). */
export async function distribuicaoPorNsu(c: ClienteDistribuicao, cnpj: string, ultNSU: string): Promise<RespostaDistribuicao> {
  const cuf = CODIGO_UF[c.uf.toUpperCase()];
  if (!cuf) throw new Error(`UF ${c.uf} desconhecida`);
  const corpo = `<distDFeInt xmlns="${NS_NFE}" versao="1.01"><tpAmb>${c.ambiente}</tpAmb><cUFAutor>${cuf}</cUFAutor>${so(cnpj).length === 11 ? `<CPF>${so(cnpj)}</CPF>` : `<CNPJ>${so(cnpj)}</CNPJ>`}<distNSU><ultNSU>${so(ultNSU).padStart(15, "0")}</ultNSU></distNSU></distDFeInt>`;
  const soap = `<?xml version="1.0" encoding="utf-8"?><soap12:Envelope xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:soap12="http://www.w3.org/2003/05/soap-envelope"><soap12:Body><nfeDistDFeInteresse xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe"><nfeDadosMsg>${corpo}</nfeDadosMsg></nfeDistDFeInteresse></soap12:Body></soap12:Envelope>`;
  const r = await (c.transporte ?? transporteHttps)(URL_DIST[c.ambiente], soap, c.cert);
  return lerRetornoDistribuicao(r);
}

export type Manifestacao = "ciencia" | "confirmacao" | "desconhecimento" | "nao_realizada";
const MANIF: Record<Manifestacao, { tp: string; desc: string }> = {
  ciencia: { tp: "210210", desc: "Ciencia da Operacao" },
  confirmacao: { tp: "210200", desc: "Confirmacao da Operacao" },
  desconhecimento: { tp: "210220", desc: "Desconhecimento da Operacao" },
  nao_realizada: { tp: "210240", desc: "Operacao nao Realizada" },
};

export function gerarManifestacao(d: { tipo: Manifestacao; ambiente: 1 | 2; cnpj: string; chave: string; dhEvento: string; justificativa?: string }): { id: string; xml: string } {
  if (!/^\d{44}$/.test(d.chave)) throw new Error("chave inválida");
  const ev = MANIF[d.tipo];
  let det = `<descEvento>${ev.desc}</descEvento>`;
  if (d.tipo === "nao_realizada") {
    const j = limpar(d.justificativa ?? "", 255);
    if (j.length < 15) throw new Error("operação não realizada precisa de justificativa com pelo menos 15 caracteres");
    det += `<xJust>${esc(j)}</xJust>`;
  }
  const id = `ID${ev.tp}${d.chave}01`;
  const xml = `<evento xmlns="${NS_NFE}" versao="1.00"><infEvento Id="${id}"><cOrgao>91</cOrgao><tpAmb>${d.ambiente}</tpAmb>${so(d.cnpj).length === 11 ? `<CPF>${so(d.cnpj)}</CPF>` : `<CNPJ>${so(d.cnpj)}</CNPJ>`}<chNFe>${d.chave}</chNFe><dhEvento>${d.dhEvento}</dhEvento><tpEvento>${ev.tp}</tpEvento><nSeqEvento>1</nSeqEvento><verEvento>1.00</verEvento><detEvento versao="1.00">${det}</detEvento></infEvento></evento>`;
  return { id, xml };
}

/** Envia a manifestação ao Ambiente Nacional. 135/136 = registrada; 573 = já registrada antes (também ok). */
export async function manifestar(c: ClienteDistribuicao, d: Parameters<typeof gerarManifestacao>[0], idLote: number) {
  const assinado = assinarXml(gerarManifestacao(d).xml, "infEvento", c.cert);
  const corpo = `<envEvento xmlns="${NS_NFE}" versao="1.00"><idLote>${idLote}</idLote>${assinado}</envEvento>`;
  const soap = `<?xml version="1.0" encoding="utf-8"?><soap12:Envelope xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:soap12="http://www.w3.org/2003/05/soap-envelope"><soap12:Body><nfeDadosMsg xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeRecepcaoEvento4">${corpo}</nfeDadosMsg></soap12:Body></soap12:Envelope>`;
  const r = await (c.transporte ?? transporteHttps)(URL_EVENTO_AN[c.ambiente], soap, c.cert);
  const ret = /<retEvento[\s\S]*?<\/retEvento>/.exec(r)?.[0] ?? r;
  const cStat = valorTag(ret, "cStat");
  return { aceito: !!cStat && ["135", "136", "573"].includes(cStat), cStat, xMotivo: valorTag(ret, "xMotivo"), protocolo: valorTag(ret, "nProt") };
}
