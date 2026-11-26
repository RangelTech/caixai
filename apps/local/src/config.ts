import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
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
