/**
 * Troca e devolução de itens de uma venda (spec 99 §8, lacuna da spec 97): o cliente volta com parte (ou tudo) do que
 * comprou; o estoque volta e o valor vira **vale-troca** (crédito da loja com código, usado como forma de pagamento
 * "vale_troca" numa venda nova) ou **dinheiro de volta** (sai da gaveta como sangria com o motivo, ou Pix/cartão
 * estornados por fora e só registrados). A venda original continua concluída; a nota dela não muda: se precisar, a nota de
 * devolução é feita em Notas (a tela avisa).
 */
import { exigirTela, uuidv7 } from "@caixai/core";
import type { Tx } from "@caixai/db";
import { randomBytes } from "node:crypto";
import { sql } from "kysely";
import { z } from "zod";
import type { Contexto, Sessao } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { autorizar } from "../servicos/autorizacao.js";
import { sessaoAberta } from "../servicos/caixa.js";
import { auditar } from "../servicos/empresa.js";
import { travarSequencia } from "../servicos/trava.js";

/** Vale vale 180 dias (prazo comum no varejo; o cliente vê a data no comprovante). */
export const VALIDADE_VALE_MS = 180 * 86_400_000;
const LETRAS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // sem 0/O e 1/I, para ditar sem erro
export const novoCodigoVale = () => "VT" + [...randomBytes(6)].map((b) => LETRAS[b % LETRAS.length]).join("");

const Autorizacao = z.object({ usuario_id: z.uuid(), pin: z.string().regex(/^\d{4,8}$/) }).optional();
const Entrada = z.object({
  itens: z.array(z.object({ item_id: z.uuid(), quantidade: z.number().int().min(1) })).min(1).max(200),
  destino: z.enum(["vale", "dinheiro", "pix", "cartao", "outro"]),
  motivo: z.string().trim().min(3, "Diga o motivo da troca.").max(200),
  /** produto com defeito/aberto não volta para a venda (vai para perda). Padrão: volta ao estoque. */
  voltar_estoque: z.boolean().default(true),
  autorizacao: Autorizacao,
});

/** Quanto de cada item da venda já voltou em trocas anteriores (para não devolver duas vezes). */
export async function devolvidoPorItem(tx: Tx, tenantId: string, vendaId: string): Promise<Map<string, number>> {
  const l = await tx
    .selectFrom("troca_item as ti")
    .innerJoin("troca as t", "t.id", "ti.troca_id")
    .select(["ti.venda_item_id", "ti.quantidade"])
    .where("ti.tenant_id", "=", tenantId)
    .where("t.venda_id", "=", vendaId)
    .execute();
  const m = new Map<string, number>();
  for (const x of l) m.set(x.venda_item_id, (m.get(x.venda_item_id) ?? 0) + x.quantidade);
  return m;
}

/** Vale pelo código: saldo, validade, de quem é. null = não existe (ou cancelado). */
export async function valePorCodigo(tx: Tx, tenantId: string, codigo: string) {
  return (
    (await tx
      .selectFrom("vale_troca")
      .select(["id", "loja_id", "codigo", "cliente_id", "valor", "saldo", "valido_ate", "momento"])
      .where("tenant_id", "=", tenantId)
      .where("codigo", "=", codigo.trim().toUpperCase())
      .where("cancelado_em", "is", null)
      .executeTakeFirst()) ?? null
  );
}

