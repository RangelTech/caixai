// O calço do node:crypto (o que roda dentro do app) tem que dar o mesmo resultado que o Node (o que roda na nuvem).
import * as n from "node:crypto";
import { describe, expect, it } from "vitest";
import * as c from "../src/calcos/crypto.js";

const msg = Buffer.from("caixai-licenca:terminal:1");
describe("calço do crypto = Node", () => {
  it("Ed25519: a nuvem (Node) confere o que o aparelho assina, e o contrário", () => {
    const { publicKey, privateKey } = c.generateKeyPairSync("ed25519");
    const pub = publicKey.export({ type: "spki", format: "pem" }) as string;
    const priv = privateKey.export({ type: "pkcs8", format: "pem" }) as string;
    expect(n.verify(null, msg, n.createPublicKey(pub), c.sign(null, msg, c.createPrivateKey(priv)))).toBe(true);
    expect(n.createPrivateKey(priv).asymmetricKeyType).toBe("ed25519");
    const nk = n.generateKeyPairSync("ed25519");
    expect(c.verify(null, msg, c.createPublicKey(nk.publicKey.export({ type: "spki", format: "pem" }) as string), n.sign(null, msg, nk.privateKey))).toBe(true);
  });
  it("hash, HMAC, base64url, scrypt e comparação em tempo constante", () => {
    expect(c.createHash("sha256").update("abc").digest("hex")).toBe(n.createHash("sha256").update("abc").digest("hex"));
    expect(c.createHmac("sha256", "k").update("abc").digest("base64url")).toBe(n.createHmac("sha256", "k").update("abc").digest("base64url"));
    expect(c.scryptSync("senha", "sal", 32, { N: 1024 }).equals(n.scryptSync("senha", "sal", 32, { N: 1024 }))).toBe(true);
    expect(c.randomBytes(18).toString("base64url")).toMatch(/^[A-Za-z0-9_-]{24}$/);
    expect(c.timingSafeEqual(Buffer.from("aa"), Buffer.from("aa"))).toBe(true);
    expect(c.timingSafeEqual(Buffer.from("aa"), Buffer.from("ab"))).toBe(false);
  });
  it("RSA (NFC-e de contingência no aparelho): assinatura idêntica à do Node e conferência cruzada", () => {
    const { privateKey, publicKey } = n.generateKeyPairSync("rsa", { modulusLength: 2048 });
    const priv = privateKey.export({ type: "pkcs8", format: "pem" }) as string;
    const pub = publicKey.export({ type: "spki", format: "pem" }) as string;
    const info = "<SignedInfo>nota 35261212345678000190650010000000011000000019</SignedInfo>";
    for (const alg of ["RSA-SHA1", "RSA-SHA256"]) {
      const doApp = c.createSign(alg).update(info).sign(priv, "base64");
      expect(doApp).toBe(n.createSign(alg).update(info).sign(priv, "base64"));
      expect(n.createVerify(alg).update(info).verify(pub, doApp, "base64")).toBe(true);
      expect(c.createVerify(alg).update(info).verify(pub, doApp, "base64")).toBe(true);
      expect(c.createVerify(alg).update(info + "x").verify(pub, doApp, "base64")).toBe(false);
    }
  });
});
