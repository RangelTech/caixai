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
/** Quem vendeu: a venda que veio de um pedido é do vendedor do pedido (não de quem faturou no escritório). */
async function vendedorDas(tx: Tx, tenantId: string, vendas: { id: string; operador_id: string }[]): Promise<Map<string, string>> {
  const ids = vendas.map((v) => v.id);
  const m = new Map(vendas.map((v) => [v.id, v.operador_id]));
  for (let i = 0; i < ids.length; i += 500) {
    const ps = await tx.selectFrom("pedido").select(["venda_id", "vendedor_id"]).where("tenant_id", "=", tenantId).where("venda_id", "in", ids.slice(i, i + 500)).execute();
    for (const p of ps) if (p.venda_id && p.vendedor_id) m.set(p.venda_id, p.vendedor_id);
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
}