export function registrarTrocas({ a, rota, corpo, idDaRota, terminalLocal }: Contexto) {
  rota("POST", "/v1/vendas/:id/troca", { tela: "vendas" }, async (c) => {
    const s = c.get("sessao");
    const vendaId = idDaRota(c);
    const e = await corpo(c, Entrada);
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const v = await tx.selectFrom("venda").select(["id", "loja_id", "numero", "status", "cliente_id"]).where("tenant_id", "=", s.tenantId).where("id", "=", vendaId).executeTakeFirst();
      if (!v) throw naoEncontrado("Venda");
      exigirTela(s.acesso, "vendas", v.loja_id);
      if (v.status !== "concluida") throw new ErroApi(409, "venda_cancelada", "Venda cancelada não tem troca.");
      await travarSequencia(tx, "troca", s.tenantId, vendaId);
      const itensVenda = await tx.selectFrom("venda_item").select(["id", "produto_id", "descricao", "quantidade", "total"]).where("tenant_id", "=", s.tenantId).where("venda_id", "=", vendaId).execute();
      const ja = await devolvidoPorItem(tx, s.tenantId, vendaId);
      const linhas: { item: (typeof itensVenda)[number]; quantidade: number; valor: number }[] = [];
      for (const it of e.itens) {
        const item = itensVenda.find((x) => x.id === it.item_id);
        if (!item) throw new ErroApi(422, "item_inexistente", "Esse item não é desta venda.");
        if (linhas.some((l) => l.item.id === item.id)) throw new ErroApi(422, "item_repetido", "Item repetido na troca.");
        const resta = item.quantidade - (ja.get(item.id) ?? 0);
        if (it.quantidade > resta) throw new ErroApi(422, "quantidade_maior", resta > 0 ? `De "${item.descricao}" ainda dá para devolver ${resta / 1000}.` : `"${item.descricao}" já foi devolvido.`);
        // valor proporcional ao que foi pago no item (com o desconto dele); a última unidade leva o arredondamento
        const valor = it.quantidade === resta ? item.total - Math.round((item.total * (ja.get(item.id) ?? 0)) / item.quantidade) : Math.round((item.total * it.quantidade) / item.quantidade);
        linhas.push({ item, quantidade: it.quantidade, valor });
      }
      const total = linhas.reduce((x, l) => x + l.valor, 0);
      if (total <= 0) throw new ErroApi(422, "sem_valor", "Nada a devolver.");

      // dinheiro de volta sai da gaveta deste caixa (precisa estar aberto e ter o dinheiro) e pede gerente como a sangria
      let autorizadoPor: string | null = null;
      if (e.destino !== "vale") autorizadoPor = await autorizar(tx, s, v.loja_id, e.autorizacao, "Devolver dinheiro ao cliente");
      const trocaId = uuidv7();
      const numero = Number(
        (await (tx as unknown as { selectFrom: (t: string) => any }).selectFrom("troca").select(sql<string>`coalesce(max(numero), 0)`.as("n")).where("tenant_id", "=", s.tenantId).where("loja_id", "=", v.loja_id).executeTakeFirst())?.n ?? 0,
      ) + 1;
      if (e.destino === "dinheiro") {
        const sessao = await sessaoAberta(tx, s.tenantId, s.usuarioId, v.loja_id, terminalLocal());
        if (!sessao) throw new ErroApi(409, "caixa_fechado", "Para devolver em dinheiro, abra o caixa (o dinheiro sai da gaveta).");
        await tx.insertInto("caixa_mov").values({ id: uuidv7(), tenant_id: s.tenantId, sessao_id: sessao.id, tipo: "sangria", valor: total, motivo: `Devolução da venda nº ${v.numero} (troca nº ${numero})`, usuario_id: s.usuarioId, autorizado_por: autorizadoPor, momento: a.agora(), ...a.controle() }).execute();
      }
      let vale: { id: string; codigo: string; valido_ate: number } | null = null;
      if (e.destino === "vale") {
        let codigo = novoCodigoVale();
        for (let i = 0; i < 5 && (await valePorCodigo(tx, s.tenantId, codigo)); i++) codigo = novoCodigoVale();
        vale = { id: uuidv7(), codigo, valido_ate: a.agora() + VALIDADE_VALE_MS };
        await tx.insertInto("vale_troca").values({ id: vale.id, tenant_id: s.tenantId, loja_id: v.loja_id, codigo, cliente_id: v.cliente_id, valor: total, saldo: total, valido_ate: vale.valido_ate, origem_troca_id: trocaId, momento: a.agora(), cancelado_em: null, ...a.controle() }).execute();
      }
      await tx.insertInto("troca").values({ id: trocaId, tenant_id: s.tenantId, loja_id: v.loja_id, venda_id: vendaId, numero, cliente_id: v.cliente_id, motivo: e.motivo, destino: e.destino, valor: total, vale_id: vale?.id ?? null, usuario_id: s.usuarioId, autorizado_por: autorizadoPor, momento: a.agora(), ...a.controle() }).execute();
      const produtos = await tx.selectFrom("produto").select(["id", "controla_estoque"]).where("tenant_id", "=", s.tenantId).where("id", "in", linhas.map((l) => l.item.produto_id)).execute();
      for (const l of linhas) {
        const controla = produtos.find((p) => p.id === l.item.produto_id)?.controla_estoque === 1;
        const volta = controla && e.voltar_estoque;
        await tx.insertInto("troca_item").values({ id: uuidv7(), tenant_id: s.tenantId, troca_id: trocaId, venda_item_id: l.item.id, produto_id: l.item.produto_id, descricao: l.item.descricao, quantidade: l.quantidade, valor: l.valor, voltou_estoque: volta ? 1 : 0, ...a.controle() }).execute();
        if (volta)
          await tx.insertInto("estoque_mov").values({ id: uuidv7(), tenant_id: s.tenantId, loja_id: v.loja_id, produto_id: l.item.produto_id, tipo: "devolucao", quantidade: l.quantidade, custo_unitario: null, origem_tipo: "troca", origem_id: trocaId, motivo: e.motivo, usuario_id: s.usuarioId, momento: a.agora(), lote_id: null, ...a.controle() }).execute();
      }
      const temNota = !!(await tx.selectFrom("nota_fiscal").select("id").where("tenant_id", "=", s.tenantId).where("venda_id", "=", vendaId).where("status", "=", "autorizada").where("modelo", "in", [55, 65]).executeTakeFirst());
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: v.loja_id, tela: "vendas", acao: "troca", entidade: "venda", entidadeId: vendaId, autorizadoPor, depois: { troca: numero, destino: e.destino, valor: total, itens: linhas.map((l) => ({ item: l.item.descricao, quantidade: l.quantidade })) } });
      return { id: trocaId, numero, valor: total, destino: e.destino, vale: vale ? { codigo: vale.codigo, valor: total, valido_ate: vale.valido_ate } : null, aviso_nota: temNota ? "Esta venda tem nota fiscal: se a mercadoria voltou, faça a nota de devolução em Notas." : null };
    });
    return c.json(r, 201);
  });

  /** Trocas de uma venda (detalhe na tela de Vendas). */
  rota("GET", "/v1/vendas/:id/trocas", { tela: "vendas" }, async (c) => {
    const s = c.get("sessao");
    const vendaId = idDaRota(c);
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const v = await tx.selectFrom("venda").select(["loja_id"]).where("tenant_id", "=", s.tenantId).where("id", "=", vendaId).executeTakeFirst();
      if (!v) throw naoEncontrado("Venda");
      exigirTela(s.acesso, "vendas", v.loja_id);
      const trocas = await tx.selectFrom("troca").select(["id", "numero", "destino", "valor", "motivo", "momento", "vale_id"]).where("tenant_id", "=", s.tenantId).where("venda_id", "=", vendaId).orderBy("momento").execute();
      const itens = trocas.length ? await tx.selectFrom("troca_item").select(["troca_id", "venda_item_id", "descricao", "quantidade", "valor"]).where("tenant_id", "=", s.tenantId).where("troca_id", "in", trocas.map((t) => t.id)).execute() : [];
      const vales = trocas.some((t) => t.vale_id) ? await tx.selectFrom("vale_troca").select(["id", "codigo", "saldo", "valido_ate"]).where("tenant_id", "=", s.tenantId).where("id", "in", trocas.flatMap((t) => (t.vale_id ? [t.vale_id] : []))).execute() : [];
      return {
        trocas: trocas.map((t) => ({ ...t, itens: itens.filter((i) => i.troca_id === t.id), vale: vales.find((x) => x.id === t.vale_id) ?? null })),
        devolvido: Object.fromEntries(await devolvidoPorItem(tx, s.tenantId, vendaId)),
      };
    });
    return c.json(r);
  });

  /** Saldo do vale pelo código (o caixa confere antes de usar como pagamento). */
  rota("GET", "/v1/vales/:codigo", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    const codigo = c.req.param("codigo") ?? "";
    const r = await a.emTenant(s.tenantId, (tx) => valePorCodigo(tx, s.tenantId, codigo));
    if (!r) throw new ErroApi(404, "vale_inexistente", "Vale-troca não encontrado. Confira o código.");
    if (r.valido_ate < a.agora()) throw new ErroApi(409, "vale_vencido", `Esse vale venceu em ${new Date(r.valido_ate).toLocaleDateString("pt-BR")}.`);
    return c.json({ codigo: r.codigo, valor: r.valor, saldo: r.saldo, valido_ate: r.valido_ate });
  });
}

