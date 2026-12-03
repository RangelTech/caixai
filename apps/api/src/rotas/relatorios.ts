import type { Tx } from "@caixai/db";
/**
 * Relatórios (spec 67 §3): vendas por dia/produto/forma/operador/hora, curva ABC com margem, estoque parado, inadimplência
 * e comissão simples por vendedor. Valores em centavos; quantidades em milésimos.
 */
import { exigirTela } from "@caixai/core";
import { z } from "zod";
import type { Contexto, Sessao } from "../contexto.js";
import { ErroApi } from "../erros.js";
import { saldos } from "./estoque.js";

export interface LinhaAbc {
  produto_id: string;
  descricao: string;
  quantidade: number;
  faturamento: number;
  custo: number | null;
  margem: number | null;
  percentual: number;
  acumulado: number;
  classe: "A" | "B" | "C";
}

/** Curva ABC: A até 80% do faturamento acumulado, B até 95%, C o resto. Margem = faturamento − custo (quando o custo é conhecido). */
/**
 * Quem vendeu: a venda que veio de um pedido é do vendedor do pedido (não de quem faturou no escritório); a que veio de
 * um horário da agenda é do profissional que atendeu, quando ele tem usuário (não da recepção que cobrou).
 */
export async function vendedorDas(tx: Tx, tenantId: string, vendas: { id: string; operador_id: string }[]): Promise<Map<string, string>> {
  const ids = vendas.map((v) => v.id);
  const m = new Map(vendas.map((v) => [v.id, v.operador_id]));
  for (let i = 0; i < ids.length; i += 500) {
    const lote = ids.slice(i, i + 500);
    const ps = await tx.selectFrom("pedido").select(["venda_id", "vendedor_id"]).where("tenant_id", "=", tenantId).where("venda_id", "in", lote).execute();
    for (const p of ps) if (p.venda_id && p.vendedor_id) m.set(p.venda_id, p.vendedor_id);
    const ags = await tx.selectFrom("agendamento as g").innerJoin("agenda_profissional as p", "p.id", "g.profissional_id").select(["g.venda_id", "p.usuario_id"]).where("g.tenant_id", "=", tenantId).where("g.venda_id", "in", lote).execute();
    for (const g of ags) if (g.venda_id && g.usuario_id) m.set(g.venda_id, g.usuario_id);
    // OS: a venda é do técnico que fez o serviço, salvo se a loja escolheu "quem cobrou" (spec 80)
    const oss = await tx.selectFrom("ordem_servico as o").innerJoin("loja as l", "l.id", "o.loja_id").select(["o.venda_id", "o.tecnico_id", "l.os_comissao"]).where("o.tenant_id", "=", tenantId).where("o.venda_id", "in", lote).execute();
    for (const o of oss) if (o.venda_id && o.tecnico_id && o.os_comissao !== "quem_cobrou") m.set(o.venda_id, o.tecnico_id);
  }
  return m;
}

export function curvaAbc(itens: { produto_id: string; descricao: string; quantidade: number; total: number; custo: number | null }[]): LinhaAbc[] {
  const por = new Map<string, { produto_id: string; descricao: string; quantidade: number; faturamento: number; custo: number | null }>();
  for (const i of itens) {
    const a = por.get(i.produto_id) ?? { produto_id: i.produto_id, descricao: i.descricao, quantidade: 0, faturamento: 0, custo: i.custo === null ? null : 0 };
    a.quantidade += i.quantidade;
    a.faturamento += i.total;
    if (a.custo !== null && i.custo !== null) a.custo += Math.round((i.custo * i.quantidade) / 1000);
    else a.custo = null;
    por.set(i.produto_id, a);
  }
  const lista = [...por.values()].sort((x, y) => y.faturamento - x.faturamento);
  const total = lista.reduce((t, x) => t + x.faturamento, 0) || 1;
  let acum = 0;
  return lista.map((x) => {
    const antes = acum;
    acum += x.faturamento;
    const percentual = Math.round((x.faturamento / total) * 10000) / 100;
    const acumulado = Math.round((acum / total) * 10000) / 100;
    // a classe olha onde o produto COMEÇA na curva (o primeiro que passa de 80% ainda é A)
    const classe = antes / total < 0.8 ? "A" : antes / total < 0.95 ? "B" : "C";
    return { ...x, margem: x.custo === null ? null : x.faturamento - x.custo, percentual, acumulado, classe };
  });
}

