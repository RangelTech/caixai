import { createHash, createVerify, X509Certificate } from "node:crypto";
import forge from "node-forge";
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFString } from "pdf-lib";

/**
 * Selo PAdES (baseline B-B) com certificado A1 (spec 92 §4.3 e §6.4): CMS destacado (ETSI.CAdES.detached), SHA-256,
 * atributos assinados contentType, messageDigest e signingCertificateV2 (sem signingTime, como pede o PAdES; a hora vai
 * no /M). Com uma TSA configurada, vai também o carimbo do tempo RFC 3161 sobre a assinatura (nível B-T): só o hash sai
 * para a TSA. Sem LTV nesta versão.
 */

const OID = {
  data: "1.2.840.113549.1.7.1",
  signedData: "1.2.840.113549.1.7.2",
  contentType: "1.2.840.113549.1.9.3",
  messageDigest: "1.2.840.113549.1.9.4",
  signingCertificateV2: "1.2.840.113549.1.9.16.2.47",
  sha256: "2.16.840.1.101.3.4.2.1",
  rsaEncryption: "1.2.840.113549.1.1.1",
  signatureTimeStampToken: "1.2.840.113549.1.9.16.2.14",
  tstInfo: "1.2.840.113549.1.9.16.1.4",
};
const { asn1 } = forge;
const seq = (v: forge.asn1.Asn1[]) => asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, v);
const set = (v: forge.asn1.Asn1[]) => asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SET, true, v);
const oid = (o: string) => asn1.create(asn1.Class.UNIVERSAL, asn1.Type.OID, false, asn1.oidToDer(o).getBytes());
const octet = (bytes: string) => asn1.create(asn1.Class.UNIVERSAL, asn1.Type.OCTETSTRING, false, bytes);
const int = (n: number) => asn1.create(asn1.Class.UNIVERSAL, asn1.Type.INTEGER, false, asn1.integerToDer(n).getBytes());
const nulo = () => asn1.create(asn1.Class.UNIVERSAL, asn1.Type.NULL, false, "");
const algSha256 = () => seq([oid(OID.sha256)]);
const der = (a: forge.asn1.Asn1) => asn1.toDer(a).getBytes();
/** existe no forge, falta nos tipos */
const dnAsn1 = (dn: forge.pki.Certificate["issuer"]) => (forge.pki as unknown as { distinguishedNameToAsn1(d: unknown): forge.asn1.Asn1 }).distinguishedNameToAsn1(dn);

export interface CertificadoSelo {
  chavePem: string;
  certPem: string;
  /** cadeia (intermediárias) em PEM, opcional */
  cadeiaPem?: string[];
}

/** Pede o carimbo do tempo de um hash SHA-256 a uma TSA (RFC 3161). Devolve o TimeStampToken (ContentInfo) em DER. */
export type Carimbador = (hashSha256: Buffer) => Promise<Buffer>;

/** TimeStampReq: versão 1, messageImprint (SHA-256), nonce e certReq (a TSA manda o certificado dela no token). */
export function pedidoCarimbo(hash: Buffer, nonce: Buffer): Buffer {
  const req = seq([
    int(1),
    seq([algSha256(), octet(hash.toString("binary"))]),
    asn1.create(asn1.Class.UNIVERSAL, asn1.Type.INTEGER, false, nonce.toString("binary")),
    asn1.create(asn1.Class.UNIVERSAL, asn1.Type.BOOLEAN, false, String.fromCharCode(0xff)),
  ]);
  return Buffer.from(der(req), "binary");
}

const doDer = (b: Buffer) => (asn1.fromDer as unknown as (b: string, o: { parseAllBytes: boolean }) => forge.asn1.Asn1)(b.toString("binary"), { parseAllBytes: false });

