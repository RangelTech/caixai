/**
 * Farmácia na venda (spec 73 §8.5): o que é medicamento controlado, de quais lotes sai (FEFO) e a receita retida.
 * Só entra em ação para produtos com cadastro de farmácia; os demais seguem como sempre.
 */
import { alocarLotes, conferirReceita344, type DadosReceita, type SaldoLote } from "@caixai/core";
import type { Tx } from "@caixai/db";
import { sql } from "kysely";
import { ErroApi } from "../erros.js";

export interface RegraFarmacia {
  controla_lote: boolean;
  retem_receita: boolean;
  lista_344: string | null;
}

export interface ReceitaVenda extends DadosReceita {
  produto_id: string;
  tipo_receita?: string | undefined;
  paciente_documento?: string | null | undefined;
  comprador?: string | null | undefined;
  comprador_documento?: string | null | undefined;
  numero_notificacao?: string | null | undefined;
  comprador_tipo_doc?: string | null | undefined;
  comprador_orgao?: string | null | undefined;
  comprador_uf?: string | null | undefined;
  veterinario?: boolean | undefined;
  uso_prolongado?: boolean | null | undefined;
  paciente_idade?: number | null | undefined;
  paciente_unidade_idade?: 1 | 2 | null | undefined;
  paciente_sexo?: 1 | 2 | null | undefined;
  cid?: string | null | undefined;
}

export async function regrasFarmacia(tx: Tx, tenantId: string, produtoIds: readonly string[]): Promise<Map<string, RegraFarmacia>> {
  if (!produtoIds.length) return new Map();
  const rs = await tx.selectFrom("produto_farmacia").select(["produto_id", "controla_lote", "retem_receita", "lista_344"]).where("tenant_id", "=", tenantId).where("apagado_em", "is", null).where("produto_id", "in", [...new Set(produtoIds)]).execute();
  return new Map(rs.map((r) => [r.produto_id, { controla_lote: r.controla_lote === 1, retem_receita: r.retem_receita === 1, lista_344: r.lista_344 }]));
}

/** Saldo de cada lote do produto na loja (soma dos movimentos com o lote). */
export async function saldosLotes(tx: Tx, tenantId: string, loja: string, produtoId: string): Promise<SaldoLote[]> {
  const lotes = await tx.selectFrom("estoque_lote").select(["id", "lote", "validade"]).where("tenant_id", "=", tenantId).where("loja_id", "=", loja).where("produto_id", "=", produtoId).where("apagado_em", "is", null).execute();
  if (!lotes.length) return [];
  const somas = await tx
    .selectFrom("estoque_mov")
    .select(["lote_id", sql<string>`coalesce(sum(quantidade), 0)`.as("saldo")])
    .where("tenant_id", "=", tenantId)
    .where("loja_id", "=", loja)
    .where("lote_id", "in", lotes.map((l) => l.id))
    .where("apagado_em", "is", null)
    .groupBy("lote_id")
    .execute();
  const m = new Map(somas.map((x) => [x.lote_id, Number(x.saldo)]));
  return lotes.map((l) => ({ lote_id: l.id, lote: l.lote, validade: l.validade, saldo: m.get(l.id) ?? 0 }));
}

/** Confere as receitas da venda: todo item que retém receita precisa de uma, válida. */
export function conferirReceitasVenda(itens: { produto_id: string; descricao: string }[], regras: Map<string, RegraFarmacia>, receitas: ReceitaVenda[] | undefined, hoje: string) {
  for (const it of itens) {
    const r = regras.get(it.produto_id);
    if (!r?.retem_receita) continue;
    const rec = receitas?.find((x) => x.produto_id === it.produto_id);
    if (!rec) throw new ErroApi(422, "receita_obrigatoria", `${it.descricao} retém receita: informe os dados da receita.`, { produto_id: it.produto_id });
    const erro = conferirReceita344(rec, r.lista_344, hoje);
    if (erro) throw new ErroApi(422, "receita_invalida", `${it.descricao}: ${erro}`, { produto_id: it.produto_id });
  }
}

/** Divide a saída do produto entre os lotes (FEFO). Lote vencido bloqueia a venda. */
export async function saidasPorLote(tx: Tx, tenantId: string, loja: string, produtoId: string, descricao: string, quantidade: number, hoje: string): Promise<{ lote_id: string | null; quantidade: number }[]> {
  const r = alocarLotes(await saldosLotes(tx, tenantId, loja, produtoId), quantidade, hoje);
  if (r.vencido) throw new ErroApi(409, "lote_vencido", `${descricao}: o estoque que sobra é do lote ${r.vencido.lote}, vencido em ${r.vencido.validade.split("-").reverse().join("/")}. Separe o vencido e não venda.`, { produto_id: produtoId });
  return [...r.saidas, ...(r.resto > 0 ? [{ lote_id: null, quantidade: r.resto }] : [])];
}
