/**
 * Força de vendas (spec 67 §23.2): o vendedor externo no tablet, computador ou celular.
 * Carteira de clientes (quem precisa de visita), resumo do cliente (o que compra, o que parou de comprar, crediário),
 * meu mês (vendido, meta, comissão) e a IA sugerindo o que oferecer na visita.
 */
import { hojeEm, uuidv7 } from "@caixai/core";
import type { Tx } from "@caixai/db";
import { sql } from "kysely";
import { z } from "zod";
import type { Contexto, Sessao } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import type { ModeloIa } from "../servicos/ia.js";

const DIA = 86_400_000;
const reais = (c: number) => `R$ ${(c / 100).toFixed(2).replace(".", ",")}`;

/** Itens que o cliente comprava (2+ vezes) e não compra há mais de `dias`. */
export function parouDeComprar(compras: { produto_id: string; descricao: string; momento: number; quantidade: number }[], agora: number, dias = 45) {
  const por = new Map<string, { descricao: string; vezes: number; ultima: number; quantidade: number }>();
  for (const c of compras) {
    const x = por.get(c.produto_id) ?? { descricao: c.descricao, vezes: 0, ultima: 0, quantidade: 0 };
    x.vezes++;
    x.ultima = Math.max(x.ultima, c.momento);
    x.quantidade += c.quantidade;
    por.set(c.produto_id, x);
  }
  return [...por.entries()]
    .filter(([, x]) => x.vezes >= 2 && agora - x.ultima > dias * DIA)
    .map(([produto_id, x]) => ({ produto_id, descricao: x.descricao, vezes: x.vezes, dias_sem_comprar: Math.floor((agora - x.ultima) / DIA) }))
    .sort((a, b) => b.vezes - a.vezes)
    .slice(0, 8);
}