/** Lê o TSTInfo de um TimeStampToken: o hash carimbado e a hora (genTime). */
export function lerCarimbo(token: Buffer | forge.asn1.Asn1): { hash: Buffer; quando: Date } {
  const ci = Buffer.isBuffer(token) ? doDer(token) : token;
  const sd = (ci.value[1] as forge.asn1.Asn1).value[0] as forge.asn1.Asn1;
  const encap = (sd.value as forge.asn1.Asn1[])[2]!;
  const conteudo = ((encap.value as forge.asn1.Asn1[])[1]!.value as forge.asn1.Asn1[])[0]!;
  const tst = doDer(Buffer.from(conteudo.value as string, "binary"));
  const campos = tst.value as forge.asn1.Asn1[];
  const imprint = campos[2]!.value as forge.asn1.Asn1[];
  const gen = String(campos[4]!.value);
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})/.exec(gen);
  if (!m) throw new Error("carimbo sem hora");
  return { hash: Buffer.from(imprint[1]!.value as string, "binary"), quando: new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!)) };
}

/** Carimbador HTTP (RFC 3161 sobre HTTP): POST application/timestamp-query. Confere status e o hash devolvido. */
export function carimbadorHttp(url: string, f: typeof fetch = fetch): Carimbador {
  return async (hash) => {
    const r = await f(url, { method: "POST", headers: { "content-type": "application/timestamp-query" }, body: new Uint8Array(pedidoCarimbo(hash, createHash("sha256").update(String(Math.random()) + Date.now()).digest().subarray(0, 8))), signal: AbortSignal.timeout(15_000) });
    if (!r.ok) throw new Error(`TSA respondeu ${r.status}`);
    const resp = doDer(Buffer.from(await r.arrayBuffer()));
    const status = Number(forge.util.bytesToHex((((resp.value[0] as forge.asn1.Asn1).value as forge.asn1.Asn1[])[0]!.value as string)) || "0");
    if (status > 1 || !resp.value[1]) throw new Error(`TSA recusou o carimbo (status ${status})`);
    const token = Buffer.from(der(resp.value[1] as forge.asn1.Asn1), "binary");
    if (!lerCarimbo(token).hash.equals(hash)) throw new Error("TSA carimbou outro hash");
    return token;
  };
}

/** CMS SignedData destacado sobre os bytes cobertos (o ByteRange do PDF). */
export function cmsDestacado(conteudo: Uint8Array, cert: CertificadoSelo, carimbo?: Buffer | ((assinatura: Buffer) => Buffer)): Buffer {
  const c = forge.pki.certificateFromPem(cert.certPem);
  const chave = forge.pki.privateKeyFromPem(cert.chavePem) as forge.pki.rsa.PrivateKey;
  const certDer = der(forge.pki.certificateToAsn1(c));
  const cadeia = (cert.cadeiaPem ?? []).map((p) => forge.pki.certificateToAsn1(forge.pki.certificateFromPem(p)));
  const digest = createHash("sha256").update(conteudo).digest().toString("binary");
  const hashCert = createHash("sha256").update(Buffer.from(certDer, "binary")).digest().toString("binary");
  const issuerSerial = () => seq([dnAsn1(c.issuer), asn1.create(asn1.Class.UNIVERSAL, asn1.Type.INTEGER, false, forge.util.hexToBytes(c.serialNumber))]);
  const atributos = [
    seq([oid(OID.contentType), set([oid(OID.data)])]),
    seq([oid(OID.messageDigest), set([octet(digest)])]),
    // SigningCertificateV2 { certs SEQUENCE OF ESSCertIDv2 { certHash (sha256 é o padrão), issuerSerial } }
    seq([oid(OID.signingCertificateV2), set([seq([seq([seq([octet(hashCert), seq([seq([asn1.create(asn1.Class.CONTEXT_SPECIFIC, 4, true, [dnAsn1(c.issuer)])]), asn1.create(asn1.Class.UNIVERSAL, asn1.Type.INTEGER, false, forge.util.hexToBytes(c.serialNumber))])])])])])]),
  ];
  // assina o DER do SET dos atributos (com a etiqueta SET, não a [0] IMPLICIT)
  const md = forge.md.sha256.create();
  md.update(der(set(atributos)));
  const assinatura = chave.sign(md);
  // carimbo do tempo (B-T): atributo não assinado com o TimeStampToken sobre o valor da assinatura
  const token = typeof carimbo === "function" ? carimbo(Buffer.from(assinatura, "binary")) : carimbo;
  const signerInfo = seq([
    int(1),
    issuerSerial(),
    algSha256(),
    asn1.create(asn1.Class.CONTEXT_SPECIFIC, 0, true, atributos),
    seq([oid(OID.rsaEncryption), nulo()]),
    octet(assinatura),
    ...(token ? [asn1.create(asn1.Class.CONTEXT_SPECIFIC, 1, true, [seq([oid(OID.signatureTimeStampToken), set([doDer(token)])])])] : []),
  ]);
  const signedData = seq([
    int(1),
    set([algSha256()]),
    seq([oid(OID.data)]),
    asn1.create(asn1.Class.CONTEXT_SPECIFIC, 0, true, [forge.pki.certificateToAsn1(c), ...cadeia]),
    set([signerInfo]),
  ]);
  return Buffer.from(der(seq([oid(OID.signedData), asn1.create(asn1.Class.CONTEXT_SPECIFIC, 0, true, [signedData])])), "binary");
}

