import { exigirTela, uuidv7, validarMovimento } from "@caixai/core";
import type { Tx } from "@caixai/db";
import { sql } from "kysely";
import { z } from "zod";
import type { Contexto, Sessao } from "../contexto.js";
import { ErroApi } from "../erros.js";
import { auditar } from "../servicos/empresa.js";
import { palavrasDaBusca } from "./cadastros.js";
import { reservas } from "./comercial.js";

/** Saldo de cada produto numa loja = soma dos movimentos (spec 67 §4). */
export async function saldos(tx: Tx, tenantId: string, lojaId: string, produtoIds?: readonly string[]): Promise<Map<string, number>> {
  let q = tx
    .selectFrom("estoque_mov")
    .select(["produto_id", sql<string>`coalesce(sum(quantidade), 0)`.as("saldo")])
    .where("tenant_id", "=", tenantId)
    .where("loja_id", "=", lojaId)
    .where("apagado_em", "is", null)
    .groupBy("produto_id");
  if (produtoIds) {
    if (produtoIds.length === 0) return new Map();
    q = q.where("produto_id", "in", produtoIds);
  }
  const r = await q.execute();
  return new Map(r.map((x) => [x.produto_id, Number(x.saldo)]));
}

function lojaDa(s: Sessao, pedida: string | undefined): string {
  const loja = pedida ?? (s.acesso.lojas.length === 1 ? s.acesso.lojas[0] : undefined);
  if (!loja) throw new ErroApi(422, "escolher_loja", "Escolha a loja.");
  exigirTela(s.acesso, "estoque", loja);
  return loja;
}

