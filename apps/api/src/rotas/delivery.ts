/**
 * Delivery (spec 67 §21.3): pedido com entrega do balcão, telefone, WhatsApp ou cardápio; taxa por bairro; quadro por etapa;
 * entregador do dia; rota agrupada por bairro com o mapa; acerto do dia com a comissão; página pública de acompanhamento.
 * O pedido continua sendo o pedido (mesmos itens, estoque e faturamento); a entrega guarda só a parte da logística.
 */
import { exigirTela, hojeEm, textoBusca, uuidv7, type Forma } from "@caixai/core";
import type { Tx } from "@caixai/db";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { Contexto, Sessao } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { auditar } from "../servicos/empresa.js";
import { cardapio } from "./food.js";
import { distanciaMetros, FATOR_RUA, taxaPorDistancia, type Geocodificador } from "../servicos/geo.js";

const FORMAS_ENTREGA = ["dinheiro", "pix", "cartao_debito", "cartao_credito", "pago", "online"] as const;

/** Comissão do entregador por uma entrega: fixa (centavos) ou percentual (pontos-base) da taxa. */
export function comissaoEntrega(taxa: number, tipo: string, valor: number): number {
  return tipo === "percentual" ? Math.round((taxa * valor) / 10000) : valor;
}

/** Rota sugerida: agrupa por bairro (o bairro com mais entregas sai primeiro) e monta o link de mapa (sem chave paga). */
export function sugerirRota<T extends { bairro: string | null; endereco: string | null }>(entregas: T[], origem: string | null): { grupos: { bairro: string; entregas: T[] }[]; mapa: string | null } {
  const por = new Map<string, T[]>();
  for (const e of entregas) {
    const b = (e.bairro ?? "").trim() || "Sem bairro";
    por.set(b, [...(por.get(b) ?? []), e]);
  }
  const grupos = [...por.entries()].map(([bairro, es]) => ({ bairro, entregas: es })).sort((x, y) => y.entregas.length - x.entregas.length || x.bairro.localeCompare(y.bairro, "pt-BR"));
  const paradas = grupos.flatMap((g) => g.entregas.map((e) => [e.endereco, g.bairro !== "Sem bairro" ? g.bairro : null].filter(Boolean).join(", "))).filter(Boolean);
  if (!paradas.length) return { grupos, mapa: null };
  const destino = paradas.at(-1)!;
  const meio = paradas.slice(0, -1).slice(0, 9);
  const q = new URLSearchParams({ api: "1", travelmode: "driving", destination: destino, ...(origem ? { origin: origem } : {}), ...(meio.length ? { waypoints: meio.join("|") } : {}) });
  return { grupos, mapa: `https://www.google.com/maps/dir/?${q.toString()}` };
}

export interface DependenciasDelivery {
  criarPedidoCanal: (
    tx: Tx,
    o: { tenantId: string; loja: string; usuarioId: string; itens: { produto_id: string; quantidade: number; adicionais?: string[] | undefined }[]; entrega: boolean; endereco: string | null; observacao: string; clienteId: string | null; taxaEntrega?: number },
  ) => Promise<{ id: string; numero: number; total: number }>;
  faturarPedido: (tx: Tx, s: Sessao, id: string, e: { pagamentos: { forma: Forma; valor: number }[] }, tela?: "pedidos" | "delivery") => Promise<unknown>;
  historico: (tx: Tx, tenantId: string, pedidoId: string, de: string | null, para: string, usuarioId: string) => Promise<void>;
}