const TAM_ASSINATURA = 32768; // bytes reservados no /Contents (hex = o dobro)

/** Sela o PDF (assinatura invisível de aprovação). Devolve o PDF novo; o original não muda. */
export async function selarPdf(pdf: Uint8Array, cert: CertificadoSelo, o: { nome: string; motivo: string; local?: string; quando?: Date; carimbador?: Carimbador }): Promise<Uint8Array> {
  const doc = await PDFDocument.load(pdf, { updateMetadata: false });
  const quando = o.quando ?? new Date();
  const ctx = doc.context;
  const sig = ctx.obj({
    Type: "Sig",
    Filter: "Adobe.PPKLite",
    SubFilter: "ETSI.CAdES.detached",
    ByteRange: PDFArray.withContext(ctx),
    Contents: PDFHexString.of("0".repeat(TAM_ASSINATURA * 2)),
    Reason: PDFString.of(o.motivo),
    Name: PDFString.of(o.nome),
    Location: PDFString.of(o.local ?? "Brasil"),
    M: PDFString.fromDate(quando),
  }) as PDFDict;
  // ByteRange com espaço fixo para os números
  const br = sig.get(PDFName.of("ByteRange")) as PDFArray;
  for (const n of [0, 9999999999, 9999999999, 9999999999]) br.push(PDFNumber.of(n));
  const sigRef = ctx.register(sig);
  const pagina = doc.getPage(0);
  const widget = ctx.obj({ Type: "Annot", Subtype: "Widget", FT: "Sig", Rect: [0, 0, 0, 0], V: sigRef, T: PDFString.of(`Assinatura ${Date.now()}`), F: 132, P: pagina.ref });
  const widgetRef = ctx.register(widget);
  const annots = pagina.node.lookup(PDFName.of("Annots"));
  if (annots instanceof PDFArray) annots.push(widgetRef);
  else pagina.node.set(PDFName.of("Annots"), ctx.obj([widgetRef]));
  const acro = doc.catalog.lookup(PDFName.of("AcroForm"));
  if (acro instanceof PDFDict) {
    const f = acro.lookup(PDFName.of("Fields"));
    if (f instanceof PDFArray) f.push(widgetRef);
    else acro.set(PDFName.of("Fields"), ctx.obj([widgetRef]));
    acro.set(PDFName.of("SigFlags"), PDFNumber.of(3));
  } else doc.catalog.set(PDFName.of("AcroForm"), ctx.obj({ Fields: [widgetRef], SigFlags: 3 }));

  const bytes = Buffer.from(await doc.save({ useObjectStreams: false }));
  // acha o /ByteRange e o /Contents reservados
  const txt = bytes.toString("latin1");
  const iBr = txt.lastIndexOf("/ByteRange [");
  const fimBr = txt.indexOf("]", iBr);
  // o /Contents reservado é o único com TAM*2 zeros
  const contIni = txt.indexOf(`<${"0".repeat(TAM_ASSINATURA * 2)}>`);
  const contFim = contIni + TAM_ASSINATURA * 2 + 2;
  if (iBr < 0 || contIni < 0) throw new Error("não achei o espaço da assinatura no PDF");
  const byteRange = [0, contIni, contFim, bytes.length - contFim];
  const brTxt = `/ByteRange [${byteRange.join(" ")}`;
  const original = txt.slice(iBr, fimBr);
  if (brTxt.length > original.length) throw new Error("ByteRange maior que o espaço reservado");
  bytes.write(brTxt.padEnd(original.length, " "), iBr, "latin1");
  const coberto = Buffer.concat([bytes.subarray(0, contIni), bytes.subarray(contFim)]);
  // carimbo: precisa do valor da assinatura; assina uma vez para obtê-lo (RSA PKCS#1 v1.5 é determinístico)
  let token: Buffer | undefined;
  if (o.carimbador) {
    let assinatura: Buffer | null = null;
    cmsDestacado(coberto, cert, (sig) => ((assinatura = sig), undefined) as unknown as Buffer);
    token = await o.carimbador(createHash("sha256").update(assinatura!).digest());
  }
  const cms = cmsDestacado(coberto, cert, token);
  if (cms.length > TAM_ASSINATURA) throw new Error("assinatura maior que o espaço reservado");
  bytes.write(cms.toString("hex").padEnd(TAM_ASSINATURA * 2, "0"), contIni + 1, "latin1");
  return new Uint8Array(bytes);
}

