/**
 * Eventos da NF-e/NFC-e (cancelamento, carta de correção) e inutilização de numeração.
 * Cada um gera o XML, assina e envia; o retorno traz o XML de guarda (procEventoNFe / procInutNFe).
 */
import { CODIGO_UF, type ModeloNota } from "./chave.js";
import type { CertificadoA1 } from "./certificado.js";
import { assinarXml } from "./assinatura.js";
import { type ClienteSefaz, chamarSefaz, comRepeticao999, valorTag } from "./sefaz.js";
import { NS_NFE, esc, limpar } from "./xml.js";

export const CONDICAO_USO_CCE =
  "A Carta de Correcao e disciplinada pelo paragrafo 1o-A do art. 7o do Convenio S/N, de 15 de dezembro de 1970 e pode ser utilizada para regularizacao de erro ocorrido na emissao de documento fiscal, desde que o erro nao esteja relacionado com: I - as variaveis que determinam o valor do imposto tais como: base de calculo, aliquota, diferenca de preco, quantidade, valor da operacao ou da prestacao; II - a correcao de dados cadastrais que implique mudanca do remetente ou do destinatario; III - a data de emissao ou de saida.";

export class ErroEvento extends Error {
  constructor(m: string) {
    super(m);
    this.name = "ErroEvento";
  }
}

const so = (t: string) => t.replace(/\D/g, "");
function justificativa(t: string, campo = "justificativa", max = 255) {
  const j = limpar(t, max);
  if (j.length < 15) throw new ErroEvento(`${campo} precisa ter pelo menos 15 caracteres`);
  return j;
}

export type TipoEvento = "cancelamento" | "carta_correcao" | "cancelamento_substituicao";
const EVENTOS: Record<TipoEvento, { tp: string; desc: string }> = {
  cancelamento: { tp: "110111", desc: "Cancelamento" },
  carta_correcao: { tp: "110110", desc: "Carta de Correcao" },
  // NFC-e emitida em contingência para a mesma venda de uma nota que acabou autorizada (NT 2015.002/MOC 7.0)
  cancelamento_substituicao: { tp: "110112", desc: "Cancelamento por substituicao" },
};

export interface DadosEvento {
  tipo: TipoEvento;
  ambiente: 1 | 2;
  cnpj: string;
  chave: string;
  dhEvento: string;
  /** Sequência do evento (CC-e: 1 a 20; cancelamento: sempre 1). */
  seq?: number;
  /** Cancelamento: protocolo de autorização da nota. */
  protocolo?: string;
  /** Cancelamento: motivo; CC-e: texto da correção. */
  texto: string;
  /** Cancelamento por substituição: chave da NFC-e que substitui esta. */
  chaveSubstituta?: string;
}

export function gerarEvento(d: DadosEvento): { id: string; xml: string } {
  if (!/^\d{44}$/.test(d.chave)) throw new ErroEvento("chave inválida");
  const ev = EVENTOS[d.tipo];
  const seq = d.tipo === "carta_correcao" ? (d.seq ?? 1) : 1;
  if (seq < 1 || seq > 20) throw new ErroEvento("sequência da carta de correção vai de 1 a 20");
  let det: string;
  if (d.tipo === "cancelamento" || d.tipo === "cancelamento_substituicao") {
    if (!/^\d{15}$/.test(d.protocolo ?? "")) throw new ErroEvento("cancelamento precisa do protocolo de autorização (15 dígitos)");
    if (d.tipo === "cancelamento") det = `<descEvento>${ev.desc}</descEvento><nProt>${d.protocolo}</nProt><xJust>${esc(justificativa(d.texto))}</xJust>`;
    else {
      if (!/^\d{44}$/.test(d.chaveSubstituta ?? "") || d.chaveSubstituta!.slice(20, 22) !== "65") throw new ErroEvento("o cancelamento por substituição precisa da chave da NFC-e substituta");
      det = `<descEvento>${ev.desc}</descEvento><cOrgaoAutor>${d.chave.slice(0, 2)}</cOrgaoAutor><tpAutor>1</tpAutor><verAplic>Caixai</verAplic><nProt>${d.protocolo}</nProt><xJust>${esc(justificativa(d.texto))}</xJust><chNFeRef>${d.chaveSubstituta}</chNFeRef>`;
    }
  } else {
    det = `<descEvento>${ev.desc}</descEvento><xCorrecao>${esc(justificativa(d.texto, "correção", 1000))}</xCorrecao><xCondUso>${CONDICAO_USO_CCE}</xCondUso>`;
  }
  const id = `ID${ev.tp}${d.chave}${String(seq).padStart(2, "0")}`;
  // cOrgao = UF da chave (a SVAN/SVRS também aceita a UF da nota)
  const xml = `<evento xmlns="${NS_NFE}" versao="1.00"><infEvento Id="${id}"><cOrgao>${d.chave.slice(0, 2)}</cOrgao><tpAmb>${d.ambiente}</tpAmb><CNPJ>${so(d.cnpj)}</CNPJ><chNFe>${d.chave}</chNFe><dhEvento>${d.dhEvento}</dhEvento><tpEvento>${ev.tp}</tpEvento><nSeqEvento>${seq}</nSeqEvento><verEvento>1.00</verEvento><detEvento versao="1.00">${det}</detEvento></infEvento></evento>`;
  return { id, xml };
}

