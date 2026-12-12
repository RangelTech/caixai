/**
 * Calço do `node:crypto` para a API rodar dentro do app (navegador/Web Worker), em JS puro (@noble/hashes).
 * Cobre o que a API usa no dia a dia: aleatórios, sha256/sha1/md5, HMAC, comparação em tempo constante, uuid, scrypt.
 * Assinatura/cifra com certificado ficam fora: chamar dá erro claro ("só na nuvem"); a NFC-e de contingência no
 * aparelho assina por outro caminho (prova 6).
 */
import { Buffer } from "./buffer64url.js";
import { hmac } from "@noble/hashes/hmac";
import { md5, sha1 } from "@noble/hashes/legacy";
import { sha256, sha512 } from "@noble/hashes/sha2";
import { scrypt as scryptNoble } from "@noble/hashes/scrypt";
import { ed25519 } from "@noble/curves/ed25519";

type Dado = string | Uint8Array;
const algoritmo = (a: string) => {
  const n = a.toLowerCase().replace("-", "");
  if (n === "sha256") return sha256;
  if (n === "sha1") return sha1;
  if (n === "md5") return md5;
  if (n === "sha512") return sha512;
  throw new Error(`Hash ${a} indisponível no app.`);
};
const bytes = (d: Dado, enc?: string): Uint8Array => (typeof d === "string" ? Buffer.from(d, (enc as BufferEncoding) ?? "utf8") : d);
const saida = (b: Uint8Array, enc?: string) => (enc ? Buffer.from(b).toString(enc as BufferEncoding) : Buffer.from(b));

function acumulador(fim: (dados: Uint8Array) => Uint8Array) {
  const partes: Uint8Array[] = [];
  const obj = {
    update(d: Dado, enc?: string) {
      partes.push(bytes(d, enc));
      return obj;
    },
    digest(enc?: string) {
      return saida(fim(Buffer.concat(partes)), enc);
    },
  };
  return obj;
}