export function registrarVendedor({ a, rota, corpo, idDaRota }: Contexto, modeloDa: (tenantId: string) => Promise<ModeloIa | null>) {
  const mes = () => hojeEm("America/Sao_Paulo", a.agora()).slice(0, 7);
  const inicioMes = (m: string) => Date.parse(`${m}-01T03:00:00Z`);

  async function resumoCliente(tx: Tx, s: Sessao, id: string) {
    const cl = await tx.selectFrom("cliente").select(["id", "nome", "telefone", "documento", "limite_credito"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
    if (!cl) throw naoEncontrado("Cliente");
    const compras = await tx
      .selectFrom("venda_item as i")
      .innerJoin("venda as v", "v.id", "i.venda_id")
      .select(["i.produto_id", "i.descricao", "i.quantidade", "i.unidade", "i.preco_unitario", "v.momento", "v.id as venda_id", "v.total as total_venda"])
      .where("v.tenant_id", "=", s.tenantId)
      .where("v.cliente_id", "=", id)
      .where("v.status", "=", "concluida")
      .orderBy("v.momento", "desc")
      .limit(400)
      .execute();
    const vendas = new Map<string, { momento: number; total: number }>();
    for (const c of compras) vendas.set(c.venda_id, { momento: c.momento, total: c.total_venda });
    const porProduto = new Map<string, { produto_id: string; descricao: string; unidade: string; vezes: number; quantidade: number; ultima: number }>();
    for (const c of compras) {
      const x = porProduto.get(c.produto_id) ?? { produto_id: c.produto_id, descricao: c.descricao, unidade: c.unidade, vezes: 0, quantidade: 0, ultima: 0 };
      x.vezes++;
      x.quantidade += c.quantidade;
      x.ultima = Math.max(x.ultima, c.momento);
      porProduto.set(c.produto_id, x);
    }
    const ultimaVenda = compras[0]?.venda_id ?? null;
    const ultimoPedido = ultimaVenda ? compras.filter((c) => c.venda_id === ultimaVenda).map((c) => ({ produto_id: c.produto_id, descricao: c.descricao, quantidade: c.quantidade })) : [];
    const tits = await tx.selectFrom("titulo_receber").select(["id", "valor", "vencimento", "status"]).where("tenant_id", "=", s.tenantId).where("cliente_id", "=", id).where("status", "!=", "cancelado").where("apagado_em", "is", null).execute();
    const pagos = tits.length ? await tx.selectFrom("baixa").select(["titulo_id", sql<string>`coalesce(sum(valor), 0)`.as("v")]).where("tenant_id", "=", s.tenantId).where("titulo_id", "in", tits.map((t) => t.id)).groupBy("titulo_id").execute() : [];
    const pg = new Map(pagos.map((p) => [p.titulo_id, Number(p.v)]));
    const hoje = hojeEm("America/Sao_Paulo", a.agora());
    const abertos = tits.map((t) => ({ ...t, saldo: Math.max(t.valor - (pg.get(t.id) ?? 0), 0) })).filter((t) => t.saldo > 0);
    const agora = a.agora();
    const listaVendas = [...vendas.values()];
    return {
      cliente: { id: cl.id, nome: cl.nome, telefone: cl.telefone, documento: cl.documento },
      compras: listaVendas.length,
      total_90d: listaVendas.filter((v) => agora - v.momento <= 90 * DIA).reduce((t, v) => t + v.total, 0),
      ticket_medio: listaVendas.length ? Math.round(listaVendas.reduce((t, v) => t + v.total, 0) / listaVendas.length) : 0,
      ultima_compra: listaVendas[0]?.momento ?? null,
      dias_sem_comprar: listaVendas[0] ? Math.floor((agora - listaVendas[0].momento) / DIA) : null,
      mais_comprados: [...porProduto.values()].sort((x, y) => y.vezes - x.vezes).slice(0, 8).map((x) => ({ ...x, dias: Math.floor((agora - x.ultima) / DIA) })),
      parou_de_comprar: parouDeComprar(compras.map((c) => ({ produto_id: c.produto_id, descricao: c.descricao, momento: c.momento, quantidade: c.quantidade })), agora),
      ultimo_pedido: ultimoPedido,
      crediario: { em_aberto: abertos.reduce((t, x) => t + x.saldo, 0), vencido: abertos.filter((x) => x.vencimento < hoje).reduce((t, x) => t + x.saldo, 0), limite: cl.limite_credito },
    };
  }

  /** Carteira: clientes com o que compraram e há quantos dias; os que mais precisam de visita primeiro. */
  rota("GET", "/v1/vendedor/carteira", { tela: "pedidos" }, async (c) => {
    const s = c.get("sessao");
    const todos = c.req.query("todos") === "1";
    const busca = (c.req.query("q") ?? "").trim().toLowerCase();
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const meus = todos ? null : new Set((await tx.selectFrom("pedido").select("cliente_id").where("tenant_id", "=", s.tenantId).where("vendedor_id", "=", s.usuarioId).where("cliente_id", "is not", null).execute()).map((p) => p.cliente_id!));
      let q = tx.selectFrom("cliente").select(["id", "nome", "telefone", "busca"]).where("tenant_id", "=", s.tenantId).where("ativo", "=", 1).where("apagado_em", "is", null);
      if (busca) q = q.where("busca", "like", `%${busca.normalize("NFD").replace(/[̀-ͯ]/g, "")}%`);
      const clientes = (await q.orderBy("nome").limit(500).execute()).filter((cl) => !meus || meus.has(cl.id));
      if (!clientes.length) return [];
      const vs = await tx
        .selectFrom("venda")
        .select(["cliente_id", sql<string>`max(momento)`.as("ultima"), sql<string>`count(*)`.as("n"), sql<string>`coalesce(sum(case when momento >= ${a.agora() - 90 * DIA} then total else 0 end), 0)`.as("t90")])
        .where("tenant_id", "=", s.tenantId)
        .where("status", "=", "concluida")
        .where("cliente_id", "in", clientes.map((x) => x.id))
        .groupBy("cliente_id")
        .execute();
      const por = new Map(vs.map((v) => [v.cliente_id!, v]));
      const agora = a.agora();
      return clientes
        .map((cl) => {
          const v = por.get(cl.id);
          const ultima = v ? Number(v.ultima) : null;
          return { id: cl.id, nome: cl.nome, telefone: cl.telefone, compras: v ? Number(v.n) : 0, total_90d: v ? Number(v.t90) : 0, ultima_compra: ultima, dias_sem_comprar: ultima ? Math.floor((agora - ultima) / DIA) : null };
        })
        .sort((x, y) => (y.dias_sem_comprar ?? 9999) - (x.dias_sem_comprar ?? 9999) || y.total_90d - x.total_90d);
    });
    return c.json(r);
  });

  rota("GET", "/v1/vendedor/clientes/:id", { tela: "pedidos" }, async (c) => {
    const s = c.get("sessao");
    return c.json(await a.emTenant(s.tenantId, (tx) => resumoCliente(tx, s, idDaRota(c))));
  });

  /** Meu mês: vendido nos pedidos (faturados e entregues), em andamento, meta e comissão estimada. */
  rota("GET", "/v1/vendedor/meu-mes", { tela: "pedidos" }, async (c) => {
    const s = c.get("sessao");
    const m = mes();
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const ps = await tx.selectFrom("pedido").select(["status", "total", "taxa_entrega", "cliente_id"]).where("tenant_id", "=", s.tenantId).where("vendedor_id", "=", s.usuarioId).where("momento", ">=", inicioMes(m)).where("apagado_em", "is", null).execute();
      const meta = await tx.selectFrom("meta_vendedor").select(["valor", "comissao_bp"]).where("tenant_id", "=", s.tenantId).where("usuario_id", "=", s.usuarioId).where("mes", "=", m).executeTakeFirst();
      const vendido = ps.filter((p) => p.status === "faturado" || p.status === "entregue").reduce((t, p) => t + p.total, 0);
      const andamento = ps.filter((p) => ["aberto", "em_separacao", "pronto"].includes(p.status)).reduce((t, p) => t + p.total, 0);
      return {
        mes: m,
        vendido,
        em_andamento: andamento,
        pedidos: ps.filter((p) => p.status !== "cancelado").length,
        clientes_atendidos: new Set(ps.filter((p) => p.status !== "cancelado" && p.cliente_id).map((p) => p.cliente_id)).size,
        meta: meta?.valor ?? null,
        comissao_bp: meta?.comissao_bp ?? null,
        comissao: meta?.comissao_bp ? Math.round((vendido * meta.comissao_bp) / 10000) : null,
      };
    });
    return c.json(r);
  });

  /** O gerente define a meta e a comissão do vendedor no mês. */
  rota("PUT", "/v1/vendedor/metas", { tela: "usuarios_perfis" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ usuario_id: z.uuid(), mes: z.string().regex(/^\d{4}-\d{2}$/).optional(), valor: z.number().int().min(0).max(1_000_000_000), comissao_bp: z.number().int().min(0).max(5000) }));
    const m = e.mes ?? mes();
    await a.emTenant(s.tenantId, async (tx) => {
      const u = await tx.selectFrom("usuario").select("id").where("tenant_id", "=", s.tenantId).where("id", "=", e.usuario_id).executeTakeFirst();
      if (!u) throw naoEncontrado("Usuário");
      const ja = await tx.selectFrom("meta_vendedor").select("id").where("tenant_id", "=", s.tenantId).where("usuario_id", "=", e.usuario_id).where("mes", "=", m).executeTakeFirst();
      if (ja) await tx.updateTable("meta_vendedor").set({ valor: e.valor, comissao_bp: e.comissao_bp, atualizado_em: a.agora() }).where("id", "=", ja.id).execute();
      else await tx.insertInto("meta_vendedor").values({ id: uuidv7(), tenant_id: s.tenantId, usuario_id: e.usuario_id, mes: m, valor: e.valor, comissao_bp: e.comissao_bp, ...a.controle() }).execute();
    });
    return c.json({ mes: m });
  });

  /** IA antes da visita: o que conversar e o que oferecer, a partir do histórico real do cliente. */
  rota("POST", "/v1/vendedor/clientes/:id/sugestao", { tela: "pedidos" }, async (c) => {
    const s = c.get("sessao");
    const r = await a.emTenant(s.tenantId, (tx) => resumoCliente(tx, s, idDaRota(c)));
    const modelo = await modeloDa(s.tenantId);
    if (!modelo) throw new ErroApi(503, "sem_ia", "A IA ainda não está ligada neste servidor.");
    const dados = [
      `Cliente: ${r.cliente.nome}. Compras: ${r.compras}. Última compra: ${r.dias_sem_comprar === null ? "nunca comprou" : `há ${r.dias_sem_comprar} dias`}. Ticket médio: ${reais(r.ticket_medio)}. Total 90 dias: ${reais(r.total_90d)}.`,
      `Mais comprados: ${r.mais_comprados.map((x) => `${x.descricao} (${x.vezes}x, última há ${x.dias} dias)`).join("; ") || "nenhum"}.`,
      `Parou de comprar: ${r.parou_de_comprar.map((x) => `${x.descricao} (comprava ${x.vezes}x, sem comprar há ${x.dias_sem_comprar} dias)`).join("; ") || "nada"}.`,
      `Crediário: em aberto ${reais(r.crediario.em_aberto)}, vencido ${reais(r.crediario.vencido)}.`,
    ].join("\n");
    let texto = "";
    for await (const p of modelo.responder([
      {
        role: "system",
        content:
          "Você ajuda um vendedor externo antes de visitar um cliente. Com os dados abaixo, responda em português do Brasil, curto e direto, em 3 blocos: " +
          "1) Como abordar (1 a 2 frases). 2) O que oferecer (até 5 itens, com o motivo de cada um, usando os dados). 3) Atenção (crediário vencido ou risco). " +
          "Não invente produto, preço nem dado que não esteja abaixo. Sem emojis.",
      },
      { role: "user", content: dados },
    ]))
      if (typeof p === "string") texto += p;
    return c.json({ texto: texto.trim(), dados: r });
  });
}