/** cStat de evento aceito: 135 registrado e vinculado, 136 registrado sem vínculo, 155 cancelamento homologado fora do prazo. */
export const EVENTO_ACEITO = new Set(["135", "136", "155"]);

export function enviarEvento(c: ClienteSefaz & { cert: Pick<CertificadoA1, "pfx" | "senha" | "chavePem" | "certPem"> }, d: DadosEvento, idLote: number) {
  const { xml } = gerarEvento(d);
  const assinado = assinarXml(xml, "infEvento", c.cert);
  return comRepeticao999(c, () => enviarEventoAssinado(c, assinado, idLote));
}

async function enviarEventoAssinado(c: ClienteSefaz, assinado: string, idLote: number) {
  const r = await chamarSefaz(c, "NFeRecepcaoEvento4", `<envEvento xmlns="${NS_NFE}" versao="1.00"><idLote>${idLote}</idLote>${assinado}</envEvento>`);
  const ret = /<retEvento[\s\S]*?<\/retEvento>/.exec(r)?.[0] ?? null;
  const cStat = ret ? valorTag(ret, "cStat") : valorTag(r, "cStat");
  const aceito = !!cStat && EVENTO_ACEITO.has(cStat);
  return {
    aceito,
    cStat,
    xMotivo: ret ? valorTag(ret, "xMotivo") : valorTag(r, "xMotivo"),
    protocolo: ret ? valorTag(ret, "nProt") : null,
    procEvento: aceito && ret ? `<?xml version="1.0" encoding="UTF-8"?><procEventoNFe xmlns="${NS_NFE}" versao="1.00">${assinado}${ret}</procEventoNFe>` : null,
    bruto: r,
  };
}

export interface DadosInutilizacao {
  ambiente: 1 | 2;
  uf: string;
  cnpj: string;
  ano: number;
  modelo: ModeloNota;
  serie: number;
  inicio: number;
  fim: number;
  justificativa: string;
}

export function gerarInutilizacao(d: DadosInutilizacao): { id: string; xml: string } {
  const cuf = CODIGO_UF[d.uf];
  if (!cuf) throw new ErroEvento(`UF desconhecida: ${d.uf}`);
  if (d.inicio < 1 || d.fim < d.inicio || d.fim > 999_999_999) throw new ErroEvento("faixa de numeração inválida");
  const aa = String(d.ano % 100).padStart(2, "0");
  const cnpj = so(d.cnpj);
  const id = `ID${cuf}${aa}${cnpj}${d.modelo}${String(d.serie).padStart(3, "0")}${String(d.inicio).padStart(9, "0")}${String(d.fim).padStart(9, "0")}`;
  const xml = `<inutNFe xmlns="${NS_NFE}" versao="4.00"><infInut Id="${id}"><tpAmb>${d.ambiente}</tpAmb><xServ>INUTILIZAR</xServ><cUF>${cuf}</cUF><ano>${aa}</ano><CNPJ>${cnpj}</CNPJ><mod>${d.modelo}</mod><serie>${d.serie}</serie><nNFIni>${d.inicio}</nNFIni><nNFFin>${d.fim}</nNFFin><xJust>${esc(justificativa(d.justificativa))}</xJust></infInut></inutNFe>`;
  return { id, xml };
}

export function inutilizar(c: ClienteSefaz & { cert: Pick<CertificadoA1, "pfx" | "senha" | "chavePem" | "certPem"> }, d: DadosInutilizacao) {
  const { xml } = gerarInutilizacao(d);
  const assinado = assinarXml(xml, "infInut", c.cert);
  return comRepeticao999(c, () => inutilizarAssinado(c, assinado));
}

async function inutilizarAssinado(c: ClienteSefaz, assinado: string) {
  const r = await chamarSefaz(c, "NFeInutilizacao4", assinado);
  const ret = /<retInutNFe[\s\S]*?<\/retInutNFe>/.exec(r)?.[0] ?? r;
  const cStat = valorTag(ret, "cStat");
  return {
    aceito: cStat === "102",
    cStat,
    xMotivo: valorTag(ret, "xMotivo"),
    protocolo: valorTag(ret, "nProt"),
    procInut: cStat === "102" ? `<?xml version="1.0" encoding="UTF-8"?><procInutNFe xmlns="${NS_NFE}" versao="4.00">${assinado}${ret}</procInutNFe>` : null,
    bruto: r,
  };
}
