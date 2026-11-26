import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";

/** scrypt existe igual no Node e no Bun (servidor local compilado), sem módulo nativo. */
function scrypt(senha: string, sal: Buffer, n: number, r: number, p: number): Promise<Buffer> {
  return new Promise((ok, erro) =>
    scryptCb(senha.normalize("NFKC"), sal, 32, { N: n, r, p, maxmem: 64 * 1024 * 1024 }, (e, k) => (e ? erro(e) : ok(k))),
  );
}

const N = 16384;
const R = 8;
const P = 1;

export async function hashSenha(senha: string): Promise<string> {
  const sal = randomBytes(16);
  const k = await scrypt(senha, sal, N, R, P);
  return `scrypt$${N}$${R}$${P}$${sal.toString("base64url")}$${k.toString("base64url")}`;
}

export async function conferirSenha(senha: string, guardado: string | null): Promise<boolean> {
  // sem hash guardado: faz o trabalho igual, para não revelar pelo tempo de resposta
  const partes = (guardado ?? HASH_FALSO).split("$");
  if (partes.length !== 6 || partes[0] !== "scrypt") return false;
  const [, n, r, p, sal, k] = partes as [string, string, string, string, string, string];
  const esperado = Buffer.from(k, "base64url");
  const calculado = await scrypt(senha, Buffer.from(sal, "base64url"), Number(n), Number(r), Number(p));
  return guardado !== null && esperado.length === calculado.length && timingSafeEqual(esperado, calculado);
}

const HASH_FALSO = `scrypt$${N}$${R}$${P}$${Buffer.alloc(16).toString("base64url")}$${Buffer.alloc(32).toString("base64url")}`;

export function validarSenhaNova(senha: string): string | null {
  if (senha.length < 8) return "A senha precisa ter pelo menos 8 caracteres.";
  if (senha.length > 200) return "Senha longa demais.";
  return null;
}

/** Token de sessão: "cx1.<tenant>.<segredo>". O tenant no token deixa achar a sessão dentro do RLS. */
export function gerarToken(tenantId: string): { token: string; hash: string } {
  const token = `cx1.${tenantId}.${randomBytes(32).toString("base64url")}`;
  return { token, hash: hashToken(token) };
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function tenantDoToken(token: string): string | null {
  const m = /^cx1\.([0-9a-f-]{36})\.[A-Za-z0-9_-]{43}$/.exec(token);
  return m ? (m[1] as string) : null;
}
