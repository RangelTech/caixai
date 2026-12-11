import { SignedXml } from "xml-crypto";
import type { CertificadoA1 } from "./certificado.js";

const C14N = "http://www.w3.org/TR/2001/REC-xml-c14n-20010315";
const ENVELOPED = "http://www.w3.org/2000/09/xmldsig#enveloped-signature";

/**
 * Assina o elemento `tag` (infNFe, infEvento, infInut) no padrão da NF-e: XMLDSig enveloped,
 * C14N 2001, RSA-SHA1 e digest SHA1, com o certificado do emitente no KeyInfo.
 * A assinatura entra como irmã depois de `depoisDe` (padrão: a própria tag).
 */
export function assinarXml(xml: string, tag: string, cert: Pick<CertificadoA1, "chavePem" | "certPem">, depoisDe = tag, sha: 1 | 256 = 1): string {
  const sig = new SignedXml({
    privateKey: cert.chavePem,
    publicCert: cert.certPem,
    signatureAlgorithm: sha === 256 ? "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256" : "http://www.w3.org/2000/09/xmldsig#rsa-sha1",
    canonicalizationAlgorithm: C14N,
  });
  sig.addReference({ xpath: `//*[local-name(.)='${tag}']`, transforms: [ENVELOPED, C14N], digestAlgorithm: sha === 256 ? "http://www.w3.org/2001/04/xmlenc#sha256" : "http://www.w3.org/2000/09/xmldsig#sha1" });
  sig.computeSignature(xml, { location: { reference: `//*[local-name(.)='${depoisDe}']`, action: "after" } });
  return sig.getSignedXml();
}

/** Confere a assinatura com o certificado que veio no próprio XML (usado no teste e na importação de XML de fornecedor). */
export function assinaturaConfere(xml: string): boolean {
  const m = /<(?:\w+:)?Signature[\s\S]*?<\/(?:\w+:)?Signature>/.exec(xml);
  const cert = /<X509Certificate>([^<]+)<\/X509Certificate>/.exec(xml);
  if (!m || !cert) return false;
  const pem = `-----BEGIN CERTIFICATE-----\n${(cert[1]!.replace(/\s+/g, "").match(/.{1,64}/g) ?? []).join("\n")}\n-----END CERTIFICATE-----\n`;
  const v = new SignedXml({ publicCert: pem });
  v.loadSignature(m[0]);
  try {
    return v.checkSignature(xml);
  } catch {
    return false;
  }
}
