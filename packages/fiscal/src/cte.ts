/**
 * CT-e 4.00 (spec 73 §8.6), modal rodoviário, CT-e normal: o conhecimento de transporte da transportadora.
 * Monta o XML, a chave (modelo 57), o QR Code (infCTeSupl), o envelope do envio síncrono (CTeRecepcaoSincV4: o XML vai
 * zipado em base64) e o evento de cancelamento. A assinatura é a mesma da NF-e (assinarXml no infCte, depois do
 * infCTeSupl). Autorizadores: SVRS (GO e a maioria das UFs) e SVSP (AP, PE, RR); MG, MS, MT, PR, RS e SP têm servidor
 * próprio e entram quando houver cliente nessas UFs. Antes de ligar em produção: validar contra o XSD oficial (PL_CTe_400).
 */
import { gzipSync } from "node:zlib";
import { CODIGO_UF, montarChave } from "./chave.js";
import { esc, limpar, v2 } from "./xml.js";

export const NS_CTE = "http://www.portalfiscal.inf.br/cte";

const AUTORIZADOR: Record<string, "SVRS" | "SVSP"> = { AP: "SVSP", PE: "SVSP", RR: "SVSP" };
const PROPRIOS = ["MG", "MS", "MT", "PR", "RS", "SP"];
const HOSTS = {
  SVRS: { homologacao: "https://cte-homologacao.svrs.rs.gov.br/ws", producao: "https://cte.svrs.rs.gov.br/ws", qr: "https://dfe-portal.svrs.rs.gov.br/cte/qrCode" },
  SVSP: { homologacao: "https://homologacao.nfe.fazenda.sp.gov.br/CTeWS/WS", producao: "https://nfe.fazenda.sp.gov.br/CTeWS/WS", qr: "https://nfe.fazenda.sp.gov.br/CTeConsulta/qrCode" },
};

export class ErroCte extends Error {
  constructor(m: string) {
    super(m);
    this.name = "ErroCte";
  }
}

export function autorizadorCte(uf: string): "SVRS" | "SVSP" {
  if (PROPRIOS.includes(uf)) throw new ErroCte(`O autorizador de CT-e de ${uf} (servidor próprio da SEFAZ) ainda não está configurado no Caixaí.`);
  return AUTORIZADOR[uf] ?? "SVRS";
}

export type ServicoCte = "CTeRecepcaoSincV4" | "CTeRecepcaoEventoV4";

export function urlCte(uf: string, ambiente: 1 | 2, servico: ServicoCte): string {
  const a = HOSTS[autorizadorCte(uf)];
  return `${ambiente === 1 ? a.producao : a.homologacao}/${servico}/${servico}.asmx`;
}

export function envelopeCte(servico: ServicoCte, corpo: string): string {
  return `<?xml version="1.0" encoding="utf-8"?><soap12:Envelope xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:soap12="http://www.w3.org/2003/05/soap-envelope"><soap12:Body><cteDadosMsg xmlns="${NS_CTE}/wsdl/${servico}">${corpo}</cteDadosMsg></soap12:Body></soap12:Envelope>`;
}

/** O envio síncrono do CT-e manda o XML assinado zipado (gzip) em base64. */
export function corpoSincCte(cteAssinado: string): string {
  return gzipSync(Buffer.from(cteAssinado.replace(/^<\?xml[^>]*>/, ""), "utf8")).toString("base64");
}

export interface EnderecoCte {
  logradouro: string;
  numero: string;
  bairro: string;
  cMun: string;
  municipio: string;
  cep: string;
  uf: string;
  fone?: string | null;
}

export interface ParteCte {
  /** CNPJ (14) ou CPF (11) */
  documento: string;
  ie?: string | null;
  nome: string;
  endereco: EnderecoCte;
  email?: string | null;
}

