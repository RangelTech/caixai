import { FORMAS, dentroDoPeriodo, encargos, exigirTela, filtroTitulos, hojeEm, situacao, textoBusca, uuidv7, valorEfetivo, type Forma } from "@caixai/core";
import type { Armazem, Tx } from "@caixai/db";
import { sql } from "kysely";
import { z } from "zod";
import type { Contexto, Sessao } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { sessaoAberta } from "../servicos/caixa.js";
import { auditar } from "../servicos/empresa.js";

const centavos = z.number().int().min(1).max(1_000_000_000_00);
const formaRecebimento = z.enum(FORMAS).refine((f) => f !== "crediario", "Crediário não paga crediário.");

interface TituloSaldo {
  id: string;
  loja_id: string;
  cliente_id: string;
  origem_id: string;
  origem_tipo: string;
  parcela: number;
  parcelas: number;
  vencimento: string;
  valor: number;
  status: string;
  pago: number;
  saldo: number;
  forma: string | null;
  boleto_status: string | null;
  boleto_linha?: string | null;
}

async function titulosComSaldo(tx: Tx, tenantId: string, filtro: { clienteId?: string; ids?: string[] }): Promise<TituloSaldo[]> {
  let q = tx
    .selectFrom("titulo_receber")
    .select(["id", "loja_id", "cliente_id", "origem_id", "origem_tipo", "parcela", "parcelas", "vencimento", "valor", "status", "forma", "boleto_status", "boleto_linha"])
    .where("tenant_id", "=", tenantId)
    .where("apagado_em", "is", null);
  if (filtro.clienteId) q = q.where("cliente_id", "=", filtro.clienteId);
  if (filtro.ids) q = q.where("id", "in", filtro.ids.length ? filtro.ids : ["00000000-0000-0000-0000-000000000000"]);
  const titulos = await q.orderBy("vencimento").orderBy("parcela").execute();
  if (!titulos.length) return [];
  const pagos = await tx
    .selectFrom("baixa")
    .select(["titulo_id", sql<string>`coalesce(sum(valor), 0)`.as("v")])
    .where("tenant_id", "=", tenantId)
    .where(
      "titulo_id",
      "in",
      titulos.map((t) => t.id),
    )
    .groupBy("titulo_id")
    .execute();
  const pago = new Map(pagos.map((p) => [p.titulo_id, Number(p.v)]));
  return titulos.map((t) => {
    const p = pago.get(t.id) ?? 0;
    return {
      ...t,
      pago: p,
      saldo: t.status === "cancelado" ? 0 : Math.max(t.valor - p, 0),
    };
  });
}

/** Quita os títulos do mais antigo para o mais novo (encargos primeiro). Usado no recebimento e no link pago. */
export async function baixarTitulos(
  a: Armazem,
  tx: Tx,
  o: {
    tenantId: string;
    usuarioId: string;
    clienteId: string;
    abertos: TituloSaldo[];
    valor: number;
    forma: Forma;
    cobrarEncargos: boolean;
    sessaoId: string | null;
    hoje: string;
  },
) {
  let resta = o.valor;
  const feitas: {
    titulo_id: string;
    parcela: number;
    valor: number;
    multa: number;
    juros: number;
    quitou: boolean;
  }[] = [];
  for (const t of o.abertos) {
    if (resta <= 0) break;
    const enc = o.cobrarEncargos ? encargos(t.saldo, t.vencimento, o.hoje) : { multa: 0, juros: 0 };
    // primeiro os encargos da parcela, depois o principal
    const encTotal = enc.multa + enc.juros;
    let multa = 0;
    let juros = 0;
    let valor = 0;
    if (resta >= encTotal + t.saldo) {
      multa = enc.multa;
      juros = enc.juros;
      valor = t.saldo;
    } else if (resta > encTotal) {
      // pagamento parcial: encargos proporcionais ao principal que está sendo pago
      valor = Math.floor((resta * t.saldo) / (t.saldo + encTotal));
      multa = Math.round((enc.multa * valor) / t.saldo);
      juros = resta - valor - multa;
    } else break;
    const total = valor + multa + juros;
    resta -= total;
    await tx
      .insertInto("baixa")
      .values({
        id: uuidv7(),
        tenant_id: o.tenantId,
        loja_id: t.loja_id,
        titulo_id: t.id,
        cliente_id: o.clienteId,
        valor,
        multa,
        juros,
        total_recebido: total,
        forma: o.forma,
        sessao_id: o.sessaoId,
        usuario_id: o.usuarioId,
        momento: a.agora(),
        ...a.controle(),
      })
      .execute();
    const quitou = valor >= t.saldo;
    if (quitou) {
      const ctl = a.controle();
      await tx
        .updateTable("titulo_receber")
        .set({
          status: "pago",
          atualizado_em: ctl.atualizado_em,
          versao: ctl.versao,
          origem: ctl.origem,
          sinc: ctl.sinc,
        })
        .where("tenant_id", "=", o.tenantId)
        .where("id", "=", t.id)
        .execute();
    }
    feitas.push({
      titulo_id: t.id,
      parcela: t.parcela,
      valor,
      multa,
      juros,
      quitou,
    });
  }
  return { feitas, resta };
}

