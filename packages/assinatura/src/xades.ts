import { createHash, createSign, createVerify } from "node:crypto";
import { DOMParser, XMLSerializer } from "@xmldom/xmldom";
import forge from "node-forge";
import { C14nCanonicalization, findAncestorNs } from "xml-crypto";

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
const XPATH = "http://www.w3.org/TR/1999/REC-xpath-19991116";

export interface CertXml { chavePem: string; certPem: string }

/** Acha o elemento pelo atributo Id. */
function porId(doc: Document, id: string): Element | null {
  const todos = doc.getElementsByTagName("*");
  for (let i = 0; i < todos.length; i++) if (todos[i]!.getAttribute("Id") === id || todos[i]!.getAttribute("id") === id) return todos[i]!;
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
export interface OpcoesXades { pai?: string; quando?: Date; politica?: { oid: string; uri: string; hash: string } | null; independente?: boolean }

/** Assina com a chave em mãos (A1). */
export function assinarXades(xml: string, idElemento: string, cert: CertXml, o: OpcoesXades = {}): string {
  const p = prepararXades(xml, idElemento, cert.certPem, o);
  return p.concluir(createSign("RSA-SHA256").update(p.assinarIsto, "utf8").sign(cert.chavePem, "base64"));
}

/**
 * Prepara a assinatura sem a chave (A3 em token: quem assina é o app instalado). Devolve o texto canônico do SignedInfo
 * (assinar com RSA-SHA256/PKCS#1) e a função que põe o valor no lugar. O XML preparado é texto: dá para guardar e
 * concluir depois (concluirXadesPreparado).
 */
export function prepararXades(xml: string, idElemento: string, certPem: string, o: OpcoesXades = {}): { assinarIsto: string; xmlPreparado: string; idAssinatura: string; concluir: (valorBase64: string) => string } {
  const c = forge.pki.certificateFromPem(certPem);
  const certDer = Buffer.from(forge.asn1.toDer(forge.pki.certificateToAsn1(c)).getBytes(), "binary");
  // várias assinaturas sobre o mesmo elemento (reitor, secretário, IES): cada uma com Id próprio (xs:ID é único)
  const ja = (xml.match(/<(?:\w+:)?Signature[\s>]/g) ?? []).length;
  const idAss = `Assinatura${ja + 1}-${idElemento}`;
  const idProps = `SignedProperties${ja + 1}-${idElemento}`;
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
  // independente: o digest ignora TODAS as assinaturas do elemento (transform XPath do XMLDSig), para que reitor,
  // secretário e IES assinem o mesmo nó sem uma quebrar a outra
  const alvo = o.independente ? semAssinaturas(el) : el;
  const dig1 = b64sha256(canon(doc, alvo, `//*[@Id='${idElemento}' or @id='${idElemento}']`));
  const transforms = o.independente ? `<ds:Transform Algorithm="${XPATH}"><ds:XPath>not(ancestor-or-self::ds:Signature)</ds:XPath></ds:Transform>` : `<ds:Transform Algorithm="${ENVELOPED}"></ds:Transform>`;
  // 2) esqueleto da assinatura dentro do documento
  const certB64 = certDer.toString("base64");
  const esqueleto = `<ds:Signature xmlns:ds="${NS.ds}" Id="${idAss}"><ds:SignedInfo><ds:CanonicalizationMethod Algorithm="${C14N}"></ds:CanonicalizationMethod><ds:SignatureMethod Algorithm="${RSA_SHA256}"></ds:SignatureMethod><ds:Reference URI="#${idElemento}"><ds:Transforms>${transforms}<ds:Transform Algorithm="${C14N}"></ds:Transform></ds:Transforms><ds:DigestMethod Algorithm="${SHA256}"></ds:DigestMethod><ds:DigestValue>${dig1}</ds:DigestValue></ds:Reference><ds:Reference Type="http://uri.etsi.org/01903#SignedProperties" URI="#${idProps}"><ds:Transforms><ds:Transform Algorithm="${C14N}"></ds:Transform></ds:Transforms><ds:DigestMethod Algorithm="${SHA256}"></ds:DigestMethod><ds:DigestValue>PROPS</ds:DigestValue></ds:Reference></ds:SignedInfo><ds:SignatureValue>VALOR</ds:SignatureValue><ds:KeyInfo><ds:X509Data><ds:X509Certificate>${certB64}</ds:X509Certificate></ds:X509Data></ds:KeyInfo><ds:Object>${props}</ds:Object></ds:Signature>`;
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
  const siCanon = canon(doc, si, `//*[@Id='${idAss}']/*[local-name()='SignedInfo']`);
  const xmlPreparado = new XMLSerializer().serializeToString(doc as unknown as Node);
  return { assinarIsto: siCanon, xmlPreparado, idAssinatura: idAss, concluir: (valor: string) => concluirXadesPreparado(xmlPreparado, idAss, valor) };
}

/** Põe o valor da assinatura (base64) na ds:Signature preparada. */
export function concluirXadesPreparado(xmlPreparado: string, idAssinatura: string, valorBase64: string): string {
  const doc = new DOMParser().parseFromString(xmlPreparado, "text/xml") as unknown as Document;
  const sig = porId(doc, idAssinatura);
  if (!sig) throw new Error("assinatura preparada não encontrada");
  sig.getElementsByTagNameNS(NS.ds, "SignatureValue")[0]!.textContent = valorBase64;
  return new XMLSerializer().serializeToString(doc as unknown as Node);
}

/** Cópia do elemento sem nenhuma ds:Signature dentro (o que o transform XPath not(ancestor-or-self::ds:Signature) vê). */
function semAssinaturas(el: Element): Element {
  const c = el.cloneNode(true) as Element;
  for (const s of Array.from(c.getElementsByTagNameNS(NS.ds, "Signature"))) s.parentNode?.removeChild(s);
  return c;
}

/**
 * Confere cada ds:Signature: os digests de cada Reference (com os transforms enveloped, XPath "sem assinaturas" e C14N)
 * e a assinatura RSA-SHA256 do SignedInfo com o certificado embutido. Feito à mão pelo mesmo motivo da assinatura.
 */
export function verificarXml(xml: string): { valida: boolean; titular: string; motivo?: string }[] {
  const doc = new DOMParser().parseFromString(xml, "text/xml") as unknown as Document;
  const sigs = Array.from(doc.getElementsByTagNameNS(NS.ds, "Signature"));
  return sigs.map((s) => {
    const certB64 = s.getElementsByTagNameNS(NS.ds, "X509Certificate")[0]?.textContent?.replace(/\s+/g, "") ?? "";
    const pem = `-----BEGIN CERTIFICATE-----\n${(certB64.match(/.{1,64}/g) ?? []).join("\n")}\n-----END CERTIFICATE-----\n`;
    let titular = "?";
    try {
      titular = String(forge.pki.certificateFromPem(pem).subject.getField("CN")?.value ?? "?");
    } catch {
      return { valida: false, titular };
    }
    try {
      const idSig = s.getAttribute("Id") ?? "";
      const si = s.getElementsByTagNameNS(NS.ds, "SignedInfo")[0]!;
      for (const r of Array.from(si.getElementsByTagNameNS(NS.ds, "Reference"))) {
        const id = (r.getAttribute("URI") ?? "").replace(/^#/, "");
        const alvo = porId(doc, id);
        if (!alvo) return { valida: false, titular };
        const tr = Array.from(r.getElementsByTagNameNS(NS.ds, "Transform")).map((t) => t.getAttribute("Algorithm"));
        let no = alvo;
        if (tr.includes(XPATH)) no = semAssinaturas(alvo);
        else if (tr.includes(ENVELOPED)) {
          no = alvo.cloneNode(true) as Element;
          for (const x of Array.from(no.getElementsByTagNameNS(NS.ds, "Signature"))) if (x.getAttribute("Id") === idSig) x.parentNode?.removeChild(x);
        }
        const dig = b64sha256(canon(doc, no, `//*[@Id='${id}' or @id='${id}']`));
        if (dig !== r.getElementsByTagNameNS(NS.ds, "DigestValue")[0]?.textContent) return { valida: false, titular, motivo: `digest de #${id}` };
      }
      const siCanon = canon(doc, si, `//*[@Id='${idSig}']/*[local-name()='SignedInfo']`);
      const valor = Buffer.from((s.getElementsByTagNameNS(NS.ds, "SignatureValue")[0]?.textContent ?? "").replace(/\s+/g, ""), "base64");
      const ok = createVerify("RSA-SHA256").update(siCanon, "utf8").verify(pem, valor);
      return ok ? { valida: true, titular } : { valida: false, titular, motivo: "assinatura do SignedInfo" };
    } catch (e) {
      return { valida: false, titular, motivo: `erro: ${(e as Error).message}` };
    }
  });
}
