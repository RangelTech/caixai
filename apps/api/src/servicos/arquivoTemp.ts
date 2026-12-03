/**
 * Arquivos de passagem para o WhatsApp: o gateway de canais manda documento por URL (baixa e envia). O arquivo fica na
 * memória do servidor por 2 horas atrás de um token aleatório de 32 caracteres; depois some. Nada vai para o disco.
 */
import { randomBytes } from "node:crypto";

interface Guardado {
  nome: string;
  mime: string;
  bytes: Uint8Array;
  expira: number;
}

const VIDA_MS = 2 * 3600_000;
const LIMITE_BYTES = 25 * 1024 * 1024;

export function criarArquivosTemp(agora: () => number = Date.now) {
  const mapa = new Map<string, Guardado>();
  const limpar = () => {
    const t = agora();
    for (const [k, v] of mapa) if (v.expira <= t) mapa.delete(k);
  };
  return {
    /** Guarda e devolve o token (vai na URL pública). */
    guardar(bytes: Uint8Array, nome: string, mime: string): string {
      if (bytes.byteLength > LIMITE_BYTES) throw new Error("arquivo grande demais");
      limpar();
      const token = randomBytes(24).toString("base64url");
      mapa.set(token, { nome, mime, bytes, expira: agora() + VIDA_MS });
      return token;
    },
    pegar(token: string): Guardado | null {
      limpar();
      return mapa.get(token) ?? null;
    },
    tamanho: () => mapa.size,
  };
}

export type ArquivosTemp = ReturnType<typeof criarArquivosTemp>;

/** Nome de arquivo seguro (sem acento, sem barra), mantendo a extensão. */
export function nomeArquivo(nome: string, ext: string): string {
  const base = nome
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\w.-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase()
    .slice(0, 80);
  return `${base || "arquivo"}-${new Date().toISOString().slice(0, 10)}.${ext}`;
}
