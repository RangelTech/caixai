/**
 * Pré-venda do balcão: o atendente (na farmácia, o farmacêutico) lança os itens e a receita do medicamento controlado;
 * o cliente leva o número ao caixa, que puxa a pré-venda, junta o que mais ele pegou (perfumaria, higiene) e recebe.
 * A receita já vai conferida do balcão; o caixa não digita nada de receita.
 */
import { exigirTela, precoNaQuantidade, uuidv7 } from "@caixai/core";
import { z } from "zod";
import type { Contexto, Sessao } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { conferirReceitasVenda, regrasFarmacia } from "../servicos/farmaciaVenda.js";

const hojeBr = (ms: number) => new Date(ms - 3 * 3_600_000).toISOString().slice(0, 10);

function lojaDa(s: Sessao, pedida: string | undefined, tela: "pdv" | "balcao" = "pdv"): string {
  const loja = pedida ?? (s.acesso.lojas.length === 1 ? s.acesso.lojas[0] : undefined);
  if (!loja) throw new ErroApi(422, "escolher_loja", "Escolha a loja.");
  try {
    exigirTela(s.acesso, tela, loja);
  } catch (e) {
    // quem tem o caixa também pode lançar pré-venda (loja pequena: o mesmo computador)
    if (tela === "balcao") exigirTela(s.acesso, "pdv", loja);
    else throw e;
  }
  return loja;
}

/** Receita como o balcão manda (mesmos campos da venda). */
export const ReceitaEntrada = z.object({
  produto_id: z.uuid(),
  prescritor: z.string().trim().max(120),
  conselho: z.string().trim().toUpperCase().max(6),
  numero_conselho: z.string().trim().max(12),
  uf_conselho: z.string().trim().toUpperCase().max(2),
  data_receita: z.string().max(10),
  tipo_receita: z.string().max(40).optional(),
  paciente: z.string().trim().max(120),
  paciente_documento: z.string().max(20).nullable().optional(),
  comprador: z.string().trim().max(120).nullable().optional(),
  comprador_documento: z.string().max(20).nullable().optional(),
  numero_notificacao: z.string().trim().max(10).nullable().optional(),
  comprador_tipo_doc: z.string().max(3).nullable().optional(),
  comprador_orgao: z.string().trim().toUpperCase().max(6).nullable().optional(),
  comprador_uf: z.string().trim().toUpperCase().max(2).nullable().optional(),
  veterinario: z.boolean().optional(),
  uso_prolongado: z.boolean().nullable().optional(),
  paciente_idade: z.number().int().min(0).max(150).nullable().optional(),
  paciente_unidade_idade: z.union([z.literal(1), z.literal(2)]).nullable().optional(),
  paciente_sexo: z.union([z.literal(1), z.literal(2)]).nullable().optional(),
  cid: z.string().trim().toUpperCase().max(4).nullable().optional(),
});