export interface DadosCte {
  ambiente: 1 | 2;
  serie: number;
  numero: number;
  /** ms */
  emissao: number;
  cCT: number;
  cfop: string;
  natOp: string;
  emitente: { cnpj: string; ie: string; nome: string; fantasia?: string | null; endereco: EnderecoCte; crt: 1 | 2 | 3 | 4; rntrc: string };
  remetente: ParteCte;
  destinatario: ParteCte;
  /** 0 remetente, 1 expedidor, 2 recebedor, 3 destinatário */
  tomador: 0 | 3;
  inicio: { cMun: string; municipio: string; uf: string };
  fim: { cMun: string; municipio: string; uf: string };
  /** centavos */
  valorPrestacao: number;
  componentes: { nome: string; valor: number }[];
  icms: { cst: "00" | "20" | "40" | "41" | "51" | "90" | "SN"; aliquota_bp?: number | undefined; reducao_bp?: number | undefined };
  carga: { valor: number; produto: string; pesoKg: number; volumes?: number };
  chavesNfe: string[];
  observacao?: string | null;
}

const dataCte = (ms: number) => `${new Date(ms - 3 * 3_600_000).toISOString().slice(0, 19)}-03:00`;
const doc = (d: string) => {
  const n = d.replace(/\D/g, "");
  return n.length === 14 ? `<CNPJ>${n}</CNPJ>` : `<CPF>${n}</CPF>`;
};
const ender = (tag: string, e: EnderecoCte) =>
  `<${tag}><xLgr>${esc(limpar(e.logradouro, 255))}</xLgr><nro>${esc(limpar(e.numero, 60))}</nro><xBairro>${esc(limpar(e.bairro, 60))}</xBairro><cMun>${e.cMun}</cMun><xMun>${esc(limpar(e.municipio, 60))}</xMun><CEP>${e.cep.replace(/\D/g, "")}</CEP><UF>${e.uf}</UF><cPais>1058</cPais><xPais>BRASIL</xPais></${tag}>`;
const parte = (tag: string, enderTag: string, p: ParteCte) =>
  `<${tag}>${doc(p.documento)}${p.ie ? `<IE>${p.ie.replace(/\D/g, "") || "ISENTO"}</IE>` : ""}<xNome>${esc(limpar(p.nome, 60))}</xNome>${p.endereco.fone ? `<fone>${p.endereco.fone.replace(/\D/g, "")}</fone>` : ""}${ender(enderTag, p.endereco)}${p.email ? `<email>${esc(p.email)}</email>` : ""}</${tag}>`;

function icmsXml(i: DadosCte["icms"], base: number): string {
  if (i.cst === "SN") return "<ICMS><ICMSSN><CST>90</CST><indSN>1</indSN></ICMSSN></ICMS>";
  if (i.cst === "40" || i.cst === "41" || i.cst === "51") return `<ICMS><ICMS45><CST>${i.cst}</CST></ICMS45></ICMS>`;
  const aliq = i.aliquota_bp ?? 0;
  if (i.cst === "20") {
    const red = i.reducao_bp ?? 0;
    const bc = Math.round((base * (10_000 - red)) / 10_000);
    return `<ICMS><ICMS20><CST>20</CST><pRedBC>${(red / 100).toFixed(2)}</pRedBC><vBC>${v2(bc)}</vBC><pICMS>${(aliq / 100).toFixed(2)}</pICMS><vICMS>${v2(Math.round((bc * aliq) / 10_000))}</vICMS></ICMS20></ICMS>`;
  }
  if (i.cst === "90") return `<ICMS><ICMS90><CST>90</CST><vBC>${v2(base)}</vBC><pICMS>${(aliq / 100).toFixed(2)}</pICMS><vICMS>${v2(Math.round((base * aliq) / 10_000))}</vICMS><vCred>0.00</vCred></ICMS90></ICMS>`;
  return `<ICMS><ICMS00><CST>00</CST><vBC>${v2(base)}</vBC><pICMS>${(aliq / 100).toFixed(2)}</pICMS><vICMS>${v2(Math.round((base * aliq) / 10_000))}</vICMS></ICMS00></ICMS>`;
}