/** Link de cobrança de parcelas pago: dá baixa sem ninguém na tela (até o que o cliente ainda deve). */
export async function receberPorCobranca(
  a: Armazem,
  tx: Tx,
  o: {
    tenantId: string;
    usuarioId: string;
    clienteId: string;
    valor: number;
    forma: Forma;
    /** paga este título primeiro (boleto ou link de uma parcela); o que sobrar vai para os outros, do mais antigo */
    tituloId?: string;
  },
) {
  const hoje = hojeEm("America/Sao_Paulo", a.agora());
  const abertos = (await titulosComSaldo(tx, o.tenantId, { clienteId: o.clienteId })).filter((t) => t.saldo > 0).sort((x, y) => (x.id === o.tituloId ? -1 : y.id === o.tituloId ? 1 : 0));
  if (!abertos.length) return { recebido: 0 };
  const devido = abertos.reduce((x, t) => x + t.saldo + encargos(t.saldo, t.vencimento, hoje).multa + encargos(t.saldo, t.vencimento, hoje).juros, 0);
  const { feitas, resta } = await baixarTitulos(a, tx, {
    ...o,
    abertos,
    valor: Math.min(o.valor, devido),
    cobrarEncargos: true,
    sessaoId: null,
    hoje,
  });
  return {
    recebido: Math.min(o.valor, devido) - resta,
    parcelas: feitas.length,
  };
}

