/**
 * Frente de caixa, jornada revista (spec 73 §3): formas de pagamento por loja e por computador de caixa, operadores que podem
 * trocar no caixa pelo PIN e os fechamentos de caixa para o gerente conferir.
 */
import { conferirFormasCaixa, exigirTela, formasDoCaixa, lerFormasCaixa, ORDEM_FORMAS_CAIXA, podeAcessar, type FormasCaixa } from "@caixai/core";
import type { Tx } from "@caixai/db";
import { z } from "zod";
import { carregarAcesso } from "../acesso.js";
import type { Contexto, Sessao } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { auditar } from "../servicos/empresa.js";

const EsquemaFormas = z.object({
  formas: z.array(z.object({ forma: z.enum(ORDEM_FORMAS_CAIXA as unknown as [string, ...string[]]), ligada: z.boolean() })).min(1).max(20),
  pix: z.enum(["configurado", "registrar"]),
  cartao: z.enum(["maquininha", "point"]),
});

function lojaPara(s: Sessao, pedida: string | undefined, tela: Parameters<typeof exigirTela>[1]): string {
  const loja = pedida ?? (s.acesso.lojas.length === 1 ? s.acesso.lojas[0] : undefined);
  if (!loja) throw new ErroApi(422, "escolher_loja", "Escolha a loja.");
  exigirTela(s.acesso, tela, loja);
  return loja;
}

/** Formas que valem no caixa agora (computador do caixa sobrepõe a loja). Usada também pelo /v1/caixa/atual e pela venda. */
export async function formasEfetivas(tx: Tx, tenantId: string, loja: string, terminal: string | null): Promise<FormasCaixa> {
  const lj = await tx.selectFrom("loja").select("formas_caixa_json").where("tenant_id", "=", tenantId).where("id", "=", loja).executeTakeFirst();
  const tm = terminal ? await tx.selectFrom("terminal").select("formas_caixa_json").where("tenant_id", "=", tenantId).where("id", "=", terminal).executeTakeFirst() : null;
  return formasDoCaixa(lj?.formas_caixa_json ?? null, tm?.formas_caixa_json ?? null);
}