/** Confere o que o fisco recusa de cara (antes de gastar número). */
export function conferirCte(d: DadosCte): string | null {
  if (!/^\d{4}$/.test(d.cfop) || !["5", "6", "7"].includes(d.cfop[0]!)) return "CFOP de prestação de transporte (5xxx, 6xxx ou 7xxx).";
  if (d.inicio.uf !== d.fim.uf && d.cfop[0] === "5") return "Transporte entre estados usa CFOP 6xxx.";
  if (!d.chavesNfe.length) return "Informe pelo menos uma NF-e transportada.";
  if (d.chavesNfe.some((c) => !/^\d{44}$/.test(c))) return "Chave de NF-e com 44 números.";
  if (d.valorPrestacao <= 0) return "Valor do frete maior que zero.";
  if (d.componentes.reduce((t, c) => t + c.valor, 0) !== d.valorPrestacao) return "Os componentes do frete precisam somar o valor da prestação.";
  if (!/^\d{8}$/.test(d.emitente.rntrc)) return "RNTRC da transportadora com 8 números (registro na ANTT).";
  if (d.carga.valor <= 0) return "Valor da carga maior que zero.";
  if (d.carga.pesoKg <= 0) return "Peso da carga maior que zero.";
  return null;
}

/** Monta o CT-e sem assinatura. Devolve o XML e a chave. */
export function montarCte(d: DadosCte): { xml: string; chave: string } {
  const erro = conferirCte(d);
  if (erro) throw new ErroCte(erro);
  const uf = d.emitente.endereco.uf;
  const br = new Date(d.emissao - 3 * 3_600_000);
  const chave = montarChave({ uf, ano: br.getUTCFullYear(), mes: br.getUTCMonth() + 1, cnpj: d.emitente.cnpj, modelo: 57, serie: d.serie, numero: d.numero, tpEmis: 1, cNF: d.cCT });
  const a = HOSTS[autorizadorCte(uf)];
  const toma = d.tomador === 0 ? d.remetente : d.destinatario;
  const indIEToma = toma.ie && toma.ie.replace(/\D/g, "") ? 1 : toma.documento.replace(/\D/g, "").length === 14 ? 9 : 9;
  const ide =
    `<ide><cUF>${CODIGO_UF[uf]}</cUF><cCT>${String(d.cCT).padStart(8, "0")}</cCT><CFOP>${d.cfop}</CFOP><natOp>${esc(limpar(d.natOp, 60))}</natOp><mod>57</mod><serie>${d.serie}</serie><nCT>${d.numero}</nCT>` +
    `<dhEmi>${dataCte(d.emissao)}</dhEmi><tpImp>1</tpImp><tpEmis>1</tpEmis><cDV>${chave.slice(-1)}</cDV><tpAmb>${d.ambiente}</tpAmb><tpCTe>0</tpCTe><procEmi>0</procEmi><verProc>Caixai</verProc>` +
    `<cMunEnv>${d.emitente.endereco.cMun}</cMunEnv><xMunEnv>${esc(limpar(d.emitente.endereco.municipio, 60))}</xMunEnv><UFEnv>${uf}</UFEnv><modal>01</modal><tpServ>0</tpServ>` +
    `<cMunIni>${d.inicio.cMun}</cMunIni><xMunIni>${esc(limpar(d.inicio.municipio, 60))}</xMunIni><UFIni>${d.inicio.uf}</UFIni><cMunFim>${d.fim.cMun}</cMunFim><xMunFim>${esc(limpar(d.fim.municipio, 60))}</xMunFim><UFFim>${d.fim.uf}</UFFim>` +
    `<retira>1</retira><indIEToma>${indIEToma}</indIEToma><toma3><toma>${d.tomador}</toma></toma3></ide>`;
  const compl = d.observacao ? `<compl><xObs>${esc(limpar(d.observacao, 2000))}</xObs></compl>` : "";
  const emit = `<emit><CNPJ>${d.emitente.cnpj.replace(/\D/g, "")}</CNPJ><IE>${d.emitente.ie.replace(/\D/g, "")}</IE><xNome>${esc(limpar(d.emitente.nome, 60))}</xNome>${d.emitente.fantasia ? `<xFant>${esc(limpar(d.emitente.fantasia, 60))}</xFant>` : ""}${ender("enderEmit", d.emitente.endereco).replace(/<cPais>1058<\/cPais><xPais>BRASIL<\/xPais>/, "")}<CRT>${d.emitente.crt}</CRT></emit>`;
  const rem = parte("rem", "enderReme", d.remetente);
  const dest = parte("dest", "enderDest", d.destinatario);
  const vPrest = `<vPrest><vTPrest>${v2(d.valorPrestacao)}</vTPrest><vRec>${v2(d.valorPrestacao)}</vRec>${d.componentes.map((c) => `<Comp><xNome>${esc(limpar(c.nome, 15))}</xNome><vComp>${v2(c.valor)}</vComp></Comp>`).join("")}</vPrest>`;
  const imp = `<imp>${icmsXml(d.icms, d.valorPrestacao)}</imp>`;
  const norm =
    `<infCTeNorm><infCarga><vCarga>${v2(d.carga.valor)}</vCarga><proPred>${esc(limpar(d.carga.produto, 60))}</proPred>` +
    `<infQ><cUnid>01</cUnid><tpMed>PESO BRUTO</tpMed><qCarga>${d.carga.pesoKg.toFixed(4)}</qCarga></infQ>` +
    (d.carga.volumes ? `<infQ><cUnid>03</cUnid><tpMed>VOLUMES</tpMed><qCarga>${d.carga.volumes.toFixed(4)}</qCarga></infQ>` : "") +
    `</infCarga><infDoc>${d.chavesNfe.map((c) => `<infNFe><chave>${c}</chave></infNFe>`).join("")}</infDoc>` +
    `<infModal versaoModal="4.00"><rodo><RNTRC>${d.emitente.rntrc}</RNTRC></rodo></infModal></infCTeNorm>`;
  const supl = `<infCTeSupl><qrCodCTe>${esc(`${a.qr}?chCTe=${chave}&tpAmb=${d.ambiente}`)}</qrCodCTe></infCTeSupl>`;
  const xml = `<CTe xmlns="${NS_CTE}"><infCte versao="4.00" Id="CTe${chave}">${ide}${compl}${emit}${rem}${dest}${vPrest}${imp}${norm}</infCte>${supl}</CTe>`;
  return { xml, chave };
}

