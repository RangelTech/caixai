import type { Tx } from "@caixai/db";
import { sql } from "kysely";

/** Sessão de caixa aberta deste computador (instalado) ou desta pessoa (navegador). */
export async function sessaoAberta(tx: Tx, tenantId: string, usuarioId: string, loja: string, terminal: string | null) {
  let q = tx.selectFrom("caixa_sessao").selectAll().where("tenant_id", "=", tenantId).where("loja_id", "=", loja).where("status", "=", "aberta").where("apagado_em", "is", null);
  q = terminal ? q.where("terminal_id", "=", terminal) : q.where("terminal_id", "is", null).where("usuario_id", "=", usuarioId);
  return q.executeTakeFirst();
}

/** Quanto cada cliente deve (títulos não cancelados, valor − baixas). */
export async function emAbertoPorCliente(tx: Tx, tenantId: string, ids: readonly string[]): Promise<Map<string, number>> {
  if (!ids.length) return new Map();
  const tit = await tx
    .selectFrom("titulo_receber")
    .select(["cliente_id", sql<string>`coalesce(sum(valor), 0)`.as("v")])
    .where("tenant_id", "=", tenantId)
    .where("cliente_id", "in", ids)
    .where("status", "<>", "cancelado")
    .where("apagado_em", "is", null)
    .groupBy("cliente_id")
    .execute();
  const pag = await tx
    .selectFrom("baixa as b")
    .innerJoin("titulo_receber as t", "t.id", "b.titulo_id")
    .select(["b.cliente_id", sql<string>`coalesce(sum(b.valor), 0)`.as("v")])
    .where("b.tenant_id", "=", tenantId)
    .where("b.cliente_id", "in", ids)
    .where("t.status", "<>", "cancelado")
    .groupBy("b.cliente_id")
    .execute();
  const pago = new Map(pag.map((x) => [x.cliente_id, Number(x.v)]));
  return new Map(tit.map((x) => [x.cliente_id, Math.max(Number(x.v) - (pago.get(x.cliente_id) ?? 0), 0)]));
}
