/**
 * Conversa direta com os web services da SEFAZ (SOAP 1.2 + TLS mútuo com o A1 do emitente).
 */
import { RAIZES_ICP_BRASIL } from "./raizesIcp.js";
import https from "node:https";
import tls from "node:tls";
import { CODIGO_UF } from "./chave.js";
import type { CertificadoA1 } from "./certificado.js";
import { NS_NFE } from "./xml.js";
import { AUTORIZADORES, SERVICOS } from "./webservices.js";

export type Servico = "NFeStatusServico4" | "NFeAutorizacao4" | "NFeRetAutorizacao4" | "NFeConsultaProtocolo4" | "NFeRecepcaoEvento4" | "NFeInutilizacao4";

/** Endereço do serviço na SEFAZ que autoriza aquele estado (própria, SVRS ou SVAN), para o modelo (55 NF-e, 65 NFC-e). */
export function urlServico(uf: string, ambiente: 1 | 2, servico: Servico, modelo: 55 | 65 = 55): string {
  const amb = ambiente === 1 ? "producao" : "homologacao";
  const m = String(modelo) as "55" | "65";
  const autorizador = AUTORIZADORES[m][uf];
  if (!autorizador) throw new Error(`UF ${uf} sem autorizador de ${m === "65" ? "NFC-e" : "NF-e"} conhecido`);
  const url = SERVICOS[m][autorizador]?.[amb]?.[servico];
  if (!url) throw new Error(`${autorizador} não publica o serviço ${servico} (${m}, ${amb})`);
  return url;
}

/** Modelo do documento pelo próprio corpo enviado: <mod> do XML ou a chave de acesso (posições 21 e 22). */
export function modeloDoCorpo(corpo: string): 55 | 65 | null {
  const mod = /<mod>(55|65)<\/mod>/.exec(corpo)?.[1] ?? /<chNFe>\d{20}(55|65)\d{22}<\/chNFe>/.exec(corpo)?.[1];
  return mod ? (Number(mod) as 55 | 65) : null;
}

export function envelope(servico: Servico, corpo: string): string {
  return `<?xml version="1.0" encoding="utf-8"?><soap12:Envelope xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:soap12="http://www.w3.org/2003/05/soap-envelope"><soap12:Body><nfeDadosMsg xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/${servico}">${corpo}</nfeDadosMsg></soap12:Body></soap12:Envelope>`;
}

/** Lê o primeiro valor de uma tag (a resposta é pequena e de formato fixo). */
export function valorTag(xml: string, nome: string): string | null {
  const m = new RegExp(`<(?:\\w+:)?${nome}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:\\w+:)?${nome}>`).exec(xml);
  return m ? m[1]! : null;
}

export interface Transporte {
  (url: string, soap: string, cert: Pick<CertificadoA1, "pfx" | "senha">): Promise<string>;
}

/** CAs do Node e do sistema + as raízes da ICP-Brasil, que assinam a maioria dos servidores das SEFAZ e não vêm no Linux. */
export function casSefaz(): string[] {
  const g = (tls as unknown as { getCACertificates?: (t: string) => string[] }).getCACertificates;
  try {
    if (g) return [...g("bundled"), ...g("system"), ...RAIZES_ICP_BRASIL];
  } catch {
    /* sem repositório do sistema: ficam as do Node */
  }
  return [...tls.rootCertificates, ...RAIZES_ICP_BRASIL];
}

/** Algumas respostas da SEFAZ (ex.: GO no erro 999) vêm em ISO-8859-1 mesmo dizendo XML: respeita o charset e, na dúvida, cai para Latin-1. */
export function decodificarResposta(b: Buffer, contentType: string): string {
  if (/charset=(iso-8859-1|latin1|windows-1252)/i.test(contentType)) return b.toString("latin1");
  const u = b.toString("utf8");
  return u.includes("�") ? b.toString("latin1") : u;
}

