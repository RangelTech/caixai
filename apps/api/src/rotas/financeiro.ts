import { FORMAS, exigirTela, hojeEm, parcelasCrediario, textoBusca, uuidv7, valorEfetivo, type Forma } from "@caixai/core";
import type { Tx } from "@caixai/db";
import { sql } from "kysely";
import { z } from "zod";
import type { Contexto, Sessao } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { sessaoAberta } from "../servicos/caixa.js";
import { auditar } from "../servicos/empresa.js";

const centavos = z.number().int().min(0).max(1_000_000_000_00);
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data no formato AAAA-MM-DD.");
const FUSO = "America/Sao_Paulo";

function lojaDe(s: Sessao, pedida: string | undefined, tela: "contas_pagar" | "fluxo_caixa"): string {
  const l = pedida ?? (s.acesso.lojas.length === 1 ? s.acesso.lojas[0] : undefined);
  if (!l) throw new ErroApi(422, "escolher_loja", "Escolha a loja.");
  exigirTela(s.acesso, tela, l);
  return l;
}

async function pagoPorTitulo(tx: Tx, tenantId: string, ids: string[]): Promise<Map<string, number>> {
  if (!ids.length) return new Map();
  const r = await tx.selectFrom("pagamento_conta").select(["titulo_id", sql<string>`coalesce(sum(valor), 0)`.as("v")]).where("tenant_id", "=", tenantId).where("titulo_id", "in", ids).groupBy("titulo_id").execute();
  return new Map(r.map((x) => [x.titulo_id, Number(x.v)]));
}