/**
 * Pagamento com vale-troca dentro da venda (chamado por gravarVenda): confere código, validade e saldo e já desconta.
 * Cancelar a venda devolve o saldo (devolverVales).
 */
export async function debitarVales(a: { agora: () => number; controle: () => Record<string, unknown> }, tx: Tx, s: Pick<Sessao, "tenantId">, pagamentos: readonly { forma: string; valor: number; detalhe?: string | undefined }[]) {
  for (const p of pagamentos) {
    if (p.forma !== "vale_troca") continue;
    if (!p.detalhe) throw new ErroApi(422, "vale_sem_codigo", "Informe o código do vale-troca.");
    const v = await valePorCodigo(tx, s.tenantId, p.detalhe);
    if (!v) throw new ErroApi(422, "vale_inexistente", "Vale-troca não encontrado. Confira o código.");
    if (v.valido_ate < a.agora()) throw new ErroApi(422, "vale_vencido", "Esse vale-troca venceu.");
    if (p.valor > v.saldo) throw new ErroApi(422, "vale_sem_saldo", `O vale tem ${(v.saldo / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })} de saldo.`);
    await tx.updateTable("vale_troca").set({ saldo: v.saldo - p.valor, ...a.controle() } as never).where("tenant_id", "=", s.tenantId).where("id", "=", v.id).execute();
  }
}

/** Venda cancelada: o que ela pagou com vale volta para o saldo do vale. */
export async function devolverVales(a: { controle: () => Record<string, unknown> }, tx: Tx, tenantId: string, vendaId: string) {
  const pags = await tx.selectFrom("pagamento").select(["forma", "valor", "detalhe"]).where("tenant_id", "=", tenantId).where("venda_id", "=", vendaId).where("forma", "=", "vale_troca").execute();
  for (const p of pags) {
    const v = p.detalhe ? await valePorCodigo(tx, tenantId, p.detalhe) : null;
    if (v) await tx.updateTable("vale_troca").set({ saldo: v.saldo + p.valor, ...a.controle() } as never).where("tenant_id", "=", tenantId).where("id", "=", v.id).execute();
  }
}