/** Método de cada serviço (o "action" do SOAP 1.2). PE (Axis) recusa sem ele: "no SOAPAction header!". */
const ACAO: Record<string, string> = {
  NFeStatusServico4: "nfeStatusServicoNF",
  NFeAutorizacao4: "nfeAutorizacaoLote",
  NFeRetAutorizacao4: "nfeRetAutorizacaoLote",
  NFeConsultaProtocolo4: "nfeConsultaNF",
  NFeRecepcaoEvento4: "nfeRecepcaoEvento",
  NFeInutilizacao4: "nfeInutilizacaoNF",
  // distribuição de documentos do Ambiente Nacional (spec 81 item 40)
  NFeDistribuicaoDFe: "nfeDistDFeInteresse",
};
export function acaoSoap(soap: string): string | null {
  const servico = /\/nfe\/wsdl\/(\w+)"/.exec(soap)?.[1];
  return servico && ACAO[servico] ? `http://www.portalfiscal.inf.br/nfe/wsdl/${servico}/${ACAO[servico]}` : null;
}

export const transporteHttps: Transporte = (url, soap, cert) =>
  new Promise((ok, falha) => {
    const ca = casSefaz();
    const acao = acaoSoap(soap);
    const req = https.request(
      url,
      {
        method: "POST",
        pfx: cert.pfx,
        passphrase: cert.senha,
        ca,
        headers: { "content-type": `application/soap+xml; charset=utf-8${acao ? `; action="${acao}"` : ""}`, ...(acao ? { SOAPAction: `"${acao}"` } : {}), "content-length": Buffer.byteLength(soap) },
        timeout: 30_000,
      },
      (r) => {
        const partes: Buffer[] = [];
        r.on("data", (p: Buffer) => partes.push(p));
        r.on("end", () => {
          const corpo = decodificarResposta(Buffer.concat(partes), String(r.headers["content-type"] ?? ""));
          if ((r.statusCode ?? 0) >= 400 && !corpo.includes("Envelope")) falha(new Error(`SEFAZ respondeu HTTP ${r.statusCode}`));
          else ok(corpo);
        });
      },
    );
    req.on("timeout", () => req.destroy(new Error("SEFAZ não respondeu em 30 s")));
    req.on("error", (e) => falha(new Error(`falha de conexão com a SEFAZ: ${e.message}`)));
    req.end(soap);
  });

export interface ClienteSefaz {
  uf: string;
  ambiente: 1 | 2;
  cert: Pick<CertificadoA1, "pfx" | "senha">;
  transporte?: Transporte;
  /** Modelo quando o corpo não diz (consulta de status). O resto sai do próprio XML. Padrão 55. */
  modelo?: 55 | 65;
  /** Repetição do 999 "Erro não catalogado" (padrão: 4 tentativas, 3 s entre elas). */
  repetir999?: { tentativas: number; esperaMs: number };
}

/**
 * A SEFAZ-GO devolve 999 "Erro não catalogado" de forma intermitente (medido em produção, 02/12/2026: o mesmo evento,
 * reenviado segundos depois, foi aceito). 999 é rejeição sem registro, então reenviar o mesmo XML é seguro: uma nota já
 * autorizada volta 204/539 e um evento já registrado volta 573.
 */
export async function comRepeticao999<T extends { cStat: string | null }>(c: ClienteSefaz, f: () => Promise<T>): Promise<T> {
  // CAIXAI_ESPERA_999_MS: só para testes que simulam o 999 sem esperar de verdade
  const { tentativas, esperaMs } = c.repetir999 ?? { tentativas: 4, esperaMs: Number(process.env.CAIXAI_ESPERA_999_MS ?? 3000) };
  let r = await f();
  for (let t = 1; t < tentativas && r.cStat === "999"; t++) {
    await new Promise((ok) => setTimeout(ok, esperaMs));
    r = await f();
  }
  return r;
}

export async function chamarSefaz(c: ClienteSefaz, servico: Servico, corpo: string) {
  const resp = await (c.transporte ?? transporteHttps)(urlServico(c.uf, c.ambiente, servico, modeloDoCorpo(corpo) ?? c.modelo ?? 55), envelope(servico, corpo), c.cert);
  return resp;
}

export async function statusServico(c: ClienteSefaz) {
  const r = await chamarSefaz(c, "NFeStatusServico4", `<consStatServ xmlns="${NS_NFE}" versao="4.00"><tpAmb>${c.ambiente}</tpAmb><cUF>${CODIGO_UF[c.uf]}</cUF><xServ>STATUS</xServ></consStatServ>`);
  return { cStat: valorTag(r, "cStat"), xMotivo: valorTag(r, "xMotivo"), tMed: valorTag(r, "tMed"), bruto: r };
}

