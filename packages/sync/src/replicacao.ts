import type { Tela } from "@caixai/core";
import type { NomeTabela } from "@caixai/db";

/**
 * O que sincroniza, em que sentido e com que proteção (spec 67 §6.4).
 * Tabela fora desta lista não sobe nem desce.
 */
export interface RegraReplicacao {
  /** Tela exigida de quem envia linhas desta tabela. */
  tela: Tela;
  /** O instalado pode enviar alterações desta tabela. */
  sobe: boolean;
  /** Colunas que NUNCA descem para os terminais; ao subir, nulo não apaga o valor da nuvem. */
  segredos?: readonly string[];
  /** Colunas que o terminal não altera: na atualização vale o da nuvem; na criação, o padrão. */
  protegidas?: Readonly<Record<string, string | number | null>>;
}

export const REPLICACAO: Partial<Record<NomeTabela, RegraReplicacao>> = {
  loja: { tela: "empresa_lojas", sobe: true },
  perfil: { tela: "usuarios_perfis", sobe: true, protegidas: { padrao: 0 } },
  perfil_tela: { tela: "usuarios_perfis", sobe: true },
  usuario: { tela: "usuarios_perfis", sobe: true, segredos: ["senha_hash"], protegidas: { dono: 0 } },
  usuario_perfil: { tela: "usuarios_perfis", sobe: true },
  usuario_loja: { tela: "usuarios_perfis", sobe: true },
  terminal: { tela: "terminais", sobe: false },
};

/** Ordem de aplicação: pais antes dos filhos. */
export const ORDEM_TABELAS: NomeTabela[] = ["loja", "perfil", "perfil_tela", "usuario", "usuario_perfil", "usuario_loja", "terminal"];

export function regraDe(tabela: string): RegraReplicacao | undefined {
  return (REPLICACAO as Record<string, RegraReplicacao | undefined>)[tabela];
}

export interface LinhaSync {
  tabela: NomeTabela;
  dados: Record<string, unknown>;
}

export type ResultadoLinha =
  | { id: string; tabela: string; resultado: "aceito"; sinc: string }
  | { id: string; tabela: string; resultado: "ignorado"; sinc: string; motivo: "versao_antiga" }
  | { id: string; tabela: string; resultado: "recusado"; motivo: string };