export function registrarCaixa({ a, rota, corpo, idDaRota }: Contexto) {
  // ================= formas de pagamento do caixa =================
  rota("GET", "/v1/caixa/formas", { tela: "config_pagamentos" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaPara(s, c.req.query("loja"), "config_pagamentos");
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const lj = await tx.selectFrom("loja").select("formas_caixa_json").where("tenant_id", "=", s.tenantId).where("id", "=", loja).executeTakeFirst();
      const ts = await tx.selectFrom("terminal").select(["id", "nome", "formas_caixa_json"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("ativo", "=", 1).where("apagado_em", "is", null).orderBy("nome").execute();
      return { loja: lerFormasCaixa(lj?.formas_caixa_json ?? null), terminais: ts.map((t) => ({ id: t.id, nome: t.nome, formas: t.formas_caixa_json ? lerFormasCaixa(t.formas_caixa_json) : null })) };
    });
    return c.json(r);
  });

  /** Grava as formas da loja ou de um computador de caixa (formas null no computador = volta a seguir a loja). */
  rota("PUT", "/v1/caixa/formas", { tela: "config_pagamentos" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ loja: z.uuid().optional(), terminal_id: z.uuid().nullable().optional(), formas: EsquemaFormas.nullable() }));
    const loja = lojaPara(s, e.loja, "config_pagamentos");
    if (!e.terminal_id && !e.formas) throw new ErroApi(422, "formas_obrigatorias", "Informe as formas da loja.");
    const f = e.formas ? lerFormasCaixa(e.formas) : null;
    const problema = f ? conferirFormasCaixa(f) : null;
    if (problema) throw new ErroApi(422, "formas_invalidas", problema);
    await a.emTenant(s.tenantId, async (tx) => {
      const ctl = a.controle();
      const valor = f ? JSON.stringify(f) : null;
      if (e.terminal_id) {
        const r = await tx.updateTable("terminal").set({ formas_caixa_json: valor, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("id", "=", e.terminal_id).executeTakeFirst();
        if (!r.numUpdatedRows) throw naoEncontrado("Computador de caixa");
      } else {
        await tx.updateTable("loja").set({ formas_caixa_json: valor, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("tenant_id", "=", s.tenantId).where("id", "=", loja).execute();
      }
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: loja, tela: "config_pagamentos", acao: "formas_caixa", entidade: e.terminal_id ? "terminal" : "loja", entidadeId: e.terminal_id ?? loja, depois: f });
    });
    return c.json({ formas: f });
  });

  // ================= operadores (trocar pelo PIN) =================
  /** Quem pode operar este caixa e já tem PIN: a lista do "Trocar operador". */
  rota("GET", "/v1/caixa/operadores", { tela: "pdv" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaPara(s, c.req.query("loja"), "pdv");
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const us = await tx.selectFrom("usuario").select(["id", "nome", "pin_hash"]).where("tenant_id", "=", s.tenantId).where("ativo", "=", 1).where("apagado_em", "is", null).orderBy("nome").execute();
      const lista: { id: string; nome: string; tem_pin: boolean }[] = [];
      for (const u of us) {
        const ac = await carregarAcesso(tx, s.tenantId, u.id);
        if (ac && podeAcessar(ac, "pdv", loja)) lista.push({ id: u.id, nome: u.nome, tem_pin: !!u.pin_hash });
      }
      return lista;
    });
    return c.json({ tenant_id: s.tenantId, operadores: r });
  });

  /**
   * Quem pode usar uma tela de aparelho compartilhado (caixa ou garçom) e tem PIN (spec 73 §9.1): a lista do
   * "Quem está usando?" que abre ao entrar na tela. Só responde para quem já tem a tela.
   */
  rota("GET", "/v1/operadores", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    const tela = z.enum(["pdv", "mesas_comandas"]).catch("pdv").parse(c.req.query("tela"));
    const loja = lojaPara(s, c.req.query("loja"), tela);
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const us = await tx.selectFrom("usuario").select(["id", "nome", "pin_hash"]).where("tenant_id", "=", s.tenantId).where("ativo", "=", 1).where("apagado_em", "is", null).orderBy("nome").execute();
      const lista: { id: string; nome: string; tem_pin: boolean }[] = [];
      for (const u of us) {
        const ac = await carregarAcesso(tx, s.tenantId, u.id);
        if (ac && podeAcessar(ac, tela, loja)) lista.push({ id: u.id, nome: u.nome, tem_pin: !!u.pin_hash });
      }
      return lista;
    });
    return c.json({ tenant_id: s.tenantId, operadores: r });
  });

  // ================= fechamentos de caixa (gerente) =================
  const nomes = async (tx: Tx, tenantId: string, ids: (string | null)[]) => {
    const u = [...new Set(ids.filter((x): x is string => !!x))];
    if (!u.length) return new Map<string, string>();
    const r = await tx.selectFrom("usuario").select(["id", "nome"]).where("tenant_id", "=", tenantId).where("id", "in", u).execute();
    return new Map(r.map((x) => [x.id, x.nome]));
  };
  const json = (v: unknown) => (v == null ? null : typeof v === "string" ? (JSON.parse(v) as Record<string, number>) : (v as Record<string, number>));

  rota("GET", "/v1/caixa/sessoes", { tela: "fechamentos_caixa" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaPara(s, c.req.query("loja"), "fechamentos_caixa");
    const de = Number(c.req.query("de") ?? 0) || a.agora() - 31 * 864e5;
    const ate = Number(c.req.query("ate") ?? 0) || a.agora() + 864e5;
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const ss = await tx
        .selectFrom("caixa_sessao")
        .selectAll()
        .where("tenant_id", "=", s.tenantId)
        .where("loja_id", "=", loja)
        .where("apagado_em", "is", null)
        .where("abertura_em", ">=", de)
        .where("abertura_em", "<=", ate)
        .orderBy("abertura_em", "desc")
        .limit(300)
        .execute();
      const us = await nomes(tx, s.tenantId, ss.flatMap((x) => [x.usuario_id, x.fechado_por, x.conferido_por]));
      const tids = [...new Set(ss.map((x) => x.terminal_id).filter((x): x is string => !!x))];
      const ts = tids.length ? await tx.selectFrom("terminal").select(["id", "nome"]).where("tenant_id", "=", s.tenantId).where("id", "in", tids).execute() : [];
      const tn = new Map(ts.map((t) => [t.id, t.nome]));
      const ids = ss.map((x) => x.id);
      const vendas = ids.length
        ? await tx.selectFrom("venda").select(["sessao_id", (eb) => eb.fn.countAll<number>().as("n"), (eb) => eb.fn.sum<number>("total").as("t")]).where("tenant_id", "=", s.tenantId).where("sessao_id", "in", ids).where("status", "=", "concluida").groupBy("sessao_id").execute()
        : [];
      const vm = new Map(vendas.map((v) => [v.sessao_id, { n: Number(v.n), t: Number(v.t ?? 0) }]));
      return ss.map((x) => ({
        id: x.id,
        status: x.status,
        caixa: x.terminal_id ? (tn.get(x.terminal_id) ?? "Computador") : "Navegador",
        operador: us.get(x.usuario_id) ?? "",
        abertura_em: x.abertura_em,
        valor_abertura: x.valor_abertura,
        fechamento_em: x.fechamento_em,
        fechado_por: x.fechado_por ? (us.get(x.fechado_por) ?? "") : null,
        vendas: vm.get(x.id)?.n ?? 0,
        total_vendas: vm.get(x.id)?.t ?? 0,
        esperado: json(x.esperado_json),
        declarado: json(x.declarado_json),
        diferenca: x.diferenca,
        conferido_em: x.conferido_em,
        conferido_por: x.conferido_por ? (us.get(x.conferido_por) ?? "") : null,
        conferencia_obs: x.conferencia_obs,
      }));
    });
    return c.json(r);
  });

  /** Detalhe do fechamento: movimentos (sangria, suprimento) e vendas por forma. */
  rota("GET", "/v1/caixa/sessoes/:id", { tela: "fechamentos_caixa" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const x = await tx.selectFrom("caixa_sessao").selectAll().where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
      if (!x) return null;
      exigirTela(s.acesso, "fechamentos_caixa", x.loja_id);
      const movs = await tx.selectFrom("caixa_mov").select(["id", "tipo", "valor", "motivo", "usuario_id", "autorizado_por", "momento"]).where("tenant_id", "=", s.tenantId).where("sessao_id", "=", id).orderBy("momento").execute();
      const us = await nomes(tx, s.tenantId, [x.usuario_id, x.fechado_por, x.conferido_por, ...movs.flatMap((m) => [m.usuario_id, m.autorizado_por])]);
      const pags = await tx
        .selectFrom("pagamento as p")
        .innerJoin("venda as v", "v.id", "p.venda_id")
        .select(["p.forma", (eb) => eb.fn.sum<number>("p.valor").as("v")])
        .where("v.tenant_id", "=", s.tenantId)
        .where("v.sessao_id", "=", id)
        .where("v.status", "=", "concluida")
        .groupBy("p.forma")
        .execute();
      return {
        id: x.id,
        status: x.status,
        operador: us.get(x.usuario_id) ?? "",
        abertura_em: x.abertura_em,
        valor_abertura: x.valor_abertura,
        fechamento_em: x.fechamento_em,
        fechado_por: x.fechado_por ? (us.get(x.fechado_por) ?? "") : null,
        esperado: json(x.esperado_json),
        declarado: json(x.declarado_json),
        diferenca: x.diferenca,
        vendas_por_forma: Object.fromEntries(pags.map((p) => [p.forma, Number(p.v ?? 0)])),
        movimentos: movs.map((m) => ({ ...m, usuario: us.get(m.usuario_id) ?? "", autorizado_por: m.autorizado_por ? (us.get(m.autorizado_por) ?? "") : null })),
        conferido_em: x.conferido_em,
        conferido_por: x.conferido_por ? (us.get(x.conferido_por) ?? "") : null,
        conferencia_obs: x.conferencia_obs,
      };
    });
    if (!r) throw naoEncontrado("Fechamento");
    return c.json(r);
  });

  rota("POST", "/v1/caixa/sessoes/:id/conferir", { tela: "fechamentos_caixa" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ observacao: z.string().trim().max(300).optional() }));
    await a.emTenant(s.tenantId, async (tx) => {
      const x = await tx.selectFrom("caixa_sessao").select(["loja_id", "status"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
      if (!x) throw naoEncontrado("Fechamento");
      exigirTela(s.acesso, "fechamentos_caixa", x.loja_id);
      if (x.status !== "fechada") throw new ErroApi(409, "caixa_aberto", "Só dá para conferir um caixa já fechado.");
      const ctl = a.controle();
      await tx.updateTable("caixa_sessao").set({ conferido_em: a.agora(), conferido_por: s.usuarioId, conferencia_obs: e.observacao ?? null, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", id).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: x.loja_id, tela: "fechamentos_caixa", acao: "conferir_caixa", entidade: "caixa_sessao", entidadeId: id, depois: { observacao: e.observacao ?? null } });
    });
    return c.json({ ok: true });
  });
}
