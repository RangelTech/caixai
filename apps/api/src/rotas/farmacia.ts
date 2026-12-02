/**
 * Farmácia (spec 73 §8.5): cadastro do medicamento (registro MS, PMC, tarja, receita, lista 344, lote), entrada com
 * lote e validade, saldo por lote, o que está vencendo e o livro de controlados (base da escrituração do SNGPC).
 */
import { acimaDoPmc, diasParaVencer, exigirTela, LISTAS_344, TARJAS, uuidv7 } from "@caixai/core";
import { z } from "zod";
import type { Contexto, Sessao } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { auditar } from "../servicos/empresa.js";
import { saldosLotes } from "../servicos/farmaciaVenda.js";

const hojeBr = (ms: number) => new Date(ms - 3 * 3_600_000).toISOString().slice(0, 10);
const somaDias = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

function lojaDa(s: Sessao, pedida: string | undefined, tela: "estoque" | "relatorios" = "estoque"): string {
  const loja = pedida ?? (s.acesso.lojas.length === 1 ? s.acesso.lojas[0] : undefined);
  if (!loja) throw new ErroApi(422, "escolher_loja", "Escolha a loja.");
  exigirTela(s.acesso, tela, loja);
  return loja;
}

export function registrarFarmacia({ a, rota, corpo }: Contexto) {
  const idDe = (c: { req: { param: (k: string) => string | undefined } }) => z.uuid().parse(c.req.param("id"));

  rota("GET", "/v1/produtos/:id/farmacia", { tela: "produtos" }, async (c) => {
    const s = c.get("sessao");
    const id = idDe(c);
    const r = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("produto_farmacia").selectAll().where("tenant_id", "=", s.tenantId).where("produto_id", "=", id).where("apagado_em", "is", null).executeTakeFirst());
    return c.json(r ? { registro_ms: r.registro_ms, pmc: r.pmc, tarja: r.tarja, retem_receita: r.retem_receita === 1, lista_344: r.lista_344, controla_lote: r.controla_lote === 1, principio_ativo: r.principio_ativo, unidade_sngpc: r.unidade_sngpc } : null);
  });

  rota("PUT", "/v1/produtos/:id/farmacia", { tela: "produtos" }, async (c) => {
    const s = c.get("sessao");
    const id = idDe(c);
    const e = await corpo(
      c,
      z.object({
        registro_ms: z.string().transform((x) => x.replace(/\D/g, "")).refine((x) => x === "" || x.length === 13, "Registro na ANVISA tem 13 números.").nullable().default(null),
        pmc: z.number().int().min(0).nullable().default(null),
        tarja: z.enum(TARJAS).default("sem"),
        retem_receita: z.boolean().default(false),
        lista_344: z.string().refine((x) => x in LISTAS_344, "Lista da Portaria 344 inválida.").nullable().default(null),
        controla_lote: z.boolean().default(true),
        principio_ativo: z.string().trim().max(120).nullable().default(null),
        unidade_sngpc: z.enum(["1", "2"]).nullable().default(null),
      }),
    );
    // controlado (lista 344 ou antimicrobiano) sempre retém receita e controla lote
    const controlado = !!e.lista_344;
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const p = await tx.selectFrom("produto").select(["preco", "descricao"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
      if (!p) throw naoEncontrado("Produto");
      const valores = { registro_ms: e.registro_ms || null, pmc: e.pmc, tarja: e.tarja, retem_receita: controlado || e.retem_receita ? 1 : 0, lista_344: e.lista_344, controla_lote: controlado || e.controla_lote ? 1 : 0, principio_ativo: e.principio_ativo, unidade_sngpc: e.unidade_sngpc };
      const ja = await tx.selectFrom("produto_farmacia").select("id").where("tenant_id", "=", s.tenantId).where("produto_id", "=", id).executeTakeFirst();
      const ctl = a.controle();
      if (ja) await tx.updateTable("produto_farmacia").set({ ...valores, apagado_em: null, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", ja.id).execute();
      else await tx.insertInto("produto_farmacia").values({ id: uuidv7(), tenant_id: s.tenantId, produto_id: id, ...valores, ...ctl }).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "produtos", acao: "farmacia", entidade: "produto", entidadeId: id, depois: valores });
      return { aviso: acimaDoPmc(p.preco, e.pmc) ? `O preço de venda (${(p.preco / 100).toFixed(2).replace(".", ",")}) está acima do PMC. Vender acima do preço máximo é infração na CMED.` : null };
    });
    return c.json({ ok: true, ...r });
  });

  /** Entrada com lote e validade (a nota do distribuidor traz em `rastro`; aqui também à mão). */
  rota("POST", "/v1/estoque/lotes/entrada", { tela: "estoque" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(
      c,
      z.object({
        loja_id: z.uuid().optional(),
        produto_id: z.uuid(),
        lote: z.string().trim().min(1).max(30),
        validade: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Validade AAAA-MM-DD."),
        fabricacao: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
        quantidade: z.number().int().positive(),
        custo_unitario: z.number().int().min(0).nullable().optional(),
        motivo: z.string().trim().max(200).optional(),
      }),
    );
    const loja = lojaDa(s, e.loja_id);
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const p = await tx.selectFrom("produto").select("id").where("tenant_id", "=", s.tenantId).where("id", "=", e.produto_id).where("apagado_em", "is", null).executeTakeFirst();
      if (!p) throw naoEncontrado("Produto");
      let lote = await tx.selectFrom("estoque_lote").select(["id", "validade"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("produto_id", "=", e.produto_id).where("lote", "=", e.lote).executeTakeFirst();
      if (lote && lote.validade !== e.validade) throw new ErroApi(409, "lote_outra_validade", `O lote ${e.lote} já entrou com validade ${lote.validade.split("-").reverse().join("/")}. Confira a nota.`);
      if (!lote) {
        lote = { id: uuidv7(), validade: e.validade };
        await tx.insertInto("estoque_lote").values({ id: lote.id, tenant_id: s.tenantId, loja_id: loja, produto_id: e.produto_id, lote: e.lote, fabricacao: e.fabricacao ?? null, validade: e.validade, momento: a.agora(), ...a.controle() }).execute();
      }
      await tx
        .insertInto("estoque_mov")
        .values({ id: uuidv7(), tenant_id: s.tenantId, loja_id: loja, produto_id: e.produto_id, tipo: "entrada", quantidade: e.quantidade, custo_unitario: e.custo_unitario ?? null, origem_tipo: "manual", origem_id: null, motivo: e.motivo ?? `Entrada do lote ${e.lote}`, usuario_id: s.usuarioId, momento: a.agora(), lote_id: lote.id, ...a.controle() })
        .execute();
      if (e.custo_unitario != null) {
        const ctl = a.controle();
        await tx.updateTable("produto").set({ custo: e.custo_unitario, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("tenant_id", "=", s.tenantId).where("id", "=", e.produto_id).execute();
      }
      return { lote_id: lote.id };
    });
    return c.json(r, 201);
  });

  /** Lotes do produto com o saldo e quantos dias faltam para vencer. */
  rota("GET", "/v1/estoque/lotes", { tela: "estoque" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDa(s, c.req.query("loja"));
    const produto = z.uuid().parse(c.req.query("produto_id"));
    const hoje = hojeBr(a.agora());
    const r = await a.emTenant(s.tenantId, (tx) => saldosLotes(tx, s.tenantId, loja, produto));
    return c.json(r.sort((x, y) => x.validade.localeCompare(y.validade)).map((l) => ({ ...l, dias: diasParaVencer(l.validade, hoje) })));
  });

  /** O que vence nos próximos N dias (e o que já venceu) com saldo: para tirar da gôndola, trocar ou promover. */
  rota("GET", "/v1/relatorios/vencendo", { tela: "estoque" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDa(s, c.req.query("loja"));
    const dias = Math.min(Math.max(Number(c.req.query("dias") ?? 90) || 90, 1), 365);
    const hoje = hojeBr(a.agora());
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const lotes = await tx.selectFrom("estoque_lote as l").innerJoin("produto as p", "p.id", "l.produto_id").select(["l.id", "l.lote", "l.validade", "l.produto_id", "p.descricao", "p.custo", "p.preco"]).where("l.tenant_id", "=", s.tenantId).where("l.loja_id", "=", loja).where("l.apagado_em", "is", null).where("l.validade", "<=", somaDias(hoje, dias)).orderBy("l.validade").execute();
      const out = [];
      const porProduto = new Map<string, Awaited<ReturnType<typeof saldosLotes>>>();
      for (const l of lotes) {
        if (!porProduto.has(l.produto_id)) porProduto.set(l.produto_id, await saldosLotes(tx, s.tenantId, loja, l.produto_id));
        const saldo = porProduto.get(l.produto_id)!.find((x) => x.lote_id === l.id)?.saldo ?? 0;
        if (saldo <= 0) continue;
        out.push({ produto: l.descricao, lote: l.lote, validade: l.validade, dias: diasParaVencer(l.validade, hoje), saldo, valor_custo: l.custo == null ? null : Math.round((l.custo * saldo) / 1000), valor_venda: Math.round((l.preco * saldo) / 1000) });
      }
      return { dias, itens: out, vencidos: out.filter((x) => x.dias < 0).length };
    });
    return c.json(r);
  });

  /**
   * Livro de controlados do período (escrituração da Portaria 344): entradas e saídas de cada medicamento controlado, com
   * o lote e, nas saídas, a receita. É a base do arquivo do SNGPC.
   */
  rota("GET", "/v1/farmacia/livro", { tela: "relatorios" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDa(s, c.req.query("loja"), "relatorios");
    const de = Number(c.req.query("de") ?? 0);
    const ate = Number(c.req.query("ate") ?? 0) || a.agora();
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const ctrl = await tx.selectFrom("produto_farmacia as f").innerJoin("produto as p", "p.id", "f.produto_id").select(["f.produto_id", "f.lista_344", "f.registro_ms", "p.descricao"]).where("f.tenant_id", "=", s.tenantId).where("f.apagado_em", "is", null).where("f.lista_344", "is not", null).execute();
      if (!ctrl.length) return { linhas: [], produtos: 0 };
      const info = new Map(ctrl.map((x) => [x.produto_id, x]));
      const movs = await tx.selectFrom("estoque_mov").select(["id", "produto_id", "tipo", "quantidade", "origem_id", "lote_id", "momento", "motivo"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("produto_id", "in", ctrl.map((x) => x.produto_id)).where("momento", ">=", de).where("momento", "<=", ate).where("apagado_em", "is", null).orderBy("momento").execute();
      const loteIds = [...new Set(movs.map((m) => m.lote_id).filter((x): x is string => !!x))];
      const lotes = new Map(loteIds.length ? (await tx.selectFrom("estoque_lote").select(["id", "lote", "validade"]).where("id", "in", loteIds).execute()).map((l) => [l.id, l]) : []);
      const vendas = [...new Set(movs.filter((m) => m.tipo === "venda" && m.origem_id).map((m) => m.origem_id!))];
      const receitas = vendas.length ? await tx.selectFrom("venda_receita").selectAll().where("tenant_id", "=", s.tenantId).where("venda_id", "in", vendas).execute() : [];
      return {
        produtos: ctrl.length,
        linhas: movs.map((m) => {
          const rec = receitas.find((x) => x.venda_id === m.origem_id && x.produto_id === m.produto_id);
          const l = m.lote_id ? lotes.get(m.lote_id) : undefined;
          return {
            momento: m.momento,
            produto: info.get(m.produto_id)!.descricao,
            registro_ms: info.get(m.produto_id)!.registro_ms,
            lista: info.get(m.produto_id)!.lista_344,
            movimento: m.quantidade > 0 ? "Entrada" : "Saída",
            tipo: m.tipo,
            quantidade: Math.abs(m.quantidade),
            lote: l?.lote ?? null,
            validade: l?.validade ?? null,
            prescritor: rec ? `${rec.prescritor} (${rec.conselho} ${rec.numero_conselho}/${rec.uf_conselho})` : null,
            data_receita: rec?.data_receita ?? null,
            paciente: rec?.paciente ?? null,
            comprador: rec?.comprador ?? null,
          };
        }),
      };
    });
    return c.json(r);
  });
}
