import { createHash, createSign } from "node:crypto";
import { DOMParser, XMLSerializer } from "@xmldom/xmldom";
import forge from "node-forge";
import { C14nCanonicalization, findAncestorNs, SignedXml } from "xml-crypto";

/**
 * XAdES (spec 92 §5, diploma digital): XMLDSig enveloped com QualifyingProperties/SignedProperties (certificado e hora
 * da assinatura, política de assinatura). Referência ao elemento pelo Id e às SignedProperties. A política padrão é a
 * AD-RA do ITI (guarda longa); conferir o OID e o hash da política vigente na implementação do diploma.
 */

export const POLITICA_AD_RA = { oid: "2.16.76.1.7.1.6.2.3", uri: "http://politicas.icpbrasil.gov.br/PA_AD_RA_v2_3.der", hash: "" };
const NS = { ds: "http://www.w3.org/2000/09/xmldsig#", xades: "http://uri.etsi.org/01903/v1.3.2#" };
const C14N = "http://www.w3.org/TR/2001/REC-xml-c14n-20010315";
const ENVELOPED = "http://www.w3.org/2000/09/xmldsig#enveloped-signature";
const SHA256 = "http://www.w3.org/2001/04/xmlenc#sha256";
const RSA_SHA256 = "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256";

export interface CertXml { chavePem: string; certPem: string }

/** Acha o elemento pelo atributo Id. */
function porId(doc: Document, id: string): Element | null {
  const todos = doc.getElementsByTagName("*");
  for (let i = 0; i < todos.length; i++) if (todos[i]!.getAttribute("Id") === id) return todos[i]!;
  return null;
}
/** C14N 1.0 inclusiva do nó, com os namespaces dos ancestrais (igual ao que o validador faz). */
function canon(doc: Document, no: Element, xpathDoNo: string): string {
  return new C14nCanonicalization().process(no as unknown as Node, { ancestorNamespaces: findAncestorNs(doc, xpathDoNo) } as never) as string;
}
const b64sha256 = (t: string) => createHash("sha256").update(t, "utf8").digest("base64");

/**
 * Assina o elemento com o atributo Id dado (ex.: DadosDiploma) e põe a ds:Signature como último filho de `pai`
 * (padrão: o próprio elemento; o transform enveloped tira a assinatura na hora de conferir).
 * Feito à mão porque o xml-crypto 6 não monta ds:Object; o verificador do xml-crypto confere o resultado.
 */
