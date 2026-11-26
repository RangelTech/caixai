import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * Cifra segredos guardados no banco (certificado A1, senha, CSC) com AES-256-GCM.
 * Formato: "v1:" + base64(iv 12 | tag 16 | dados). A chave (32 bytes) vem do ambiente, nunca do banco.
 */
export function cifrar(chave: Uint8Array, texto: string | Buffer): string {
  if (chave.length !== 32) throw new Error("chave de cifra precisa de 32 bytes");
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", chave, iv);
  const dados = Buffer.concat([c.update(typeof texto === "string" ? Buffer.from(texto, "utf8") : texto), c.final()]);
  return "v1:" + Buffer.concat([iv, c.getAuthTag(), dados]).toString("base64");
}

export function decifrar(chave: Uint8Array, cifrado: string): Buffer {
  if (!cifrado.startsWith("v1:")) throw new Error("formato de segredo desconhecido");
  const b = Buffer.from(cifrado.slice(3), "base64");
  const d = createDecipheriv("aes-256-gcm", chave, b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]);
}
