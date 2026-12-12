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
export const createSign = soNaNuvem("createSign");
export const createVerify = soNaNuvem("createVerify");
export const verify = soNaNuvem("verify");
export const sign = soNaNuvem("sign");
export const createPublicKey = soNaNuvem("createPublicKey");
export const createPrivateKey = soNaNuvem("createPrivateKey");
export const createCipheriv = soNaNuvem("createCipheriv");
export const createDecipheriv = soNaNuvem("createDecipheriv");
export const generateKeyPairSync = soNaNuvem("generateKeyPairSync");
export class X509Certificate {
  constructor() {
    throw new Error("X509Certificate: só na nuvem.");
  }
}
export const webcrypto = globalThis.crypto;
export default { createHash, createHmac, randomBytes, randomUUID, randomInt, timingSafeEqual, scrypt, scryptSync, createSign, createVerify, verify, sign, createPublicKey, createPrivateKey, createCipheriv, createDecipheriv, generateKeyPairSync, X509Certificate, webcrypto };
