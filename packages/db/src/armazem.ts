import { RelogioHibrido, relogio } from "@caixai/core";
import type { Kysely, Transaction } from "kysely";
import type { Dialeto } from "./ddl.js";
import type { Banco } from "./esquema.js";
import { emTenant } from "./postgres.js";

export type Tx = Transaction<Banco>;

/**
 * Contrato único de acesso a dados: a API não sabe se está na nuvem (Postgres + RLS)
 * ou no instalado (SQLite). Toda query de empresa ainda filtra `tenant_id` explicitamente
 * (defesa em profundidade): no SQLite não há RLS, e na nuvem o RLS é a segunda barreira.
 */
export interface Armazem {
  readonly dialeto: Dialeto;
  readonly db: Kysely<Banco>;
  /** Nó do relógio (id do terminal, ou "nuvem"). */
  readonly no: string;
  readonly relogio: RelogioHibrido;
  agora(): number;
  /** Transação com o tenant fixado (na nuvem: papel da app + RLS). */
  emTenant<T>(tenantId: string, fn: (tx: Tx) => Promise<T>): Promise<T>;
  /** Transação sem tenant: só cadastro de empresa e índice de login. */
  semTenant<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
  /** Colunas de controle para um registro novo ou alterado. */
  controle(): { criado_em: number; atualizado_em: number; versao: string; apagado_em: null; origem: string };
  fechar(): Promise<void>;
}

export interface OpcoesArmazem {
  no: string;
  agora?: () => number;
  aoFechar?: () => Promise<void>;
}

export function criarArmazem(dialeto: Dialeto, db: Kysely<Banco>, o: OpcoesArmazem): Armazem {
  const agora = o.agora ?? Date.now;
  const rel = new RelogioHibrido(o.no, agora);
  return {
    dialeto,
    db,
    no: o.no,
    relogio: rel,
    agora,
    emTenant: (tenantId, fn) => (dialeto === "postgres" ? emTenant(db, tenantId, fn) : db.transaction().execute(fn)),
    semTenant: (fn) => db.transaction().execute(fn),
    controle() {
      const t = agora();
      return { criado_em: t, atualizado_em: t, versao: relogio.serializar(rel.tick()), apagado_em: null, origem: o.no };
    },
    async fechar() {
      await db.destroy();
      await o.aoFechar?.();
    },
  };
}
