/**
 * iFood (spec 88 §4): o pedido do iFood entra como pedido de delivery do Gesthor (via "ifood") e segue o mesmo caminho:
 * quadro do Delivery, cozinha, entregador. O ciclo (a cada 30 s) faz o polling, guarda cada evento antes do ACK, cria o
 * pedido, aceita sozinho (modo automático ou no limite dos 8 min) e manda para o iFood o que mudou aqui (pronto, saiu,
 * cancelado). O aceite manual é na tela Delivery, com o sininho.
 */
import { uuidv7 } from "@caixai/core";
import type { Tx } from "@caixai/db";
import { randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import type { Contexto, Sessao } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { auditar } from "../servicos/empresa.js";
import { centavos, type ClienteIfood, type EventoIfood, type ItemCatalogoIfood, type PedidoIfood } from "../servicos/ifood.js";

/** O iFood cancela o pedido não confirmado em 8 min; o "aceitar no limite" age 30 s antes. */
export const PRAZO_ACEITE = 8 * 60_000;
export const FOLGA_LIMITE = 30_000;

/** Status do pedido no Gesthor → ação que o iFood precisa receber. */
const ACAO_DO_STATUS: Record<string, "startPreparation" | "readyToPickup" | "dispatch"> = { em_separacao: "startPreparation", pronto: "readyToPickup", em_rota: "dispatch" };
const ORDEM_ENVIO = ["confirmado", "em_separacao", "pronto", "em_rota"];

export interface DependenciasIfood {
  criarPedidoCanal: (
    tx: Tx,
    o: { tenantId: string; loja: string; usuarioId: string; itens: { produto_id: string; quantidade: number }[]; entrega: boolean; endereco: string | null; observacao: string; clienteId: string | null; taxaEntrega?: number },
  ) => Promise<{ id: string; numero: number; total: number }>;
  historico: (tx: Tx, tenantId: string, pedidoId: string, de: string | null, para: string, usuarioId: string) => Promise<void>;
}

/** Forma prevista no delivery a partir do pagamento do iFood. */
export function formaDoIfood(p: PedidoIfood): { forma: string; troco: number | null; resumo: string } {
  const m = p.payments?.methods ?? [];
  const pendente = centavos(p.payments?.pending ?? 0);
  if (!pendente) return { forma: "pago", troco: null, resumo: "Pago no iFood" };
  const off = m.find((x) => x.type === "OFFLINE") ?? m[0];
  const metodo = (off?.method ?? "").toUpperCase();
  const forma = metodo === "CASH" ? "dinheiro" : metodo === "DEBIT" ? "cartao_debito" : metodo === "PIX" ? "pix" : "cartao_credito";
  const troco = metodo === "CASH" && off?.cash?.changeFor ? centavos(off.cash.changeFor) : null;
  const nomes: Record<string, string> = { dinheiro: "Dinheiro", cartao_debito: "Débito", cartao_credito: "Crédito", pix: "Pix" };
  return { forma, troco, resumo: `Na entrega: ${nomes[forma]}${off?.card?.brand ? ` ${off.card.brand}` : ""}${troco ? ` (troco para R$ ${(troco / 100).toFixed(2).replace(".", ",")})` : ""}` };
}

export function registrarIfood({ a, rota, corpo, idDaRota }: Contexto, d: DependenciasIfood, cliente: ClienteIfood | null) {
  const exigirCliente = () => {
    if (!cliente) throw new ErroApi(503, "ifood_desligado", "A integração com o iFood não está ligada neste servidor.");
    return cliente;
  };
  const lojaDe = (s: Sessao, pedida: string | undefined) => {
    const l = pedida ?? (s.acesso.lojas.length === 1 ? s.acesso.lojas[0] : undefined);
    if (!l) throw new ErroApi(422, "escolher_loja", "Escolha a loja.");
    if (!s.acesso.dono && !s.acesso.lojas.includes(l)) throw new ErroApi(403, "loja_sem_acesso", "Sem acesso a esta loja.");
    return l;
  };

  // ---------------- configuração (Delivery > iFood) ----------------
  rota("GET", "/v1/ifood", { tela: "delivery" }, async (c) => {
    const s = c.get("sessao");
    const l = lojaDe(s, c.req.query("loja"));
    const v = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("ifood_loja").selectAll().where("tenant_id", "=", s.tenantId).where("loja_id", "=", l).executeTakeFirst());
    let status: { aberta: boolean; mensagem: string | null } | null = null;
    if (v?.ativo && cliente) status = await cliente.statusLoja(v.merchant_id).catch(() => null);
    return c.json({ ligado: !!cliente, simulador: !!cliente && "novoPedido" in cliente, vinculo: v ? { merchant_id: v.merchant_id, nome: v.nome, ativo: v.ativo === 1, aceite: v.aceite, aceitar_no_limite: v.aceitar_no_limite === 1, ultimo_polling: v.ultimo_polling, erro: v.erro } : null, status });
  });

  /** Lojas do iFood que já autorizaram o app do Gesthor (para escolher qual ligar a esta loja). */
  rota("GET", "/v1/ifood/lojas-autorizadas", { tela: "delivery" }, async (c) => {
    const cl = exigirCliente();
    const lojas = await cl.lojas();
    const usadas = await a.semTenant((tx) => tx.selectFrom("ifood_merchant_indice").select(["merchant_id", "tenant_id"]).where("ativo", "=", 1).execute());
    const s = c.get("sessao");
    return c.json(lojas.map((x) => ({ id: x.id, nome: x.name, em_uso: usadas.some((u) => u.merchant_id === x.id && u.tenant_id !== s.tenantId) })));
  });

  rota("PUT", "/v1/ifood", { tela: "delivery" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ loja_id: z.uuid().optional(), merchant_id: z.string().trim().min(8).max(80), nome: z.string().trim().max(120).optional(), ativo: z.boolean().default(true), aceite: z.enum(["manual", "automatico"]).default("manual"), aceitar_no_limite: z.boolean().default(true) }));
    const l = lojaDe(s, e.loja_id);
    const outro = await a.semTenant((tx) => tx.selectFrom("ifood_merchant_indice").select(["tenant_id", "loja_id"]).where("merchant_id", "=", e.merchant_id).executeTakeFirst());
    if (outro && (outro.tenant_id !== s.tenantId || outro.loja_id !== l)) throw new ErroApi(409, "merchant_em_uso", "Esta loja do iFood já está ligada a outra loja do Gesthor.");
    // na central: loja já reservada por um servidor exclusivo
    if (await a.semTenant((tx) => tx.selectFrom("ifood_repasse").select("id").where("merchant_id", "=", e.merchant_id).executeTakeFirst())) throw new ErroApi(409, "merchant_em_uso", "Esta loja do iFood já está ligada a outra loja do Gesthor.");
    // no servidor exclusivo: reserva a loja na central antes de gravar (só este servidor recebe os pedidos dela)
    if (cliente && "reservar" in cliente) {
      try {
        await (cliente as ClienteIfood & { reservar(m: string): Promise<void> }).reservar(e.merchant_id);
      } catch (err) {
        const st = (err as { status?: number }).status;
        throw new ErroApi(st === 409 ? 409 : 503, st === 409 ? "merchant_em_uso" : "ifood_central", err instanceof Error ? err.message : "A central do iFood não respondeu.");
      }
    }
    const agora = a.agora();
    await a.emTenant(s.tenantId, async (tx) => {
      const ja = await tx.selectFrom("ifood_loja").select(["id", "merchant_id"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", l).executeTakeFirst();
      const valores = { merchant_id: e.merchant_id, nome: e.nome ?? null, ativo: e.ativo ? 1 : 0, aceite: e.aceite, aceitar_no_limite: e.aceitar_no_limite ? 1 : 0, erro: null };
      if (ja) await tx.updateTable("ifood_loja").set(valores).where("id", "=", ja.id).execute();
      else await tx.insertInto("ifood_loja").values({ id: uuidv7(), tenant_id: s.tenantId, loja_id: l, ...valores, ultimo_polling: null, ultimo_evento: null, criado_em: agora }).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "delivery", acao: "ifood_config", entidade: "loja", entidadeId: l, depois: { merchant_id: e.merchant_id, aceite: e.aceite, ativo: e.ativo } });
    });
    await a.semTenant(async (tx) => {
      await tx.deleteFrom("ifood_merchant_indice").where("tenant_id", "=", s.tenantId).where("loja_id", "=", l).execute();
      await tx.insertInto("ifood_merchant_indice").values({ id: uuidv7(), merchant_id: e.merchant_id, tenant_id: s.tenantId, loja_id: l, ativo: e.ativo ? 1 : 0, criado_em: agora }).execute();
    });
    return c.json({ ok: true });
  });

  // ---------------- pedidos esperando aceite (sininho) ----------------
  rota("GET", "/v1/ifood/pendentes", { tela: "delivery" }, async (c) => {
    const s = c.get("sessao");
    const r = await a.emTenant(s.tenantId, async (tx) => {
      let q = tx
        .selectFrom("ifood_pedido as f")
        .innerJoin("pedido as p", "p.id", "f.pedido_id")
        .innerJoin("entrega as e", "e.pedido_id", "p.id")
        .select(["f.pedido_id", "f.order_id", "f.numero_ifood", "f.tipo", "f.entregador", "f.prazo_aceite", "f.pagamento_json", "f.codigo_coleta", "f.agendado_para", "p.numero", "p.total", "p.taxa_entrega", "p.observacao", "p.endereco", "e.nome", "e.bairro", "p.loja_id"])
        .where("f.tenant_id", "=", s.tenantId)
        .where("f.aceito_em", "is", null)
        .where("f.status", "=", "PLACED")
        .where("e.status", "=", "ifood_aceite");
      if (!s.acesso.dono) q = q.where("p.loja_id", "in", s.acesso.lojas.length ? s.acesso.lojas : ["-"]);
      const linhas = await q.orderBy("f.prazo_aceite").execute();
      const ids = linhas.map((x) => x.pedido_id);
      const itens = ids.length ? await tx.selectFrom("pedido_item").select(["pedido_id", "descricao", "quantidade", "total"]).where("tenant_id", "=", s.tenantId).where("pedido_id", "in", ids).orderBy("ordem").execute() : [];
      return linhas.map((x) => ({ ...x, total: x.total + x.taxa_entrega, pagamento: x.pagamento_json ? (JSON.parse(x.pagamento_json) as { resumo: string }).resumo : null, pagamento_json: undefined, itens: itens.filter((i) => i.pedido_id === x.pedido_id).map((i) => ({ descricao: i.descricao, quantidade: i.quantidade, total: i.total })) }));
    });
    return c.json({ agora: a.agora(), pedidos: r });
  });

  /** Aceitar: confirma no iFood e libera o pedido para a cozinha. */
  async function aceitar(tenantId: string, pedidoId: string, por: "usuario" | "automatico" | "limite", usuarioId: string | null) {
    const cl = exigirCliente();
    const f = await a.emTenant(tenantId, (tx) => tx.selectFrom("ifood_pedido").selectAll().where("tenant_id", "=", tenantId).where("pedido_id", "=", pedidoId).executeTakeFirst());
    if (!f) throw naoEncontrado("Pedido do iFood");
    if (f.aceito_em) return;
    if (f.status === "CANCELLED") throw new ErroApi(409, "ifood_cancelado", "O pedido foi cancelado no iFood.");
    await cl.acao(f.order_id, "confirm");
    await a.emTenant(tenantId, async (tx) => {
      await tx.updateTable("ifood_pedido").set({ aceito_em: a.agora(), aceito_por: por, enviado: "confirmado", erro: null }).where("id", "=", f.id).execute();
      await tx.updateTable("entrega").set({ status: "aguardando", atualizado_em: a.agora() }).where("tenant_id", "=", tenantId).where("pedido_id", "=", pedidoId).where("status", "=", "ifood_aceite").execute();
      if (usuarioId) await auditar(a, tx, { tenantId, usuarioId, tela: "delivery", acao: "ifood_aceitar", entidade: "pedido", entidadeId: pedidoId, depois: { order_id: f.order_id, por } });
    });
  }

  rota("POST", "/v1/ifood/pedidos/:id/aceitar", { tela: "delivery" }, async (c) => {
    const s = c.get("sessao");
    await aceitar(s.tenantId, idDaRota(c), "usuario", s.usuarioId);
    return c.json({ ok: true });
  });

  rota("GET", "/v1/ifood/pedidos/:id/motivos", { tela: "delivery" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const f = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("ifood_pedido").select("order_id").where("tenant_id", "=", s.tenantId).where("pedido_id", "=", id).executeTakeFirst());
    if (!f) throw naoEncontrado("Pedido do iFood");
    return c.json(await exigirCliente().motivosCancelamento(f.order_id));
  });

  /** Recusar ou cancelar: pede o cancelamento ao iFood com o motivo da lista; o pedido daqui cancela quando o iFood confirmar. */
  rota("POST", "/v1/ifood/pedidos/:id/cancelar", { tela: "delivery" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ codigo: z.string().trim().min(1).max(10), motivo: z.string().trim().min(3).max(200) }));
    const f = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("ifood_pedido").selectAll().where("tenant_id", "=", s.tenantId).where("pedido_id", "=", id).executeTakeFirst());
    if (!f) throw naoEncontrado("Pedido do iFood");
    if (["CANCELLED", "CONCLUDED"].includes(f.status)) throw new ErroApi(409, "ifood_encerrado", "Este pedido já foi encerrado no iFood.");
    await exigirCliente().cancelar(f.order_id, e.codigo, e.motivo);
    await a.emTenant(s.tenantId, async (tx) => {
      await tx.updateTable("ifood_pedido").set({ cancelar_motivo: e.motivo, enviado: "cancelamento_pedido" }).where("id", "=", f.id).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "delivery", acao: "ifood_cancelar", entidade: "pedido", entidadeId: id, depois: { codigo: e.codigo, motivo: e.motivo } });
    });
    return c.json({ ok: true, aguardando_ifood: true });
  });

  /** Detalhe do iFood de um pedido (o quadro mostra selo, código de coleta, quem entrega e o pagamento). */
  rota("GET", "/v1/ifood/pedidos/:id", { tela: "delivery" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const f = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("ifood_pedido").selectAll().where("tenant_id", "=", s.tenantId).where("pedido_id", "=", id).executeTakeFirst());
    if (!f) throw naoEncontrado("Pedido do iFood");
    return c.json({ ...f, pagamento: f.pagamento_json ? JSON.parse(f.pagamento_json) : null });
  });

  // ---------------- cardápio no iFood (Catalog v2) ----------------
  /** Produtos marcados "Disponível no iFood" e o que já foi enviado. */
  rota("GET", "/v1/ifood/cardapio", { tela: "delivery" }, async (c) => {
    const s = c.get("sessao");
    const l = lojaDe(s, c.req.query("loja"));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const ps = await tx.selectFrom("produto").select(["id", "codigo", "descricao", "preco", "no_ifood", "ativo"]).where("tenant_id", "=", s.tenantId).where("apagado_em", "is", null).where("no_ifood", "=", 1).orderBy("descricao").execute();
      const env = await tx.selectFrom("ifood_catalogo").select(["produto_id", "preco_enviado", "status_enviado", "enviado_em", "erro"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", l).execute();
      const porProd = new Map(env.map((x) => [x.produto_id, x]));
      return ps.map((p) => {
        const e = porProd.get(p.id);
        const situacao = !e ? "nao_enviado" : e.erro ? "erro" : e.status_enviado === "AVAILABLE" && e.preco_enviado === p.preco ? "no_ar" : "desatualizado";
        return { id: p.id, codigo: p.codigo, descricao: p.descricao, preco: p.preco, situacao, enviado_em: e?.enviado_em ?? null, erro: e?.erro ?? null };
      });
    });
    return c.json(r);
  });

  /** Envia ao iFood: produto marcado vai (com os adicionais), desmarcado ou inativo é pausado lá. */
  rota("POST", "/v1/ifood/cardapio/enviar", { tela: "delivery" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ loja_id: z.uuid().optional() }));
    const l = lojaDe(s, e.loja_id);
    const cl = exigirCliente();
    const v = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("ifood_loja").select("merchant_id").where("tenant_id", "=", s.tenantId).where("loja_id", "=", l).executeTakeFirst());
    if (!v) throw new ErroApi(409, "ifood_sem_vinculo", "Ligue a loja ao iFood antes.");
    const m = v.merchant_id;
    const catalogo = (await cl.catalogos(m)).find((x) => x.context.includes("DEFAULT")) ?? (await cl.catalogos(m))[0];
    if (!catalogo) throw new ErroApi(409, "ifood_sem_catalogo", "A loja ainda não tem cardápio no iFood. Fale com o suporte do iFood.");
    const dados = await a.emTenant(s.tenantId, async (tx) => ({
      produtos: await tx.selectFrom("produto as p").leftJoin("categoria as k", "k.id", "p.categoria_id").select(["p.id", "p.codigo", "p.descricao", "p.descricao_online", "p.preco", "p.ativo", "p.no_ifood", "k.nome as categoria"]).where("p.tenant_id", "=", s.tenantId).where("p.apagado_em", "is", null).execute(),
      adicionais: await tx.selectFrom("adicional").select(["id", "produto_id", "nome", "preco", "grupo", "grupo_min", "grupo_max", "ordem"]).where("tenant_id", "=", s.tenantId).where("ativo", "=", 1).where("apagado_em", "is", null).orderBy("ordem").execute(),
      enviados: await tx.selectFrom("ifood_catalogo").selectAll().where("tenant_id", "=", s.tenantId).where("loja_id", "=", l).execute(),
      cats: await tx.selectFrom("ifood_categoria").selectAll().where("tenant_id", "=", s.tenantId).where("loja_id", "=", l).execute(),
    }));
    const lado = await cl.categorias(m, catalogo.catalogId);
    const catDe = new Map(dados.cats.filter((x) => lado.some((y) => y.id === x.ifood_id)).map((x) => [x.chave, x.ifood_id]));
    const resultado = { enviados: 0, pausados: 0, erros: [] as { produto: string; erro: string }[] };
    const marcados = dados.produtos.filter((p) => p.no_ifood === 1 && p.ativo === 1);
    for (const p of marcados) {
      const enviado = dados.enviados.find((x) => x.produto_id === p.id);
      try {
        const nomeCat = p.categoria?.trim() || "Cardápio";
        const chave = nomeCat.toLowerCase();
        let catId = catDe.get(chave) ?? lado.find((y) => y.name.trim().toLowerCase() === chave)?.id;
        if (!catId) catId = await cl.criarCategoria(m, catalogo.catalogId, nomeCat);
        if (!catDe.has(chave)) {
          catDe.set(chave, catId);
          await a.emTenant(s.tenantId, async (tx) => {
            await tx.deleteFrom("ifood_categoria").where("tenant_id", "=", s.tenantId).where("loja_id", "=", l).where("chave", "=", chave).execute();
            await tx.insertInto("ifood_categoria").values({ id: uuidv7(), tenant_id: s.tenantId, loja_id: l, chave, ifood_id: catId!, criado_em: a.agora() }).execute();
          });
        }
        // ids UUID v4 estáveis: o iFood exige v4 e o PUT substitui o item inteiro
        const ids = (enviado?.ids_json ? JSON.parse(enviado.ids_json) : { grupos: {}, adicionais: {} }) as { grupos: Record<string, string>; adicionais: Record<string, { produto: string; opcao: string }> };
        const itemId = enviado?.item_id ?? randomUUID();
        const prodId = enviado?.produto_ifood_id ?? randomUUID();
        const ads = dados.adicionais.filter((x) => x.produto_id === p.id);
        const grupos = new Map<string, typeof ads>();
        for (const ad of ads) grupos.set(ad.grupo?.trim() || "Adicionais", [...(grupos.get(ad.grupo?.trim() || "Adicionais") ?? []), ad]);
        const optionGroups: ItemCatalogoIfood["optionGroups"] = [];
        const options: ItemCatalogoIfood["options"] = [];
        const produtosOpc: ItemCatalogoIfood["products"] = [];
        const limites: { id: string; min: number; max: number }[] = [];
        for (const [nome, lista] of grupos) {
          const gid = (ids.grupos[nome] ??= randomUUID());
          const ehGrupo = nome !== "Adicionais";
          const min = ehGrupo ? (lista[0]!.grupo_min ?? 1) : 0;
          const max = ehGrupo ? (lista[0]!.grupo_max === 0 ? lista.length : (lista[0]!.grupo_max ?? 1)) : lista.length;
          const optionIds: string[] = [];
          for (const ad of lista) {
            const par = (ids.adicionais[ad.id] ??= { produto: randomUUID(), opcao: randomUUID() });
            produtosOpc.push({ id: par.produto, name: ad.nome.slice(0, 100), externalCode: `ADC-${ad.id.slice(-12)}` });
            options.push({ id: par.opcao, productId: par.produto, status: "AVAILABLE", price: { value: ad.preco / 100 } });
            optionIds.push(par.opcao);
          }
          optionGroups.push({ id: gid, name: nome.slice(0, 100), status: "AVAILABLE", optionGroupType: ehGrupo ? "SPECIFICATION" : "OFFER_UNIT", optionIds });
          limites.push({ id: gid, min, max });
        }
        await cl.gravarItem(m, {
          item: { id: itemId, type: "DEFAULT", categoryId: catId, productId: prodId, status: "AVAILABLE", price: { value: p.preco / 100 }, externalCode: p.codigo },
          products: [{ id: prodId, name: p.descricao.slice(0, 100), ...(p.descricao_online ? { description: p.descricao_online.slice(0, 1000) } : {}), externalCode: p.codigo, ...(limites.length ? { optionGroups: limites } : {}) }, ...produtosOpc],
          optionGroups,
          options,
        });
        await gravarEnvio(s.tenantId, l, p.id, { item_id: itemId, produto_ifood_id: prodId, categoria_ifood_id: catId, ids_json: JSON.stringify(ids), preco_enviado: p.preco, status_enviado: "AVAILABLE", erro: null });
        resultado.enviados++;
      } catch (err) {
        const msg = String(err instanceof Error ? err.message : err).slice(0, 300);
        resultado.erros.push({ produto: p.descricao, erro: msg });
        if (enviado) await a.emTenant(s.tenantId, (tx) => tx.updateTable("ifood_catalogo").set({ erro: msg }).where("id", "=", enviado.id).execute());
        else await gravarEnvio(s.tenantId, l, p.id, { item_id: randomUUID(), produto_ifood_id: randomUUID(), categoria_ifood_id: "", ids_json: null, preco_enviado: p.preco, status_enviado: "ERRO", erro: msg });
      }
    }
    // desmarcado, inativo ou apagado: pausa no iFood (não apaga, para voltar com um clique)
    for (const en of dados.enviados) {
      const p = dados.produtos.find((x) => x.id === en.produto_id);
      if (en.status_enviado !== "AVAILABLE" || (p && p.no_ifood === 1 && p.ativo === 1)) continue;
      try {
        await cl.statusItem(m, en.item_id, false);
        await a.emTenant(s.tenantId, (tx) => tx.updateTable("ifood_catalogo").set({ status_enviado: "UNAVAILABLE", enviado_em: a.agora(), erro: null }).where("id", "=", en.id).execute());
        resultado.pausados++;
      } catch (err) {
        resultado.erros.push({ produto: p?.descricao ?? en.produto_id, erro: String(err instanceof Error ? err.message : err).slice(0, 300) });
      }
    }
    await a.emTenant(s.tenantId, (tx) => auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "delivery", acao: "ifood_cardapio", entidade: "loja", entidadeId: l, depois: { enviados: resultado.enviados, pausados: resultado.pausados, erros: resultado.erros.length } }));
    return c.json(resultado);
  });

  async function gravarEnvio(tenantId: string, loja: string, produtoId: string, v: { item_id: string; produto_ifood_id: string; categoria_ifood_id: string; ids_json: string | null; preco_enviado: number; status_enviado: string; erro: string | null }) {
    await a.emTenant(tenantId, async (tx) => {
      const ja = await tx.selectFrom("ifood_catalogo").select("id").where("tenant_id", "=", tenantId).where("loja_id", "=", loja).where("produto_id", "=", produtoId).executeTakeFirst();
      if (ja) await tx.updateTable("ifood_catalogo").set({ ...v, enviado_em: a.agora() }).where("id", "=", ja.id).execute();
      else await tx.insertInto("ifood_catalogo").values({ id: uuidv7(), tenant_id: tenantId, loja_id: loja, produto_id: produtoId, ...v, enviado_em: a.agora() }).execute();
    });
  }

  // ---------------- pedido de teste (só com o iFood simulado: desenvolvimento e aba Testar) ----------------
  if (cliente && "novoPedido" in cliente) {
    const sim = cliente as import("../servicos/ifoodSimulador.js").SimuladorIfood;
    rota("POST", "/v1/ifood/teste/pedido", { tela: "delivery" }, async (c) => {
      const s = c.get("sessao");
      const e = await corpo(c, z.object({ loja_id: z.uuid().optional(), tipo: z.enum(["DELIVERY", "TAKEOUT"]).default("DELIVERY"), pago: z.boolean().default(true), entregador: z.enum(["MERCHANT", "IFOOD"]).default("MERCHANT") }));
      const l = lojaDe(s, e.loja_id);
      const v = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("ifood_loja").select("merchant_id").where("tenant_id", "=", s.tenantId).where("loja_id", "=", l).executeTakeFirst());
      if (!v) throw new ErroApi(409, "ifood_sem_vinculo", "Ligue a loja ao iFood antes.");
      const p = sim.novoPedido(v.merchant_id, {
        orderType: e.tipo,
        ...(e.pago ? {} : { payments: { prepaid: 0, pending: 64.99, methods: [{ value: 64.99, method: "CASH", type: "OFFLINE", cash: { changeFor: 100 } }] } }),
        ...(e.tipo === "TAKEOUT" ? { delivery: { pickupCode: "4821" } as never } : { delivery: { mode: "DEFAULT", deliveredBy: e.entregador, pickupCode: "4821", deliveryAddress: { formattedAddress: "Ramal Bujari, 100", neighborhood: "Centro", postalCode: "69900000", city: "Rio Branco", state: "AC" } } }),
      });
      return c.json({ order_id: p.id, numero: p.displayId }, 201);
    });
  }

  // ---------------- o ciclo (polling, aceite automático, sincronização) ----------------
  async function donoDe(tx: Tx, tenantId: string) {
    const u = await tx.selectFrom("usuario").select("id").where("tenant_id", "=", tenantId).where("dono", "=", 1).where("apagado_em", "is", null).orderBy("criado_em").executeTakeFirstOrThrow();
    return u.id;
  }

  /** Produto "Item do iFood" para o item sem par no cadastro (vai com o nome que veio do iFood). */
  async function produtoAvulso(tx: Tx, tenantId: string) {
    const ja = await tx.selectFrom("produto").select("id").where("tenant_id", "=", tenantId).where("codigo", "=", "IFOOD-ITEM").where("apagado_em", "is", null).executeTakeFirst();
    if (ja) return ja.id;
    const area = await tx.selectFrom("area_producao").select("chave").where("tenant_id", "=", tenantId).where("ativo", "=", 1).where("apagado_em", "is", null).orderBy("ordem").executeTakeFirst();
    const id = uuidv7();
    await tx
      .insertInto("produto")
      .values({ id, tenant_id: tenantId, codigo: "IFOOD-ITEM", descricao: "Item do iFood", tipo: "produto", unidade: "UN", por_peso: 0, preco: 0, custo: null, controla_estoque: 0, estoque_minimo: null, categoria_id: null, ncm: null, cest: null, modelo_tributario_id: null, ativo: 1, busca: "item do ifood", setor: area?.chave ?? null, no_cardapio: 0, ...a.controle() })
      .execute();
    return id;
  }

  /** Cria o pedido de delivery a partir do pedido do iFood (preços do iFood; item casado pelo código do produto). */
  async function criarPedido(tenantId: string, lojaId: string, p: PedidoIfood, aceite: string) {
    const agora = a.agora();
    const pg = formaDoIfood(p);
    const end = p.delivery?.deliveryAddress;
    const endereco = p.orderType === "DELIVERY" ? [end?.formattedAddress ?? [end?.streetName, end?.streetNumber].filter(Boolean).join(", "), end?.complement, end?.reference ? `Ref.: ${end.reference}` : null].filter(Boolean).join(" · ") : "Retirada no balcão";
    const token = randomBytes(15).toString("base64url");
    const r = await a.emTenant(tenantId, async (tx) => {
      const usuarioId = await donoDe(tx, tenantId);
      const codigos = p.items.map((i) => i.externalCode?.trim()).filter((x): x is string => !!x);
      const casados = codigos.length ? await tx.selectFrom("produto").select(["id", "codigo"]).where("tenant_id", "=", tenantId).where("codigo", "in", codigos).where("apagado_em", "is", null).where("ativo", "=", 1).execute() : [];
      const porCodigo = new Map(casados.map((x) => [x.codigo, x.id]));
      const avulso = p.items.some((i) => !porCodigo.has(i.externalCode?.trim() ?? "")) ? await produtoAvulso(tx, tenantId) : null;
      const itens = p.items.map((i) => ({ produto_id: porCodigo.get(i.externalCode?.trim() ?? "") ?? avulso!, quantidade: Math.max(1, Math.round(i.quantity)) * 1000 }));
      const obs = [`iFood #${p.displayId ?? p.id.slice(0, 8)}`, p.delivery?.deliveredBy === "IFOOD" ? "Entregador do iFood" : p.orderType === "DELIVERY" ? "Entrega da loja" : "Retirada", pg.resumo, p.delivery?.pickupCode ? `Código de coleta ${p.delivery.pickupCode}` : null, p.extraInfo, ...p.items.filter((i) => i.observations?.trim()).map((i) => `${i.name}: ${i.observations!.trim()}`)].filter(Boolean).join(" · ");
      const taxa = centavos(p.total.deliveryFee);
      const ped = await d.criarPedidoCanal(tx, { tenantId, loja: lojaId, usuarioId, itens, entrega: true, endereco, observacao: obs, clienteId: null, taxaEntrega: taxa });
      // os preços valem os do iFood: item a item, e o total do pedido como o iFood cobrou
      const linhas = await tx.selectFrom("pedido_item").select(["id", "ordem"]).where("tenant_id", "=", tenantId).where("pedido_id", "=", ped.id).orderBy("ordem").execute();
      // desconto do iFood (cupom, subsídio) rateado nos itens: é o que a venda e a NFC-e leem (a partir de 2027 o subsídio
      // do iFood é desconto no cupom fiscal, changelog 01/01/2027)
      const desconto = centavos(p.total.benefits);
      const brutos = p.items.map((i) => centavos(i.totalPrice));
      const somaBruta = brutos.reduce((x, y) => x + y, 0);
      let resto = desconto;
      for (const [n, i] of p.items.entries()) {
        const l = linhas[n];
        if (!l) continue;
        const opcoes = (i.options ?? []).map((o) => `${o.quantity > 1 ? `${o.quantity}x ` : ""}${o.name}`).join(", ");
        const bruto = brutos[n]!;
        const parte = n === p.items.length - 1 ? resto : somaBruta ? Math.min(resto, Math.round((desconto * bruto) / somaBruta)) : 0;
        resto -= parte;
        const q = Math.max(1, Math.round(i.quantity));
        await tx.updateTable("pedido_item").set({ descricao: `${i.name}${opcoes ? ` (${opcoes})` : ""}`.slice(0, 200), preco_unitario: Math.round(bruto / q), desconto: parte, total: bruto - parte, atualizado_em: agora }).where("id", "=", l.id).execute();
      }
      const subtotal = somaBruta + centavos(p.total.additionalFees);
      await tx.updateTable("pedido").set({ via: "ifood", subtotal, desconto, total: subtotal - desconto, taxa_entrega: taxa, pagamento_json: JSON.stringify({ forma: pg.forma, ifood: true }), atualizado_em: agora }).where("id", "=", ped.id).execute();
      const entregaId = uuidv7();
      await tx
        .insertInto("entrega")
        .values({ id: entregaId, tenant_id: tenantId, loja_id: lojaId, pedido_id: ped.id, nome: p.customer?.name?.slice(0, 80) ?? "Cliente iFood", telefone: p.customer?.phone?.number?.replace(/\D/g, "") || null, bairro: p.orderType === "DELIVERY" ? (end?.neighborhood ?? null) : "Retirada", forma_prevista: pg.forma, troco_para: pg.troco, entregador_id: null, status: aceite === "manual" ? "ifood_aceite" : "aguardando", token, saiu_em: null, entregue_em: null, momento: agora, cep: end?.postalCode?.replace(/\D/g, "") || null, metros: null, ...a.controle() })
        .execute();
      await tx
        .insertInto("ifood_pedido")
        .values({ id: uuidv7(), tenant_id: tenantId, loja_id: lojaId, pedido_id: ped.id, order_id: p.id, merchant_id: p.merchant.id, numero_ifood: p.displayId ?? null, status: "PLACED", tipo: p.orderType, entregador: p.delivery?.deliveredBy ?? null, codigo_coleta: p.delivery?.pickupCode ?? null, agendado_para: p.orderTiming === "SCHEDULED" && p.schedule?.deliveryDateTimeStart ? Date.parse(p.schedule.deliveryDateTimeStart) : null, pagamento_json: JSON.stringify(pg), cliente_documento: p.customer?.documentNumber ?? null, prazo_aceite: Date.parse(p.createdAt) + PRAZO_ACEITE || agora + PRAZO_ACEITE, aceito_em: null, aceito_por: null, enviado: null, erro: null, cancelar_motivo: null, momento: agora })
        .execute();
      return { pedidoId: ped.id, entregaId };
    });
    await a.semTenant((tx) => tx.insertInto("entrega_indice").values({ id: uuidv7(), token, tenant_id: tenantId, entrega_id: r.entregaId, criado_em: agora }).execute());
    return r.pedidoId;
  }

  /** Um evento do iFood aplicado aqui. Devolve true se já pode ir no ACK (gravado e tratado, ou ignorável). */
  async function aplicar(ev: EventoIfood, ix: { tenant_id: string; loja_id: string }): Promise<void> {
    const cl = exigirCliente();
    const t = ix.tenant_id;
    const atual = await a.emTenant(t, (tx) => tx.selectFrom("ifood_pedido").selectAll().where("tenant_id", "=", t).where("order_id", "=", ev.orderId).executeTakeFirst());
    const codigo = ev.fullCode || ev.code;
    if (codigo === "PLACED" || codigo === "PLC") {
      if (atual) return; // duplicado
      const p = await cl.pedido(ev.orderId);
      if (!p) throw new Error("pedido ainda não disponível (404)");
      const cfg = await a.emTenant(t, (tx) => tx.selectFrom("ifood_loja").select(["aceite"]).where("tenant_id", "=", t).where("loja_id", "=", ix.loja_id).executeTakeFirst());
      const pedidoId = await criarPedido(t, ix.loja_id, p, cfg?.aceite ?? "manual");
      if (cfg?.aceite === "automatico") await aceitar(t, pedidoId, "automatico", null).catch(async (e) => {
        await a.emTenant(t, (tx) => tx.updateTable("ifood_pedido").set({ erro: String(e instanceof Error ? e.message : e).slice(0, 300) }).where("pedido_id", "=", pedidoId).execute());
      });
      return;
    }
    if (!atual) return; // evento de pedido que não temos (anterior ao vínculo): só confirma o recebimento
    const novo: Record<string, string> = { CONFIRMED: "CONFIRMED", CFM: "CONFIRMED", READY_TO_PICKUP: "READY_TO_PICKUP", RTP: "READY_TO_PICKUP", DISPATCHED: "DISPATCHED", DSP: "DISPATCHED", CONCLUDED: "CONCLUDED", CON: "CONCLUDED", CANCELLED: "CANCELLED", CAN: "CANCELLED" };
    const st = novo[codigo];
    await a.emTenant(t, async (tx) => {
      const agora = a.agora();
      if (st) await tx.updateTable("ifood_pedido").set({ status: st, ...(st === "CONFIRMED" && !atual.aceito_em ? { aceito_em: agora, aceito_por: "ifood" } : {}) }).where("id", "=", atual.id).execute();
      if (codigo === "CANCELLATION_REQUEST_FAILED") await tx.updateTable("ifood_pedido").set({ erro: "O iFood não aceitou o cancelamento. Fale com o suporte do iFood.", enviado: atual.enviado === "cancelamento_pedido" ? "confirmado" : atual.enviado }).where("id", "=", atual.id).execute();
      const p = await tx.selectFrom("pedido").select(["status"]).where("id", "=", atual.pedido_id).executeTakeFirstOrThrow();
      const dono = await donoDe(tx, t);
      if (st === "CONFIRMED") await tx.updateTable("entrega").set({ status: "aguardando", atualizado_em: agora }).where("pedido_id", "=", atual.pedido_id).where("status", "=", "ifood_aceite").execute();
      if (st === "CANCELLED" && !["cancelado", "entregue", "faturado"].includes(p.status)) {
        await tx.updateTable("pedido").set({ status: "cancelado", observacao: `Cancelado no iFood${atual.cancelar_motivo ? `: ${atual.cancelar_motivo}` : ""}`, atualizado_em: agora }).where("id", "=", atual.pedido_id).execute();
        await d.historico(tx, t, atual.pedido_id, p.status, "cancelado", dono);
        await tx.updateTable("entrega").set({ status: "cancelada", atualizado_em: agora }).where("pedido_id", "=", atual.pedido_id).execute();
      }
      // entregador do iFood: saiu e entregou lá → o quadro acompanha
      if (st === "DISPATCHED" && atual.entregador === "IFOOD" && ["aberto", "em_separacao", "pronto"].includes(p.status)) {
        await tx.updateTable("pedido").set({ status: "em_rota", atualizado_em: agora }).where("id", "=", atual.pedido_id).execute();
        await d.historico(tx, t, atual.pedido_id, p.status, "em_rota", dono);
        await tx.updateTable("entrega").set({ status: "em_rota", saiu_em: agora, atualizado_em: agora }).where("pedido_id", "=", atual.pedido_id).where("status", "=", "aguardando").execute();
        await tx.updateTable("ifood_pedido").set({ enviado: "em_rota" }).where("id", "=", atual.id).execute();
      }
    });
  }

  /** Manda ao iFood o que mudou aqui (preparo, pronto, saiu) e aceita no limite. */
  async function sincronizar() {
    const cl = exigirCliente();
    const agora = a.agora();
    const lojas = await a.semTenant((tx) => tx.selectFrom("ifood_merchant_indice").select(["tenant_id"]).where("ativo", "=", 1).execute());
    for (const tenantId of [...new Set(lojas.map((x) => x.tenant_id))]) {
      const abertos = await a.emTenant(tenantId, (tx) =>
        tx
          .selectFrom("ifood_pedido as f")
          .innerJoin("pedido as p", "p.id", "f.pedido_id")
          .innerJoin("ifood_loja as l", (j) => j.onRef("l.tenant_id", "=", "f.tenant_id").onRef("l.loja_id", "=", "f.loja_id"))
          .select(["f.id", "f.pedido_id", "f.order_id", "f.status", "f.enviado", "f.entregador", "f.aceito_em", "f.prazo_aceite", "f.tipo", "p.status as local", "l.aceitar_no_limite"])
          .where("f.tenant_id", "=", tenantId)
          .where("f.status", "not in", ["CANCELLED", "CONCLUDED"])
          .execute(),
      );
      for (const f of abertos) {
        try {
          if (!f.aceito_em) {
            if (f.aceitar_no_limite === 1 && agora >= f.prazo_aceite - FOLGA_LIMITE) await aceitar(tenantId, f.pedido_id, "limite", null);
            continue;
          }
          if (f.local === "cancelado" || f.enviado === "cancelamento_pedido") continue;
          const alvo = ACAO_DO_STATUS[f.local];
          if (!alvo) continue;
          const local = f.local === "em_rota" && (f.entregador === "IFOOD" || f.tipo !== "DELIVERY") ? "pronto" : f.local; // o iFood despacha o próprio entregador; retirada não tem saída
          const ja = ORDEM_ENVIO.indexOf(f.enviado ?? "confirmado");
          const quer = ORDEM_ENVIO.indexOf(local);
          if (quer <= ja) continue;
          // manda na ordem, sem pular etapa (preparo → pronto → saiu)
          for (const passo of ORDEM_ENVIO.slice(ja + 1, quer + 1)) {
            const acao = ACAO_DO_STATUS[passo];
            if (acao) await cl.acao(f.order_id, acao);
            await a.emTenant(tenantId, (tx) => tx.updateTable("ifood_pedido").set({ enviado: passo, erro: null }).where("id", "=", f.id).execute());
          }
        } catch (e) {
          await a.emTenant(tenantId, (tx) => tx.updateTable("ifood_pedido").set({ erro: String(e instanceof Error ? e.message : e).slice(0, 300) }).where("id", "=", f.id).execute());
        }
      }
    }
  }

  /** Uma volta do ciclo: polling → guarda → aplica → ACK → sincroniza. Chamado a cada 30 s (main.ts) e nos testes. */
  async function ciclo(): Promise<{ eventos: number; aplicados: number; erros: number }> {
    if (!cliente) return { eventos: 0, aplicados: 0, erros: 0 };
    const ix = await a.semTenant((tx) => tx.selectFrom("ifood_merchant_indice").select(["merchant_id", "tenant_id", "loja_id"]).where("ativo", "=", 1).execute());
    if (!ix.length) return { eventos: 0, aplicados: 0, erros: 0 };
    const porMerchant = new Map(ix.map((x) => [x.merchant_id, x]));
    const eventos = await cliente.polling(ix.map((x) => x.merchant_id));
    const agora = a.agora();
    const ack: string[] = [];
    let aplicados = 0;
    let erros = 0;
    for (const ev of eventos) {
      const dono = porMerchant.get(ev.merchantId);
      const ja = await a.semTenant((tx) => tx.selectFrom("ifood_evento").select(["id", "processado_em"]).where("evento_id", "=", ev.id).executeTakeFirst());
      if (ja?.processado_em) {
        ack.push(ev.id);
        continue;
      }
      if (!ja) await a.semTenant((tx) => tx.insertInto("ifood_evento").values({ id: uuidv7(), evento_id: ev.id, tenant_id: dono?.tenant_id ?? null, merchant_id: ev.merchantId, order_id: ev.orderId, codigo: ev.fullCode || ev.code, momento: agora, processado_em: null, erro: null }).execute());
      if (!dono) {
        ack.push(ev.id);
        continue;
      }
      try {
        await aplicar(ev, dono);
        await a.semTenant((tx) => tx.updateTable("ifood_evento").set({ processado_em: a.agora(), erro: null }).where("evento_id", "=", ev.id).execute());
        ack.push(ev.id);
        aplicados++;
      } catch (e) {
        erros++;
        const msg = String(e instanceof Error ? e.message : e).slice(0, 300);
        await a.semTenant((tx) => tx.updateTable("ifood_evento").set({ erro: msg }).where("evento_id", "=", ev.id).execute());
        // 404 do pedido recém-criado: tenta de novo no próximo polling (até 10 min, como manda o guia); depois desiste com ACK
        const criado = Date.parse(ev.createdAt);
        if (Number.isFinite(criado) && agora - criado > 10 * 60_000) ack.push(ev.id);
      }
    }
    if (ack.length) await cliente.ack(ack);
    for (const x of ix)
      await a.emTenant(x.tenant_id, (tx) => tx.updateTable("ifood_loja").set({ ultimo_polling: agora, ...(eventos.some((e) => e.merchantId === x.merchant_id) ? { ultimo_evento: agora } : {}) }).where("tenant_id", "=", x.tenant_id).where("loja_id", "=", x.loja_id).execute());
    await sincronizar();
    return { eventos: eventos.length, aplicados, erros };
  }

  return { ciclo, sincronizar, aceitar };
}
