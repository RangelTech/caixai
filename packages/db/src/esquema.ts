/**
 * Schema ÚNICO do Caixaí (spec 67 §4). Daqui saem:
 *  - os tipos do Kysely (`Banco`), por inferência;
 *  - o DDL do Postgres (nuvem, com RLS) e do SQLite (instalado).
 *
 * Representação igual nos dois bancos, para a sincronização não converter nada:
 *  - dinheiro e quantidade: inteiro (centavos / milésimos);
 *  - momento: inteiro em ms desde 1970 (UTC);
 *  - booleano: inteiro 0/1;
 *  - json: texto.
 */

export type TipoColuna = "uuid" | "texto" | "inteiro" | "booleano" | "momento" | "json";

export interface Coluna {
  tipo: TipoColuna;
  nulo?: boolean;
  padrao?: string | number;
  unico?: boolean;
}

export interface Tabela {
  colunas: Record<string, Coluna>;
  /** Tem `tenant_id` + RLS no Postgres. */
  porTenant: boolean;
  /** Recebe as colunas de controle (criado_em, atualizado_em, versao, apagado_em, origem). */
  controle: boolean;
  indices?: readonly (readonly string[])[];
  unicos?: readonly (readonly string[])[];
}

const c = {
  uuid: { tipo: "uuid" },
  uuidNulo: { tipo: "uuid", nulo: true },
  texto: { tipo: "texto" },
  textoNulo: { tipo: "texto", nulo: true },
  inteiro: { tipo: "inteiro" },
  inteiroNulo: { tipo: "inteiro", nulo: true },
  sim: { tipo: "booleano", padrao: 1 },
  nao: { tipo: "booleano", padrao: 0 },
  momento: { tipo: "momento" },
  momentoNulo: { tipo: "momento", nulo: true },
  json: { tipo: "json" },
} as const satisfies Record<string, Coluna>;

export const ESQUEMA = {
  tenant: {
    porTenant: false,
    controle: true,
    colunas: { id: c.uuid, nome: c.texto, documento: c.textoNulo, plano: c.textoNulo, ativo: c.sim },
  },
  loja: {
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, nome: c.texto, cnpj: c.textoNulo, ie: c.textoNulo, im: c.textoNulo,
      regime: c.textoNulo, endereco_json: { tipo: "json", nulo: true }, telefone: c.textoNulo, ativa: c.sim,
    },
    indices: [["tenant_id"]],
  },
  usuario: {
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, nome: c.texto, email: c.texto, senha_hash: c.textoNulo,
      pin_hash: c.textoNulo, dono: c.nao, ativo: c.sim,
    },
    unicos: [["tenant_id", "email"]],
  },
  perfil: {
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, nome: c.texto, padrao: c.nao },
    unicos: [["tenant_id", "nome"]],
  },
  perfil_tela: {
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, perfil_id: c.uuid, tela: c.texto },
    unicos: [["perfil_id", "tela"]],
  },
  usuario_perfil: {
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, usuario_id: c.uuid, perfil_id: c.uuid },
    unicos: [["usuario_id", "perfil_id"]],
  },
  usuario_loja: {
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, usuario_id: c.uuid, loja_id: c.uuid },
    unicos: [["usuario_id", "loja_id"]],
  },
  terminal: {
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, nome: c.texto, chave_publica: c.texto,
      sistema: c.textoNulo, versao_app: c.textoNulo, servidor_loja: c.nao, visto_em: c.momentoNulo, ativo: c.sim,
    },
    indices: [["tenant_id", "loja_id"]],
  },
  login_indice: {
    // sem RLS: o login precisa achar a empresa pelo e-mail antes de saber o tenant
    porTenant: false,
    controle: false,
    colunas: { id: c.uuid, email: c.texto, tenant_id: c.uuid, usuario_id: c.uuid, criado_em: c.momento },
    unicos: [["email", "tenant_id"]],
  },
  sessao: {
    porTenant: true,
    controle: false,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, usuario_id: c.uuid, token_hash: c.texto, terminal_id: c.uuidNulo,
      criado_em: c.momento, expira_em: c.momento, revogada_em: c.momentoNulo,
    },
    unicos: [["token_hash"]],
  },
  verificador_local: {
    // só no instalado: permite entrar sem internet com a senha usada da última vez online. Nunca sincroniza.
    porTenant: false,
    controle: false,
    colunas: { id: c.uuid, tenant_id: c.uuid, email: c.texto, verificador: c.texto, atualizado_em: c.momento },
    unicos: [["tenant_id", "email"]],
  },
  evento_sync: {
    porTenant: true,
    controle: false,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, terminal_id: c.uuidNulo, seq: c.inteiro, tipo: c.texto, payload: c.json,
      hlc: c.texto, criado_em: c.momento, recebido_em: c.momentoNulo, resultado: c.textoNulo, motivo: c.textoNulo,
    },
    unicos: [["terminal_id", "seq"]],
    indices: [["tenant_id", "hlc"]],
  },
  cursor_sync: {
    porTenant: true,
    controle: false,
    colunas: { id: c.uuid, tenant_id: c.uuid, terminal_id: c.uuid, cursor: c.texto, atualizado_em: c.momento },
    unicos: [["terminal_id"]],
  },
  auditoria: {
    porTenant: true,
    controle: false,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuidNulo, usuario_id: c.uuidNulo, pela_ia: c.nao,
      autorizado_por: c.uuidNulo, tela: c.textoNulo, acao: c.texto, entidade: c.texto, entidade_id: c.uuidNulo,
      antes: { tipo: "json", nulo: true }, depois: { tipo: "json", nulo: true }, criado_em: c.momento,
    },
    indices: [["tenant_id", "criado_em"], ["entidade", "entidade_id"]],
  },
} as const satisfies Record<string, Tabela>;

export type NomeTabela = keyof typeof ESQUEMA;

export const COLUNAS_CONTROLE = {
  criado_em: c.momento,
  atualizado_em: c.momento,
  versao: c.texto,
  apagado_em: c.momentoNulo,
  origem: c.textoNulo,
  /** Carimbo da NUVEM quando ela gravou a linha (nulo no instalado = ainda não subiu). A descida ordena por ele. */
  sinc: c.textoNulo,
} as const satisfies Record<string, Coluna>;

// ---------- tipos inferidos (fonte única) ----------

type TsDe<C extends Coluna> = (C["tipo"] extends "inteiro" | "momento" | "booleano" ? number : string) | (C["nulo"] extends true ? null : never);

type ColunasDe<T extends Tabela> = T["colunas"] & (T["controle"] extends true ? typeof COLUNAS_CONTROLE : {});

export type Linha<N extends NomeTabela> = {
  [K in keyof ColunasDe<(typeof ESQUEMA)[N]>]: ColunasDe<(typeof ESQUEMA)[N]>[K] extends Coluna ? TsDe<ColunasDe<(typeof ESQUEMA)[N]>[K]> : never;
};

/** Interface de banco para o Kysely: `Kysely<Banco>`. */
export type Banco = { [N in NomeTabela]: Linha<N> };

export function colunasDe(nome: NomeTabela): Record<string, Coluna> {
  const t: Tabela = ESQUEMA[nome];
  return t.controle ? { ...t.colunas, ...COLUNAS_CONTROLE } : { ...t.colunas };
}