export interface ResultadoVerificacao {
  assinaturas: { valida: boolean; titular: string; cobreTudo: boolean; motivo: string | null; carimbo?: { quando: Date; confere: boolean } | null }[];
}

/** Confere cada assinatura do PDF: o hash dos bytes cobertos bate com o messageDigest e a assinatura RSA confere. */
export function verificarPdf(pdf: Uint8Array): ResultadoVerificacao {
  const b = Buffer.from(pdf);
  const txt = b.toString("latin1");
  const out: ResultadoVerificacao["assinaturas"] = [];
  const re = /\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/g;
  for (let m = re.exec(txt); m; m = re.exec(txt)) {
    const [a, l1, c, l2] = m.slice(1).map(Number) as [number, number, number, number];
    const coberto = Buffer.concat([b.subarray(a, a + l1), b.subarray(c, c + l2)]);
    const hex = txt.slice(a + l1 + 1, c - 1);
    try {
      // o espaço reservado vem completado com zeros: lê só o primeiro objeto DER
      const cms = (asn1.fromDer as unknown as (b: string, o: { parseAllBytes: boolean }) => forge.asn1.Asn1)(forge.util.hexToBytes(hex), { parseAllBytes: false });
      const sd = (cms.value[1] as forge.asn1.Asn1).value[0] as forge.asn1.Asn1;
      const partes = sd.value as forge.asn1.Asn1[];
      const certs = (partes.find((x) => x.tagClass === asn1.Class.CONTEXT_SPECIFIC && x.type === 0)!.value as forge.asn1.Asn1[]);
      const signer = ((partes.at(-1)!.value as forge.asn1.Asn1[])[0]!.value) as forge.asn1.Asn1[];
      const attrs = signer.find((x) => x.tagClass === asn1.Class.CONTEXT_SPECIFIC && x.type === 0)!;
      // o valor da assinatura é o último OCTET STRING (depois dele pode vir o [1] com o carimbo do tempo)
      const sigEl = [...signer].reverse().find((x) => x.tagClass === asn1.Class.UNIVERSAL && x.type === asn1.Type.OCTETSTRING)!;
      const assinatura = Buffer.from(sigEl.value as string, "binary");
      const naoAssinados = signer.find((x) => x.tagClass === asn1.Class.CONTEXT_SPECIFIC && x.type === 1);
      let carimbo: { quando: Date; confere: boolean } | null = null;
      if (naoAssinados) {
        const attr = (naoAssinados.value as forge.asn1.Asn1[]).find((x) => asn1.derToOid((x.value as forge.asn1.Asn1[])[0]!.value as string) === OID.signatureTimeStampToken);
        if (attr) {
          const lido = lerCarimbo(((attr.value as forge.asn1.Asn1[])[1]!.value as forge.asn1.Asn1[])[0]!);
          carimbo = { quando: lido.quando, confere: lido.hash.equals(createHash("sha256").update(assinatura).digest()) };
        }
      }
      const md = (attrs.value as forge.asn1.Asn1[]).find((x) => asn1.derToOid((x.value as forge.asn1.Asn1[])[0]!.value as string) === OID.messageDigest)!;
      const digestAssinado = (((md.value as forge.asn1.Asn1[])[1]!.value as forge.asn1.Asn1[])[0]!.value) as string;
      const certPem = forge.pki.certificateToPem(forge.pki.certificateFromAsn1(certs[0]!));
      const x = new X509Certificate(certPem);
      const digestOk = Buffer.from(digestAssinado, "binary").equals(createHash("sha256").update(coberto).digest());
      const setDer = Buffer.from(der(set(attrs.value as forge.asn1.Asn1[])), "binary");
      const sigOk = createVerify("sha256").update(setDer).verify(x.publicKey, assinatura);
      out.push({ carimbo, valida: digestOk && sigOk, titular: x.subject.split("\n").find((l) => l.startsWith("CN="))?.slice(3) ?? x.subject, cobreTudo: c + l2 === b.length, motivo: !digestOk ? "o documento mudou depois de assinado" : !sigOk ? "assinatura não confere com o certificado" : null });
    } catch {
      out.push({ valida: false, titular: "?", cobreTudo: false, motivo: "assinatura ilegível", carimbo: null });
    }
  }
  return { assinaturas: out };
}