export function registrarPrevenda({ a, rota, corpo }: Contexto) {
  rota("POST", "/v1/prevendas", { telas: ["balcao", "pdv"] }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(
      c,
      z.object({
        loja_id: z.uuid().optional(),
        itens: z.array(z.object({ produto_id: z.uuid(), quantidade: z.number().int().min(1) })).min(1).max(200),
        receitas: z.array(ReceitaEntrada).max(50).optional(),
        cliente_id: z.uuid().nullable().optional(),
        observacao: z.string().trim().max(200).optional(),
      }),
    );
    const loja = lojaDa(s, e.loja_id, "balcao");
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const ids = [...new Set(e.itens.map((i) => i.produto_id))];
      const ps = await tx.selectFrom("produto").select(["id", "codigo", "descricao", "unidade", "por_peso", "preco", "preco_atacado", "atacado_min"]).where("tenant_id", "=", s.tenantId).where("id", "in", ids).where("ativo", "=", 1).where("apagado_em", "is", null).execute();
      const porId = new Map(ps.map((p) => [p.id, p]));
      for (const i of e.itens) if (!porId.has(i.produto_id)) throw new ErroApi(422, "produto_inexistente", "Produto não encontrado ou inativo.");
      // receita conferida já no balcão (é quem tem a receita na mão)
      conferirReceitasVenda(
        e.itens.map((i) => ({ produto_id: i.produto_id, descricao: porId.get(i.produto_id)!.descricao })),
        await regrasFarmacia(tx, s.tenantId, ids),
        e.receitas,
        hojeBr(a.agora()),
      );
      const total = e.itens.reduce((t, i) => t + Math.round((precoNaQuantidade(porId.get(i.produto_id)!, i.quantidade) * i.quantidade) / 1000), 0);
      const ult = await tx.selectFrom("prevenda").select((x) => x.fn.max("numero").as("n")).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).executeTakeFirst();
      const numero = Number(ult?.n ?? 0) + 1;
      const id = uuidv7();
      await tx
        .insertInto("prevenda")
        .values({ id, tenant_id: s.tenantId, loja_id: loja, numero, status: "aberta", itens: JSON.stringify(e.itens), receitas: e.receitas?.length ? JSON.stringify(e.receitas) : null, cliente_id: e.cliente_id ?? null, observacao: e.observacao ?? null, total, usuario_id: s.usuarioId, venda_id: null, momento: a.agora(), fechada_em: null, ...a.controle() })
        .execute();
      return { id, numero, total };
    });
    return c.json(r, 201);
  });

  rota("GET", "/v1/prevendas", { tela: "pdv" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDa(s, c.req.query("loja"));
    const r = await a.emTenant(s.tenantId, (tx) =>
      tx.selectFrom("prevenda as p").leftJoin("usuario as u", "u.id", "p.usuario_id").select(["p.id", "p.numero", "p.total", "p.momento", "p.observacao", "u.nome as atendente"]).where("p.tenant_id", "=", s.tenantId).where("p.loja_id", "=", loja).where("p.status", "=", "aberta").where("p.apagado_em", "is", null).where("p.momento", ">=", a.agora() - 2 * 86_400_000).orderBy("p.numero", "desc").limit(50).execute(),
    );
    return c.json(r);
  });

  /** O caixa puxa pelo número: itens no formato do caixa (produto completo) e as receitas. */
  rota("GET", "/v1/prevendas/numero/:numero", { tela: "pdv" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDa(s, c.req.query("loja"));
    const numero = z.coerce.number().int().positive().parse(c.req.param("numero"));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const p = await tx.selectFrom("prevenda").selectAll().where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("numero", "=", numero).where("apagado_em", "is", null).executeTakeFirst();
      if (!p) throw naoEncontrado("Pré-venda");
      if (p.status !== "aberta") throw new ErroApi(409, "prevenda_fechada", `A pré-venda ${numero} já foi ${p.status === "fechada" ? "paga" : "cancelada"}.`);
      const itens = JSON.parse(p.itens) as { produto_id: string; quantidade: number }[];
      const ps = await tx.selectFrom("produto").select(["id", "codigo", "descricao", "unidade", "por_peso", "preco", "preco_atacado", "atacado_min"]).where("tenant_id", "=", s.tenantId).where("id", "in", itens.map((i) => i.produto_id)).execute();
      const porId = new Map(ps.map((x) => [x.id, { ...x, por_peso: x.por_peso === 1 }]));
      return { id: p.id, numero: p.numero, total: p.total, observacao: p.observacao, cliente_id: p.cliente_id, itens: itens.filter((i) => porId.has(i.produto_id)).map((i) => ({ produto: porId.get(i.produto_id)!, quantidade: i.quantidade })), receitas: p.receitas ? JSON.parse(p.receitas) : [] };
    });
    return c.json(r);
  });

  rota("POST", "/v1/prevendas/:id/cancelar", { tela: "pdv" }, async (c) => {
    const s = c.get("sessao");
    const id = z.uuid().parse(c.req.param("id"));
    await a.emTenant(s.tenantId, async (tx) => {
      const p = await tx.selectFrom("prevenda").select(["status", "loja_id"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).executeTakeFirst();
      if (!p) throw naoEncontrado("Pré-venda");
      exigirTela(s.acesso, "pdv", p.loja_id);
      if (p.status !== "aberta") throw new ErroApi(409, "prevenda_fechada", "Essa pré-venda não está mais aberta.");
      const ctl = a.controle();
      await tx.updateTable("prevenda").set({ status: "cancelada", fechada_em: a.agora(), atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", id).execute();
    });
    return c.json({ ok: true });
  });
}