/** Comissão simples: percentual (pontos-base) sobre o vendido por operador. */
export function comissoes(vendas: { operador: string; total: number }[], percentualBp: number) {
  const por = new Map<string, { operador: string; vendas: number; total: number }>();
  for (const v of vendas) {
    const a = por.get(v.operador) ?? { operador: v.operador, vendas: 0, total: 0 };
    a.vendas += 1;
    a.total += v.total;
    por.set(v.operador, a);
  }
  return [...por.values()].sort((x, y) => y.total - x.total).map((x) => ({ ...x, comissao: Math.round((x.total * percentualBp) / 10000) }));
}

/** Dia (AAAA-MM-DD) e hora em Brasília (UTC−3). */
const diaBr = (ms: number) => new Date(ms - 3 * 3600_000).toISOString().slice(0, 10);
const horaBr = (ms: number) => new Date(ms - 3 * 3600_000).getUTCHours();

export function registrarRelatorios({ a, rota }: Contexto) {
  const periodo = (c: { req: { query: (k: string) => string | undefined } }) => {
    const de = Number(c.req.query("de") ?? 0);
    const ate = Number(c.req.query("ate") ?? 0) || a.agora();
    if (!Number.isFinite(de) || !Number.isFinite(ate) || ate < de) throw new ErroApi(422, "periodo_invalido", "Período inválido.");
    if (ate - de > 400 * 86_400_000) throw new ErroApi(422, "periodo_grande", "Escolha até 400 dias.");
    return { de, ate };
  };
  const lojaDe = (s: Sessao, pedida: string | undefined) => {
    const l = pedida ?? (s.acesso.lojas.length === 1 ? s.acesso.lojas[0] : undefined);
    if (!l) throw new ErroApi(422, "escolher_loja", "Escolha a loja.");
    exigirTela(s.acesso, "relatorios", l);
    return l;
  };

  /** Vendas agrupadas (dia, produto, forma, operador ou hora) e o resumo do período. */
  rota("GET", "/v1/relatorios/vendas", { tela: "relatorios" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDe(s, c.req.query("loja"));
    const { de, ate } = periodo(c);
    const agrupar = z.enum(["dia", "produto", "forma", "operador", "hora", "canal"]).catch("dia").parse(c.req.query("agrupar"));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const vendas = await tx.selectFrom("venda").select(["id", "total", "desconto", "momento", "operador_id", "status"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("momento", ">=", de).where("momento", "<=", ate).execute();
      const ok = vendas.filter((v) => v.status === "concluida");
      const total = ok.reduce((t, v) => t + v.total, 0);
      const resumo = { total, vendas: ok.length, ticket_medio: ok.length ? Math.round(total / ok.length) : 0, canceladas: vendas.length - ok.length, descontos: ok.reduce((t, v) => t + v.desconto, 0) };
      const ids = ok.map((v) => v.id);
      let linhas: { chave: string; nome: string; quantidade?: number; vendas?: number; total: number }[] = [];
      if (agrupar === "dia" || agrupar === "hora") {
        const m = new Map<string, { vendas: number; total: number }>();
        for (const v of ok) {
          const k = agrupar === "dia" ? diaBr(v.momento) : String(horaBr(v.momento)).padStart(2, "0");
          const x = m.get(k) ?? { vendas: 0, total: 0 };
          x.vendas++;
          x.total += v.total;
          m.set(k, x);
        }
        linhas = [...m.entries()].sort().map(([k, x]) => ({ chave: k, nome: agrupar === "dia" ? k.split("-").reverse().join("/") : `${k}h`, ...x }));
      } else if (agrupar === "produto" && ids.length) {
        const itens = await tx.selectFrom("venda_item").select(["produto_id", "descricao", "quantidade", "total"]).where("tenant_id", "=", s.tenantId).where("venda_id", "in", ids).execute();
        const m = new Map<string, { nome: string; quantidade: number; total: number }>();
        for (const i of itens) {
          const x = m.get(i.produto_id) ?? { nome: i.descricao, quantidade: 0, total: 0 };
          x.quantidade += i.quantidade;
          x.total += i.total;
          m.set(i.produto_id, x);
        }
        linhas = [...m.entries()].map(([k, x]) => ({ chave: k, ...x })).sort((p, q) => q.total - p.total);
      } else if (agrupar === "forma" && ids.length) {
        const pags = await tx.selectFrom("pagamento").select(["forma", "valor"]).where("tenant_id", "=", s.tenantId).where("venda_id", "in", ids).execute();
        const m = new Map<string, number>();
        for (const p of pags) m.set(p.forma, (m.get(p.forma) ?? 0) + p.valor);
        linhas = [...m.entries()].map(([k, t]) => ({ chave: k, nome: k, total: t })).sort((p, q) => q.total - p.total);
      } else if (agrupar === "operador") {
        const quem = await vendedorDas(tx, s.tenantId, ok);
        const us = ok.length ? await tx.selectFrom("usuario").select(["id", "nome"]).where("tenant_id", "=", s.tenantId).where("id", "in", [...new Set(quem.values())]).execute() : [];
        linhas = comissoes(ok.map((v) => ({ operador: quem.get(v.id) ?? v.operador_id, total: v.total })), 0).map((x) => ({ chave: x.operador, nome: us.find((u) => u.id === x.operador)?.nome ?? "?", vendas: x.vendas, total: x.total }));
      } else if (agrupar === "canal" && ids.length) {
        // a venda não guarda de onde veio: a comanda (mesa, QR, totem) e o pedido (delivery, pedido) apontam para ela
        const coms = await tx.selectFrom("comanda").select(["venda_id", "canal", "mesa_id"]).where("tenant_id", "=", s.tenantId).where("venda_id", "in", ids).execute();
        const peds = await tx.selectFrom("pedido").select(["venda_id", "entrega", "transporte"]).where("tenant_id", "=", s.tenantId).where("venda_id", "in", ids).execute();
        const deOnde = new Map<string, string>();
        for (const cm of coms) deOnde.set(cm.venda_id!, cm.canal === "totem" ? "totem" : "mesa");
        for (const p of peds) deOnde.set(p.venda_id!, p.entrega === 1 || p.transporte === "entrega" ? "delivery" : "pedido");
        const NOME: Record<string, string> = { mesa: "Mesas (garçom e QR)", totem: "Totem", delivery: "Delivery", pedido: "Pedidos", balcao: "Balcão / caixa" };
        const m = new Map<string, { vendas: number; total: number }>();
        for (const v of ok) {
          const k = deOnde.get(v.id) ?? "balcao";
          const x = m.get(k) ?? { vendas: 0, total: 0 };
          x.vendas++;
          x.total += v.total;
          m.set(k, x);
        }
        linhas = [...m.entries()].map(([k, x]) => ({ chave: k, nome: NOME[k] ?? k, ...x })).sort((p, q) => q.total - p.total);
      }
      return { resumo, agrupar, linhas };
    });
    return c.json(r);
  });

  rota("GET", "/v1/relatorios/abc", { tela: "relatorios" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDe(s, c.req.query("loja"));
    const { de, ate } = periodo(c);
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const ids = (await tx.selectFrom("venda").select("id").where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("status", "=", "concluida").where("momento", ">=", de).where("momento", "<=", ate).execute()).map((v) => v.id);
      if (!ids.length) return [];
      const itens = await tx
        .selectFrom("venda_item as i")
        .innerJoin("produto as p", "p.id", "i.produto_id")
        .select(["i.produto_id", "i.descricao", "i.quantidade", "i.total", "p.custo"])
        .where("i.tenant_id", "=", s.tenantId)
        .where("i.venda_id", "in", ids)
        .execute();
      return curvaAbc(itens.map((i) => ({ produto_id: i.produto_id, descricao: i.descricao, quantidade: i.quantidade, total: i.total, custo: i.custo })));
    });
    return c.json(r);
  });

  /** Produtos com saldo em estoque e sem venda nos últimos N dias (dinheiro parado na prateleira). */
  rota("GET", "/v1/relatorios/estoque-parado", { tela: "relatorios" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDe(s, c.req.query("loja"));
    const dias = Math.min(Math.max(Number(c.req.query("dias") ?? 60) || 60, 7), 365);
    const desde = a.agora() - dias * 86_400_000;
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const prods = await tx.selectFrom("produto").select(["id", "descricao", "custo", "preco"]).where("tenant_id", "=", s.tenantId).where("apagado_em", "is", null).where("ativo", "=", 1).where("controla_estoque", "=", 1).execute();
      const sal = await saldos(tx, s.tenantId, loja);
      const vendidos = new Set(
        (await tx.selectFrom("estoque_mov").select("produto_id").where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("tipo", "=", "venda").where("momento", ">=", desde).execute()).map((m) => m.produto_id),
      );
      const ultimas = await tx.selectFrom("estoque_mov").select(["produto_id", (eb) => eb.fn.max("momento").as("ultima")]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("tipo", "=", "venda").groupBy("produto_id").execute();
      return prods
        .filter((p) => (sal.get(p.id) ?? 0) > 0 && !vendidos.has(p.id))
        .map((p) => {
          const saldo = sal.get(p.id) ?? 0;
          const u = ultimas.find((x) => x.produto_id === p.id)?.ultima;
          return { produto_id: p.id, descricao: p.descricao, saldo, valor_custo: p.custo === null ? null : Math.round((p.custo * saldo) / 1000), valor_venda: Math.round((p.preco * saldo) / 1000), ultima_venda: u ? Number(u) : null };
        })
        .sort((x, y) => (y.valor_custo ?? y.valor_venda) - (x.valor_custo ?? x.valor_venda));
    });
    return c.json({ dias, itens: r });
  });

  /** Posição do estoque: quanto tem de cada produto e quanto vale (custo e venda); abaixo do mínimo e sem custo à mostra. */
  rota("GET", "/v1/relatorios/estoque-posicao", { tela: "relatorios" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDe(s, c.req.query("loja"));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const prods = await tx
        .selectFrom("produto as p")
        .leftJoin("categoria as k", "k.id", "p.categoria_id")
        .select(["p.id", "p.codigo", "p.descricao", "p.custo", "p.preco", "p.estoque_minimo", "p.por_peso", "p.unidade", "p.localizacao", "k.nome as categoria"])
        .where("p.tenant_id", "=", s.tenantId)
        .where("p.apagado_em", "is", null)
        .where("p.ativo", "=", 1)
        .where("p.controla_estoque", "=", 1)
        .orderBy("p.descricao")
        .execute();
      const sal = await saldos(tx, s.tenantId, loja);
      return prods.map((p) => {
        const saldo = sal.get(p.id) ?? 0;
        const pos = Math.max(saldo, 0);
        return {
          produto_id: p.id, codigo: p.codigo, descricao: p.descricao, categoria: p.categoria ?? null, unidade: p.unidade, por_peso: p.por_peso === 1, localizacao: p.localizacao,
          saldo, estoque_minimo: p.estoque_minimo, abaixo_minimo: p.estoque_minimo !== null && saldo < p.estoque_minimo,
          custo: p.custo, valor_custo: p.custo === null ? null : Math.round((p.custo * pos) / 1000), valor_venda: Math.round((p.preco * pos) / 1000),
        };
      });
    });
    const totais = {
      produtos: r.length,
      valor_custo: r.reduce((t, x) => t + (x.valor_custo ?? 0), 0),
      valor_venda: r.reduce((t, x) => t + x.valor_venda, 0),
      abaixo_minimo: r.filter((x) => x.abaixo_minimo).length,
      zerados: r.filter((x) => x.saldo <= 0).length,
      sem_custo: r.filter((x) => x.custo === null && x.saldo > 0).length,
    };
    return c.json({ totais, itens: r });
  });

  /** Inadimplência: títulos vencidos e não pagos, por cliente, com o atraso. */
  rota("GET", "/v1/relatorios/inadimplencia", { tela: "relatorios" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDe(s, c.req.query("loja"));
    const hoje = diaBr(a.agora());
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const tits = await tx.selectFrom("titulo_receber").select(["id", "cliente_id", "vencimento", "valor"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("status", "not in", ["pago", "cancelado"]).where("vencimento", "<", hoje).where("apagado_em", "is", null).execute();
      if (!tits.length) return [];
      const bx = await tx.selectFrom("baixa").select(["titulo_id", "valor"]).where("tenant_id", "=", s.tenantId).where("titulo_id", "in", tits.map((t) => t.id)).execute();
      const clis = await tx.selectFrom("cliente").select(["id", "nome", "telefone"]).where("tenant_id", "=", s.tenantId).where("id", "in", [...new Set(tits.map((t) => t.cliente_id))]).execute();
      const m = new Map<string, { cliente_id: string; nome: string; telefone: string | null; titulos: number; devido: number; mais_antigo: string; dias_atraso: number }>();
      for (const t of tits) {
        const saldo = Math.max(t.valor - bx.filter((b) => b.titulo_id === t.id).reduce((x, b) => x + b.valor, 0), 0);
        if (!saldo) continue;
        const cl = clis.find((x) => x.id === t.cliente_id);
        const atual = m.get(t.cliente_id) ?? { cliente_id: t.cliente_id, nome: cl?.nome ?? "?", telefone: cl?.telefone ?? null, titulos: 0, devido: 0, mais_antigo: t.vencimento, dias_atraso: 0 };
        atual.titulos++;
        atual.devido += saldo;
        if (t.vencimento < atual.mais_antigo) atual.mais_antigo = t.vencimento;
        atual.dias_atraso = Math.round((Date.parse(`${hoje}T12:00:00Z`) - Date.parse(`${atual.mais_antigo}T12:00:00Z`)) / 86_400_000);
        m.set(t.cliente_id, atual);
      }
      return [...m.values()].sort((x, y) => y.devido - x.devido);
    });
    return c.json(r);
  });

  rota("GET", "/v1/relatorios/comissao", { tela: "relatorios" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDe(s, c.req.query("loja"));
    const { de, ate } = periodo(c);
    const pct = Math.min(Math.max(Number(c.req.query("percentual_bp") ?? 300) || 0, 0), 5000);
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const vendas = await tx.selectFrom("venda").select(["id", "operador_id", "total"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("status", "=", "concluida").where("momento", ">=", de).where("momento", "<=", ate).execute();
      const quem = await vendedorDas(tx, s.tenantId, vendas);
      const us = vendas.length ? await tx.selectFrom("usuario").select(["id", "nome"]).where("tenant_id", "=", s.tenantId).where("id", "in", [...new Set(quem.values())]).execute() : [];
      return comissoes(vendas.map((v) => ({ operador: quem.get(v.id) ?? v.operador_id, total: v.total })), pct).map((x) => ({ ...x, nome: us.find((u) => u.id === x.operador)?.nome ?? "?" }));
    });
    return c.json({ percentual_bp: pct, linhas: r });
  });

  /**
   * Clientes (spec 73 §8.3): os que mais compraram no período e os que sumiram (compravam e não voltam há N dias).
   * Venda sem cliente identificado não entra.
   */
  rota("GET", "/v1/relatorios/clientes", { tela: "relatorios" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDe(s, c.req.query("loja"));
    const { de, ate } = periodo(c);
    const dias = Math.min(Math.max(Number(c.req.query("dias_sumido") ?? 60) || 60, 7), 720);
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const vendas = await tx.selectFrom("venda").select(["cliente_id", "total", "momento"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("status", "=", "concluida").where("cliente_id", "is not", null).execute();
      const porCli = new Map<string, { compras: number; total: number; no_periodo: number; total_periodo: number; primeira: number; ultima: number }>();
      for (const v of vendas) {
        const x = porCli.get(v.cliente_id!) ?? { compras: 0, total: 0, no_periodo: 0, total_periodo: 0, primeira: v.momento, ultima: v.momento };
        x.compras++;
        x.total += v.total;
        if (v.momento >= de && v.momento <= ate) {
          x.no_periodo++;
          x.total_periodo += v.total;
        }
        x.primeira = Math.min(x.primeira, v.momento);
        x.ultima = Math.max(x.ultima, v.momento);
        porCli.set(v.cliente_id!, x);
      }
      const ids = [...porCli.keys()];
      const nomes = new Map<string, { nome: string; telefone: string | null }>();
      for (let i = 0; i < ids.length; i += 500) for (const cl of await tx.selectFrom("cliente").select(["id", "nome", "telefone"]).where("tenant_id", "=", s.tenantId).where("id", "in", ids.slice(i, i + 500)).execute()) nomes.set(cl.id, cl);
      const linha = (id: string) => {
        const x = porCli.get(id)!;
        return { cliente_id: id, nome: nomes.get(id)?.nome ?? "?", telefone: nomes.get(id)?.telefone ?? null, compras: x.no_periodo, total: x.total_periodo, ticket_medio: x.no_periodo ? Math.round(x.total_periodo / x.no_periodo) : 0, ultima_compra: x.ultima, compras_total: x.compras, total_historico: x.total };
      };
      const melhores = ids.filter((id) => porCli.get(id)!.no_periodo > 0).map(linha).sort((p, q) => q.total - p.total);
      const corte = a.agora() - dias * 86_400_000;
      const sumidos = ids
        .filter((id) => porCli.get(id)!.ultima < corte)
        .map(linha)
        .map((l) => ({ ...l, dias_sem_comprar: Math.floor((a.agora() - l.ultima_compra) / 86_400_000) }))
        .sort((p, q) => q.total_historico - p.total_historico);
      return { dias_sumido: dias, melhores, sumidos, identificadas: vendas.filter((v) => v.momento >= de && v.momento <= ate).length };
    });
    return c.json(r);
  });

  /**
   * Financeiro do período (spec 73 §8.3): o que entrou (vendas por forma e baixas de crediário/boleto), o que saiu (contas
   * pagas por categoria) e o que está para vencer. Vale por fluxo de caixa realizado e previsto em uma tela.
   */
  rota("GET", "/v1/relatorios/financeiro", { tela: "relatorios" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDe(s, c.req.query("loja"));
    exigirTela(s.acesso, "contas_pagar", loja);
    const { de, ate } = periodo(c);
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const vendas = await tx.selectFrom("venda").select(["id"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("status", "=", "concluida").where("momento", ">=", de).where("momento", "<=", ate).execute();
      const ids = vendas.map((v) => v.id);
      const porForma = new Map<string, number>();
      for (let i = 0; i < ids.length; i += 500)
        for (const p of await tx.selectFrom("pagamento").select(["forma", "valor"]).where("tenant_id", "=", s.tenantId).where("venda_id", "in", ids.slice(i, i + 500)).execute()) porForma.set(p.forma, (porForma.get(p.forma) ?? 0) + p.valor);
      // crediário e boleto entram de verdade quando são recebidos (a venda a prazo não é dinheiro no caixa)
      const aPrazo = (porForma.get("crediario") ?? 0) + (porForma.get("boleto") ?? 0);
      porForma.delete("crediario");
      porForma.delete("boleto");
      const baixas = await tx.selectFrom("baixa").select(["total_recebido", "forma"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("momento", ">=", de).where("momento", "<=", ate).execute();
      const recebidoTitulos = baixas.reduce((t, b) => t + b.total_recebido, 0);
      const pagos = await tx
        .selectFrom("pagamento_conta as p")
        .innerJoin("titulo_pagar as t", "t.id", "p.titulo_id")
        .select(["p.valor", "p.juros", "p.desconto", "t.categoria_id"])
        .where("p.tenant_id", "=", s.tenantId)
        .where("p.loja_id", "=", loja)
        .where("p.momento", ">=", de)
        .where("p.momento", "<=", ate)
        .execute();
      const cats = new Map((await tx.selectFrom("categoria_financeira").select(["id", "nome"]).where("tenant_id", "=", s.tenantId).execute()).map((x) => [x.id, x.nome]));
      const porCat = new Map<string, number>();
      for (const p of pagos) {
        const k = p.categoria_id ? (cats.get(p.categoria_id) ?? "Sem categoria") : "Sem categoria";
        porCat.set(k, (porCat.get(k) ?? 0) + p.valor + p.juros - p.desconto);
      }
      const hoje = diaBr(a.agora());
      const em30 = diaBr(a.agora() + 30 * 86_400_000);
      const receber = await tx.selectFrom("titulo_receber").select(["id", "valor", "vencimento"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("status", "=", "aberto").execute();
      const baixasAbertos = new Map<string, number>();
      for (let i = 0; i < receber.length; i += 500)
        for (const b of await tx.selectFrom("baixa").select(["titulo_id", "valor"]).where("tenant_id", "=", s.tenantId).where("titulo_id", "in", receber.slice(i, i + 500).map((t) => t.id)).execute()) baixasAbertos.set(b.titulo_id, (baixasAbertos.get(b.titulo_id) ?? 0) + b.valor);
      const pagar = await tx.selectFrom("titulo_pagar").select(["id", "valor", "vencimento"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("status", "=", "aberto").execute();
      const pagoAbertos = new Map<string, number>();
      for (let i = 0; i < pagar.length; i += 500)
        for (const p of await tx.selectFrom("pagamento_conta").select(["titulo_id", "valor"]).where("tenant_id", "=", s.tenantId).where("titulo_id", "in", pagar.slice(i, i + 500).map((t) => t.id)).execute()) pagoAbertos.set(p.titulo_id, (pagoAbertos.get(p.titulo_id) ?? 0) + p.valor);
      const soma = (l: { id: string; valor: number; vencimento: string }[], pago: Map<string, number>, f: (v: string) => boolean) => l.filter((t) => f(t.vencimento)).reduce((s2, t) => s2 + Math.max(0, t.valor - (pago.get(t.id) ?? 0)), 0);
      const entradas = [...porForma.entries()].map(([forma, total]) => ({ origem: `Vendas: ${forma}`, total })).concat(recebidoTitulos ? [{ origem: "Crediário e boletos recebidos", total: recebidoTitulos }] : []).sort((p, q) => q.total - p.total);
      const saidas = [...porCat.entries()].map(([categoria, total]) => ({ categoria, total })).sort((p, q) => q.total - p.total);
      const totalEntradas = entradas.reduce((t, x) => t + x.total, 0);
      const totalSaidas = saidas.reduce((t, x) => t + x.total, 0);
      return {
        entradas,
        saidas,
        resumo: { entradas: totalEntradas, saidas: totalSaidas, saldo: totalEntradas - totalSaidas, vendido_a_prazo: aPrazo },
        previsto: {
          receber_vencido: soma(receber, baixasAbertos, (v) => v < hoje),
          receber_30_dias: soma(receber, baixasAbertos, (v) => v >= hoje && v <= em30),
          pagar_vencido: soma(pagar, pagoAbertos, (v) => v < hoje),
          pagar_30_dias: soma(pagar, pagoAbertos, (v) => v >= hoje && v <= em30),
        },
      };
    });
    return c.json(r);
  });

  /** Fiscal do período (spec 73 §8.3): notas por modelo e situação, com o valor de cada grupo. */
  rota("GET", "/v1/relatorios/fiscal", { tela: "relatorios" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDe(s, c.req.query("loja"));
    const { de, ate } = periodo(c);
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const notas = await tx.selectFrom("nota_fiscal").select(["modelo", "status", "total", "finalidade"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("momento", ">=", de).where("momento", "<=", ate).execute();
      const MOD: Record<number, string> = { 55: "NF-e", 65: "NFC-e", 0: "NFS-e", 57: "CT-e" };
      const m = new Map<string, { modelo: string; status: string; quantidade: number; total: number }>();
      for (const n of notas) {
        const modelo = (MOD[n.modelo] ?? `Modelo ${n.modelo}`) + (n.finalidade === 4 ? " (devolução)" : "");
        const k = `${modelo}|${n.status}`;
        const x = m.get(k) ?? { modelo, status: n.status, quantidade: 0, total: 0 };
        x.quantidade++;
        x.total += n.total;
        m.set(k, x);
      }
      const linhas = [...m.values()].sort((p, q) => p.modelo.localeCompare(q.modelo) || q.total - p.total);
      const autorizadas = notas.filter((n) => n.status === "autorizada" && n.finalidade !== 4);
      return { linhas, resumo: { notas: notas.length, autorizadas: autorizadas.length, valor_autorizado: autorizadas.reduce((t, n) => t + n.total, 0), canceladas: notas.filter((n) => n.status === "cancelada").length, rejeitadas: notas.filter((n) => n.status === "rejeitada").length } };
    });
    return c.json(r);
  });
}
