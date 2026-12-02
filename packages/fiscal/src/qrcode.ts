/**
 * QR Code da NFC-e, versão 2 (NT 2016.002): online usa o CSC; em contingência (tpEmis 9) entra dia, valor e digest.
 * O CSC é segredo da empresa: nunca vai para log.
 */
import { createHash } from "node:crypto";
import { QR_NFCE } from "./webservices.js";

/** Endereços do QR Code e da consulta da NFC-e dos 27 estados (tabela em webservices.ts). */
export const URLS_NFCE: Record<string, { homologacao: { qr: string; chave: string }; producao: { qr: string; chave: string } }> = Object.fromEntries(
  Object.entries(QR_NFCE)
    .filter(([, v]) => v.homologacao.qr && v.homologacao.chave && v.producao.qr && v.producao.chave)
    .map(([uf, v]) => [uf, { homologacao: { qr: v.homologacao.qr!, chave: v.homologacao.chave! }, producao: { qr: v.producao.qr!, chave: v.producao.chave! } }]),
);

export interface Csc {
  /** Identificador do CSC (cIdToken), sem zeros à esquerda. */
  id: string;
  token: string;
}

const sha1 = (t: string) => createHash("sha1").update(t, "utf8").digest("hex").toUpperCase();

export function montarQrCode(o: {
  uf: string;
  ambiente: 1 | 2;
  chave: string;
  csc: Csc;
  /** Só em contingência off-line. */
  offline?: { dhEmi: string; vNF: number; digestValue: string } | null;
}): { qrCode: string; urlChave: string } {
  const urls = URLS_NFCE[o.uf]?.[o.ambiente === 1 ? "producao" : "homologacao"];
  if (!urls) throw new Error(`UF ${o.uf} sem endereço de NFC-e configurado`);
  const id = String(Number(o.csc.id));
  let p: string;
  if (o.offline) {
    const dia = o.offline.dhEmi.slice(8, 10);
    const vnf = (o.offline.vNF / 100).toFixed(2);
    const dig = Buffer.from(o.offline.digestValue, "utf8").toString("hex");
    p = `${o.chave}|2|${o.ambiente}|${dia}|${vnf}|${dig}|${id}`;
  } else {
    p = `${o.chave}|2|${o.ambiente}|${id}`;
  }
  return { qrCode: `${urls.qr}?p=${p}|${sha1(p + o.csc.token)}`, urlChave: urls.chave };
}

/** Põe o infNFeSupl entre o infNFe e a Signature (fica fora do que foi assinado). */
export function inserirSupl(nfeAssinada: string, q: { qrCode: string; urlChave: string }): string {
  const supl = `<infNFeSupl><qrCode><![CDATA[${q.qrCode}]]></qrCode><urlChave>${q.urlChave}</urlChave></infNFeSupl>`;
  const i = nfeAssinada.indexOf("</infNFe>");
  if (i < 0) throw new Error("XML sem infNFe");
  return nfeAssinada.slice(0, i + 9) + supl + nfeAssinada.slice(i + 9);
}

export function digestDaNota(nfeAssinada: string): string {
  const m = /<DigestValue>([^<]+)<\/DigestValue>/.exec(nfeAssinada);
  if (!m) throw new Error("nota sem assinatura");
  return m[1]!;
}

