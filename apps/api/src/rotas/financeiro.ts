import { FORMAS, NOME_FORMA, dentroDoPeriodo, diaDoCredito, exigirTela, filtroTitulos, hojeEm, montarExtrato, type LancamentoExtrato, parcelasCrediario, textoBusca, uuidv7, valorEfetivo, type Forma } from "@caixai/core";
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

/** Data (AAAA-MM-DD, fuso da loja) do último pagamento de cada conta: filtro "pago em" (spec 81 item 34). */
async function ultimoPagamento(tx: Tx, tenantId: string, ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const r = await tx.selectFrom("pagamento_conta").select(["titulo_id", sql<number>`max(momento)`.as("m")]).where("tenant_id", "=", tenantId).where("titulo_id", "in", ids).groupBy("titulo_id").execute();
  return new Map(r.map((x) => [x.titulo_id, hojeEm(FUSO, Number(x.m))]));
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
        .select(["t.id", "t.descricao", "t.documento", "t.vencimento", "t.valor", "t.status", "t.parcela", "t.parcelas", "t.fornecedor_id", "t.categoria_id", "t.pagar_json", "t.pagfor_status", "t.pagfor_erro", "t.momento", "f.nome as fornecedor", "cf.nome as categoria"])
        .where("t.tenant_id", "=", s.tenantId)
        .where("t.loja_id", "=", loja)
        .where("t.apagado_em", "is", null)
        .orderBy("t.vencimento")
        .limit(1000)
        .execute();
      const pago = await pagoPorTitulo(tx, s.tenantId, tits.map((t) => t.id));
      const pagoEm = await ultimoPagamento(tx, s.tenantId, tits.map((t) => t.id));
      return tits.map((t) => {
        const p = pago.get(t.id) ?? 0;
        const saldo = t.status === "cancelado" ? 0 : Math.max(t.valor - p, 0);
        const sit = t.status === "cancelado" ? "cancelado" : saldo === 0 ? "pago" : t.vencimento < h ? "vencido" : "aberto";
        const { pagar_json, momento, ...resto } = t;
        return { ...resto, pagar_banco: pagar_json ? (JSON.parse(pagar_json) as { forma: string }) : null, pago: p, saldo, situacao: sit, pago_em: pagoEm.get(t.id) ?? null, emissao: hojeEm(FUSO, momento) };
      });
    });
    // filtros (spec 81 item 34): situação ("todos" mostra tudo), período pela data escolhida, categoria e forma de pagar
    const f = filtroTitulos({ atalho: c.req.query("atalho"), de: c.req.query("de"), ate: c.req.query("ate"), campo: c.req.query("campo") }, h);
    const categoria = c.req.query("categoria_id");
    const forma = c.req.query("forma");
    const filtrado = r
      .filter((t) => situacao === "todos" || (situacao === "aberto" ? t.situacao === "aberto" || t.situacao === "vencido" : t.situacao === situacao))
      .filter((t) => !q || textoBusca(t.descricao, t.fornecedor, t.documento).includes(q))
      .filter((t) => dentroDoPeriodo(f, { vencimento: t.vencimento, pagamento: t.pago_em, emissao: t.emissao }))
      .filter((t) => !f.soVencidos || (t.saldo > 0 && t.vencimento < h))
      .filter((t) => !categoria || t.categoria_id === categoria)
      .filter((t) => !forma || (forma === "sem" ? !t.pagar_banco : t.pagar_banco?.forma === forma));
    const abertos = r.filter((t) => t.saldo > 0);
    return c.json({
      contas: filtrado,
      filtro: { quantidade: filtrado.length, valor: filtrado.reduce((x, t) => x + t.valor, 0), pago: filtrado.reduce((x, t) => x + t.pago, 0), aberto: filtrado.reduce((x, t) => x + t.saldo, 0) },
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

  // ================= extrato (fluxo de caixa consultivo, spec 81 itens 35, 36 e 80) =================
  /** Saldo de partida e prazos do cartão da loja. */
  rota("GET", "/v1/financeiro/extrato/config", { tela: "fluxo_caixa" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDe(s, c.req.query("loja"), "fluxo_caixa");
    const l = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("loja").select(["saldo_partida", "saldo_partida_em", "cartao_credito_dias", "cartao_debito_dias"]).where("tenant_id", "=", s.tenantId).where("id", "=", loja).executeTakeFirst());
    // saldo de cada banco vindo do extrato (OFX ou integração), para usar como partida (spec 81 item 80)
    const contas = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("conta_pagamento").select(["conta", "banco_json"]).where("tenant_id", "=", s.tenantId).where("provedor", "in", ["next", "ofx", "banco"]).where("apagado_em", "is", null).execute());
    const saldos_banco = contas
      .map((k) => ({ conta: k.conta ?? "", ex: (typeof k.banco_json === "string" ? JSON.parse(k.banco_json) : (k.banco_json ?? {}))?.extrato as { saldo?: number; saldo_em?: string } | undefined }))
      .filter((x) => typeof x.ex?.saldo === "number" && x.ex.saldo_em)
      .map((x) => ({ conta: x.conta, saldo: x.ex!.saldo!, em: x.ex!.saldo_em! }));
    return c.json({ saldo_partida: l?.saldo_partida ?? null, saldo_partida_em: l?.saldo_partida_em ?? null, cartao_credito_dias: l?.cartao_credito_dias ?? 30, cartao_debito_dias: l?.cartao_debito_dias ?? 1, saldos_banco });
  });

  rota("PUT", "/v1/financeiro/extrato/config", { tela: "fluxo_caixa" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(
      c,
      z.object({
        loja: z.uuid().optional(),
        saldo_partida: z.number().int().min(-1_000_000_000_00).max(1_000_000_000_00),
        saldo_partida_em: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        cartao_credito_dias: z.number().int().min(0).max(60).default(30),
        cartao_debito_dias: z.number().int().min(0).max(10).default(1),
      }),
    );
    const loja = lojaDe(s, e.loja, "fluxo_caixa");
    await a.emTenant(s.tenantId, async (tx) => {
      const ctl = a.controle();
      await tx
        .updateTable("loja")
        .set({ saldo_partida: e.saldo_partida, saldo_partida_em: e.saldo_partida_em, cartao_credito_dias: e.cartao_credito_dias, cartao_debito_dias: e.cartao_debito_dias, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc })
        .where("tenant_id", "=", s.tenantId)
        .where("id", "=", loja)
        .execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: loja, tela: "fluxo_caixa", acao: "saldo_partida", entidade: "loja", entidadeId: loja, depois: e });
    });
    return c.json({ ok: true });
  });

  /**
   * Extrato do período: cada lançamento (vendas do dia por forma, recebimentos, contas pagas, títulos a vencer, cartão a
   * cair), entradas e saídas, saldo depois de cada dia a partir do saldo inicial (saldo de partida + o que aconteceu
   * entre a partida e o início do período), totais e os dias em que o saldo fica negativo.
   */
  rota("GET", "/v1/financeiro/extrato", { tela: "fluxo_caixa" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDe(s, c.req.query("loja"), "fluxo_caixa");
    const h = hoje();
    const f = filtroTitulos({ atalho: c.req.query("atalho"), de: c.req.query("de"), ate: c.req.query("ate") }, h);
    const de = f.de ?? h;
    const ate = f.ate ?? de;
    if (ate < de) throw new ErroApi(422, "periodo", "Período inválido.");
    if (Date.parse(`${ate}T12:00:00Z`) - Date.parse(`${de}T12:00:00Z`) > 400 * 86_400_000) throw new ErroApi(422, "periodo", "Escolha um período de até 13 meses.");
    const tipo = c.req.query("tipo") ?? "todos";
    const dia = (ms: number) => hojeEm(FUSO, ms);
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const cfg = await tx.selectFrom("loja").select(["saldo_partida", "saldo_partida_em", "cartao_credito_dias", "cartao_debito_dias"]).where("tenant_id", "=", s.tenantId).where("id", "=", loja).executeTakeFirst();
      const prazo = { credito: cfg?.cartao_credito_dias ?? 30, debito: cfg?.cartao_debito_dias ?? 1 };
      const partida = cfg?.saldo_partida_em ?? null;
      // o realizado é lido desde a partida (para o saldo inicial) ou desde o início do período
      const desde = partida && partida < de ? partida : de;
      const ini = Date.parse(`${desde}T00:00:00-03:00`) - 60 * 86_400_000; // cartão vendido antes ainda pode cair no período
      const fim = Date.parse(`${ate}T23:59:59.999-03:00`);
      const ls: LancamentoExtrato[] = [];

      // vendas: um lançamento por dia e forma (dinheiro, Pix... no dia; cartão quando cai)
      const vendas = await tx.selectFrom("venda").select(["id", "momento", "troco"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("status", "=", "concluida").where("momento", ">=", ini).where("momento", "<=", fim).execute();
      if (vendas.length) {
        const pags = await tx.selectFrom("pagamento").select(["venda_id", "forma", "valor"]).where("tenant_id", "=", s.tenantId).where("venda_id", "in", vendas.map((v) => v.id)).execute();
        const soma = new Map<string, { valor: number; n: number; previsto: boolean; forma: string }>();
        for (const v of vendas) {
          for (const [fm, val] of valorEfetivo(pags.filter((p) => p.venda_id === v.id).map((p) => ({ forma: p.forma as Forma, valor: p.valor })), v.troco)) {
            if (fm === "crediario" || fm === "boleto" || !val) continue;
            const cai = diaDoCredito(dia(v.momento), fm, prazo);
            const k = `${cai}|${fm}`;
            const x = soma.get(k) ?? { valor: 0, n: 0, previsto: cai > h, forma: fm };
            x.valor += val;
            x.n++;
            soma.set(k, x);
          }
        }
        for (const [k, x] of soma) {
          const cartao = x.forma.startsWith("cartao") || x.forma.startsWith("vale");
          ls.push({ data: k.split("|")[0]!, valor: x.valor, previsto: x.previsto, descricao: `${cartao ? "Cartão a cair: " : "Vendas: "}${NOME_FORMA[x.forma as Forma] ?? x.forma} (${x.n} venda${x.n > 1 ? "s" : ""})`, categoria: "Vendas", origem: null });
        }
      }
      // recebimentos de parcelas (crediário, boleto)
      const baixas = await tx
        .selectFrom("baixa as b")
        .innerJoin("titulo_receber as t", "t.id", "b.titulo_id")
        .leftJoin("cliente as cl", "cl.id", "t.cliente_id")
        .select(["b.id", "b.momento", "b.total_recebido", "b.forma", "t.id as titulo_id", "t.parcela", "t.parcelas", "cl.nome"])
        .where("b.tenant_id", "=", s.tenantId)
        .where("b.loja_id", "=", loja)
        .where("b.momento", ">=", ini)
        .where("b.momento", "<=", fim)
        .execute();
      for (const b of baixas) ls.push({ data: dia(b.momento), valor: b.total_recebido, previsto: false, descricao: `Recebido de ${b.nome ?? "cliente"}${b.parcelas > 1 ? ` (${b.parcela}/${b.parcelas})` : ""} · ${NOME_FORMA[b.forma as Forma] ?? b.forma}`, categoria: "Recebimentos", origem: { tipo: "recebimento", id: b.titulo_id } });
      // contas pagas
      const pagos = await tx
        .selectFrom("pagamento_conta as p")
        .innerJoin("titulo_pagar as t", "t.id", "p.titulo_id")
        .leftJoin("fornecedor as fo", "fo.id", "t.fornecedor_id")
        .leftJoin("categoria_financeira as cf", "cf.id", "t.categoria_id")
        .select(["p.momento", "p.valor", "p.juros", "p.desconto", "t.id", "t.descricao", "fo.nome as fornecedor", "cf.nome as categoria"])
        .where("p.tenant_id", "=", s.tenantId)
        .where("p.loja_id", "=", loja)
        .where("p.momento", ">=", ini)
        .where("p.momento", "<=", fim)
        .execute();
      for (const p of pagos) ls.push({ data: dia(p.momento), valor: -(p.valor + p.juros - p.desconto), previsto: false, descricao: `Pago: ${p.descricao}${p.fornecedor ? ` (${p.fornecedor})` : ""}`, categoria: p.categoria ?? null, origem: { tipo: "pagamento", id: p.id } });

      // previsto: títulos em aberto a vencer no período; o que já venceu e não foi pago entra hoje (se hoje está no período)
      const noDia = (venc: string) => (venc < h ? h : venc);
      const incluiAtrasado = de <= h && h <= ate;
      const rec = await tx
        .selectFrom("titulo_receber as t")
        .leftJoin("cliente as cl", "cl.id", "t.cliente_id")
        .select(["t.id", "t.vencimento", "t.valor", "t.parcela", "t.parcelas", "t.forma", "cl.nome"])
        .where("t.tenant_id", "=", s.tenantId)
        .where("t.loja_id", "=", loja)
        .where("t.status", "=", "aberto")
        .where("t.apagado_em", "is", null)
        .where("t.vencimento", ">=", incluiAtrasado ? "0000-00-00" : de)
        .where("t.vencimento", "<=", ate)
        .execute();
      const recPago = rec.length ? new Map((await tx.selectFrom("baixa").select(["titulo_id", sql<string>`coalesce(sum(valor), 0)`.as("v")]).where("tenant_id", "=", s.tenantId).where("titulo_id", "in", rec.map((t) => t.id)).groupBy("titulo_id").execute()).map((x) => [x.titulo_id, Number(x.v)])) : new Map<string, number>();
      for (const t of rec) {
        const saldo = Math.max(t.valor - (recPago.get(t.id) ?? 0), 0);
        if (saldo) ls.push({ data: noDia(t.vencimento), valor: saldo, previsto: true, descricao: `${t.vencimento < h ? "Atrasado: " : "A receber: "}${t.nome ?? "cliente"}${t.parcelas > 1 ? ` (${t.parcela}/${t.parcelas})` : ""}${t.forma === "boleto" ? " · boleto" : ""}`, categoria: "A receber", origem: { tipo: "titulo_receber", id: t.id } });
      }
      const pag = await tx
        .selectFrom("titulo_pagar as t")
        .leftJoin("fornecedor as fo", "fo.id", "t.fornecedor_id")
        .leftJoin("categoria_financeira as cf", "cf.id", "t.categoria_id")
        .select(["t.id", "t.vencimento", "t.valor", "t.descricao", "fo.nome as fornecedor", "cf.nome as categoria"])
        .where("t.tenant_id", "=", s.tenantId)
        .where("t.loja_id", "=", loja)
        .where("t.status", "=", "aberto")
        .where("t.apagado_em", "is", null)
        .where("t.vencimento", ">=", incluiAtrasado ? "0000-00-00" : de)
        .where("t.vencimento", "<=", ate)
        .execute();
      const pagPago = await pagoPorTitulo(tx, s.tenantId, pag.map((t) => t.id));
      for (const t of pag) {
        const saldo = Math.max(t.valor - (pagPago.get(t.id) ?? 0), 0);
        if (saldo) ls.push({ data: noDia(t.vencimento), valor: -saldo, previsto: true, descricao: `${t.vencimento < h ? "Atrasado: " : "A pagar: "}${t.descricao}${t.fornecedor ? ` (${t.fornecedor})` : ""}`, categoria: t.categoria ?? null, origem: { tipo: "titulo_pagar", id: t.id } });
      }
      return { ls, partida, saldoPartida: cfg?.saldo_partida ?? null };
    });
    // saldo inicial: partida + realizado entre a partida e a véspera do período
    const antes = r.partida ? r.ls.filter((l) => !l.previsto && l.data >= r.partida! && l.data < de).reduce((x, l) => x + l.valor, 0) : 0;
    const saldoInicial = (r.saldoPartida ?? 0) + antes;
    const doPeriodo = r.ls.filter((l) => l.data >= de && l.data <= ate).filter((l) => tipo === "todos" || (tipo === "previsto" ? l.previsto : !l.previsto));
    return c.json({ de, ate, sem_partida: r.saldoPartida === null, ...montarExtrato(saldoInicial, doPeriodo) });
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