export function registrarEstoque({ a, rota, corpo }: Contexto) {
  rota("GET", "/v1/estoque", { tela: "estoque" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDa(s, c.req.query("loja"));
    const palavras = palavrasDaBusca(c.req.query("q"));
    const soAbaixo = c.req.query("abaixo_minimo") === "1";
    const r = await a.emTenant(s.tenantId, async (tx) => {
      let q = tx
        .selectFrom("produto")
        .select(["id", "codigo", "descricao", "unidade", "por_peso", "estoque_minimo", "custo"])
        .where("tenant_id", "=", s.tenantId)
        .where("apagado_em", "is", null)
        .where("ativo", "=", 1)
        .where("controla_estoque", "=", 1);
      for (const p of palavras) q = q.where("busca", "like", `%${p}%`);
      const produtos = await q.orderBy("descricao").limit(500).execute();
      const sal = await saldos(tx, s.tenantId, loja, produtos.map((p) => p.id));
      const res = await reservas(tx, s.tenantId, loja);
      return produtos.map((p) => {
        const saldo = sal.get(p.id) ?? 0;
        const reservado = res.get(p.id) ?? 0;
        return { ...p, por_peso: p.por_peso === 1, saldo, reservado, disponivel: saldo - reservado, abaixo_minimo: p.estoque_minimo !== null && saldo < p.estoque_minimo };
      });
    });
    return c.json(soAbaixo ? r.filter((p) => p.abaixo_minimo) : r);
  });

  const EntradaMovimentos = z.object({
    loja_id: z.uuid().optional(),
    tipo: z.enum(["entrada", "ajuste"]),
    motivo: z.string().trim().max(200).optional(),
    itens: z
      .array(z.object({ produto_id: z.uuid(), quantidade: z.number().int(), custo_unitario: z.number().int().min(0).nullable().optional() }))
      .min(1)
      .max(500),
  });

  /** Entrada de mercadoria ou ajuste manual (o ajuste exige motivo). */
  rota("POST", "/v1/estoque/movimentos", { tela: "estoque" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, EntradaMovimentos);
    const loja = lojaDa(s, e.loja_id);
    if (e.tipo === "ajuste" && !e.motivo) throw new ErroApi(422, "motivo_obrigatorio", "Diga o motivo do ajuste (quebra, vencido, contagem...).");
    for (const i of e.itens) {
      const erro = validarMovimento(e.tipo, i.quantidade);
      if (erro) throw new ErroApi(422, "movimento_invalido", erro);
    }
    const ids = await a.emTenant(s.tenantId, async (tx) => {
      const existentes = await tx.selectFrom("produto").select(["id", "custo"]).where("tenant_id", "=", s.tenantId).where("id", "in", e.itens.map((i) => i.produto_id)).where("apagado_em", "is", null).execute();
      const porId = new Map(existentes.map((p) => [p.id, p]));
      const criados: string[] = [];
      for (const i of e.itens) {
        if (!porId.has(i.produto_id)) throw new ErroApi(422, "produto_inexistente", "Produto não encontrado.");
        const id = uuidv7();
        await tx
          .insertInto("estoque_mov")
          .values({ id, tenant_id: s.tenantId, loja_id: loja, produto_id: i.produto_id, tipo: e.tipo, quantidade: i.quantidade, custo_unitario: i.custo_unitario ?? null, origem_tipo: "manual", origem_id: null, motivo: e.motivo ?? null, usuario_id: s.usuarioId, momento: a.agora(), ...a.controle() })
          .execute();
        // entrada com custo informado atualiza o custo do produto (último custo)
        if (e.tipo === "entrada" && i.custo_unitario != null && i.custo_unitario !== porId.get(i.produto_id)!.custo) {
          const ctl = a.controle();
          await tx.updateTable("produto").set({ custo: i.custo_unitario, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("tenant_id", "=", s.tenantId).where("id", "=", i.produto_id).execute();
        }
        criados.push(id);
      }
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: loja, tela: "estoque", acao: e.tipo, entidade: "estoque_mov", entidadeId: null, depois: { itens: e.itens.length, motivo: e.motivo } });
      return criados;
    });
    return c.json({ ids }, 201);
  });

  /** Inventário: informa o que contou; o sistema lança a diferença. */
  rota("POST", "/v1/estoque/inventario", { tela: "estoque" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ loja_id: z.uuid().optional(), itens: z.array(z.object({ produto_id: z.uuid(), contado: z.number().int().min(0) })).min(1).max(2000) }));
    const loja = lojaDa(s, e.loja_id);
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const sal = await saldos(tx, s.tenantId, loja, e.itens.map((i) => i.produto_id));
      const diferencas: { produto_id: string; antes: number; contado: number; diferenca: number }[] = [];
      for (const i of e.itens) {
        const antes = sal.get(i.produto_id) ?? 0;
        const dif = i.contado - antes;
        if (dif === 0) continue;
        await tx
          .insertInto("estoque_mov")
          .values({ id: uuidv7(), tenant_id: s.tenantId, loja_id: loja, produto_id: i.produto_id, tipo: "inventario", quantidade: dif, custo_unitario: null, origem_tipo: "inventario", origem_id: null, motivo: "Contagem de inventário", usuario_id: s.usuarioId, momento: a.agora(), ...a.controle() })
          .execute();
        diferencas.push({ produto_id: i.produto_id, antes, contado: i.contado, diferenca: dif });
      }
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: loja, tela: "estoque", acao: "inventario", entidade: "estoque_mov", entidadeId: null, depois: { contados: e.itens.length, ajustados: diferencas.length } });
      return diferencas;
    });
    return c.json({ ajustados: r }, 201);
  });

  rota("GET", "/v1/estoque/movimentos", { tela: "estoque" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDa(s, c.req.query("loja"));
    const produto = c.req.query("produto_id");
    const r = await a.emTenant(s.tenantId, async (tx) => {
      let q = tx
        .selectFrom("estoque_mov as m")
        .innerJoin("produto as p", "p.id", "m.produto_id")
        .leftJoin("usuario as u", "u.id", "m.usuario_id")
        .select(["m.id", "m.produto_id", "p.descricao", "m.tipo", "m.quantidade", "m.custo_unitario", "m.motivo", "m.momento", "u.nome as usuario"])
        .where("m.tenant_id", "=", s.tenantId)
        .where("m.loja_id", "=", loja);
      if (produto) q = q.where("m.produto_id", "=", produto);
      return q.orderBy("m.momento", "desc").limit(200).execute();
    });
    return c.json(r);
  });
}
