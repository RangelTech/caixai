import type { Tx } from "@caixai/db";

/** Venda completa (itens, pagamentos, parcelas, operador, cliente) para tela, cupom e nota. */
export async function detalheVenda(tx: Tx, tenantId: string, id: string) {
  const v = await tx.selectFrom("venda").selectAll().where("tenant_id", "=", tenantId).where("id", "=", id).executeTakeFirst();
  if (!v) return null;
  const itens = await tx.selectFrom("venda_item").select(["id", "ordem", "produto_id", "codigo", "descricao", "unidade", "quantidade", "preco_unitario", "desconto", "total"]).where("tenant_id", "=", tenantId).where("venda_id", "=", id).orderBy("ordem").execute();
  const pagamentos = await tx.selectFrom("pagamento").select(["forma", "valor", "detalhe"]).where("tenant_id", "=", tenantId).where("venda_id", "=", id).execute();
  const titulos = await tx.selectFrom("titulo_receber").select(["parcela", "parcelas", "vencimento", "valor", "status"]).where("tenant_id", "=", tenantId).where("origem_id", "=", id).orderBy("parcela").execute();
  const operador = await tx.selectFrom("usuario").select("nome").where("id", "=", v.operador_id).executeTakeFirst();
  const cliente = v.cliente_id ? await tx.selectFrom("cliente").select(["nome", "documento"]).where("id", "=", v.cliente_id).executeTakeFirst() : undefined;
  const { versao: _v, sinc: _s, origem: _o, apagado_em: _a, ...limpo } = v;
  return { ...limpo, operador: operador?.nome ?? null, cliente: cliente ?? null, itens, pagamentos, titulos };
}
