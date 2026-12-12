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
  /** Função escolhida na ativação (spec 81 item 12): vale até a linha do terminal chegar pela sincronização. */
  funcao?: string;
}

export interface GuardaConfig {
  ler(): ConfigLocal | null;
  gravar(c: ConfigLocal): void;
  /** Desativa este computador (fraude): apaga a configuração. */
  apagar?(): void;
}

export function configEmMemoria(inicial: ConfigLocal | null = null): GuardaConfig {
  let c = inicial;
  return { ler: () => c, gravar: (n) => void (c = n), apagar: () => void (c = null) };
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
    apagar() {
      rmSync(caminho, { force: true });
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

/** Trava do caixa (assinatura vencida ou computador desconhecido). Sem rede vale a última; ao conectar, a nuvem decide de novo. */
export interface Bloqueio {
  motivo: "assinatura" | "fraude";
  mensagem: string;
  checkout?: Record<string, string> | null;
  plano?: string | null;
  em: number;
}
export interface GuardaBloqueio {
  ler(): Bloqueio | null;
  gravar(b: Bloqueio | null): void;
}
export function bloqueioEmMemoria(): GuardaBloqueio {
  let b: Bloqueio | null = null;
  return { ler: () => b, gravar: (n) => void (b = n) };
}
export function bloqueioEmArquivo(caminho: string): GuardaBloqueio {
  return {
    ler() {
      try {
        return JSON.parse(readFileSync(caminho, "utf-8")) as Bloqueio;
      } catch {
        return null;
      }
    },
    gravar(b) {
      if (!b) return void rmSync(caminho, { force: true });
      mkdirSync(dirname(caminho), { recursive: true });
      writeFileSync(caminho, JSON.stringify(b), { mode: 0o600 });
    },
  };
}

/** Aparelhos (celulares, outros computadores) que a nuvem já validou: a loja aceita sem internet por 30 dias (spec 97 B3). */
export interface GuardaAparelhos {
  ler(): Record<string, number>;
  gravar(v: Record<string, number>): void;
}
export function aparelhosEmArquivo(caminho: string): GuardaAparelhos {
  return {
    ler() {
      try {
        return JSON.parse(readFileSync(caminho, "utf-8")) as Record<string, number>;
      } catch {
        return {};
      }
    },
    gravar(v) {
      mkdirSync(dirname(caminho), { recursive: true });
      writeFileSync(caminho, JSON.stringify(v), { mode: 0o600 });
    },
  };
}
export function aparelhosEmMemoria(): GuardaAparelhos {
  let v: Record<string, number> = {};
  return { ler: () => v, gravar: (n) => void (v = n) };
}

/** Este computador como servidor da loja na rede (spec 97 B3): escolhido na tela Aparelhos, vale ao reiniciar. */
export interface GuardaRede {
  ler(): { servidor_loja: boolean };
  gravar(v: { servidor_loja: boolean }): void;
}
export function redeEmArquivo(caminho: string): GuardaRede {
  return {
    ler() {
      try {
        return { servidor_loja: !!(JSON.parse(readFileSync(caminho, "utf-8")) as { servidor_loja?: boolean }).servidor_loja };
      } catch {
        return { servidor_loja: false };
      }
    },
    gravar(v) {
      mkdirSync(dirname(caminho), { recursive: true });
      writeFileSync(caminho, JSON.stringify(v));
    },
  };
}
export function redeEmMemoria(): GuardaRede {
  let v = { servidor_loja: false };
  return { ler: () => v, gravar: (n) => void (v = n) };
}

/** Endereço do servidor da loja que este aparelho usa sem internet (lido do QR do computador da loja). */
export interface GuardaRedeLoja {
  ler(): { url: string | null };
  gravar(v: { url: string | null }): void;
}
export function redeLojaEmMemoria(): GuardaRedeLoja {
  let v: { url: string | null } = { url: null };
  return { ler: () => v, gravar: (n) => void (v = n) };
}
export function redeLojaEmArquivo(caminho: string): GuardaRedeLoja {
  return {
    ler() {
      try {
        const j = JSON.parse(readFileSync(caminho, "utf-8")) as { url?: unknown };
        return { url: typeof j.url === "string" ? j.url : null };
      } catch {
        return { url: null };
      }
    },
    gravar(v) {
      writeFileSync(caminho, JSON.stringify(v));
    },
  };
}