export function assinarXades(xml: string, idElemento: string, cert: CertXml, o: { pai?: string; quando?: Date; politica?: { oid: string; uri: string; hash: string } | null } = {}): string {
  const c = forge.pki.certificateFromPem(cert.certPem);
  const certDer = Buffer.from(forge.asn1.toDer(forge.pki.certificateToAsn1(c)).getBytes(), "binary");
  const idAss = `Assinatura-${idElemento}`;
  const idProps = `SignedProperties-${idElemento}`;
  const pol = o.politica === undefined ? POLITICA_AD_RA : o.politica;
  const politica = pol
    ? `<xades:SignaturePolicyIdentifier><xades:SignaturePolicyId><xades:SigPolicyId><xades:Identifier>${pol.oid}</xades:Identifier></xades:SigPolicyId><xades:SigPolicyHash><ds:DigestMethod Algorithm="${SHA256}"></ds:DigestMethod><ds:DigestValue>${pol.hash}</ds:DigestValue></xades:SigPolicyHash><xades:SigPolicyQualifiers><xades:SigPolicyQualifier><xades:SPURI>${pol.uri}</xades:SPURI></xades:SigPolicyQualifier></xades:SigPolicyQualifiers></xades:SignaturePolicyId></xades:SignaturePolicyIdentifier>`
    : "";
  const emissor = c.issuer.attributes.map((a) => `${a.shortName ?? a.name}=${a.value}`).reverse().join(",");
  const props = `<xades:QualifyingProperties xmlns:xades="${NS.xades}" Target="#${idAss}"><xades:SignedProperties Id="${idProps}"><xades:SignedSignatureProperties><xades:SigningTime>${(o.quando ?? new Date()).toISOString().replace(/\.\d{3}Z$/, "Z")}</xades:SigningTime><xades:SigningCertificate><xades:Cert><xades:CertDigest><ds:DigestMethod Algorithm="${SHA256}"></ds:DigestMethod><ds:DigestValue>${createHash("sha256").update(certDer).digest("base64")}</ds:DigestValue></xades:CertDigest><xades:IssuerSerial><ds:X509IssuerName>${emissor}</ds:X509IssuerName><ds:X509SerialNumber>${BigInt(`0x${c.serialNumber}`).toString()}</ds:X509SerialNumber></xades:IssuerSerial></xades:Cert></xades:SigningCertificate>${politica}</xades:SignedSignatureProperties></xades:SignedProperties></xades:QualifyingProperties>`;

  // 1) digest do elemento antes de a assinatura existir (= o que o transform enveloped devolve)
  let doc = new DOMParser().parseFromString(xml, "text/xml") as unknown as Document;
  const el = porId(doc, idElemento);
  if (!el) throw new Error(`elemento com Id ${idElemento} não encontrado`);
  const dig1 = b64sha256(canon(doc, el, `//*[@Id='${idElemento}']`));
  // 2) esqueleto da assinatura dentro do documento
  const certB64 = certDer.toString("base64");
  const esqueleto = `<ds:Signature xmlns:ds="${NS.ds}" Id="${idAss}"><ds:SignedInfo><ds:CanonicalizationMethod Algorithm="${C14N}"></ds:CanonicalizationMethod><ds:SignatureMethod Algorithm="${RSA_SHA256}"></ds:SignatureMethod><ds:Reference URI="#${idElemento}"><ds:Transforms><ds:Transform Algorithm="${ENVELOPED}"></ds:Transform><ds:Transform Algorithm="${C14N}"></ds:Transform></ds:Transforms><ds:DigestMethod Algorithm="${SHA256}"></ds:DigestMethod><ds:DigestValue>${dig1}</ds:DigestValue></ds:Reference><ds:Reference Type="http://uri.etsi.org/01903#SignedProperties" URI="#${idProps}"><ds:Transforms><ds:Transform Algorithm="${C14N}"></ds:Transform></ds:Transforms><ds:DigestMethod Algorithm="${SHA256}"></ds:DigestMethod><ds:DigestValue>PROPS</ds:DigestValue></ds:Reference></ds:SignedInfo><ds:SignatureValue>VALOR</ds:SignatureValue><ds:KeyInfo><ds:X509Data><ds:X509Certificate>${certB64}</ds:X509Certificate></ds:X509Data></ds:KeyInfo><ds:Object>${props}</ds:Object></ds:Signature>`;
  const pai = o.pai ? (porId(doc, o.pai) ?? doc.getElementsByTagName(o.pai)[0] ?? null) : el;
  if (!pai) throw new Error(`onde pôr a assinatura (${o.pai}) não foi encontrado`);
  const sigNo = new DOMParser().parseFromString(esqueleto, "text/xml").documentElement!;
  pai.appendChild(doc.importNode(sigNo as unknown as Node, true));
  // reparse: os namespaces herdados ficam como o validador vai ver
  doc = new DOMParser().parseFromString(new XMLSerializer().serializeToString(doc as unknown as Node), "text/xml") as unknown as Document;
  // 3) digest das SignedProperties já no lugar
  const sp = porId(doc, idProps)!;
  const dig2 = b64sha256(canon(doc, sp, `//*[@Id='${idProps}']`));
  const sig = porId(doc, idAss)!;
  const digests = sig.getElementsByTagNameNS(NS.ds, "DigestValue");
  for (let i = 0; i < digests.length; i++) if (digests[i]!.textContent === "PROPS") digests[i]!.textContent = dig2;
  // 4) assina o SignedInfo canonicalizado
  const si = sig.getElementsByTagNameNS(NS.ds, "SignedInfo")[0]!;
  const siCanon = canon(doc, si, "//*[local-name()='SignedInfo']");
  const valor = createSign("RSA-SHA256").update(siCanon, "utf8").sign(cert.chavePem, "base64");
  sig.getElementsByTagNameNS(NS.ds, "SignatureValue")[0]!.textContent = valor;
  return new XMLSerializer().serializeToString(doc as unknown as Node);
}

/** Confere as assinaturas XMLDSig do documento (cada ds:Signature) com o certificado embutido. */
export function verificarXml(xml: string): { valida: boolean; titular: string }[] {
  const doc = new DOMParser().parseFromString(xml, "text/xml");
  const sigs = Array.from(doc.getElementsByTagNameNS(NS.ds, "Signature"));
  return sigs.map((s) => {
    const certB64 = s.getElementsByTagNameNS(NS.ds, "X509Certificate")[0]?.textContent?.replace(/\s+/g, "") ?? "";
    const pem = `-----BEGIN CERTIFICATE-----\n${certB64.replace(/(.{64})/g, "$1\n")}\n-----END CERTIFICATE-----\n`;
    let titular = "?";
    try {
      titular = String(forge.pki.certificateFromPem(pem).subject.getField("CN")?.value ?? "?");
    } catch {
      return { valida: false, titular };
    }
    const v = new SignedXml({ publicCert: pem });
    v.loadSignature(s);
    try {
      return { valida: v.checkSignature(xml), titular };
    } catch {
      return { valida: false, titular };
    }
  });
}