/** Resposta do envio síncrono: cStat do protocolo (100 = autorizado), protocolo e motivo. */
export function lerRetornoCte(resp: string): { cStat: string; motivo: string; protocolo: string | null } {
  const prot = /<protCTe[\s\S]*?<\/protCTe>/.exec(resp)?.[0];
  const alvo = prot ?? resp;
  const cStat = /<cStat>(\d+)<\/cStat>/.exec(alvo)?.[1] ?? "999";
  const motivo = /<xMotivo>([\s\S]*?)<\/xMotivo>/.exec(alvo)?.[1] ?? "Sem resposta da SEFAZ";
  return { cStat, motivo, protocolo: /<nProt>(\d+)<\/nProt>/.exec(alvo)?.[1] ?? null };
}

/** Evento de cancelamento do CT-e (110111), sem assinatura. */
export function eventoCancelamentoCte(o: { chave: string; cnpj: string; ambiente: 1 | 2; protocolo: string; justificativa: string; momento: number; sequencia?: number }): string {
  const seq = o.sequencia ?? 1;
  const id = `ID110111${o.chave}${String(seq).padStart(3, "0")}`;
  const just = limpar(o.justificativa, 255);
  if (just.length < 15) throw new ErroCte("Justificativa do cancelamento com pelo menos 15 letras.");
  return `<eventoCTe xmlns="${NS_CTE}" versao="4.00"><infEvento Id="${id}"><cOrgao>${o.chave.slice(0, 2)}</cOrgao><tpAmb>${o.ambiente}</tpAmb><CNPJ>${o.cnpj.replace(/\D/g, "")}</CNPJ><chCTe>${o.chave}</chCTe><dhEvento>${dataCte(o.momento)}</dhEvento><tpEvento>110111</tpEvento><nSeqEvento>${seq}</nSeqEvento><detEvento versaoEvento="4.00"><evCancCTe><descEvento>Cancelamento</descEvento><nProt>${o.protocolo}</nProt><xJust>${esc(just)}</xJust></evCancCTe></detEvento></infEvento></eventoCTe>`;
}