export function registrarFinanceiro({ a, rota, corpo, idDaRota, terminalLocal }: Contexto) {
  const hoje = () => hojeEm(FUSO, a.agora());

  // ================= categorias =================
  rota("GET", "/v1/financeiro/categorias", { tela: "contas_pagar" }, async (c) => {
    const s = c.get("sessao");
    return c.json(await a.emTenant(s.tenantId, (tx) => tx.selectFrom("categoria_financeira").select(["id", "nome", "tipo"]).where("tenant_id", "=", s.tenantId).where("apagado_em", "is", null).orderBy("nome").execute()));
  });

  rota("POST", "/v1/financeiro/categorias", { tela: "contas_pagar" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ nome: z.string().trim().min(2).max(60), tipo: z.enum(["despesa", "receita"]).default("despesa") }));
    const id = uuidv7();
    await a.emTenant(s.tenantId, async (tx) => {
      const ja = await tx.selectFrom("categoria_financeira").select("id").where("tenant_id", "=", s.tenantId).where("nome", "=", e.nome).where("apagado_em", "is", null).executeTakeFirst();
      if (ja) throw new ErroApi(409, "categoria_existe", "Já existe uma categoria com esse nome.");
      await tx.insertInto("categoria_financeira").values({ id, tenant_id: s.tenantId, nome: e.nome, tipo: e.tipo, ...a.controle() }).execute();
    });
    return c.json({ id }, 201);
  });

  // ================= contas a pagar =================
  rota("GET", "/v1/pagar", { tela: "contas_pagar" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDe(s, c.req.query("loja"), "contas_pagar");
    const situacao = c.req.query("situacao") ?? "aberto";
    const q = textoBusca(c.req.query("q") ?? "");
    const h = hoje();
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const tits = await tx
        .selectFrom("titulo_pagar as t")
        .leftJoin("fornecedor as f", "f.id", "t.fornecedor_id")
        .leftJoin("categoria_financeira as cf", "cf.id", "t.categoria_id")
        .select(["t.id", "t.descricao", "t.documento", "t.vencimento", "t.valor", "t.status", "t.parcela", "t.parcelas", "t.fornecedor_id", "t.pagar_json", "t.pagfor_status", "t.pagfor_erro", "f.nome as fornecedor", "cf.nome as categoria"])
        .where("t.tenant_id", "=", s.tenantId)
        .where("t.loja_id", "=", loja)
        .where("t.apagado_em", "is", null)
        .orderBy("t.vencimento")
        .limit(1000)
        .execute();
      const pago = await pagoPorTitulo(tx, s.tenantId, tits.map((t) => t.id));
      return tits.map((t) => {
        const p = pago.get(t.id) ?? 0;
        const saldo = t.status === "cancelado" ? 0 : Math.max(t.valor - p, 0);
        const sit = t.status === "cancelado" ? "cancelado" : saldo === 0 ? "pago" : t.vencimento < h ? "vencido" : "aberto";
        const { pagar_json, ...resto } = t;
        return { ...resto, pagar_banco: pagar_json ? (JSON.parse(pagar_json) as { forma: string }) : null, pago: p, saldo, situacao: sit };
      });
    });
    const filtrado = r.filter((t) => (situacao === "aberto" ? t.situacao === "aberto" || t.situacao === "vencido" : t.situacao === situacao)).filter((t) => !q || textoBusca(t.descricao, t.fornecedor, t.documento).includes(q));
    const abertos = r.filter((t) => t.saldo > 0);
    return c.json({
      contas: filtrado,
      total_aberto: abertos.reduce((x, t) => x + t.saldo, 0),
      vencido: abertos.filter((t) => t.vencimento < h).reduce((x, t) => x + t.saldo, 0),
      vence_7_dias: abertos.filter((t) => t.vencimento >= h && t.vencimento <= new Date(Date.parse(`${h}T12:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10)).reduce((x, t) => x + t.saldo, 0),
    });
  });

  rota("POST", "/v1/pagar", { tela: "contas_pagar" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(
      c,
      z.object({
        loja_id: z.uuid().optional(),
        descricao: z.string().trim().min(2).max(120),
        fornecedor_id: z.uuid().nullable().optional(),
        categoria_id: z.uuid().nullable().optional(),
        documento: z.string().max(60).nullable().optional(),
        valor: centavos.min(1),
        vencimento: data,
        /** Repetir todo mês (aluguel, luz): cria N contas com o mesmo dia. */
        repetir_meses: z.number().int().min(1).max(36).default(1),
        /** Ou dividir o valor em N parcelas mensais (compra parcelada). */
        parcelas: z.number().int().min(1).max(24).default(1),
      }),
    );
    if (e.repetir_meses > 1 && e.parcelas > 1) throw new ErroApi(422, "repetir_ou_parcelar", "Escolha repetir todo mês ou parcelar, não os dois.");
    const loja = lojaDe(s, e.loja_id, "contas_pagar");
    const grupo = uuidv7();
    const ids = await a.emTenant(s.tenantId, async (tx) => {
      const lista =
        e.parcelas > 1
          ? parcelasCrediario(e.valor, e.parcelas, e.vencimento)
          : parcelasCrediario(e.valor * e.repetir_meses, e.repetir_meses, e.vencimento).map((p) => ({ ...p, valor: e.valor }));
      const criados: string[] = [];
      for (const p of lista) {
        const id = uuidv7();
        await tx
          .insertInto("titulo_pagar")
          .values({ id, tenant_id: s.tenantId, loja_id: loja, fornecedor_id: e.fornecedor_id ?? null, categoria_id: e.categoria_id ?? null, descricao: e.descricao, documento: e.documento ?? null, vencimento: p.vencimento, valor: p.valor, status: "aberto", grupo_id: lista.length > 1 ? grupo : null, parcela: p.numero, parcelas: lista.length, origem_tipo: null, origem_id: null, momento: a.agora(), ...a.controle() })
          .execute();
        criados.push(id);
      }
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: loja, tela: "contas_pagar", acao: "lancar", entidade: "titulo_pagar", entidadeId: criados[0]!, depois: { descricao: e.descricao, valor: e.valor, quantidade: lista.length } });
      return criados;
    });
    return c.json({ ids }, 201);
  });

  rota("POST", "/v1/pagar/:id/pagar", { tela: "contas_pagar" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ valor: centavos.min(1).optional(), juros: centavos.default(0), desconto: centavos.default(0), forma: z.enum(FORMAS).refine((f) => f !== "crediario", "Forma inválida.") }));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const t = await tx.selectFrom("titulo_pagar").selectAll().where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
      if (!t) throw naoEncontrado("Conta");
      exigirTela(s.acesso, "contas_pagar", t.loja_id);
      if (t.status === "cancelado") throw new ErroApi(409, "cancelada", "Conta cancelada.");
      const saldo = t.valor - ((await pagoPorTitulo(tx, s.tenantId, [id])).get(id) ?? 0);
      if (saldo <= 0) throw new ErroApi(409, "ja_paga", "Esta conta já está paga.");
      const valor = e.valor ?? saldo;
      if (valor > saldo) throw new ErroApi(422, "valor_maior", "Valor maior que o saldo da conta.");
      if (e.desconto > valor) throw new ErroApi(422, "desconto", "Desconto maior que o valor.");
      // em dinheiro com o caixa aberto: sai da gaveta e aparece no fechamento
      const sessao = e.forma === "dinheiro" ? await sessaoAberta(tx, s.tenantId, s.usuarioId, t.loja_id, terminalLocal()) : undefined;
      await tx.insertInto("pagamento_conta").values({ id: uuidv7(), tenant_id: s.tenantId, loja_id: t.loja_id, titulo_id: id, valor, juros: e.juros, desconto: e.desconto, forma: e.forma, sessao_id: sessao?.id ?? null, usuario_id: s.usuarioId, momento: a.agora(), ...a.controle() }).execute();
      const quitou = valor >= saldo;
      if (quitou) {
        const ctl = a.controle();
        await tx.updateTable("titulo_pagar").set({ status: "pago", atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("tenant_id", "=", s.tenantId).where("id", "=", id).execute();
      }
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: t.loja_id, tela: "contas_pagar", acao: "pagar", entidade: "titulo_pagar", entidadeId: id, depois: { valor, juros: e.juros, desconto: e.desconto, forma: e.forma } });
      return { quitou, saldo_restante: saldo - valor, saiu_do_caixa: !!sessao };
    });
    return c.json(r, 201);
  });

  rota("POST", "/v1/pagar/:id/cancelar", { tela: "contas_pagar" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    await a.emTenant(s.tenantId, async (tx) => {
      const t = await tx.selectFrom("titulo_pagar").select(["status"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).executeTakeFirst();
      if (!t) throw naoEncontrado("Conta");
      const pago = (await pagoPorTitulo(tx, s.tenantId, [id])).get(id) ?? 0;
      if (pago > 0) throw new ErroApi(409, "tem_pagamento", "Conta com pagamento não pode ser cancelada.");
      const ctl = a.controle();
      await tx.updateTable("titulo_pagar").set({ status: "cancelado", atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("tenant_id", "=", s.tenantId).where("id", "=", id).execute();
    });
    return c.json({ id, status: "cancelado" });
  });

  // ================= fluxo de caixa =================
  /** Por dia: o que entrou e saiu de verdade e o que está previsto (a receber e a pagar), com saldo acumulado. */
  rota("GET", "/v1/financeiro/fluxo", { tela: "fluxo_caixa" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDe(s, c.req.query("loja"), "fluxo_caixa");
    const de = c.req.query("de") ?? hoje();
    const ate = c.req.query("ate") ?? new Date(Date.parse(`${de}T12:00:00Z`) + 29 * 86_400_000).toISOString().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(de) || !/^\d{4}-\d{2}-\d{2}$/.test(ate) || ate < de) throw new ErroApi(422, "periodo", "Período inválido.");
    const dia = (ms: number) => hojeEm(FUSO, ms);
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const ini = Date.parse(`${de}T00:00:00-03:00`);
      const fim = Date.parse(`${ate}T23:59:59.999-03:00`);
      const m = new Map<string, { entrou: number; saiu: number; a_receber: number; a_pagar: number; atrasado_receber: number; atrasado_pagar: number }>();
      const linha = (d: string) => m.get(d) ?? (m.set(d, { entrou: 0, saiu: 0, a_receber: 0, a_pagar: 0, atrasado_receber: 0, atrasado_pagar: 0 }), m.get(d)!);

      const vendas = await tx.selectFrom("venda").select(["id", "momento", "troco"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("status", "=", "concluida").where("momento", ">=", ini).where("momento", "<=", fim).execute();
      if (vendas.length) {
        const pags = await tx.selectFrom("pagamento").select(["venda_id", "forma", "valor"]).where("tenant_id", "=", s.tenantId).where("venda_id", "in", vendas.map((v) => v.id)).execute();
        for (const v of vendas) {
          for (const [f, val] of valorEfetivo(pags.filter((p) => p.venda_id === v.id).map((p) => ({ forma: p.forma as Forma, valor: p.valor })), v.troco)) if (f !== "crediario") linha(dia(v.momento)).entrou += val;
        }
      }
      for (const b of await tx.selectFrom("baixa").select(["momento", "total_recebido"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("momento", ">=", ini).where("momento", "<=", fim).execute()) linha(dia(b.momento)).entrou += b.total_recebido;
      for (const p of await tx.selectFrom("pagamento_conta").select(["momento", "valor", "juros", "desconto"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("momento", ">=", ini).where("momento", "<=", fim).execute()) linha(dia(p.momento)).saiu += p.valor + p.juros - p.desconto;

      // previsto: saldos em aberto pelo vencimento; o que já venceu e não foi pago entra no primeiro dia (é dinheiro de agora)
      const incluiAtrasado = de <= hoje();
      const desde = incluiAtrasado ? "0000-00-00" : de;
      const noDia = (venc: string) => (venc < de ? de : venc);
      const rec = await tx.selectFrom("titulo_receber").select(["id", "vencimento", "valor"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("status", "=", "aberto").where("vencimento", ">=", desde).where("vencimento", "<=", ate).execute();
      const recPago = rec.length ? new Map((await tx.selectFrom("baixa").select(["titulo_id", sql<string>`coalesce(sum(valor), 0)`.as("v")]).where("tenant_id", "=", s.tenantId).where("titulo_id", "in", rec.map((t) => t.id)).groupBy("titulo_id").execute()).map((x) => [x.titulo_id, Number(x.v)])) : new Map<string, number>();
      for (const t of rec) {
        const saldo = Math.max(t.valor - (recPago.get(t.id) ?? 0), 0);
        linha(noDia(t.vencimento)).a_receber += saldo;
        if (t.vencimento < de) linha(de).atrasado_receber += saldo;
      }
      const pag = await tx.selectFrom("titulo_pagar").select(["id", "vencimento", "valor"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("status", "=", "aberto").where("vencimento", ">=", desde).where("vencimento", "<=", ate).execute();
      const pagPago = await pagoPorTitulo(tx, s.tenantId, pag.map((t) => t.id));
      for (const t of pag) {
        const saldo = Math.max(t.valor - (pagPago.get(t.id) ?? 0), 0);
        linha(noDia(t.vencimento)).a_pagar += saldo;
        if (t.vencimento < de) linha(de).atrasado_pagar += saldo;
      }
      return m;
    });
    let saldo = 0;
    const dias = [...r.entries()]
      .sort(([x], [y]) => (x < y ? -1 : 1))
      .map(([d, v]) => {
        saldo += v.entrou - v.saiu + v.a_receber - v.a_pagar;
        return { dia: d, ...v, saldo_acumulado: saldo };
      });
    const tot = dias.reduce((x, d) => ({ entrou: x.entrou + d.entrou, saiu: x.saiu + d.saiu, a_receber: x.a_receber + d.a_receber, a_pagar: x.a_pagar + d.a_pagar }), { entrou: 0, saiu: 0, a_receber: 0, a_pagar: 0 });
    return c.json({ de, ate, dias, totais: { ...tot, resultado: tot.entrou - tot.saiu + tot.a_receber - tot.a_pagar } });
  });
}