/** Certificado autoassinado SÓ para testes e desenvolvimento (nunca vale como ICP-Brasil). */
export function gerarCertificadoDeTeste(cn: string): CertificadoSelo {
  const k = forge.pki.rsa.generateKeyPair(2048);
  const c = forge.pki.createCertificate();
  c.publicKey = k.publicKey;
  c.serialNumber = "01";
  c.validity.notBefore = new Date(Date.now() - 864e5);
  c.validity.notAfter = new Date(Date.now() + 365 * 864e5);
  c.setSubject([{ name: "commonName", value: cn }]);
  c.setIssuer([{ name: "commonName", value: `${cn} (teste)` }]);
  c.sign(k.privateKey, forge.md.sha256.create());
  return { chavePem: forge.pki.privateKeyToPem(k.privateKey), certPem: forge.pki.certificateToPem(c) };
}

/** Lê um PFX (A1) para selar: chave, certificado do titular e a cadeia (intermediárias) que vem junto. */
export function seloDoPfx(pfx: Uint8Array, senha: string): CertificadoSelo & { titular: string; validoAte: Date } {
  const p12 = forge.pkcs12.pkcs12FromAsn1(asn1.fromDer(Buffer.from(pfx).toString("binary")), false, senha);
  const chave = (p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag! })[forge.pki.oids.pkcs8ShroudedKeyBag!] ?? [])[0]?.key as forge.pki.rsa.PrivateKey | undefined;
  if (!chave) throw new Error("certificado sem chave privada");
  const certs = (p12.getBags({ bagType: forge.pki.oids.certBag! })[forge.pki.oids.certBag!] ?? []).map((b) => b.cert!).filter(Boolean);
  const pub = forge.pki.publicKeyToPem(forge.pki.setRsaPublicKey(chave.n, chave.e));
  const titular = certs.find((c) => forge.pki.publicKeyToPem(c.publicKey) === pub);
  if (!titular) throw new Error("certificado do titular não encontrado");
  return {
    chavePem: forge.pki.privateKeyToPem(chave),
    certPem: forge.pki.certificateToPem(titular),
    cadeiaPem: certs.filter((c) => c !== titular).map((c) => forge.pki.certificateToPem(c)),
    titular: String(titular.subject.getField("CN")?.value ?? ""),
    validoAte: titular.validity.notAfter,
  };
}
