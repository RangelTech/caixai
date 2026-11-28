import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** O que o instalado guarda sobre si depois da ativação. */
export interface ConfigLocal {
  nuvem_url: string;
  tenant_id: string;
  empresa: string;
  loja_id: string;
  terminal_id: string;
  /** Token do terminal na nuvem. No app Tauri, passa para o cofre do sistema (Windows Credential Manager / Keychain). */
  token_terminal: string;
  /** Chave privada Ed25519 do terminal (PEM). */
  chave_privada: string;
  ativado_em: number;
}

export interface GuardaConfig {
  ler(): ConfigLocal | null;
  gravar(c: ConfigLocal): void;
}

export function configEmMemoria(inicial: ConfigLocal | null = null): GuardaConfig {
  let c = inicial;
  return { ler: () => c, gravar: (n) => void (c = n) };
}

/** Arquivo JSON na pasta de dados do app; gravação atômica (escreve ao lado e renomeia). */
export function configEmArquivo(caminho: string): GuardaConfig {
  return {
    ler() {
      try {
        return JSON.parse(readFileSync(caminho, "utf-8")) as ConfigLocal;
      } catch {
        return null;
      }
    },
    gravar(c) {
      mkdirSync(dirname(caminho), { recursive: true });
      const tmp = `${caminho}.tmp`;
      writeFileSync(tmp, JSON.stringify(c, null, 2), { encoding: "utf-8", mode: 0o600 });
      renameSync(tmp, caminho);
    },
  };
}

/** Kit de contingência da NFC-e (cópia do certificado e do CSC que a nuvem entrega a este caixa). */
export interface KitGuardado {
  kit: import("@caixai/api").KitContingencia;
  recebido_em: number;
}

export interface GuardaKit {
  ler(): KitGuardado | null;
  gravar(k: KitGuardado | null): void;
}

export function kitEmMemoria(): GuardaKit {
  let k: KitGuardado | null = null;
  return { ler: () => k, gravar: (n) => void (k = n) };
}

/**
 * Arquivo cifrado (AES-256-GCM) na pasta de dados. A chave sai da chave privada do terminal (config.json):
 * copiar só o kit para outro computador não abre o certificado.
 */
export function kitEmArquivo(caminho: string, segredo: () => string | null): GuardaKit {
  const chave = () => {
    const s = segredo();
    return s ? createHash("sha256").update(`caixai-kit:${s}`).digest() : null;
  };
  return {
    ler() {
      const k = chave();
      if (!k) return null;
      try {
        const b = readFileSync(caminho);
        const d = createDecipheriv("aes-256-gcm", k, b.subarray(0, 12));
        d.setAuthTag(b.subarray(12, 28));
        return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8")) as KitGuardado;
      } catch {
        return null;
      }
    },
    gravar(n) {
      const k = chave();
      if (!n || !k) {
        rmSync(caminho, { force: true });
        return;
      }
      const iv = randomBytes(12);
      const c = createCipheriv("aes-256-gcm", k, iv);
      const corpo = Buffer.concat([c.update(JSON.stringify(n), "utf8"), c.final()]);
      mkdirSync(dirname(caminho), { recursive: true });
      const tmp = `${caminho}.tmp`;
      writeFileSync(tmp, Buffer.concat([iv, c.getAuthTag(), corpo]), { mode: 0o600 });
      renameSync(tmp, caminho);
    },
  };
}
