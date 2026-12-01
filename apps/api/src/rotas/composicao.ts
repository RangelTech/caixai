/**
 * Produto que consome outro produto (spec 73 §9.3): receita (ficha técnica), rendimento esperado e desmontagem com perda.
 * A venda continua igual: só a baixa de estoque olha a receita (servicos/vendas.ts → insumosDaVenda).
 */
import { baixaDaReceita, conferirReceita, custoDaReceita, desmontar, exigirTela, uuidv7, type ItemReceita } from "@caixai/core";
import type { Tx } from "@caixai/db";
import { z } from "zod";
import type { Contexto, Sessao } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { auditar } from "../servicos/empresa.js";

/** Receitas dos produtos (só os que têm), para a baixa de estoque da venda. */
export async function receitasDe(tx: Tx, tenantId: string, produtoIds: readonly string[]): Promise<Map<string, ItemReceita[]>> {
  const m = new Map<string, ItemReceita[]>();
  if (!produtoIds.length) return m;
  const rs = await tx
    .selectFrom("produto_composicao")
    .select(["produto_id", "insumo_id", "quantidade", "perda_bp"])
    .where("tenant_id", "=", tenantId)
    .where("tipo", "=", "receita")
    .where("apagado_em", "is", null)
    .where("produto_id", "in", [...new Set(produtoIds)])
    .orderBy("ordem")
    .execute();
  for (const r of rs) m.set(r.produto_id, [...(m.get(r.produto_id) ?? []), { insumo_id: r.insumo_id, quantidade: r.quantidade ?? 0, perda_bp: r.perda_bp }]);
  return m;
}

/**
 * O que a venda tira do estoque: produto com receita baixa os insumos (e não ele mesmo); o resto baixa o próprio produto
 * se controla estoque. Insumo que não controla estoque (água, gás) não gera movimento.
 */
export async function insumosDaVenda(
  tx: Tx,
  tenantId: string,
  itens: { produto_id: string; descricao: string; quantidade: number; controla_estoque: number }[],
): Promise<{ produto_id: string; quantidade: number; motivo: string | null }[]> {
  const receitas = await receitasDe(tx, tenantId, itens.map((i) => i.produto_id));
  const saida: { produto_id: string; quantidade: number; motivo: string | null }[] = [];
  const insumos = new Set<string>();
  for (const it of itens) {
    const r = receitas.get(it.produto_id);
    if (r?.length) for (const b of baixaDaReceita(r, it.quantidade)) (saida.push({ produto_id: b.insumo_id, quantidade: b.quantidade, motivo: `Receita: ${it.descricao}` }), insumos.add(b.insumo_id));
    else if (it.controla_estoque === 1) saida.push({ produto_id: it.produto_id, quantidade: it.quantidade, motivo: null });
  }
  if (!insumos.size) return saida;
  const controla = new Map((await tx.selectFrom("produto").select(["id", "controla_estoque"]).where("tenant_id", "=", tenantId).where("id", "in", [...insumos]).execute()).map((p) => [p.id, p.controla_estoque === 1]));
  return saida.filter((s) => !s.motivo || controla.get(s.produto_id));
}

function lojaDa(s: Sessao, pedida: string | undefined): string {
  const loja = pedida ?? (s.acesso.lojas.length === 1 ? s.acesso.lojas[0] : undefined);
  if (!loja) throw new ErroApi(422, "escolher_loja", "Escolha a loja.");
  exigirTela(s.acesso, "estoque", loja);
  return loja;
}