export function createHash(a: string) {
  const h = algoritmo(a);
  return acumulador((d) => h(d));
}
export function createHmac(a: string, chave: Dado) {
  const h = algoritmo(a);
  return acumulador((d) => hmac(h, bytes(chave), d));
}
export function randomBytes(n: number, cb?: (e: Error | null, b: Buffer) => void) {
  const b = Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(n)));
  if (cb) cb(null, b);
  return b;
}
export function randomUUID() {
  return globalThis.crypto.randomUUID();
}
export function randomInt(min: number, max?: number) {
  const [lo, hi] = max === undefined ? [0, min] : [min, max];
  const faixa = hi - lo;
  const v = new Uint32Array(1);
  globalThis.crypto.getRandomValues(v);
  return lo + (v[0]! % faixa);
}
export function timingSafeEqual(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) throw new RangeError("Input buffers must have the same byte length");
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a[i]! ^ b[i]!;
  return r === 0;
}
type OpScrypt = { N?: number; r?: number; p?: number; cost?: number; blockSize?: number; parallelization?: number; maxmem?: number };
const opScrypt = (o: OpScrypt = {}) => ({ N: o.N ?? o.cost ?? 16384, r: o.r ?? o.blockSize ?? 8, p: o.p ?? o.parallelization ?? 1 });
export function scryptSync(senha: Dado, sal: Dado, tamanho: number, o?: OpScrypt) {
  return Buffer.from(scryptNoble(bytes(senha), bytes(sal), { ...opScrypt(o), dkLen: tamanho }));
}
export function scrypt(senha: Dado, sal: Dado, tamanho: number, a: OpScrypt | ((e: Error | null, k: Buffer) => void), b?: (e: Error | null, k: Buffer) => void) {
  const cb = (typeof a === "function" ? a : b)!;
  const o = typeof a === "function" ? undefined : a;
  try {
    cb(null, scryptSync(senha, sal, tamanho, o));
  } catch (e) {
    cb(e as Error, Buffer.alloc(0));
  }
}
const soNaNuvem = (nome: string) => () => {
  throw new Error(`${nome}: só na nuvem (o app repassa esta operação à nuvem).`);
};
// ---- Ed25519 (chave do aparelho: ativação e assinatura de pedidos), nos formatos PEM do Node ----
const SPKI = Buffer.from("302a300506032b6570032100", "hex");
const PKCS8 = Buffer.from("302e020100300506032b657004220420", "hex");
const NL = String.fromCharCode(10);
const pem = (rotulo: string, der: Uint8Array) => `-----BEGIN ${rotulo}-----${NL}${(Buffer.from(der).toString("base64").match(/.{1,64}/g) ?? []).join(NL)}${NL}-----END ${rotulo}-----${NL}`;
const dePem = (texto: string) => Buffer.from(texto.replace(/-----[^-]+-----/g, "").replace(/\s+/g, ""), "base64");
interface ChaveEd { tipo: "privada" | "publica"; bytes: Uint8Array; asymmetricKeyType: "ed25519"; export(o?: { type?: string; format?: string }): string | Buffer }
const chave = (tipo: "privada" | "publica", bytes: Uint8Array): ChaveEd => ({
  tipo, bytes, asymmetricKeyType: "ed25519",
  export(o) {
    const der = Buffer.concat([tipo === "privada" ? PKCS8 : SPKI, Buffer.from(bytes)]);
    return o?.format === "pem" ? pem(tipo === "privada" ? "PRIVATE KEY" : "PUBLIC KEY", der) : der;
  },
});
export function generateKeyPairSync(tipo: string) {
  if (tipo !== "ed25519") throw new Error(`generateKeyPairSync(${tipo}): no app só ed25519.`);
  const priv = ed25519.utils.randomPrivateKey();
  return { privateKey: chave("privada", priv), publicKey: chave("publica", ed25519.getPublicKey(priv)) };
}
export function createPrivateKey(k: string | { key: string }) {
  const der = dePem(typeof k === "string" ? k : k.key);
  if (der.length !== PKCS8.length + 32 || !der.subarray(0, PKCS8.length).equals(PKCS8)) throw new Error("createPrivateKey: no app só ed25519 (PKCS8).");
  return chave("privada", der.subarray(PKCS8.length));
}
export function createPublicKey(k: string | { key: string } | ChaveEd) {
  if (typeof k === "object" && "tipo" in k) return k.tipo === "publica" ? k : chave("publica", ed25519.getPublicKey(k.bytes));
  const der = dePem(typeof k === "string" ? k : k.key);
  return chave("publica", der.subarray(der.length - 32));
}
export function sign(_alg: null | undefined | string, dados: Uint8Array, k: ChaveEd | string) {
  const c = typeof k === "string" ? createPrivateKey(k) : k;
  return Buffer.from(ed25519.sign(dados, c.bytes));
}
export function verify(_alg: null | undefined | string, dados: Uint8Array, k: ChaveEd | string, assinatura: Uint8Array) {
  const c = typeof k === "string" ? createPublicKey(k) : k.tipo === "privada" ? createPublicKey(k) : k;
  return ed25519.verify(assinatura, dados, c.bytes);
}
export const createSign = soNaNuvem("createSign");
export const createVerify = soNaNuvem("createVerify");
export const createCipheriv = soNaNuvem("createCipheriv");
export const createDecipheriv = soNaNuvem("createDecipheriv");
export class X509Certificate {
  constructor() {
    throw new Error("X509Certificate: só na nuvem.");
  }
}
export const webcrypto = globalThis.crypto;
export default { createHash, createHmac, randomBytes, randomUUID, randomInt, timingSafeEqual, scrypt, scryptSync, createSign, createVerify, verify, sign, createPublicKey, createPrivateKey, createCipheriv, createDecipheriv, generateKeyPairSync, X509Certificate, webcrypto };