/**
 * Envia a nota assinada (envio síncrono, um XML por lote). Autorizada = cStat 100 no protNFe;
 * devolve o nfeProc (NFe + protNFe) pronto para guardar.
 */
/** SEFAZ que devolve soap:Fault (erro interno dela, ex.: banco fora do ar) vira um motivo legível. */
export function motivoDaFalha(r: string): string | null {
  const t = valorTag(r, "Text") ?? valorTag(r, "faultstring");
  if (!t) return null;
  return `SEFAZ com erro interno (${t.replace(/&gt;/g, ">").replace(/\s+/g, " ").slice(0, 120)}). Tente de novo em alguns minutos ou emita em contingência.`;
}

export function autorizar(c: ClienteSefaz, nfeAssinada: string, idLote: number) {
  return comRepeticao999(c, () => autorizarUmaVez(c, nfeAssinada, idLote));
}

async function autorizarUmaVez(c: ClienteSefaz, nfeAssinada: string, idLote: number) {
  const semDecl = nfeAssinada.replace(/^<\?xml[^>]*>/, "");
  const r = await chamarSefaz(c, "NFeAutorizacao4", `<enviNFe xmlns="${NS_NFE}" versao="4.00"><idLote>${idLote}</idLote><indSinc>1</indSinc>${semDecl}</enviNFe>`);
  const prot = /<protNFe[\s\S]*?<\/protNFe>/.exec(r)?.[0] ?? null;
  const cStatLote = valorTag(r, "cStat");
  const cStat = prot ? valorTag(prot, "cStat") : cStatLote;
  const xMotivo = prot ? valorTag(prot, "xMotivo") : (valorTag(r, "xMotivo") ?? motivoDaFalha(r));
  const autorizada = cStat === "100" || cStat === "150";
  return {
    autorizada,
    cStat,
    xMotivo,
    protocolo: prot ? valorTag(prot, "nProt") : null,
    recibo: valorTag(r, "nRec"),
    nfeProc: autorizada && prot ? `<?xml version="1.0" encoding="UTF-8"?><nfeProc xmlns="${NS_NFE}" versao="4.00">${semDecl}${prot}</nfeProc>` : null,
    bruto: r,
  };
}

export async function consultarProtocolo(c: ClienteSefaz, chave: string) {
  const r = await chamarSefaz(c, "NFeConsultaProtocolo4", `<consSitNFe xmlns="${NS_NFE}" versao="4.00"><tpAmb>${c.ambiente}</tpAmb><xServ>CONSULTAR</xServ><chNFe>${chave}</chNFe></consSitNFe>`);
  return { cStat: valorTag(r, "cStat"), xMotivo: valorTag(r, "xMotivo"), protocolo: valorTag(r, "nProt"), bruto: r };
}

/**
 * A nota já foi autorizada antes (resposta perdida, reenvio que voltou "duplicidade")? Consulta a chave e só aceita se o
 * resumo (digVal) do protocolo for o da NOSSA nota assinada: outra nota com o mesmo número nunca passa por esta.
 */
export async function confirmarAutorizada(c: ClienteSefaz, chave: string, nfeAssinada: string): Promise<{ protocolo: string; nfeProc: string; cStat: string; xMotivo: string | null } | null> {
  const q = await consultarProtocolo(c, chave);
  if (q.cStat !== "100" && q.cStat !== "150") return null;
  const prot = /<protNFe[\s\S]*?<\/protNFe>/.exec(q.bruto)?.[0];
  const digest = /<DigestValue>([^<]+)<\/DigestValue>/.exec(nfeAssinada)?.[1];
  if (!prot || !digest || valorTag(prot, "digVal") !== digest || valorTag(prot, "cStat") !== "100") return null;
  const semDecl = nfeAssinada.replace(/^<\?xml[^>]*>/, "");
  return { protocolo: valorTag(prot, "nProt")!, nfeProc: `<?xml version="1.0" encoding="UTF-8"?><nfeProc xmlns="${NS_NFE}" versao="4.00">${semDecl}${prot}</nfeProc>`, cStat: "100", xMotivo: valorTag(prot, "xMotivo") };
}
