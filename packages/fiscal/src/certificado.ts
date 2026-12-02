import forge from "node-forge";

/**
 * Certificado A1 (PKCS#12). A senha só passa por aqui na memória: nunca vai para log, banco ou erro.
 */
export interface CertificadoA1 {
  chavePem: string;
  certPem: string;
  /** Base64 do certificado (DER), como vai no X509Certificate da assinatura. */
  certBase64: string;
  cnpj: string | null;
  titular: string;
  validoDe: Date;
  validoAte: Date;
  /** pfx reempacotado (DER, 3DES, com a cadeia) e senha, para o TLS mútuo com a SEFAZ. */
  pfx: Buffer;
  senha: string;
}

export class ErroCertificado extends Error {
  constructor(m: string) {
    super(m);
    this.name = "ErroCertificado";
  }
}

/** OID do CNPJ do titular no e-CNPJ ICP-Brasil (otherName 2.16.76.1.3.3). */
const OID_CNPJ = "2.16.76.1.3.3";

function cnpjDoCertificado(cert: forge.pki.Certificate, cn: string): string | null {
  const m = /:(\d{14})$/.exec(cn);
  if (m) return m[1]!;
  const san = cert.getExtension("subjectAltName") as { altNames?: { type: number; value: unknown }[] } | undefined;
  for (const a of san?.altNames ?? []) {
    if (a.type === 0 && typeof a.value === "string" && a.value.includes(OID_CNPJ)) {
      const d = /(\d{14})/.exec(a.value);
      if (d) return d[1]!;
    }
  }
  return null;
}

export function lerPfx(pfx: Buffer, senha: string): CertificadoA1 {
  let p12: forge.pkcs12.Pkcs12Pfx;
  try {
    p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(pfx.toString("binary")), false, senha);
  } catch {
    // não repassa a mensagem original: algumas versões ecoam parte da entrada
    throw new ErroCertificado("não abriu o certificado: senha errada ou arquivo inválido");
  }
  const chaves = p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag! })[forge.pki.oids.pkcs8ShroudedKeyBag!] ?? [];
  const certs = p12.getBags({ bagType: forge.pki.oids.certBag! })[forge.pki.oids.certBag!] ?? [];
  const chave = chaves[0]?.key;
  if (!chave) throw new ErroCertificado("certificado sem chave privada");
  // o certificado do titular é o que casa com a chave (o pfx às vezes traz a cadeia junto)
  const pub = forge.pki.setRsaPublicKey((chave as forge.pki.rsa.PrivateKey).n, (chave as forge.pki.rsa.PrivateKey).e);
  const doTitular = certs.map((b) => b.cert!).find((c) => c && forge.pki.publicKeyToPem(c.publicKey) === forge.pki.publicKeyToPem(pub));
  if (!doTitular) throw new ErroCertificado("certificado do titular não encontrado no arquivo");
  const cn = String(doTitular.subject.getField("CN")?.value ?? "");
  const der = forge.asn1.toDer(forge.pki.certificateToAsn1(doTitular)).getBytes();
  // O TLS do Node (OpenSSL 3) recusa alguns pfx de AC (BER, algoritmos antigos: "Unsupported PKCS12 PFX data", medido com
  // e-CNPJ Safeweb em 01/12/2026). Reempacota em DER com 3DES/SHA-1, que todo OpenSSL lê, com a cadeia junto.
  const cadeia = [doTitular, ...certs.map((b) => b.cert!).filter((c) => c && c !== doTitular)];
  const pfxTls = Buffer.from(forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(chave, cadeia, senha, { algorithm: "3des" })).getBytes(), "binary");
  return {
    chavePem: forge.pki.privateKeyToPem(chave),
    certPem: forge.pki.certificateToPem(doTitular),
    certBase64: forge.util.encode64(der),
    cnpj: cnpjDoCertificado(doTitular, cn),
    titular: cn,
    validoDe: doTitular.validity.notBefore,
    validoAte: doTitular.validity.notAfter,
    pfx: pfxTls,
    senha,
  };
}

/** Dias até vencer (negativo = vencido). */
export function diasParaVencer(c: Pick<CertificadoA1, "validoAte">, agora = new Date()): number {
  return Math.floor((c.validoAte.getTime() - agora.getTime()) / 86_400_000);
}

/** Gera um A1 autoassinado para testes (nunca serve na SEFAZ). */
export function certificadoDeTeste(cnpj = "65505647000110", senha = "teste"): Buffer {
  const chaves = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = chaves.publicKey;
  cert.serialNumber = "01";
  cert.validity.notBefore = new Date(Date.UTC(2026, 0, 1));
  cert.validity.notAfter = new Date(Date.UTC(2027, 0, 1));
  const attrs = [{ name: "commonName", value: `EMPRESA TESTE LTDA:${cnpj}` }, { name: "countryName", value: "BR" }];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.sign(chaves.privateKey, forge.md.sha256.create());
  const asn = forge.pkcs12.toPkcs12Asn1(chaves.privateKey, [cert], senha, { algorithm: "3des" });
  return Buffer.from(forge.asn1.toDer(asn).getBytes(), "binary");
}