export function registrarDelivery({ a, rota, corpo, idDaRota }: Contexto, d: DependenciasDelivery, geo: Geocodificador) {
  const lojaDe = (s: Sessao, pedida: string | undefined) => {
    const l = pedida ?? (s.acesso.lojas.length === 1 ? s.acesso.lojas[0] : undefined);
    if (!l) throw new ErroApi(422, "escolher_loja", "Escolha a loja.");
    exigirTela(s.acesso, "delivery", l);
    return l;
  };
  const hoje = () => hojeEm("America/Sao_Paulo", a.agora());
  const inicioDoDia = (dia: string) => Date.parse(`${dia}T03:00:00Z`); // meia-noite de Brasília

  // ---------------- entregadores e bairros ----------------
  rota("GET", "/v1/entregadores", { tela: "delivery" }, async (c) => {
    const s = c.get("sessao");
    const l = lojaDe(s, c.req.query("loja"));
    const r = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("entregador").select(["id", "nome", "telefone", "comissao_tipo", "comissao_valor", "ativo"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", l).where("apagado_em", "is", null).orderBy("nome").execute());
    return c.json(r.map((e) => ({ ...e, ativo: e.ativo === 1 })));
  });

  const EntradaEntregador = z.object({
    loja_id: z.uuid().optional(),
    nome: z.string().trim().min(2).max(60),
    telefone: z.string().trim().max(30).nullable().default(null),
    comissao_tipo: z.enum(["fixa", "percentual"]).default("fixa"),
    comissao_valor: z.number().int().min(0).max(1_000_000),
    ativo: z.boolean().default(true),
  });
  async function gravarEntregador(s: Sessao, e: z.infer<typeof EntradaEntregador>, id: string | null) {
    const l = lojaDe(s, e.loja_id);
    if (e.comissao_tipo === "percentual" && e.comissao_valor > 10000) throw new ErroApi(422, "comissao", "Percentual acima de 100%.");
    const novo = id ?? uuidv7();
    await a.emTenant(s.tenantId, async (tx) => {
      const v = { loja_id: l, nome: e.nome, telefone: e.telefone, comissao_tipo: e.comissao_tipo, comissao_valor: e.comissao_valor, ativo: e.ativo ? 1 : 0 };
      if (id) {
        const r = await tx.updateTable("entregador").set({ ...v, atualizado_em: a.agora() }).where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
        if (!Number(r.numUpdatedRows)) throw naoEncontrado("Entregador");
      } else await tx.insertInto("entregador").values({ id: novo, tenant_id: s.tenantId, ...v, ...a.controle() }).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: l, tela: "delivery", acao: id ? "alterar" : "criar", entidade: "entregador", entidadeId: novo, depois: e });
    });
    return novo;
  }
  rota("POST", "/v1/entregadores", { tela: "delivery" }, async (c) => c.json({ id: await gravarEntregador(c.get("sessao"), await corpo(c, EntradaEntregador), null) }, 201));
  rota("PUT", "/v1/entregadores/:id", { tela: "delivery" }, async (c) => c.json({ id: await gravarEntregador(c.get("sessao"), await corpo(c, EntradaEntregador), idDaRota(c)) }));

  rota("GET", "/v1/delivery/bairros", { tela: "delivery" }, async (c) => {
    const s = c.get("sessao");
    const l = lojaDe(s, c.req.query("loja"));
    const r = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("bairro_taxa").select(["bairro", "taxa"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", l).where("ativo", "=", 1).where("apagado_em", "is", null).orderBy("bairro").execute());
    return c.json(r);
  });

  /** Tabela inteira de bairros e taxas (a tela manda a lista; o que saiu da lista é desligado). */
  rota("PUT", "/v1/delivery/bairros", { tela: "delivery" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ loja_id: z.uuid().optional(), bairros: z.array(z.object({ bairro: z.string().trim().min(2).max(80), taxa: z.number().int().min(0).max(100_000) })).max(300) }));
    const l = lojaDe(s, e.loja_id);
    const chaves = new Set<string>();
    for (const b of e.bairros) {
      const k = textoBusca(b.bairro);
      if (chaves.has(k)) throw new ErroApi(422, "bairro_repetido", `O bairro ${b.bairro} aparece duas vezes.`);
      chaves.add(k);
    }
    await a.emTenant(s.tenantId, async (tx) => {
      const atuais = await tx.selectFrom("bairro_taxa").select(["id", "chave"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", l).execute();
      for (const b of e.bairros) {
        const k = textoBusca(b.bairro);
        const ja = atuais.find((x) => x.chave === k);
        if (ja) await tx.updateTable("bairro_taxa").set({ bairro: b.bairro, taxa: b.taxa, ativo: 1, apagado_em: null, atualizado_em: a.agora() }).where("id", "=", ja.id).execute();
        else await tx.insertInto("bairro_taxa").values({ id: uuidv7(), tenant_id: s.tenantId, loja_id: l, bairro: b.bairro, chave: k, taxa: b.taxa, ativo: 1, ...a.controle() }).execute();
      }
      const fora = atuais.filter((x) => !chaves.has(x.chave)).map((x) => x.id);
      if (fora.length) await tx.updateTable("bairro_taxa").set({ ativo: 0, atualizado_em: a.agora() }).where("id", "in", fora).execute();
    });
    return c.json({ bairros: e.bairros.length });
  });

  /** Cardápio para montar o pedido de delivery (o mesmo do garçom e do QR). */
  rota("GET", "/v1/delivery/cardapio", { tela: "delivery" }, async (c) => {
    const s = c.get("sessao");
    lojaDe(s, c.req.query("loja"));
    return c.json(await a.emTenant(s.tenantId, (tx) => cardapio(tx, s.tenantId)));
  });

  // ---------------- taxa por distância ----------------
  const Faixas = z.array(z.object({ ate_km: z.number().min(0.1).max(200), taxa: z.number().int().min(0).max(100_000) })).max(20);
  async function configDe(tenantId: string, l: string) {
    const c = await a.emTenant(tenantId, (tx) => tx.selectFrom("delivery_config").selectAll().where("tenant_id", "=", tenantId).where("loja_id", "=", l).where("apagado_em", "is", null).executeTakeFirst());
    return {
      modo: (c?.modo ?? "bairro") as "bairro" | "distancia",
      faixas: c?.faixas_json ? (JSON.parse(c.faixas_json) as { ate_km: number; taxa: number }[]) : [],
      loja: c?.lat_e6 != null && c.lng_e6 != null ? { lat: c.lat_e6 / 1e6, lng: c.lng_e6 / 1e6 } : null,
      origem: c?.endereco_origem ?? null,
    };
  }

  /** Quanto custa entregar neste endereço (modo distância). fora_area = além da última faixa. */
  async function cotar(tenantId: string, l: string, q: { cep?: string | null | undefined; endereco?: string | null | undefined; cidade?: string | null | undefined; uf?: string | null | undefined }) {
    const cf = await configDe(tenantId, l);
    if (cf.modo !== "distancia" || !cf.loja || !cf.faixas.length) return { modo: cf.modo, metros: null, km: null, taxa: null, fora_area: false, achou: false };
    const p = await geo({ cep: q.cep ?? null, endereco: q.endereco ?? null, cidade: q.cidade ?? null, uf: q.uf ?? null });
    if (!p) return { modo: cf.modo, metros: null, km: null, taxa: null, fora_area: false, achou: false };
    const metros = distanciaMetros(cf.loja, p);
    const taxa = taxaPorDistancia(metros, cf.faixas);
    return { modo: cf.modo, metros, km: Math.round((metros * FATOR_RUA) / 100) / 10, taxa, fora_area: taxa === null, achou: true };
  }

  rota("GET", "/v1/delivery/config", { tela: "delivery" }, async (c) => {
    const s = c.get("sessao");
    return c.json(await configDe(s.tenantId, lojaDe(s, c.req.query("loja"))));
  });

  rota("PUT", "/v1/delivery/config", { tela: "delivery" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ loja_id: z.uuid().optional(), modo: z.enum(["bairro", "distancia"]), faixas: Faixas.default([]), origem: z.object({ cep: z.string().optional(), endereco: z.string().max(200).optional(), cidade: z.string().max(80).optional(), uf: z.string().max(2).optional() }).optional() }));
    const l = lojaDe(s, e.loja_id);
    let ponto: { lat: number; lng: number } | null = null;
    let origem: string | null = null;
    if (e.modo === "distancia") {
      if (!e.faixas.length) throw new ErroApi(422, "faixas", "Informe pelo menos uma faixa (até quantos km e a taxa).");
      const atual = await configDe(s.tenantId, l);
      if (e.origem) {
        ponto = await geo({ cep: e.origem.cep ?? null, endereco: e.origem.endereco ?? null, cidade: e.origem.cidade ?? null, uf: e.origem.uf ?? null });
        if (!ponto) throw new ErroApi(422, "nao_achei_loja", "Não achei o endereço da loja no mapa. Confira o CEP e a rua.");
        origem = [e.origem.endereco, e.origem.cidade, e.origem.uf, e.origem.cep].filter(Boolean).join(", ");
      } else if (atual.loja) {
        ponto = atual.loja;
        origem = atual.origem;
      } else throw new ErroApi(422, "sem_origem", "Informe o endereço da loja para medir a distância.");
    }
    await a.emTenant(s.tenantId, async (tx) => {
      const ja = await tx.selectFrom("delivery_config").select("id").where("tenant_id", "=", s.tenantId).where("loja_id", "=", l).executeTakeFirst();
      const dados = { modo: e.modo, faixas_json: JSON.stringify(e.faixas), ...(ponto ? { lat_e6: Math.round(ponto.lat * 1e6), lng_e6: Math.round(ponto.lng * 1e6), endereco_origem: origem } : {}) };
      if (ja) await tx.updateTable("delivery_config").set({ ...dados, apagado_em: null, atualizado_em: a.agora() }).where("id", "=", ja.id).execute();
      else await tx.insertInto("delivery_config").values({ id: uuidv7(), tenant_id: s.tenantId, loja_id: l, lat_e6: null, lng_e6: null, endereco_origem: null, ...dados, ...a.controle() }).execute();
    });
    return c.json(await configDe(s.tenantId, l));
  });

  const Cotacao = z.object({ cep: z.string().max(10).optional(), endereco: z.string().max(200).optional(), cidade: z.string().max(80).optional(), uf: z.string().max(2).optional() });
  rota("POST", "/v1/delivery/cotar", { tela: "delivery" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, Cotacao.extend({ loja_id: z.uuid().optional() }));
    return c.json(await cotar(s.tenantId, lojaDe(s, e.loja_id), e));
  });

  /** Cliente pelo telefone: cadastro ou a última entrega (nome, endereço, bairro, CEP) para o operador não redigitar. */
  rota("GET", "/v1/delivery/cliente", { tela: "delivery" }, async (c) => {
    const s = c.get("sessao");
    const tel = (c.req.query("telefone") ?? "").replace(/\D/g, "");
    if (tel.length < 8) return c.json(null);
    const fim = tel.slice(-8);
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const ult = await tx
        .selectFrom("entrega as e")
        .innerJoin("pedido as p", "p.id", "e.pedido_id")
        .select(["e.nome", "e.telefone", "e.bairro", "e.cep", "p.endereco", "p.cliente_id", "e.momento"])
        .where("e.tenant_id", "=", s.tenantId)
        .where("e.telefone", "like", `%${fim}%`)
        .orderBy("e.momento", "desc")
        .executeTakeFirst();
      const cli = await tx.selectFrom("cliente").select(["id", "nome", "telefone", "endereco_json"]).where("tenant_id", "=", s.tenantId).where("telefone", "like", `%${fim}`).where("apagado_em", "is", null).executeTakeFirst();
      const end = cli?.endereco_json ? (JSON.parse(cli.endereco_json) as { logradouro?: string; numero?: string; complemento?: string | null; bairro?: string; cep?: string; municipio?: string; uf?: string }) : null;
      if (!ult && !cli) return null;
      return {
        cliente_id: cli?.id ?? ult?.cliente_id ?? null,
        nome: ult?.nome ?? cli?.nome ?? "",
        endereco: ult?.endereco ?? (end ? `${end.logradouro ?? ""}, ${end.numero ?? ""}${end.complemento ? ` ${end.complemento}` : ""}` : ""),
        bairro: ult?.bairro ?? end?.bairro ?? "",
        cep: ult?.cep ?? end?.cep ?? null,
        cidade: end?.municipio ?? null,
        uf: end?.uf ?? null,
        ultima_em: ult?.momento ?? null,
      };
    });
    return c.json(r);
  });

  type NovoDelivery = {
    cep?: string | undefined;
    cidade?: string | undefined;
    uf?: string | undefined;
    cliente_id?: string | undefined;
    nome: string;
    telefone?: string | undefined;
    endereco: string;
    bairro: string;
    itens: { produto_id: string; quantidade: number; adicionais?: string[] | undefined }[];
    forma_prevista: (typeof FORMAS_ENTREGA)[number];
    troco_para?: number | undefined;
    observacao?: string | undefined;
    /** Cliente vai pagar agora pelo celular: o pedido só entra no quadro e na cozinha quando o pagamento cair. */
    aguardaPagamento?: boolean;
  };
  /** Prazo para pagar o pedido "pagar agora" do delivery; depois disso ele é cancelado sozinho. */
  const PRAZO_PAGAMENTO = 30 * 60_000;
  /** Cria o pedido com entrega (taxa do bairro) e o link de acompanhamento. Usado pelo balcão e pelo cardápio de delivery. */
  async function criarDelivery(tenantId: string, l: string, usuarioId: string, e: NovoDelivery) {
    const token = randomBytes(15).toString("base64url");
    // por distância: mede do endereço da loja ao do cliente; sem achar no mapa, vale a taxa do bairro
    const cot = await cotar(tenantId, l, { cep: e.cep, endereco: e.endereco, cidade: e.cidade, uf: e.uf });
    if (cot.fora_area) throw new ErroApi(422, "fora_area", `Fica a ${cot.km} km: fora da área de entrega.`);
    const r = await a.emTenant(tenantId, async (tx) => {
      const porBairro = await tx.selectFrom("bairro_taxa").select(["taxa"]).where("tenant_id", "=", tenantId).where("loja_id", "=", l).where("chave", "=", textoBusca(e.bairro)).where("ativo", "=", 1).where("apagado_em", "is", null).executeTakeFirst();
      const taxa = cot.taxa !== null ? { taxa: cot.taxa } : porBairro;
      const obs = [e.observacao, e.forma_prevista === "dinheiro" && e.troco_para ? `Troco para R$ ${(e.troco_para / 100).toFixed(2).replace(".", ",")}` : null].filter(Boolean).join(" · ");
      const p = await d.criarPedidoCanal(tx, { tenantId, loja: l, usuarioId, itens: e.itens, entrega: true, endereco: e.endereco, observacao: obs, clienteId: e.cliente_id ?? null, taxaEntrega: taxa?.taxa ?? 0 });
      const id = uuidv7();
      await tx
        .insertInto("entrega")
        .values({ id, tenant_id: tenantId, loja_id: l, pedido_id: p.id, nome: e.nome, telefone: e.telefone?.replace(/\D/g, "") || null, bairro: e.bairro, forma_prevista: e.forma_prevista, troco_para: e.troco_para ?? null, entregador_id: null, status: e.aguardaPagamento ? "pagamento" : "aguardando", token, saiu_em: null, entregue_em: null, momento: a.agora(), cep: e.cep?.replace(/\D/g, "") || null, metros: cot.metros, ...a.controle() })
        .execute();
      return { ...p, entrega_id: id, taxa: taxa?.taxa ?? 0, taxa_conhecida: !!taxa };
    });
    await a.semTenant((tx) => tx.insertInto("entrega_indice").values({ id: uuidv7(), token, tenant_id: tenantId, entrega_id: r.entrega_id, criado_em: a.agora() }).execute());
    return { ...r, token };
  }

  // ---------------- link do cardápio de delivery (o cliente pede de casa) ----------------
  rota("GET", "/v1/delivery/link", { tela: "delivery" }, async (c) => {
    const s = c.get("sessao");
    const l = lojaDe(s, c.req.query("loja"));
    const r = await a.semTenant((tx) => tx.selectFrom("delivery_link").select("token").where("tenant_id", "=", s.tenantId).where("loja_id", "=", l).where("ativo", "=", 1).executeTakeFirst());
    return c.json({ token: r?.token ?? null });
  });

  /** Liga (gera um link novo) ou desliga o cardápio de delivery. Trocar o link invalida o antigo. */
  rota("POST", "/v1/delivery/link", { tela: "delivery" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ loja_id: z.uuid().optional(), ligado: z.boolean() }));
    const l = lojaDe(s, e.loja_id);
    const token = e.ligado ? randomBytes(15).toString("base64url") : null;
    await a.semTenant(async (tx) => {
      await tx.updateTable("delivery_link").set({ ativo: 0 }).where("tenant_id", "=", s.tenantId).where("loja_id", "=", l).execute();
      if (token) await tx.insertInto("delivery_link").values({ id: uuidv7(), token, tenant_id: s.tenantId, loja_id: l, ativo: 1, criado_em: a.agora() }).execute();
    });
    return c.json({ token });
  });

  const tentativas = new Map<string, number[]>();
  const linkDo = async (token: string) => {
    if (!/^[A-Za-z0-9_-]{16,40}$/.test(token)) throw naoEncontrado("Cardápio");
    const ix = await a.semTenant((tx) => tx.selectFrom("delivery_link").select(["tenant_id", "loja_id"]).where("token", "=", token).where("ativo", "=", 1).executeTakeFirst());
    if (!ix) throw naoEncontrado("Cardápio");
    return ix;
  };

  rota("GET", "/v1/publico/delivery/:token", { publica: true }, async (c) => {
    const ix = await linkDo(c.req.param("token") ?? "");
    const r = await a.emTenant(ix.tenant_id, async (tx) => ({
      loja: (await tx.selectFrom("loja").select(["nome", "telefone"]).where("id", "=", ix.loja_id).executeTakeFirst()) ?? { nome: "", telefone: null },
      cardapio: await cardapio(tx, ix.tenant_id),
      bairros: await tx.selectFrom("bairro_taxa").select(["bairro", "taxa"]).where("tenant_id", "=", ix.tenant_id).where("loja_id", "=", ix.loja_id).where("ativo", "=", 1).where("apagado_em", "is", null).orderBy("bairro").execute(),
      // com conta Mercado Pago da loja, o cliente pode pagar já pelo celular (Pix ou cartão)
      online: !!(await tx.selectFrom("config_pagamento").select("id").where("tenant_id", "=", ix.tenant_id).where("loja_id", "=", ix.loja_id).where("ativo", "=", 1).where("token_cifrado", "is not", null).where("apagado_em", "is", null).executeTakeFirst()),
    }));
    const cfg = await configDe(ix.tenant_id, ix.loja_id);
    return c.json({ loja: r.loja.nome, telefone: r.loja.telefone, cardapio: r.cardapio, bairros: r.bairros, pagamento_online: r.online, taxa_por: cfg.modo === "distancia" && cfg.loja ? "distancia" : "bairro" });
  });

  /** Pedido do cliente pelo link: só bairros atendidos (com taxa), pagamento na entrega; cai no quadro como "Novo". */
  rota("POST", "/v1/publico/delivery/:token/cotar", { publica: true }, async (c) => {
    const ix = await linkDo(c.req.param("token") ?? "");
    const e = await corpo(c, Cotacao);
    return c.json(await cotar(ix.tenant_id, ix.loja_id, e));
  });

  rota("POST", "/v1/publico/delivery/:token/pedido", { publica: true }, async (c) => {
    const token = c.req.param("token") ?? "";
    const ix = await linkDo(token);
    const agora = Date.now();
    const lista = (tentativas.get(token) ?? []).filter((t) => agora - t < 600_000);
    if (lista.length >= 30) throw new ErroApi(429, "muitos_pedidos", "Muitos pedidos seguidos. Tente de novo em alguns minutos ou ligue para a loja.");
    lista.push(agora);
    tentativas.set(token, lista);
    const e = await corpo(
      c,
      z.object({
        nome: z.string().trim().min(2, "Diga o seu nome.").max(80),
        telefone: z.string().trim().regex(/^[\d\s()+-]{10,20}$/, "Informe um telefone com DDD."),
        endereco: z.string().trim().min(5, "Informe o endereço da entrega.").max(300),
        bairro: z.string().trim().min(2).max(80),
        cep: z.string().max(10).optional(),
        cidade: z.string().max(80).optional(),
        uf: z.string().max(2).optional(),
        itens: z.array(z.object({ produto_id: z.uuid(), quantidade: z.number().int().min(1000).max(50_000), obs: z.string().max(140).optional(), adicionais: z.array(z.uuid()).max(15).optional() })).min(1).max(40),
        forma_prevista: z.enum(["dinheiro", "pix", "cartao_debito", "cartao_credito", "online"]).default("dinheiro"),
        troco_para: z.number().int().min(0).max(1_000_000).optional(),
        observacao: z.string().max(300).optional(),
      }),
    );
    const cfg = await configDe(ix.tenant_id, ix.loja_id);
    if (cfg.modo !== "distancia") {
      const atende = await a.emTenant(ix.tenant_id, (tx) => tx.selectFrom("bairro_taxa").select("id").where("tenant_id", "=", ix.tenant_id).where("loja_id", "=", ix.loja_id).where("chave", "=", textoBusca(e.bairro)).where("ativo", "=", 1).where("apagado_em", "is", null).executeTakeFirst());
      if (!atende) throw new ErroApi(422, "bairro_fora", "Ainda não entregamos nesse bairro. Fale com a loja.");
    }
    const dono = await a.emTenant(ix.tenant_id, (tx) => tx.selectFrom("usuario").select("id").where("tenant_id", "=", ix.tenant_id).where("dono", "=", 1).where("apagado_em", "is", null).executeTakeFirstOrThrow());
    const obsItens = e.itens.filter((i) => i.obs?.trim()).map((i) => i.obs!.trim());
    const r = await criarDelivery(ix.tenant_id, ix.loja_id, dono.id, {
      nome: e.nome,
      telefone: e.telefone,
      endereco: e.endereco,
      bairro: e.bairro,
      ...(e.cep ? { cep: e.cep } : {}),
      ...(e.cidade ? { cidade: e.cidade } : {}),
      ...(e.uf ? { uf: e.uf } : {}),
      itens: e.itens.map(({ produto_id, quantidade, adicionais }) => ({ produto_id, quantidade, ...(adicionais ? { adicionais } : {}) })),
      forma_prevista: e.forma_prevista,
      ...(e.troco_para ? { troco_para: e.troco_para } : {}),
      observacao: ["Pedido pelo site", e.observacao, ...obsItens].filter(Boolean).join(" · ").slice(0, 300),
      aguardaPagamento: e.forma_prevista === "online",
    });
    return c.json({ numero: r.numero, total: r.total + r.taxa, taxa: r.taxa, acompanhar: r.token }, 201);
  });

  // ---------------- pedido de delivery ----------------
  rota("POST", "/v1/delivery", { tela: "delivery" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(
      c,
      z.object({
        loja_id: z.uuid().optional(),
        cliente_id: z.uuid().optional(),
        nome: z.string().trim().min(2).max(80),
        telefone: z.string().trim().max(30).optional(),
        endereco: z.string().trim().min(5, "Informe o endereço da entrega.").max(300),
        bairro: z.string().trim().min(2).max(80),
        cep: z.string().max(10).optional(),
        cidade: z.string().max(80).optional(),
        uf: z.string().max(2).optional(),
        itens: z.array(z.object({ produto_id: z.uuid(), quantidade: z.number().int().min(1), adicionais: z.array(z.uuid()).max(15).optional() })).min(1).max(100),
        forma_prevista: z.enum(FORMAS_ENTREGA).default("dinheiro"),
        troco_para: z.number().int().min(0).max(1_000_000).optional(),
        observacao: z.string().max(300).optional(),
      }),
    );
    const l = lojaDe(s, e.loja_id);
    const r = await criarDelivery(s.tenantId, l, s.usuarioId, e);
    return c.json({ pedido_id: r.id, numero: r.numero, total: r.total + r.taxa, taxa: r.taxa, taxa_conhecida: r.taxa_conhecida, token: r.token }, 201);
  });

  /** O quadro: o que está em cada etapa (entregues e cancelados só os de hoje). */
  rota("GET", "/v1/delivery", { tela: "delivery" }, async (c) => {
    const s = c.get("sessao");
    const l = lojaDe(s, c.req.query("loja"));
    const desde = inicioDoDia(hoje());
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const linhas = await tx
        .selectFrom("entrega as e")
        .innerJoin("pedido as p", "p.id", "e.pedido_id")
        .leftJoin("entregador as g", "g.id", "e.entregador_id")
        .leftJoin("ifood_pedido as f", "f.pedido_id", "p.id")
        .select(["e.id", "e.pedido_id", "e.nome", "e.telefone", "e.bairro", "e.forma_prevista", "e.troco_para", "e.status as etapa", "e.token", "e.saiu_em", "e.entregue_em", "e.momento", "p.numero", "p.status", "p.total", "p.taxa_entrega", "p.endereco", "p.observacao", "p.via", "g.nome as entregador", "f.numero_ifood", "f.status as ifood_status", "f.entregador as ifood_entregador", "f.codigo_coleta", "f.tipo as ifood_tipo", "f.erro as ifood_erro"])
        .where("e.tenant_id", "=", s.tenantId)
        .where("e.loja_id", "=", l)
        .where("e.status", "not in", ["pagamento", "expirada", "ifood_aceite"])
        .where((w) => w.or([w("e.status", "in", ["aguardando", "em_rota"]), w("e.momento", ">=", desde), w("e.entregue_em", ">=", desde)]))
        .orderBy("e.momento")
        .limit(300)
        .execute();
      const ids = linhas.map((x) => x.pedido_id);
      const itens = ids.length ? await tx.selectFrom("pedido_item").select(["pedido_id", "descricao", "quantidade", "unidade"]).where("tenant_id", "=", s.tenantId).where("pedido_id", "in", ids).orderBy("ordem").execute() : [];
      const pagos = new Set(ids.length ? (await tx.selectFrom("cobranca").select("origem_id").where("tenant_id", "=", s.tenantId).where("origem_tipo", "=", "pedido").where("origem_id", "in", ids).where("status", "=", "pago").execute()).map((x) => x.origem_id) : []);
      return linhas.map((x) => ({
        ...x,
        pago_online: pagos.has(x.pedido_id),
        total: x.total + x.taxa_entrega,
        coluna: x.etapa === "entregue" ? "entregue" : x.etapa === "cancelada" || x.status === "cancelado" ? "cancelado" : x.etapa === "em_rota" ? "em_rota" : x.status === "aberto" ? "novo" : x.status === "em_separacao" ? "preparando" : "pronto",
        itens: itens.filter((i) => i.pedido_id === x.pedido_id).map((i) => ({ descricao: i.descricao, quantidade: i.quantidade, unidade: i.unidade })),
      }));
    });
    return c.json(r);
  });

  const entregaDoPedido = async (tx: Tx, tenantId: string, pedidoId: string) => {
    const e = await tx.selectFrom("entrega").selectAll().where("tenant_id", "=", tenantId).where("pedido_id", "=", pedidoId).executeTakeFirst();
    if (!e) throw naoEncontrado("Entrega");
    return e;
  };

  /** Andar uma etapa na cozinha: novo -> preparando -> pronto. */
  rota("POST", "/v1/delivery/:id/avancar", { tela: "delivery" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const r = await a.emTenant(s.tenantId, async (tx) => {
      await entregaDoPedido(tx, s.tenantId, id);
      const p = await tx.selectFrom("pedido").select(["status", "loja_id"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).executeTakeFirstOrThrow();
      lojaDe(s, p.loja_id);
      const para = p.status === "aberto" ? "em_separacao" : p.status === "em_separacao" ? "pronto" : null;
      if (!para) throw new ErroApi(409, "transicao_invalida", "Este pedido já está pronto.");
      await tx.updateTable("pedido").set({ status: para, atualizado_em: a.agora() }).where("id", "=", id).execute();
      // pronto no quadro: a cozinha também tira os itens da fila
      if (para === "pronto") await tx.updateTable("pedido_item").set({ producao: "pronto", pronto_em: a.agora(), atualizado_em: a.agora() }).where("tenant_id", "=", s.tenantId).where("pedido_id", "=", id).where((w) => w.or([w("producao", "is", null), w("producao", "!=", "pronto")])).execute();
      await d.historico(tx, s.tenantId, id, p.status, para, s.usuarioId);
      return para;
    });
    return c.json({ status: r });
  });

  rota("POST", "/v1/delivery/:id/saiu", { tela: "delivery" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ entregador_id: z.uuid() }));
    await a.emTenant(s.tenantId, async (tx) => {
      const en = await entregaDoPedido(tx, s.tenantId, id);
      lojaDe(s, en.loja_id);
      const p = await tx.selectFrom("pedido").select("status").where("id", "=", id).executeTakeFirstOrThrow();
      if (p.status !== "pronto" || en.status !== "aguardando") throw new ErroApi(409, "nao_pronto", "Só sai para entrega o pedido pronto.");
      const g = await tx.selectFrom("entregador").select("id").where("tenant_id", "=", s.tenantId).where("id", "=", e.entregador_id).where("ativo", "=", 1).where("apagado_em", "is", null).executeTakeFirst();
      if (!g) throw naoEncontrado("Entregador");
      await tx.updateTable("entrega").set({ status: "em_rota", entregador_id: g.id, saiu_em: a.agora(), atualizado_em: a.agora() }).where("id", "=", en.id).execute();
      await tx.updateTable("pedido").set({ status: "em_rota", atualizado_em: a.agora() }).where("id", "=", id).execute();
      await d.historico(tx, s.tenantId, id, "pronto", "em_rota", s.usuarioId);
    });
    return c.json({ etapa: "em_rota" });
  });

  /** Vários pedidos prontos saem juntos com um entregador (a mesma rota). */
  rota("POST", "/v1/delivery/saida", { tela: "delivery" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ entregador_id: z.uuid(), pedidos: z.array(z.uuid()).min(1).max(30) }));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const g = await tx.selectFrom("entregador").select(["id", "nome"]).where("tenant_id", "=", s.tenantId).where("id", "=", e.entregador_id).where("ativo", "=", 1).where("apagado_em", "is", null).executeTakeFirst();
      if (!g) throw naoEncontrado("Entregador");
      const saiu: number[] = [];
      for (const id of e.pedidos) {
        const en = await entregaDoPedido(tx, s.tenantId, id);
        lojaDe(s, en.loja_id);
        const p = await tx.selectFrom("pedido").select(["status", "numero"]).where("id", "=", id).executeTakeFirstOrThrow();
        if (p.status !== "pronto" || en.status !== "aguardando") throw new ErroApi(409, "nao_pronto", `O pedido ${p.numero} não está pronto para sair.`);
        await tx.updateTable("entrega").set({ status: "em_rota", entregador_id: g.id, saiu_em: a.agora(), atualizado_em: a.agora() }).where("id", "=", en.id).execute();
        await tx.updateTable("pedido").set({ status: "em_rota", atualizado_em: a.agora() }).where("id", "=", id).execute();
        await d.historico(tx, s.tenantId, id, "pronto", "em_rota", s.usuarioId);
        saiu.push(p.numero);
      }
      return { entregador: g.nome, pedidos: saiu };
    });
    return c.json(r);
  });

  /** Voltou entregue: fatura com a forma combinada (ou já pago por link) e fecha o pedido. */
  rota("POST", "/v1/delivery/:id/entregue", { tela: "delivery" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ forma: z.enum(["dinheiro", "pix", "cartao_debito", "cartao_credito", "outro", "pago"]).default("pago") }));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const en = await entregaDoPedido(tx, s.tenantId, id);
      lojaDe(s, en.loja_id);
      const p = await tx.selectFrom("pedido").select(["total", "taxa_entrega", "status", "via", "transporte"]).where("id", "=", id).executeTakeFirstOrThrow();
      // retirada (iFood TAKEOUT ou pedido "retira"): o cliente busca no balcão, não há saída de entregador
      const ifoodTipo = p.via === "ifood" ? (await tx.selectFrom("ifood_pedido").select("tipo").where("tenant_id", "=", s.tenantId).where("pedido_id", "=", id).executeTakeFirst())?.tipo : null;
      const retirada = ifoodTipo === "TAKEOUT" || p.transporte === "retira";
      if (!(en.status === "em_rota" || (retirada && en.status === "aguardando" && p.status === "pronto"))) throw new ErroApi(409, "nao_saiu", retirada ? "Marque o pedido como pronto antes." : "Marque a saída do entregador antes.");
      // pago pelo celular (Pix ou cartão online): a forma vem da cobrança, não do entregador
      const online = await tx.selectFrom("cobranca").select("tipo").where("tenant_id", "=", s.tenantId).where("origem_tipo", "=", "pedido").where("origem_id", "=", id).where("status", "=", "pago").executeTakeFirst();
      // pago no iFood: o dinheiro vem no repasse do iFood, não passa pelo entregador
      if (p.via === "ifood" && en.forma_prevista === "pago" && !online) {
        // a venda é itens + entrega; a taxa adicional que o iFood cobra do cliente (additionalFees) está no total do
        // pedido mas não é item da loja: pagar o total do pedido estourava a venda (achado na homologação, 11/12/2026)
        const itens = await tx.selectFrom("pedido_item").select((eb) => eb.fn.sum<number>("total").as("t")).where("tenant_id", "=", s.tenantId).where("pedido_id", "=", id).executeTakeFirst();
        const valor = Number(itens?.t ?? 0) + p.taxa_entrega;
        await d.faturarPedido(tx, s, id, { pagamentos: [{ forma: "outro", valor }] }, "delivery");
        await tx.updateTable("pedido").set({ status: "entregue", atualizado_em: a.agora() }).where("id", "=", id).execute();
        await d.historico(tx, s.tenantId, id, "faturado", "entregue", s.usuarioId);
        await tx.updateTable("entrega").set({ status: "entregue", entregue_em: a.agora(), atualizado_em: a.agora() }).where("id", "=", en.id).execute();
        return { total: valor };
      }
      if (!online && e.forma === "pago") throw new ErroApi(409, "nao_pago", "O pagamento online deste pedido não foi confirmado. Escolha como o cliente pagou.");
      const forma = online ? (online.tipo === "pix" ? "pix" : online.tipo === "cartao" || online.tipo === "point" ? "cartao_credito" : "outro") : (e.forma as Exclude<typeof e.forma, "pago">);
      await d.faturarPedido(tx, s, id, { pagamentos: [{ forma, valor: p.total + p.taxa_entrega }] }, "delivery");
      await tx.updateTable("pedido").set({ status: "entregue", atualizado_em: a.agora() }).where("id", "=", id).execute();
      await d.historico(tx, s.tenantId, id, "faturado", "entregue", s.usuarioId);
      await tx.updateTable("entrega").set({ status: "entregue", entregue_em: a.agora(), atualizado_em: a.agora() }).where("id", "=", en.id).execute();
      return { total: p.total + p.taxa_entrega };
    });
    return c.json({ etapa: "entregue", ...r });
  });

  rota("POST", "/v1/delivery/:id/cancelar", { tela: "delivery" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ motivo: z.string().trim().min(3, "Diga o motivo.").max(200) }));
    await a.emTenant(s.tenantId, async (tx) => {
      const en = await entregaDoPedido(tx, s.tenantId, id);
      lojaDe(s, en.loja_id);
      const p = await tx.selectFrom("pedido").select("status").where("id", "=", id).executeTakeFirstOrThrow();
      if (en.status === "entregue" || !["aberto", "em_separacao", "pronto"].includes(p.status)) throw new ErroApi(409, "nao_cancela", "Pedido já faturado ou entregue: use a devolução.");
      await tx.updateTable("pedido").set({ status: "cancelado", observacao: e.motivo, atualizado_em: a.agora() }).where("id", "=", id).execute();
      await d.historico(tx, s.tenantId, id, p.status, "cancelado", s.usuarioId);
      await tx.updateTable("entrega").set({ status: "cancelada", atualizado_em: a.agora() }).where("id", "=", en.id).execute();
    });
    return c.body(null, 204);
  });

  /** Rota dos prontos (ou de um entregador em rota): agrupada por bairro com o link do mapa. */
  rota("GET", "/v1/delivery/rota", { tela: "delivery" }, async (c) => {
    const s = c.get("sessao");
    const l = lojaDe(s, c.req.query("loja"));
    const entregador = c.req.query("entregador_id");
    const r = await a.emTenant(s.tenantId, async (tx) => {
      let q = tx
        .selectFrom("entrega as e")
        .innerJoin("pedido as p", "p.id", "e.pedido_id")
        .select(["e.pedido_id", "p.numero", "e.nome", "e.bairro", "p.endereco"])
        .where("e.tenant_id", "=", s.tenantId)
        .where("e.loja_id", "=", l);
      q = entregador ? q.where("e.entregador_id", "=", entregador).where("e.status", "=", "em_rota") : q.where("e.status", "=", "aguardando").where("p.status", "=", "pronto");
      const es = await q.orderBy("e.momento").execute();
      const loja = await tx.selectFrom("loja").select(["endereco_json"]).where("id", "=", l).executeTakeFirst();
      const ej = (typeof loja?.endereco_json === "string" ? JSON.parse(loja.endereco_json) : loja?.endereco_json) as Record<string, string> | null;
      const origem = ej ? [ej.logradouro, ej.numero, ej.bairro, ej.municipio ?? ej.cidade, ej.uf].filter(Boolean).join(", ") : null;
      return sugerirRota(es, origem || null);
    });
    return c.json(r);
  });

  /** Acerto do dia: entregas por entregador, taxas e comissão a pagar. */
  rota("GET", "/v1/delivery/acerto", { tela: "delivery" }, async (c) => {
    const s = c.get("sessao");
    const l = lojaDe(s, c.req.query("loja"));
    const dia = /^\d{4}-\d{2}-\d{2}$/.test(c.req.query("dia") ?? "") ? c.req.query("dia")! : hoje();
    const ini = inicioDoDia(dia);
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const es = await tx
        .selectFrom("entrega as e")
        .innerJoin("pedido as p", "p.id", "e.pedido_id")
        .innerJoin("entregador as g", "g.id", "e.entregador_id")
        .select(["g.id", "g.nome", "g.comissao_tipo", "g.comissao_valor", "p.taxa_entrega", "p.total", "e.forma_prevista"])
        .where("e.tenant_id", "=", s.tenantId)
        .where("e.loja_id", "=", l)
        .where("e.status", "=", "entregue")
        .where("e.entregue_em", ">=", ini)
        .where("e.entregue_em", "<", ini + 86_400_000)
        .execute();
      const por = new Map<string, { entregador_id: string; nome: string; entregas: number; taxas: number; comissao: number; recebido_dinheiro: number }>();
      for (const e of es) {
        const x = por.get(e.id) ?? { entregador_id: e.id, nome: e.nome, entregas: 0, taxas: 0, comissao: 0, recebido_dinheiro: 0 };
        x.entregas++;
        x.taxas += e.taxa_entrega;
        x.comissao += comissaoEntrega(e.taxa_entrega, e.comissao_tipo, e.comissao_valor);
        if (e.forma_prevista === "dinheiro") x.recebido_dinheiro += e.total + e.taxa_entrega;
        por.set(e.id, x);
      }
      return [...por.values()].sort((x, y) => y.entregas - x.entregas);
    });
    return c.json({ dia, entregadores: r });
  });

  // ---------------- acompanhamento público ----------------
  rota("GET", "/v1/publico/entregas/:token", { publica: true }, async (c) => {
    const token = c.req.param("token") ?? "";
    if (!/^[A-Za-z0-9_-]{16,40}$/.test(token)) throw naoEncontrado("Entrega");
    const ix = await a.semTenant((tx) => tx.selectFrom("entrega_indice").select(["tenant_id", "entrega_id"]).where("token", "=", token).executeTakeFirst());
    if (!ix) throw naoEncontrado("Entrega");
    const r = await a.emTenant(ix.tenant_id, async (tx) => {
      const e = await tx.selectFrom("entrega as e").innerJoin("pedido as p", "p.id", "e.pedido_id").leftJoin("entregador as g", "g.id", "e.entregador_id").select(["e.status as etapa", "e.nome", "e.saiu_em", "e.entregue_em", "p.numero", "p.status", "p.total", "p.taxa_entrega", "p.momento", "p.id as pedido_id", "p.loja_id", "g.nome as entregador"]).where("e.id", "=", ix.entrega_id).executeTakeFirstOrThrow();
      const loja = await tx.selectFrom("loja").select(["nome", "telefone"]).where("id", "=", e.loja_id).executeTakeFirst();
      const itens = await tx.selectFrom("pedido_item").select(["descricao", "quantidade", "unidade"]).where("pedido_id", "=", e.pedido_id).orderBy("ordem").execute();
      const etapa = e.etapa === "cancelada" || e.etapa === "expirada" || e.status === "cancelado" ? "cancelado" : e.etapa === "pagamento" ? "aguardando_pagamento" : e.etapa === "entregue" ? "entregue" : e.etapa === "em_rota" ? "a_caminho" : e.status === "pronto" ? "pronto" : e.status === "em_separacao" ? "preparando" : "recebido";
      return { loja: loja?.nome ?? "", telefone_loja: loja?.telefone ?? null, numero: e.numero, cliente: (e.nome ?? "").split(" ")[0], etapa, entregador: etapa === "a_caminho" ? (e.entregador ?? "").split(" ")[0] : null, total: e.total + e.taxa_entrega, pedido_em: e.momento, saiu_em: e.saiu_em, entregue_em: e.entregue_em, itens };
    });
    return c.json(r);
  });

  /** Pedidos "pagar agora" que não foram pagos no prazo: cancela (sem nunca ter ido para a cozinha). */
  async function expirarPagamentos(tenantId: string) {
    const limite = a.agora() - PRAZO_PAGAMENTO - 2 * 60_000;
    return a.emTenant(tenantId, async (tx) => {
      const velhas = await tx.selectFrom("entrega").select(["id", "pedido_id"]).where("tenant_id", "=", tenantId).where("status", "=", "pagamento").where("momento", "<", limite).execute();
      const dono = velhas.length ? (await tx.selectFrom("usuario").select("id").where("tenant_id", "=", tenantId).where("dono", "=", 1).where("apagado_em", "is", null).executeTakeFirst())?.id : undefined;
      for (const en of velhas) {
        const pago = await tx.selectFrom("cobranca").select("id").where("tenant_id", "=", tenantId).where("origem_tipo", "=", "pedido").where("origem_id", "=", en.pedido_id).where("status", "=", "pago").executeTakeFirst();
        if (pago) {
          await tx.updateTable("entrega").set({ status: "aguardando", atualizado_em: a.agora() }).where("id", "=", en.id).execute();
          continue;
        }
        const p = await tx.selectFrom("pedido").select(["status", "vendedor_id"]).where("id", "=", en.pedido_id).executeTakeFirst();
        await tx.updateTable("cobranca").set({ status: "expirado", atualizado_em: a.agora() }).where("tenant_id", "=", tenantId).where("origem_tipo", "=", "pedido").where("origem_id", "=", en.pedido_id).where("status", "=", "pendente").execute();
        await tx.updateTable("pedido").set({ status: "cancelado", observacao: "Pagamento não feito no prazo (30 min)", atualizado_em: a.agora() }).where("id", "=", en.pedido_id).execute();
        const quem = p?.vendedor_id ?? dono;
        if (p && quem) await d.historico(tx, tenantId, en.pedido_id, p.status, "cancelado", quem);
        // "expirada": nunca entrou no quadro, então nem aparece nos cancelados do dia
        await tx.updateTable("entrega").set({ status: "expirada", atualizado_em: a.agora() }).where("id", "=", en.id).execute();
      }
      return velhas.length;
    });
  }

  return {
    /** Roda a cada 5 min: cancela os pedidos de delivery "pagar agora" sem pagamento no prazo. */
    async expirarPagamentos() {
      const ts = await a.semTenant((tx) => tx.selectFrom("entrega_indice").select("tenant_id").where("criado_em", ">=", a.agora() - 86_400_000).groupBy("tenant_id").execute());
      let n = 0;
      for (const t of ts) n += await expirarPagamentos(t.tenant_id).catch(() => 0);
      return n;
    },
    /** Prazo do Pix do pedido "pagar agora" (vence junto com o pedido). */
    prazoPagamento: PRAZO_PAGAMENTO,
    /**
     * Taxa da entrega própria da loja para um endereço (a loja online usa no checkout): por distância quando a loja mede
     * assim e achou o endereço no mapa; senão pela tabela de bairros. null = não entrega lá.
     */
    async taxaEntregaPropria(tenantId: string, loja: string, q: { cep: string | null; endereco: string | null; cidade: string | null; uf: string | null; bairro: string | null }): Promise<number | null> {
      const cot = await cotar(tenantId, loja, q);
      if (cot.modo === "distancia" && cot.achou) return cot.fora_area ? null : cot.taxa;
      if (!q.bairro?.trim()) return null;
      const b = await a.emTenant(tenantId, (tx) => tx.selectFrom("bairro_taxa").select("taxa").where("tenant_id", "=", tenantId).where("loja_id", "=", loja).where("chave", "=", textoBusca(q.bairro!)).where("ativo", "=", 1).where("apagado_em", "is", null).executeTakeFirst());
      return b ? b.taxa : null;
    },
  };
}