export function registrarReceber({ a, rota, corpo, terminalLocal }: Contexto) {
  const hoje = () => hojeEm("America/Sao_Paulo", a.agora());

  /** Visão por cliente: quem deve, quanto, quanto está vencido. A tela começa por aqui. */
  /**
   * Parcelas por data (spec 81 item 34): todas as parcelas, de todos os clientes, filtradas por vencimento, recebimento
   * ou emissão (atalhos ou de/até), situação, forma (crediário ou boleto) e busca; com os totais do filtro.
   */
  rota("GET", "/v1/receber/parcelas", { tela: "contas_receber" }, async (c) => {
    const s = c.get("sessao");
    const h = hoje();
    const f = filtroTitulos({ atalho: c.req.query("atalho"), de: c.req.query("de"), ate: c.req.query("ate"), campo: c.req.query("campo") }, h);
    const sit = c.req.query("situacao") ?? "aberto";
    const forma = c.req.query("forma");
    const q = textoBusca(c.req.query("q") ?? "");
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const tits = await titulosComSaldo(tx, s.tenantId, {});
      if (!tits.length) return [];
      const ids = tits.map((t) => t.id);
      const extra = new Map((await tx.selectFrom("titulo_receber").select(["id", "momento", "boleto_url"]).where("tenant_id", "=", s.tenantId).where("id", "in", ids).execute()).map((x) => [x.id, x]));
      const ultima = new Map(
        (await tx.selectFrom("baixa").select(["titulo_id", sql<number>`max(momento)`.as("m")]).where("tenant_id", "=", s.tenantId).where("titulo_id", "in", ids).groupBy("titulo_id").execute()).map((x) => [x.titulo_id, hojeEm("America/Sao_Paulo", Number(x.m))]),
      );
      const nomes = new Map(
        (await tx.selectFrom("cliente").select(["id", "nome", "busca"]).where("tenant_id", "=", s.tenantId).where("id", "in", [...new Set(tits.map((t) => t.cliente_id))]).execute()).map((x) => [x.id, x]),
      );
      return tits.map((t) => {
        const st = situacao(t, h);
        const cl = nomes.get(t.cliente_id);
        const ex = extra.get(t.id);
        return {
          id: t.id, cliente_id: t.cliente_id, cliente: cl?.nome ?? "", busca: cl?.busca ?? "", parcela: t.parcela, parcelas: t.parcelas, vencimento: t.vencimento,
          valor: t.valor, pago: t.pago, saldo: t.saldo, situacao: st, forma: t.forma ?? "crediario", boleto_status: t.boleto_status, boleto_linha: t.boleto_linha ?? null, boleto_url: ex?.boleto_url ?? null,
          recebido_em: ultima.get(t.id) ?? null, emissao: ex ? hojeEm("America/Sao_Paulo", ex.momento) : t.vencimento,
        };
      });
    });
    const lista = r
      .filter((t) => sit === "todos" || (sit === "aberto" ? t.saldo > 0 : sit === "pago" ? t.saldo === 0 && t.situacao !== "cancelado" : t.situacao === sit))
      .filter((t) => dentroDoPeriodo(f, { vencimento: t.vencimento, pagamento: t.recebido_em, emissao: t.emissao }))
      .filter((t) => !f.soVencidos || (t.saldo > 0 && t.vencimento < h))
      .filter((t) => !forma || t.forma === forma)
      .filter((t) => !q || t.busca.includes(q))
      .map(({ busca: _b, ...t }) => t);
    return c.json({ parcelas: lista, filtro: { quantidade: lista.length, valor: lista.reduce((x, t) => x + t.valor, 0), recebido: lista.reduce((x, t) => x + t.pago, 0), aberto: lista.reduce((x, t) => x + t.saldo, 0) } });
  });

  rota("GET", "/v1/receber/clientes", { tela: "contas_receber" }, async (c) => {
    const s = c.get("sessao");
    const q = textoBusca(c.req.query("q") ?? "");
    const soVencidos = c.req.query("situacao") === "vencido";
    const h = hoje();
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const tits = (await titulosComSaldo(tx, s.tenantId, {})).filter((t) => t.saldo > 0);
      const porCliente = new Map<
        string,
        {
          em_aberto: number;
          vencido: number;
          proximo: string | null;
          atraso: number;
        }
      >();
      for (const t of tits) {
        const x = porCliente.get(t.cliente_id) ?? {
          em_aberto: 0,
          vencido: 0,
          proximo: null,
          atraso: 0,
        };
        x.em_aberto += t.saldo;
        if (t.vencimento < h) {
          x.vencido += t.saldo;
          x.atraso = Math.max(x.atraso, encargos(t.saldo, t.vencimento, h).atraso);
        } else if (!x.proximo || t.vencimento < x.proximo) x.proximo = t.vencimento;
        porCliente.set(t.cliente_id, x);
      }
      if (!porCliente.size) return [];
      const clientes = await tx
        .selectFrom("cliente")
        .select(["id", "nome", "telefone", "busca", "limite_credito"])
        .where("tenant_id", "=", s.tenantId)
        .where("id", "in", [...porCliente.keys()])
        .execute();
      return clientes
        .filter((cl) => !q || cl.busca.includes(q))
        .map((cl) => ({
          cliente_id: cl.id,
          nome: cl.nome,
          telefone: cl.telefone,
          limite_credito: cl.limite_credito,
          ...porCliente.get(cl.id)!,
        }))
        .filter((x) => !soVencidos || x.vencido > 0)
        .sort((x, y) => y.vencido - x.vencido || y.em_aberto - x.em_aberto);
    });
    const total = r.reduce((x, y) => x + y.em_aberto, 0);
    const vencido = r.reduce((x, y) => x + y.vencido, 0);
    return c.json({ clientes: r, total, vencido });
  });

  rota("GET", "/v1/receber/titulos", { tela: "contas_receber" }, async (c) => {
    const s = c.get("sessao");
    const clienteId = c.req.query("cliente_id");
    if (!clienteId || !z.uuid().safeParse(clienteId).success) throw new ErroApi(422, "cliente", "Informe o cliente.");
    const h = hoje();
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const tits = await titulosComSaldo(tx, s.tenantId, { clienteId });
      const baixas = tits.length
        ? await tx
            .selectFrom("baixa as b")
            .leftJoin("usuario as u", "u.id", "b.usuario_id")
            .select(["b.id", "b.titulo_id", "b.valor", "b.multa", "b.juros", "b.total_recebido", "b.forma", "b.momento", "u.nome as usuario"])
            .where("b.tenant_id", "=", s.tenantId)
            .where(
              "b.titulo_id",
              "in",
              tits.map((t) => t.id),
            )
            .orderBy("b.momento", "desc")
            .execute()
        : [];
      return tits.map((t) => ({
        ...t,
        situacao: situacao(t, h),
        ...encargos(t.saldo, t.vencimento, h),
        baixas: baixas.filter((b) => b.titulo_id === t.id),
      }));
    });
    return c.json(r);
  });

  /**
   * Recebe um valor do cliente e quita os títulos do mais antigo para o mais novo.
   * Com encargos, multa e juros de cada parcela vencida são cobrados junto (e somados ao que entra no caixa).
   */
  rota("POST", "/v1/receber/recebimentos", { tela: "contas_receber" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(
      c,
      z.object({
        cliente_id: z.uuid(),
        valor: centavos,
        forma: formaRecebimento,
        cobrar_encargos: z.boolean().default(true),
        titulos: z.array(z.uuid()).optional(),
      }),
    );
    const h = hoje();
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const todos = await titulosComSaldo(tx, s.tenantId, {
        clienteId: e.cliente_id,
        ...(e.titulos ? { ids: e.titulos } : {}),
      });
      const abertos = todos.filter((t) => t.saldo > 0);
      if (!abertos.length) throw new ErroApi(409, "nada_a_receber", "Este cliente não tem parcelas em aberto.");
      exigirTela(s.acesso, "contas_receber", abertos[0]!.loja_id);
      const devido = abertos.reduce((x, t) => x + t.saldo + (e.cobrar_encargos ? encargos(t.saldo, t.vencimento, h).multa + encargos(t.saldo, t.vencimento, h).juros : 0), 0);
      if (e.valor > devido) throw new ErroApi(422, "valor_maior", `O cliente deve ${(devido / 100).toFixed(2).replace(".", ",")} com os encargos. Para dar troco, receba esse valor.`);

      const lojaCaixa = abertos[0]!.loja_id;
      const sessao = await sessaoAberta(tx, s.tenantId, s.usuarioId, lojaCaixa, terminalLocal());
      const { feitas, resta } = await baixarTitulos(a, tx, {
        tenantId: s.tenantId,
        usuarioId: s.usuarioId,
        clienteId: e.cliente_id,
        abertos,
        valor: e.valor,
        forma: e.forma,
        cobrarEncargos: e.cobrar_encargos,
        sessaoId: sessao?.id ?? null,
        hoje: h,
      });
      if (!feitas.length) throw new ErroApi(422, "valor_pequeno", "O valor não cobre nem os encargos da parcela mais antiga.");
      await auditar(a, tx, {
        tenantId: s.tenantId,
        usuarioId: s.usuarioId,
        lojaId: lojaCaixa,
        tela: "contas_receber",
        acao: "receber",
        entidade: "cliente",
        entidadeId: e.cliente_id,
        depois: { valor: e.valor, forma: e.forma, parcelas: feitas.length },
      });
      const saldoAgora = (await titulosComSaldo(tx, s.tenantId, { clienteId: e.cliente_id })).reduce((x, t) => x + t.saldo, 0);
      return {
        recebido: e.valor - resta,
        baixas: feitas,
        saldo_restante: saldoAgora,
        no_caixa: !!sessao,
      };
    });
    return c.json(r, 201);
  });

  /** Resumo das vendas no período: o que o dono quer ver primeiro. */
  // ---------------- totem "pagar minha conta" (spec 94 §3): mensalidade, crediário, OS faturada ----------------
  // o totem é público: CPF + 4 últimos dígitos do celular; mostra só o primeiro nome e as contas em aberto
  const clienteDoTotem = async (tx: Tx, tenantId: string, cpf: string, final: string) => {
    const d = cpf.replace(/\D/g, "");
    const fmt = d.length === 11 ? `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}` : d;
    const cs = await tx.selectFrom("cliente").select(["id", "nome", "telefone"]).where("tenant_id", "=", tenantId).where("apagado_em", "is", null).where("documento", "in", [d, fmt]).execute();
    const c = cs.find((x) => (x.telefone ?? "").replace(/\D/g, "").endsWith(final));
    if (!c) throw new ErroApi(404, "conta_nao_encontrada", "Não achamos contas com esse CPF e celular. Confira ou fale com o atendente.");
    return c;
  };
  const identificacao = z.object({ cpf: z.string().regex(/^[\d.\-\s]{11,14}$/, "CPF inválido."), final_celular: z.string().regex(/^\d{4}$/, "Digite os 4 últimos números do celular.") });
  rota("POST", "/v1/totem/contas", { telas: ["totem"] }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, identificacao);
    const h = hoje();
    return c.json(
      await a.emTenant(s.tenantId, async (tx) => {
        const cl = await clienteDoTotem(tx, s.tenantId, e.cpf, e.final_celular);
        const abertos = (await titulosComSaldo(tx, s.tenantId, { clienteId: cl.id })).filter((t) => t.saldo > 0 && s.acesso.lojas.includes(t.loja_id));
        return {
          primeiro_nome: cl.nome.split(" ")[0],
          contas: abertos.map((t) => {
            const enc = encargos(t.saldo, t.vencimento, h);
            return { id: t.id, vencimento: t.vencimento, parcela: t.parcela, parcelas: t.parcelas, origem: t.origem_tipo, valor: t.saldo + enc.multa + enc.juros, vencida: t.vencimento < h };
          }),
        };
      }),
    );
  });
  rota("POST", "/v1/totem/contas/pagar", { telas: ["totem"] }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, identificacao.extend({ titulos: z.array(z.uuid()).min(1).max(24), tef: z.object({ id: z.uuid(), forma: z.enum(["cartao_debito", "cartao_credito"]) }).optional(), pix: z.object({ cobranca_id: z.uuid() }).optional() }).refine((x) => !!x.tef !== !!x.pix, "Escolha uma forma de pagamento."));
    const h = hoje();
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const cl = await clienteDoTotem(tx, s.tenantId, e.cpf, e.final_celular);
      const abertos = (await titulosComSaldo(tx, s.tenantId, { clienteId: cl.id, ids: e.titulos })).filter((t) => t.saldo > 0);
      if (abertos.length !== e.titulos.length) throw new ErroApi(409, "conta_mudou", "Alguma conta já foi paga. Comece de novo.");
      const devido = abertos.reduce((x, t) => { const en = encargos(t.saldo, t.vencimento, h); return x + t.saldo + en.multa + en.juros; }, 0);
      let pago = 0;
      let forma: Forma = "pix";
      if (e.tef) {
        const t = await tx.selectFrom("tef_transacao").select(["status", "valor", "venda_id", "operacao", "loja_id"]).where("tenant_id", "=", s.tenantId).where("id", "=", e.tef.id).executeTakeFirst();
        if (!t || t.operacao !== "venda" || t.status !== "aprovada" || !s.acesso.lojas.includes(t.loja_id)) throw new ErroApi(409, "nao_pago", "O pagamento no cartão não foi aprovado.");
        if (t.venda_id) throw new ErroApi(409, "pagamento_usado", "Este pagamento já foi usado.");
        pago = t.valor ?? 0;
        forma = e.tef.forma;
      } else if (e.pix) {
        const cob = await tx.selectFrom("cobranca").select(["status", "valor", "origem_id"]).where("tenant_id", "=", s.tenantId).where("id", "=", e.pix.cobranca_id).executeTakeFirst();
        if (!cob || cob.status !== "pago") throw new ErroApi(409, "nao_pago", "O pagamento ainda não foi confirmado.");
        if (cob.origem_id) throw new ErroApi(409, "pagamento_usado", "Este pagamento já foi usado.");
        pago = cob.valor;
      }
      if (pago < devido) throw new ErroApi(409, "valor_diferente", "O valor pago é menor que as contas escolhidas.");
      const { feitas } = await baixarTitulos(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, clienteId: cl.id, abertos, valor: devido, forma, cobrarEncargos: true, sessaoId: null, hoje: h });
      // a transação do TEF fica marcada como usada (venda_id = primeiro título pago); o Pix fica preso ao cliente
      if (e.tef) await tx.updateTable("tef_transacao").set({ venda_id: abertos[0]!.id, atualizado_em: a.agora() }).where("id", "=", e.tef.id).execute();
      if (e.pix) await tx.updateTable("cobranca").set({ origem_tipo: "titulo", origem_id: abertos[0]!.id, atualizado_em: a.agora() }).where("id", "=", e.pix.cobranca_id).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: abertos[0]!.loja_id, tela: "totem", acao: "receber_no_totem", entidade: "cliente", entidadeId: cl.id, depois: { valor: devido, forma, parcelas: feitas.length } });
      return { recebido: devido, parcelas: feitas.length, primeiro_nome: cl.nome.split(" ")[0] };
    });
    return c.json(r, 201);
  });

  rota("GET", "/v1/vendas/resumo", { tela: "vendas" }, async (c) => {
    const s = c.get("sessao");
    const loja = c.req.query("loja") ?? (s.acesso.lojas.length === 1 ? s.acesso.lojas[0] : undefined);
    if (!loja) throw new ErroApi(422, "escolher_loja", "Escolha a loja.");
    exigirTela(s.acesso, "vendas", loja);
    const de = Number(c.req.query("de") ?? 0) || 0;
    const ate = Number(c.req.query("ate") ?? 0) || Number.MAX_SAFE_INTEGER;
    const r = await a.emTenant(s.tenantId, async (tx: Tx) => {
      const vendas = await tx
        .selectFrom("venda")
        .select(["id", "status", "total", "troco", "desconto"])
        .where("tenant_id", "=", s.tenantId)
        .where("loja_id", "=", loja)
        .where("momento", ">=", de)
        .where("momento", "<=", ate)
        .execute();
      const ok = vendas.filter((v) => v.status === "concluida");
      const pags = ok.length
        ? await tx
            .selectFrom("pagamento")
            .select(["venda_id", "forma", "valor"])
            .where("tenant_id", "=", s.tenantId)
            .where(
              "venda_id",
              "in",
              ok.map((v) => v.id),
            )
            .execute()
        : [];
      const porForma: Record<string, number> = {};
      for (const v of ok) {
        for (const [f, val] of valorEfetivo(
          pags.filter((p) => p.venda_id === v.id).map((p) => ({ forma: p.forma as Forma, valor: p.valor })),
          v.troco,
        ))
          porForma[f] = (porForma[f] ?? 0) + val;
      }
      const total = ok.reduce((x, v) => x + v.total, 0);
      return {
        quantidade: ok.length,
        total,
        ticket_medio: ok.length ? Math.round(total / ok.length) : 0,
        descontos: ok.reduce((x, v) => x + v.desconto, 0),
        canceladas: vendas.length - ok.length,
        por_forma: porForma,
      };
    });
    return c.json(r);
  });
}

export type { Sessao };
