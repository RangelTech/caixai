import forge from "node-forge";
import { describe, expect, it } from "vitest";
import { seloDoPfx, selarPdf, textoParaPdf, verificarPdf } from "../src/index.js";

describe("selo a partir do PFX (com cadeia)", () => {
  it("lê titular e cadeia e sela; senha errada não abre", async () => {
    const mk = (cn: string, chavePub: forge.pki.PublicKey, emissor: string, assinante: forge.pki.PrivateKey) => {
      const c = forge.pki.createCertificate();
      c.publicKey = chavePub;
      c.serialNumber = String(Math.floor(Math.random() * 1e6) + 10);
      c.validity.notBefore = new Date(Date.now() - 864e5);
      c.validity.notAfter = new Date(Date.now() + 365 * 864e5);
      c.setSubject([{ name: "commonName", value: cn }]);
      c.setIssuer([{ name: "commonName", value: emissor }]);
      c.sign(assinante, forge.md.sha256.create());
      return c;
    };
    const ac = forge.pki.rsa.generateKeyPair(2048);
    const raiz = mk("AC TESTE", ac.publicKey, "AC TESTE", ac.privateKey);
    const kt = forge.pki.rsa.generateKeyPair(2048);
    const tit = mk("EMPRESA TESTE:12345678000199", kt.publicKey, "AC TESTE", ac.privateKey);
    const pfx = Buffer.from(forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(kt.privateKey, [tit, raiz], "s3nha", { algorithm: "3des" })).getBytes(), "binary");
    const s = seloDoPfx(pfx, "s3nha");
    expect(s.titular).toBe("EMPRESA TESTE:12345678000199");
    expect(s.cadeiaPem).toHaveLength(1);
    const pdf = await selarPdf(await textoParaPdf("T", "Texto de teste com mais de vinte letras.", { emissor: "E", codigo: "C" }), s, { nome: "E", motivo: "m" });
    expect(verificarPdf(pdf).assinaturas[0]).toMatchObject({ valida: true, titular: "EMPRESA TESTE:12345678000199" });
    expect(() => seloDoPfx(pfx, "errada")).toThrow();
  }, 60_000);
});