export function registrarComposicao({ a, rota, corpo }: Contexto) {
  const idDe = (c: { req: { param: (k: string) => string | undefined } }) => z.uuid().parse(c.req.param("id"));

  /** Receita e rendimento do produto, com nome, unidade e custo de cada insumo/destino e o custo pela receita. */
  rota("GET", "/v1/produtos/:id/composicao", { tela: "produtos" }, async (c) => {
    const s = c.get("sessao");
    const id = idDe(c);
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const linhas = await tx.selectFrom("produto_composicao").selectAll().where("tenant_id", "=", s.tenantId).where("produto_id", "=", id).where("apagado_em", "is", null).orderBy("ordem").execute();
      const ids = [...new Set(linhas.map((l) => l.insumo_id))];
      const ps = ids.length ? await tx.selectFrom("produto").select(["id", "descricao", "unidade", "por_peso", "custo"]).where("tenant_id", "=", s.tenantId).where("id", "in", ids).execute() : [];
      const pm = new Map(ps.map((p) => [p.id, p]));
      const receita = linhas.filter((l) => l.tipo === "receita").map((l) => ({ insumo_id: l.insumo_id, descricao: pm.get(l.insumo_id)?.descricao ?? "?", unidade: pm.get(l.insumo_id)?.unidade ?? "UN", por_peso: pm.get(l.insumo_id)?.por_peso === 1, custo: pm.get(l.insumo_id)?.custo ?? null, quantidade: l.quantidade ?? 0, perda_bp: l.perda_bp ?? 0 }));
      const rendimento = linhas.filter((l) => l.tipo === "rendimento").map((l) => ({ produto_id: l.insumo_id, descricao: pm.get(l.insumo_id)?.descricao ?? "?", unidade: pm.get(l.insumo_id)?.unidade ?? "KG", rendimento_bp: l.rendimento_bp ?? 0, fator_bp: l.fator_bp ?? 10_000 }));
      return { receita, rendimento, custo_receita: receita.length ? custoDaReceita(receita, new Map(receita.map((x) => [x.insumo_id, x.custo]))) : null };
    });
    return c.json(r);
  });

  const EntradaComposicao = z.object({
    receita: z.array(z.object({ insumo_id: z.uuid(), quantidade: z.number().int().positive(), perda_bp: z.number().int().min(0).max(9000).default(0) })).max(60).default([]),
    rendimento: z.array(z.object({ produto_id: z.uuid(), rendimento_bp: z.number().int().min(0).max(10_000), fator_bp: z.number().int().min(100).max(100_000).default(10_000) })).max(60).default([]),
  });

  /** Grava a receita e o rendimento (substitui os anteriores). Insumo com receita própria não entra (um nível só). */
  rota("PUT", "/v1/produtos/:id/composicao", { tela: "produtos" }, async (c) => {
    const s = c.get("sessao");
    const id = idDe(c);
    const e = await corpo(c, EntradaComposicao);
    const erro = conferirReceita(id, e.receita);
    if (erro) throw new ErroApi(422, "receita_invalida", erro);
    if (e.rendimento.some((r) => r.produto_id === id)) throw new ErroApi(422, "rendimento_invalido", "O produto não pode render ele mesmo.");
    if (e.rendimento.reduce((t, r) => t + r.rendimento_bp, 0) > 10_000) throw new ErroApi(422, "rendimento_invalido", "Os rendimentos somam mais de 100%.");
    await a.emTenant(s.tenantId, async (tx) => {
      const todos = [id, ...e.receita.map((r) => r.insumo_id), ...e.rendimento.map((r) => r.produto_id)];
      const ex = await tx.selectFrom("produto").select("id").where("tenant_id", "=", s.tenantId).where("id", "in", todos).where("apagado_em", "is", null).execute();
      if (new Set(ex.map((x) => x.id)).size !== new Set(todos).size) throw naoEncontrado("Produto");
      if (e.receita.length) {
        const comReceita = await tx.selectFrom("produto_composicao").select("produto_id").where("tenant_id", "=", s.tenantId).where("tipo", "=", "receita").where("apagado_em", "is", null).where("produto_id", "in", e.receita.map((r) => r.insumo_id)).executeTakeFirst();
        if (comReceita) throw new ErroApi(422, "receita_aninhada", "Um dos insumos também tem receita. Use os ingredientes dele direto (um nível só).");
        const usado = await tx.selectFrom("produto_composicao").select("produto_id").where("tenant_id", "=", s.tenantId).where("tipo", "=", "receita").where("apagado_em", "is", null).where("insumo_id", "=", id).executeTakeFirst();
        if (usado) throw new ErroApi(422, "receita_aninhada", "Este produto é insumo de outra receita; ele não pode ter receita própria.");
      }
      const ctl = a.controle();
      await tx.updateTable("produto_composicao").set({ apagado_em: a.agora(), atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("tenant_id", "=", s.tenantId).where("produto_id", "=", id).where("apagado_em", "is", null).execute();
      for (const [i, r] of e.receita.entries())
        await tx.insertInto("produto_composicao").values({ id: uuidv7(), tenant_id: s.tenantId, produto_id: id, insumo_id: r.insumo_id, tipo: "receita", ordem: i, quantidade: r.quantidade, perda_bp: r.perda_bp, rendimento_bp: null, fator_bp: null, ...a.controle() }).execute();
      for (const [i, r] of e.rendimento.entries())
        await tx.insertInto("produto_composicao").values({ id: uuidv7(), tenant_id: s.tenantId, produto_id: id, insumo_id: r.produto_id, tipo: "rendimento", ordem: i, quantidade: null, perda_bp: null, rendimento_bp: r.rendimento_bp, fator_bp: r.fator_bp, ...a.controle() }).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "produtos", acao: "composicao", entidade: "produto", entidadeId: id, depois: { receita: e.receita.length, rendimento: e.rendimento.length } });
    });
    return c.json({ ok: true });
  });

  /**
   * Desmontagem (açougue, hortifruti): a origem sai do estoque, cada produto que saiu entra com o custo rateado, e a
   * diferença é perda (osso, sebo, quebra). Quantidades em milésimos.
   */
  rota("POST", "/v1/estoque/transformacoes", { tela: "estoque" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(
      c,
      z.object({
        loja_id: z.uuid().optional(),
        origem_id: z.uuid(),
        quantidade: z.number().int().positive(),
        destinos: z.array(z.object({ produto_id: z.uuid(), quantidade: z.number().int().positive() })).min(1).max(60),
        perda_motivo: z.string().trim().max(200).optional(),
        observacao: z.string().trim().max(500).optional(),
      }),
    );
    const loja = lojaDa(s, e.loja_id);
    if (e.destinos.some((d) => d.produto_id === e.origem_id)) throw new ErroApi(422, "destino_invalido", "A origem não pode ser um dos produtos que saíram.");
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const ids = [e.origem_id, ...e.destinos.map((d) => d.produto_id)];
      const ps = await tx.selectFrom("produto").select(["id", "descricao", "custo"]).where("tenant_id", "=", s.tenantId).where("id", "in", ids).where("apagado_em", "is", null).execute();
      const pm = new Map(ps.map((p) => [p.id, p]));
      if (ids.some((i) => !pm.has(i))) throw naoEncontrado("Produto");
      const esperado = new Map(
        (await tx.selectFrom("produto_composicao").select(["insumo_id", "rendimento_bp", "fator_bp"]).where("tenant_id", "=", s.tenantId).where("produto_id", "=", e.origem_id).where("tipo", "=", "rendimento").where("apagado_em", "is", null).execute()).map((x) => [x.insumo_id, x]),
      );
      let res;
      try {
        res = desmontar(e.quantidade, pm.get(e.origem_id)!.custo, e.destinos.map((d) => ({ produto_id: d.produto_id, quantidade: d.quantidade, fator_bp: esperado.get(d.produto_id)?.fator_bp ?? 10_000, rendimento_bp: esperado.get(d.produto_id)?.rendimento_bp ?? null })));
      } catch (x) {
        throw new ErroApi(422, "desmontagem_invalida", (x as Error).message);
      }
      const id = uuidv7();
      const agora = a.agora();
      await tx
        .insertInto("transformacao")
        .values({ id, tenant_id: s.tenantId, loja_id: loja, origem_produto_id: e.origem_id, quantidade: e.quantidade, custo_total: res.custo_total, quantidade_destinos: res.quantidade_destinos, perda: res.perda, perda_motivo: e.perda_motivo ?? null, observacao: e.observacao ?? null, usuario_id: s.usuarioId, momento: agora, ...a.controle() })
        .execute();
      const origemNome = pm.get(e.origem_id)!.descricao;
      await tx
        .insertInto("estoque_mov")
        .values({ id: uuidv7(), tenant_id: s.tenantId, loja_id: loja, produto_id: e.origem_id, tipo: "transformacao", quantidade: -e.quantidade, custo_unitario: pm.get(e.origem_id)!.custo, origem_tipo: "transformacao", origem_id: id, motivo: `Desmontagem (perda ${(res.perda_bp / 100).toLocaleString("pt-BR")}%${e.perda_motivo ? `: ${e.perda_motivo}` : ""})`, usuario_id: s.usuarioId, momento: agora, ...a.controle() })
        .execute();
      for (const d of res.destinos) {
        await tx.insertInto("transformacao_item").values({ id: uuidv7(), tenant_id: s.tenantId, transformacao_id: id, produto_id: d.produto_id, quantidade: d.quantidade, custo_unitario: d.custo_unitario, rendimento_esperado_bp: d.rendimento_esperado_bp, ...a.controle() }).execute();
        await tx
          .insertInto("estoque_mov")
          .values({ id: uuidv7(), tenant_id: s.tenantId, loja_id: loja, produto_id: d.produto_id, tipo: "transformacao", quantidade: d.quantidade, custo_unitario: d.custo_unitario, origem_tipo: "transformacao", origem_id: id, motivo: `Desmontagem de ${origemNome}`, usuario_id: s.usuarioId, momento: agora, ...a.controle() })
          .execute();
        // o corte passa a valer o custo desta desmontagem (último custo), para a margem do caixa ficar certa
        if (d.custo_unitario !== null) {
          const ctl = a.controle();
          await tx.updateTable("produto").set({ custo: d.custo_unitario, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("tenant_id", "=", s.tenantId).where("id", "=", d.produto_id).execute();
        }
      }
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: loja, tela: "estoque", acao: "desmontagem", entidade: "transformacao", entidadeId: id, depois: { origem: origemNome, quantidade: e.quantidade, perda: res.perda } });
      return { id, ...res, destinos: res.destinos.map((d) => ({ ...d, descricao: pm.get(d.produto_id)!.descricao })) };
    });
    return c.json(r, 201);
  });

  /** Desmontagens do período com o rendimento real x esperado e a perda (relatório do açougue). */
  rota("GET", "/v1/estoque/transformacoes", { tela: "estoque" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDa(s, c.req.query("loja"));
    const de = Number(c.req.query("de") ?? 0) || a.agora() - 90 * 86_400_000;
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const ts = await tx.selectFrom("transformacao").selectAll().where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("momento", ">=", de).where("apagado_em", "is", null).orderBy("momento", "desc").limit(200).execute();
      if (!ts.length) return [];
      const itens = await tx.selectFrom("transformacao_item").selectAll().where("tenant_id", "=", s.tenantId).where("transformacao_id", "in", ts.map((t) => t.id)).execute();
      const ids = [...new Set([...ts.map((t) => t.origem_produto_id), ...itens.map((i) => i.produto_id)])];
      const nomes = new Map((await tx.selectFrom("produto").select(["id", "descricao"]).where("tenant_id", "=", s.tenantId).where("id", "in", ids).execute()).map((p) => [p.id, p.descricao]));
      const us = new Map((await tx.selectFrom("usuario").select(["id", "nome"]).where("tenant_id", "=", s.tenantId).where("id", "in", [...new Set(ts.map((t) => t.usuario_id))]).execute()).map((u) => [u.id, u.nome]));
      return ts.map((t) => ({
        id: t.id,
        momento: t.momento,
        origem: nomes.get(t.origem_produto_id) ?? "?",
        quantidade: t.quantidade,
        custo_total: t.custo_total,
        perda: t.perda,
        perda_bp: Math.round((t.perda / t.quantidade) * 10_000),
        perda_motivo: t.perda_motivo,
        usuario: us.get(t.usuario_id) ?? "?",
        destinos: itens.filter((i) => i.transformacao_id === t.id).map((i) => ({ descricao: nomes.get(i.produto_id) ?? "?", quantidade: i.quantidade, custo_unitario: i.custo_unitario, rendimento_real_bp: Math.round((i.quantidade / t.quantidade) * 10_000), rendimento_esperado_bp: i.rendimento_esperado_bp })),
      }));
    });
    return c.json(r);
  });
}
