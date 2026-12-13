/**
 * Food (spec 67 §21.3, §21.4 e §21.6): mesas com QR, comandas, lançamento pelo garçom ou pelo próprio cliente (QR da mesa),
 * produção por setor (cozinha, bar) e fechamento da conta, que vira venda pelas mesmas regras do caixa.
 */
import { FORMAS, exigirTela, podeAcessar, uuidv7, type Forma, type ItemEntrada } from "@caixai/core";
import type { Tx } from "@caixai/db";
import { travarSequencia } from "../servicos/trava.js";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { Contexto, Sessao } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { sessaoAberta } from "../servicos/caixa.js";
import { auditar } from "../servicos/empresa.js";
import { gravarVenda } from "../servicos/vendas.js";
import { aplicarAdicionais } from "../servicos/adicionais.js";
import { pedidoProntoFood, senhaDoPedidoFood } from "../servicos/senhasFood.js";

const centavos = z.number().int().min(0).max(100_000_000);
const ItensPedido = z
  .array(z.object({ produto_id: z.uuid(), quantidade: z.number().int().min(1).max(999_000).default(1000), obs: z.string().trim().max(140).optional(), adicionais: z.array(z.uuid()).max(15).optional() }))
  .min(1)
  .max(50);
/** Taxa de serviço padrão (10%), em pontos-base. */
export const TAXA_SERVICO_BP = 1000;
const CODIGO_TAXA = "TAXA-SERVICO";

/** Token do QR: 18 bytes aleatórios em base64url (não dá para adivinhar a mesa de outro restaurante). */
export function novoTokenQr(): string {
  return randomBytes(18).toString("base64url");
}

/** Spec 94 §3: o totem de qualquer ramo entra com a tela "totem"; o garçom/caixa do food com "mesas_comandas". */
function telaDoTotem(s: Sessao, loja?: string): "totem" | "mesas_comandas" {
  const l = loja ?? (s.acesso.lojas.length === 1 ? s.acesso.lojas[0] : undefined);
  return l && podeAcessar(s.acesso, "totem", l) ? "totem" : "mesas_comandas";
}

function lojaDe(s: Sessao, pedida: string | undefined, tela: "mesas_comandas" | "cozinha" | "totem" = "mesas_comandas"): string {
  const l = pedida ?? (s.acesso.lojas.length === 1 ? s.acesso.lojas[0] : undefined);
  if (!l) throw new ErroApi(422, "escolher_loja", "Escolha a loja.");
  exigirTela(s.acesso, tela, l);
  return l;
}

type Ctl = { criado_em: number; atualizado_em: number; versao: string; apagado_em: null; origem: string; sinc: string | null };

/** Cardápio da loja: produtos ativos com preço, agrupados por categoria (na ordem da categoria). */
export async function cardapio(tx: Tx, tenantId: string) {
  const cats = await tx.selectFrom("categoria").select(["id", "nome", "ordem"]).where("tenant_id", "=", tenantId).where("apagado_em", "is", null).orderBy("ordem").orderBy("nome").execute();
  const prods = await tx
    .selectFrom("produto")
    .select(["id", "codigo", "descricao", "preco", "unidade", "por_peso", "categoria_id", "setor", "oferta_totem"])
    .where("tenant_id", "=", tenantId)
    .where("apagado_em", "is", null)
    .where("ativo", "=", 1)
    .where("no_cardapio", "<>", 0)
    .where("codigo", "not in", [CODIGO_TAXA, "TAXA-ENTREGA"])
    .orderBy("descricao")
    .execute();
  const fotos = new Map(
    prods.length ? (await tx.selectFrom("produto_foto").select(["id", "produto_id"]).where("tenant_id", "=", tenantId).where("apagado_em", "is", null).execute()).map((f) => [f.produto_id, `/v1/publico/fotos/${tenantId}/${f.id}.jpg`]) : [],
  );
  const adics = prods.length ? await tx.selectFrom("adicional").select(["id", "produto_id", "nome", "preco", "grupo", "grupo_min", "grupo_max"]).where("tenant_id", "=", tenantId).where("ativo", "=", 1).where("apagado_em", "is", null).orderBy("ordem").orderBy("nome").execute() : [];
  const grupos = cats.map((c) => ({ id: c.id, nome: c.nome, produtos: prods.filter((p) => p.categoria_id === c.id) })).filter((g) => g.produtos.length);
  const sem = prods.filter((p) => !p.categoria_id || !cats.some((c) => c.id === p.categoria_id));
  if (sem.length) grupos.push({ id: "outros", nome: "Outros", produtos: sem });
  return grupos.map((g) => ({ ...g, produtos: g.produtos.map((p) => ({ id: p.id, codigo: p.codigo, descricao: p.descricao, preco: p.preco, unidade: p.unidade, por_peso: p.por_peso === 1, oferta: p.oferta_totem === 1, foto: fotos.get(p.id) ?? null, adicionais: adics.filter((x) => x.produto_id === p.id).map((x) => ({ id: x.id, nome: x.nome, preco: x.preco, grupo: x.grupo, grupo_min: x.grupo_min, grupo_max: x.grupo_max })) })) }));
}

/** Comanda aberta (ou pedindo conta) da mesa, com os itens e o total. */
async function comandaDaMesa(tx: Tx, tenantId: string, mesaId: string) {
  const cm = await tx.selectFrom("comanda").selectAll().where("tenant_id", "=", tenantId).where("mesa_id", "=", mesaId).where("status", "in", ["aberta", "conta"]).where("apagado_em", "is", null).executeTakeFirst();
  if (!cm) return null;
  return detalheComanda(tx, tenantId, cm.id);
}

async function detalheComanda(tx: Tx, tenantId: string, id: string) {
  const cm = await tx.selectFrom("comanda").selectAll().where("tenant_id", "=", tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
  if (!cm) return null;
  const itens = await tx
    .selectFrom("comanda_item")
    .select(["id", "produto_id", "descricao", "unidade", "quantidade", "preco_unitario", "total", "obs", "setor", "status", "canal", "momento", "pronto_em"])
    .where("tenant_id", "=", tenantId)
    .where("comanda_id", "=", id)
    .orderBy("momento")
    .orderBy("id")
    .execute();
  const validos = itens.filter((i) => i.status !== "cancelado");
  const subtotal = validos.reduce((t, i) => t + i.total, 0);
  const mesa = cm.mesa_id ? await tx.selectFrom("mesa").select(["numero", "nome"]).where("id", "=", cm.mesa_id).executeTakeFirst() : null;
  // comanda de cartão (padaria, self-service) não tem taxa de serviço
  const taxa = cm.canal === "cartao" ? 0 : Math.round((subtotal * TAXA_SERVICO_BP) / 10000);
  return {
    id: cm.id, numero: cm.numero, status: cm.status, canal: cm.canal, cartao: cm.cartao ?? null, mesa_id: cm.mesa_id, mesa: mesa ? { numero: mesa.numero, nome: mesa.nome } : null,
    pessoas: cm.pessoas, cliente_nome: cm.cliente_nome, aberta_em: cm.aberta_em, fechada_em: cm.fechada_em, venda_id: cm.venda_id,
    itens, subtotal, taxa_servico: taxa, total_com_taxa: subtotal + taxa,
  };
}

/** Abre (se preciso) a comanda da mesa e lança os itens com o preço do cadastro. */
async function lancar(
  tx: Tx,
  a: Contexto["a"],
  o: { tenantId: string; loja: string; mesaId: string | null; comandaId?: string; origem: "garcom" | "qr" | "totem"; usuarioId: string | null; itens: z.infer<typeof ItensPedido>; clienteNome?: string | null; cartao?: string },
) {
  let comandaId = o.comandaId ?? null;
  // cartão físico: a comanda aberta daquele cartão (ou abre uma nova com esse número)
  if (!comandaId && o.cartao) comandaId = (await tx.selectFrom("comanda").select("id").where("tenant_id", "=", o.tenantId).where("loja_id", "=", o.loja).where("cartao", "=", o.cartao).where("status", "in", ["aberta", "conta"]).where("apagado_em", "is", null).executeTakeFirst())?.id ?? null;
  if (!comandaId && o.mesaId) comandaId = (await tx.selectFrom("comanda").select("id").where("tenant_id", "=", o.tenantId).where("mesa_id", "=", o.mesaId).where("status", "in", ["aberta", "conta"]).where("apagado_em", "is", null).executeTakeFirst())?.id ?? null;
  const ctl: Ctl = a.controle();
  if (!comandaId) {
    await travarSequencia(tx, "comanda", o.tenantId, o.loja);
    const ultimo = await tx.selectFrom("comanda").select((eb) => eb.fn.max("numero").as("n")).where("tenant_id", "=", o.tenantId).where("loja_id", "=", o.loja).executeTakeFirst();
    comandaId = uuidv7();
    await tx
      .insertInto("comanda")
      .values({ id: comandaId, tenant_id: o.tenantId, loja_id: o.loja, mesa_id: o.mesaId, numero: Number(ultimo?.n ?? 0) + 1, status: "aberta", canal: o.cartao ? "cartao" : o.origem, cartao: o.cartao ?? null, pessoas: null, garcom_id: o.origem === "garcom" ? o.usuarioId : null, cliente_nome: o.clienteNome ?? null, aberta_em: a.agora(), fechada_em: null, venda_id: null, ...ctl })
      .execute();
  } else {
    const cm = await tx.selectFrom("comanda").select(["status", "loja_id"]).where("tenant_id", "=", o.tenantId).where("id", "=", comandaId).executeTakeFirst();
    if (!cm || cm.loja_id !== o.loja) throw naoEncontrado("Comanda");
    if (cm.status !== "aberta" && cm.status !== "conta") throw new ErroApi(409, "comanda_fechada", "Esta comanda já foi fechada.");
    // pedir mais depois de pedir a conta reabre a comanda
    if (cm.status === "conta") await tx.updateTable("comanda").set({ status: "aberta", atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", comandaId).execute();
  }
  const ids = [...new Set(o.itens.map((i) => i.produto_id))];
  const prods = await tx.selectFrom("produto").select(["id", "descricao", "unidade", "preco", "setor", "ativo", "por_peso"]).where("tenant_id", "=", o.tenantId).where("id", "in", ids).where("apagado_em", "is", null).execute();
  const lancados: string[] = [];
  const adics = await tx.selectFrom("adicional").select(["id", "produto_id", "nome", "preco", "grupo", "grupo_min", "grupo_max"]).where("tenant_id", "=", o.tenantId).where("produto_id", "in", ids).where("ativo", "=", 1).where("apagado_em", "is", null).execute();
  for (const it of o.itens) {
    const p0 = prods.find((x) => x.id === it.produto_id);
    if (!p0 || p0.ativo !== 1) throw new ErroApi(422, "produto_indisponivel", "Um dos itens não está mais disponível. Atualize o cardápio.");
    // adicionais somam no preço e aparecem no nome do item (cozinha, conta e nota); grupo do combo é obrigatório
    const p = { ...p0, ...aplicarAdicionais(p0, it.adicionais ?? [], adics) };
    if (p.por_peso !== 1 && it.quantidade % 1000 !== 0) throw new ErroApi(422, "quantidade_invalida", `${p.descricao}: quantidade inteira.`);
    const id = uuidv7();
    await tx
      .insertInto("comanda_item")
      .values({
        id, tenant_id: o.tenantId, comanda_id: comandaId, produto_id: p.id, descricao: p.descricao, unidade: p.unidade, quantidade: it.quantidade, preco_unitario: p.preco,
        total: Math.round((it.quantidade * p.preco) / 1000), obs: it.obs?.trim() || null, setor: p.setor, status: p.setor ? "pendente" : "entregue", canal: o.origem,
        usuario_id: o.usuarioId, momento: a.agora(), pronto_em: null, motivo_cancelamento: null, ...a.controle(),
      })
      .execute();
    lancados.push(id);
  }
  return { comandaId, lancados };
}

export function registrarFood({ a, rota, corpo, idDaRota, terminalLocal }: Contexto) {
  // ================= adicionais do produto (bacon, queijo...) =================
  rota("GET", "/v1/produtos/:id/adicionais", { tela: "produtos" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const r = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("adicional").select(["id", "nome", "preco", "grupo", "grupo_min", "grupo_max"]).where("tenant_id", "=", s.tenantId).where("produto_id", "=", id).where("ativo", "=", 1).where("apagado_em", "is", null).orderBy("ordem").execute());
    return c.json(r);
  });

  /** A tela manda a lista inteira; o que saiu da lista é desligado (pedidos antigos continuam com o nome gravado). */
  rota("PUT", "/v1/produtos/:id/adicionais", { tela: "produtos" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(
      c,
      z.object({
        adicionais: z.array(z.object({ id: z.uuid().optional(), nome: z.string().trim().min(1).max(40), preco: z.number().int().min(0).max(1_000_000), grupo: z.string().trim().max(30).nullable().optional() })).max(40),
        // limites por grupo (ex.: Bebida: mínimo 1, máximo 1; Molhos: mínimo 0, máximo 3); sem limite = escolha exatamente 1
        grupos: z.array(z.object({ nome: z.string().trim().min(1).max(30), minimo: z.number().int().min(0).max(20), maximo: z.number().int().min(0).max(20) })).max(10).default([]),
      }),
    );
    for (const g of e.grupos) if (g.maximo > 0 && g.minimo > g.maximo) throw new ErroApi(422, "limite_invalido", `Em ${g.nome}, o mínimo não pode passar do máximo.`);
    const limite = (grupo: string | null | undefined) => {
      const g = grupo ? e.grupos.find((x) => x.nome.toLowerCase() === grupo.toLowerCase()) : undefined;
      return { grupo_min: g ? g.minimo : null, grupo_max: g ? g.maximo : null };
    };
    await a.emTenant(s.tenantId, async (tx) => {
      const p = await tx.selectFrom("produto").select("id").where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
      if (!p) throw naoEncontrado("Produto");
      const atuais = await tx.selectFrom("adicional").select("id").where("tenant_id", "=", s.tenantId).where("produto_id", "=", id).execute();
      const ficam = new Set<string>();
      for (const [ordem, ad] of e.adicionais.entries()) {
        if (ad.id && atuais.some((x) => x.id === ad.id)) {
          ficam.add(ad.id);
          await tx.updateTable("adicional").set({ nome: ad.nome, preco: ad.preco, ordem, ativo: 1, grupo: ad.grupo || null, ...limite(ad.grupo), atualizado_em: a.agora() }).where("id", "=", ad.id).execute();
        } else await tx.insertInto("adicional").values({ id: uuidv7(), tenant_id: s.tenantId, produto_id: id, nome: ad.nome, preco: ad.preco, ordem, ativo: 1, grupo: ad.grupo || null, ...limite(ad.grupo), ...a.controle() }).execute();
      }
      const sai = atuais.filter((x) => !ficam.has(x.id)).map((x) => x.id);
      if (sai.length) await tx.updateTable("adicional").set({ ativo: 0, atualizado_em: a.agora() }).where("id", "in", sai).execute();
    });
    return c.json({ adicionais: e.adicionais.length });
  });

  // ================= mesas (cadastro e QR) =================
  rota("GET", "/v1/mesas", { tela: "mesas_comandas" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDe(s, c.req.query("loja"));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const mesas = await tx.selectFrom("mesa").select(["id", "numero", "nome", "area", "token_qr", "ativa"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("apagado_em", "is", null).orderBy("numero").execute();
      const abertas = await tx.selectFrom("comanda").select(["id", "mesa_id", "status", "aberta_em"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("status", "in", ["aberta", "conta"]).where("apagado_em", "is", null).execute();
      const totais = abertas.length
        ? await tx.selectFrom("comanda_item").select(["comanda_id", "total", "status"]).where("tenant_id", "=", s.tenantId).where("comanda_id", "in", abertas.map((x) => x.id)).execute()
        : [];
      const chamados = await tx.selectFrom("mesa_chamado").select(["id", "mesa_id", "tipo", "momento"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("atendido_em", "is", null).execute();
      return mesas.map((m) => {
        const cm = abertas.find((x) => x.mesa_id === m.id);
        const its = cm ? totais.filter((t) => t.comanda_id === cm.id && t.status !== "cancelado") : [];
        return {
          id: m.id, numero: m.numero, nome: m.nome, area: m.area, ativa: m.ativa === 1, token_qr: m.token_qr,
          situacao: !cm ? "livre" : cm.status === "conta" ? "conta" : "ocupada",
          comanda_id: cm?.id ?? null, aberta_em: cm?.aberta_em ?? null, total: its.reduce((t, i) => t + i.total, 0),
          prontos: its.filter((i) => i.status === "pronto").length,
          chamados: chamados.filter((x) => x.mesa_id === m.id).map((x) => ({ id: x.id, tipo: x.tipo, momento: x.momento })),
        };
      });
    });
    return c.json(r);
  });

  /** Cria mesas em lote (ex.: 1 a 20), cada uma com o seu QR. */
  rota("POST", "/v1/mesas", { tela: "mesas_comandas" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ loja: z.uuid().optional(), de: z.number().int().min(1).max(9999), ate: z.number().int().min(1).max(9999), area: z.string().trim().max(40).optional() }).refine((x) => x.ate >= x.de && x.ate - x.de < 200, { message: "Crie até 200 mesas por vez.", path: ["ate"] }));
    const loja = lojaDe(s, e.loja);
    const criadas = await a.emTenant(s.tenantId, async (tx) => {
      const ja = new Set((await tx.selectFrom("mesa").select("numero").where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("apagado_em", "is", null).execute()).map((m) => m.numero));
      const novas: { id: string; numero: number; token: string }[] = [];
      for (let n = e.de; n <= e.ate; n++) {
        if (ja.has(n)) continue;
        const id = uuidv7();
        const token = novoTokenQr();
        await tx.insertInto("mesa").values({ id, tenant_id: s.tenantId, loja_id: loja, numero: n, nome: null, area: e.area ?? null, token_qr: token, ativa: 1, ...a.controle() }).execute();
        novas.push({ id, numero: n, token });
      }
      return novas;
    });
    await a.semTenant(async (tx) => {
      for (const m of criadas) await tx.insertInto("mesa_qr_indice").values({ id: uuidv7(), token: m.token, tenant_id: s.tenantId, loja_id: loja, mesa_id: m.id, criado_em: a.agora() }).execute();
    });
    return c.json({ criadas: criadas.length }, 201);
  });

  rota("PATCH", "/v1/mesas/:id", { tela: "mesas_comandas" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ nome: z.string().trim().max(40).nullable().optional(), area: z.string().trim().max(40).nullable().optional(), ativa: z.boolean().optional(), novo_qr: z.boolean().optional() }));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const m = await tx.selectFrom("mesa").select(["loja_id", "token_qr"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
      if (!m) throw naoEncontrado("Mesa");
      exigirTela(s.acesso, "mesas_comandas", m.loja_id);
      const token = e.novo_qr ? novoTokenQr() : null;
      const ctl = a.controle();
      await tx
        .updateTable("mesa")
        .set({ ...(e.nome !== undefined ? { nome: e.nome } : {}), ...(e.area !== undefined ? { area: e.area } : {}), ...(e.ativa !== undefined ? { ativa: e.ativa ? 1 : 0 } : {}), ...(token ? { token_qr: token } : {}), atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc })
        .where("id", "=", id)
        .execute();
      return { antigo: m.token_qr, token, loja: m.loja_id };
    });
    // QR novo: o antigo para de funcionar na hora (ex.: alguém fotografou e está pedindo de casa)
    if (r.token) await a.semTenant(async (tx) => {
      await tx.deleteFrom("mesa_qr_indice").where("token", "=", r.antigo).execute();
      await tx.insertInto("mesa_qr_indice").values({ id: uuidv7(), token: r.token!, tenant_id: s.tenantId, loja_id: r.loja, mesa_id: id, criado_em: a.agora() }).execute();
    });
    return c.json({ ok: true, ...(r.token ? { token_qr: r.token } : {}) });
  });

  rota("GET", "/v1/cardapio", { telas: ["mesas_comandas", "totem"] }, async (c) => {
    const s = c.get("sessao");
    lojaDe(s, c.req.query("loja"), telaDoTotem(s, c.req.query("loja")));
    return c.json(await a.emTenant(s.tenantId, (tx) => cardapio(tx, s.tenantId)));
  });

  // ================= comandas (garçom) =================
  rota("GET", "/v1/comandas/:id", { tela: "mesas_comandas" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const d = await a.emTenant(s.tenantId, (tx) => detalheComanda(tx, s.tenantId, id));
    if (!d) throw naoEncontrado("Comanda");
    return c.json(d);
  });

  /** O garçom lança itens na mesa (abre a comanda se a mesa estiver livre). */
  rota("POST", "/v1/mesas/:id/itens", { tela: "mesas_comandas" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ itens: ItensPedido, pessoas: z.number().int().min(1).max(99).optional() }));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const m = await tx.selectFrom("mesa").select(["loja_id", "ativa"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
      if (!m || m.ativa !== 1) throw naoEncontrado("Mesa");
      exigirTela(s.acesso, "mesas_comandas", m.loja_id);
      const l = await lancar(tx, a, { tenantId: s.tenantId, loja: m.loja_id, mesaId: id, origem: "garcom", usuarioId: s.usuarioId, itens: e.itens });
      if (e.pessoas) await tx.updateTable("comanda").set({ pessoas: e.pessoas, atualizado_em: a.agora() }).where("id", "=", l.comandaId).execute();
      return detalheComanda(tx, s.tenantId, l.comandaId);
    });
    return c.json(r, 201);
  });

  /** Comandas abertas sem mesa (balcão e totem): o caixa e o garçom acompanham e fecham por aqui. */
  rota("GET", "/v1/comandas", { tela: "mesas_comandas" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDe(s, c.req.query("loja"));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const cms = await tx.selectFrom("comanda").select("id").where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("mesa_id", "is", null).where("status", "in", ["aberta", "conta"]).where("apagado_em", "is", null).orderBy("aberta_em").execute();
      const out = [];
      for (const cm of cms) out.push(await detalheComanda(tx, s.tenantId, cm.id));
      return out;
    });
    return c.json(r);
  });

  /**
   * Comanda de cartão (padaria, self-service; spec 73 §9.5): bipa ou digita o número do cartão e lança. Se o cartão não
   * tem comanda aberta, abre uma. O caixa fecha pelo mesmo número.
   */
  rota("POST", "/v1/comandas/cartao/:cartao/itens", { tela: "mesas_comandas" }, async (c) => {
    const s = c.get("sessao");
    const cartao = (c.req.param("cartao") ?? "").replace(/\D/g, "").replace(/^0+(?=\d)/, "");
    if (!cartao || cartao.length > 10) throw new ErroApi(422, "cartao_invalido", "Digite o número do cartão.");
    const loja = lojaDe(s, c.req.query("loja"));
    const e = await corpo(c, z.object({ itens: ItensPedido }));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const l = await lancar(tx, a, { tenantId: s.tenantId, loja, mesaId: null, origem: "garcom", usuarioId: s.usuarioId, itens: e.itens, cartao });
      // balcão (spec 85 §9.1): com o modelo food ligado, o pedido do cartão vira senha com o número do cartão
      await senhaDoPedidoFood(tx, a, { tenantId: s.tenantId, loja, comandaId: l.comandaId, numero: Number(cartao), nome: null });
      return detalheComanda(tx, s.tenantId, l.comandaId);
    });
    return c.json(r, 201);
  });

  /** A comanda aberta de um cartão (o caixa puxa pelo número para fechar). */
  rota("GET", "/v1/comandas/cartao/:cartao", { tela: "mesas_comandas" }, async (c) => {
    const s = c.get("sessao");
    const cartao = (c.req.param("cartao") ?? "").replace(/\D/g, "").replace(/^0+(?=\d)/, "");
    const loja = lojaDe(s, c.req.query("loja"));
    const d = await a.emTenant(s.tenantId, async (tx) => {
      const cm = await tx.selectFrom("comanda").select("id").where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("cartao", "=", cartao).where("status", "in", ["aberta", "conta"]).where("apagado_em", "is", null).executeTakeFirst();
      return cm ? detalheComanda(tx, s.tenantId, cm.id) : null;
    });
    if (!d) throw new ErroApi(404, "cartao_sem_comanda", `O cartão ${cartao} não tem comanda aberta.`);
    return c.json(d);
  });

  /** Lança na comanda pelo id (balcão/totem sem mesa). */
  rota("POST", "/v1/comandas/:id/itens", { tela: "mesas_comandas" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ itens: ItensPedido }));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const cm = await tx.selectFrom("comanda").select(["loja_id", "mesa_id"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
      if (!cm) throw naoEncontrado("Comanda");
      exigirTela(s.acesso, "mesas_comandas", cm.loja_id);
      await lancar(tx, a, { tenantId: s.tenantId, loja: cm.loja_id, mesaId: cm.mesa_id, comandaId: id, origem: "garcom", usuarioId: s.usuarioId, itens: e.itens });
      return detalheComanda(tx, s.tenantId, id);
    });
    return c.json(r, 201);
  });

  /**
   * Totem de autoatendimento (spec 67 §21.4): o cliente monta o pedido na tela de toque; vira uma comanda sem mesa e o número dela
   * é a senha que aparece na tela e é chamada no balcão. Paga no caixa (Pix e maquininha integrada entram com o Mercado Pago).
   */
  rota("POST", "/v1/totem/pedido", { telas: ["totem", "mesas_comandas"] }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(
      c,
      z.object({
        loja: z.uuid().optional(),
        itens: ItensPedido,
        nome: z.string().trim().min(1, "Digite o seu nome.").max(40),
        viagem: z.boolean().default(false),
        // pago no próprio totem (Pix ou maquininha): a cobrança é conferida aqui, não na tela
        pagamento: z.object({ cobranca_id: z.uuid(), forma: z.enum(["pix", "cartao_debito", "cartao_credito"]) }).optional(),
        // spec 94 §3: pago no pinpad do totem (TEF). A transação tem de estar aprovada; o totem confirma depois de gravar.
        tef: z.object({ id: z.uuid(), forma: z.enum(["cartao_debito", "cartao_credito", "vale_alimentacao"]) }).optional(),
      }),
    );
    const loja = lojaDe(s, e.loja, telaDoTotem(s, e.loja));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const cob = e.pagamento ? await tx.selectFrom("cobranca").select(["status", "valor", "origem_id", "loja_id"]).where("tenant_id", "=", s.tenantId).where("id", "=", e.pagamento.cobranca_id).executeTakeFirst() : null;
      if (e.pagamento && (!cob || cob.status !== "pago" || cob.loja_id !== loja)) throw new ErroApi(409, "nao_pago", "O pagamento ainda não foi confirmado.");
      if (cob?.origem_id) throw new ErroApi(409, "pagamento_usado", "Este pagamento já foi usado em outro pedido.");
      const tef = e.tef ? await tx.selectFrom("tef_transacao").select(["status", "valor", "loja_id", "venda_id", "operacao"]).where("tenant_id", "=", s.tenantId).where("id", "=", e.tef.id).executeTakeFirst() : null;
      if (e.tef && (!tef || tef.operacao !== "venda" || tef.status !== "aprovada" || tef.loja_id !== loja)) throw new ErroApi(409, "nao_pago", "O pagamento no cartão não foi aprovado.");
      if (tef?.venda_id) throw new ErroApi(409, "pagamento_usado", "Este pagamento já foi usado em outro pedido.");
      const l = await lancar(tx, a, { tenantId: s.tenantId, loja, mesaId: null, origem: "totem", usuarioId: s.usuarioId, itens: e.itens, clienteNome: e.viagem ? `${e.nome} (viagem)` : e.nome });
      const d = await detalheComanda(tx, s.tenantId, l.comandaId);
      // senha e chamada (spec 85) ligada no modelo food: o pedido vira senha com o mesmo número
      if (d) await senhaDoPedidoFood(tx, a, { tenantId: s.tenantId, loja, comandaId: l.comandaId, numero: d.numero, nome: e.nome });
      if (e.pagamento && cob && d) {
        if (cob.valor < d.subtotal) throw new ErroApi(409, "valor_diferente", "O valor pago é menor que o pedido.");
        await fecharComanda(tx, s, l.comandaId, { pagamentos: [{ forma: e.pagamento.forma, valor: d.subtotal }], taxa_servico: false }, telaDoTotem(s, loja));
        await tx.updateTable("cobranca").set({ origem_tipo: "comanda", origem_id: l.comandaId, atualizado_em: a.agora() }).where("id", "=", e.pagamento.cobranca_id).execute();
      }
      if (e.tef && tef && d) {
        if ((tef.valor ?? 0) < d.subtotal) throw new ErroApi(409, "valor_diferente", "O valor pago é menor que o pedido.");
        const f = await fecharComanda(tx, s, l.comandaId, { pagamentos: [{ forma: e.tef.forma, valor: d.subtotal }], taxa_servico: false }, telaDoTotem(s, loja));
        await tx.updateTable("tef_transacao").set({ venda_id: f.venda.id, atualizado_em: a.agora() }).where("id", "=", e.tef.id).execute();
      }
      return d;
    });
    return c.json({ senha: r!.numero, comanda_id: r!.id, total: r!.subtotal, nome: e.nome, pago: !!e.pagamento || !!e.tef }, 201);
  });

  rota("POST", "/v1/comandas/:id/itens/:item/cancelar", { tela: "mesas_comandas" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const item = idDaRota(c, "item");
    const e = await corpo(c, z.object({ motivo: z.string().trim().min(3, "Diga o motivo.").max(140) }));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const cm = await tx.selectFrom("comanda").select(["loja_id", "status"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).executeTakeFirst();
      if (!cm) throw naoEncontrado("Comanda");
      exigirTela(s.acesso, "mesas_comandas", cm.loja_id);
      if (cm.status !== "aberta" && cm.status !== "conta") throw new ErroApi(409, "comanda_fechada", "Esta comanda já foi fechada.");
      const it = await tx.selectFrom("comanda_item").select(["status", "descricao"]).where("tenant_id", "=", s.tenantId).where("id", "=", item).where("comanda_id", "=", id).executeTakeFirst();
      if (!it) throw naoEncontrado("Item");
      if (it.status === "cancelado") return detalheComanda(tx, s.tenantId, id);
      const ctl = a.controle();
      await tx.updateTable("comanda_item").set({ status: "cancelado", motivo_cancelamento: e.motivo, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", item).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "mesas_comandas", acao: "cancelar_item_comanda", entidade: "comanda_item", entidadeId: item, antes: { status: it.status, descricao: it.descricao }, depois: { motivo: e.motivo }, lojaId: cm.loja_id });
      return detalheComanda(tx, s.tenantId, id);
    });
    return c.json(r);
  });

  /** Garçom marca que levou o item pronto à mesa. */
  rota("POST", "/v1/comandas/:id/itens/:item/entregue", { tela: "mesas_comandas" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const item = idDaRota(c, "item");
    await a.emTenant(s.tenantId, async (tx) => {
      const cm = await tx.selectFrom("comanda").select("loja_id").where("tenant_id", "=", s.tenantId).where("id", "=", id).executeTakeFirst();
      if (!cm) throw naoEncontrado("Comanda");
      exigirTela(s.acesso, "mesas_comandas", cm.loja_id);
      await tx.updateTable("comanda_item").set({ status: "entregue", atualizado_em: a.agora() }).where("tenant_id", "=", s.tenantId).where("id", "=", item).where("comanda_id", "=", id).where("status", "in", ["pendente", "preparo", "pronto"]).execute();
    });
    return c.body(null, 204);
  });

  rota("POST", "/v1/comandas/:id/transferir", { tela: "mesas_comandas" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ mesa_id: z.uuid() }));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const cm = await tx.selectFrom("comanda").select(["loja_id", "status", "mesa_id"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).executeTakeFirst();
      if (!cm || (cm.status !== "aberta" && cm.status !== "conta")) throw naoEncontrado("Comanda");
      exigirTela(s.acesso, "mesas_comandas", cm.loja_id);
      const destino = await tx.selectFrom("mesa").select(["loja_id", "ativa"]).where("tenant_id", "=", s.tenantId).where("id", "=", e.mesa_id).executeTakeFirst();
      if (!destino || destino.loja_id !== cm.loja_id || destino.ativa !== 1) throw naoEncontrado("Mesa");
      const ocupada = await tx.selectFrom("comanda").select("id").where("tenant_id", "=", s.tenantId).where("mesa_id", "=", e.mesa_id).where("status", "in", ["aberta", "conta"]).executeTakeFirst();
      // chamados em aberto (garçom, conta) acompanham a comanda
      if (cm.mesa_id) await tx.updateTable("mesa_chamado").set({ mesa_id: e.mesa_id, atualizado_em: a.agora() }).where("tenant_id", "=", s.tenantId).where("mesa_id", "=", cm.mesa_id).where("atendido_em", "is", null).execute();
      if (ocupada) {
        // juntar mesas: os itens passam para a comanda da mesa de destino
        await tx.updateTable("comanda_item").set({ comanda_id: ocupada.id, atualizado_em: a.agora() }).where("tenant_id", "=", s.tenantId).where("comanda_id", "=", id).execute();
        await tx.updateTable("comanda").set({ status: "cancelada", fechada_em: a.agora(), atualizado_em: a.agora() }).where("id", "=", id).execute();
        return detalheComanda(tx, s.tenantId, ocupada.id);
      }
      await tx.updateTable("comanda").set({ mesa_id: e.mesa_id, atualizado_em: a.agora() }).where("id", "=", id).execute();
      return detalheComanda(tx, s.tenantId, id);
    });
    return c.json(r);
  });

  /** Passa só alguns itens para outra mesa (a mesa de destino ganha comanda se estiver livre). */
  rota("POST", "/v1/comandas/:id/itens/transferir", { tela: "mesas_comandas" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ itens: z.array(z.uuid()).min(1).max(100), mesa_id: z.uuid() }));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const cm = await tx.selectFrom("comanda").select(["loja_id", "status", "mesa_id"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).executeTakeFirst();
      if (!cm || (cm.status !== "aberta" && cm.status !== "conta")) throw naoEncontrado("Comanda");
      exigirTela(s.acesso, "mesas_comandas", cm.loja_id);
      if (cm.mesa_id === e.mesa_id) throw new ErroApi(422, "mesma_mesa", "Escolha outra mesa.");
      const destino = await tx.selectFrom("mesa").select(["loja_id", "ativa"]).where("tenant_id", "=", s.tenantId).where("id", "=", e.mesa_id).executeTakeFirst();
      if (!destino || destino.loja_id !== cm.loja_id || destino.ativa !== 1) throw naoEncontrado("Mesa");
      const itens = await tx.selectFrom("comanda_item").select(["id", "status"]).where("tenant_id", "=", s.tenantId).where("comanda_id", "=", id).where("id", "in", e.itens).execute();
      if (itens.length !== new Set(e.itens).size || itens.some((i) => i.status === "cancelado")) throw new ErroApi(422, "itens_invalidos", "Algum item não é desta conta ou foi cancelado.");
      let alvo = (await tx.selectFrom("comanda").select("id").where("tenant_id", "=", s.tenantId).where("mesa_id", "=", e.mesa_id).where("status", "in", ["aberta", "conta"]).executeTakeFirst())?.id;
      if (!alvo) {
        await travarSequencia(tx, "comanda", s.tenantId, cm.loja_id);
        const ultimo = await tx.selectFrom("comanda").select((eb) => eb.fn.max("numero").as("n")).where("tenant_id", "=", s.tenantId).where("loja_id", "=", cm.loja_id).executeTakeFirst();
        alvo = uuidv7();
        await tx
          .insertInto("comanda")
          .values({ id: alvo, tenant_id: s.tenantId, loja_id: cm.loja_id, mesa_id: e.mesa_id, numero: Number(ultimo?.n ?? 0) + 1, status: "aberta", canal: "garcom", pessoas: null, garcom_id: s.usuarioId, cliente_nome: null, aberta_em: a.agora(), fechada_em: null, venda_id: null, ...a.controle() })
          .execute();
      }
      await tx.updateTable("comanda_item").set({ comanda_id: alvo, atualizado_em: a.agora() }).where("tenant_id", "=", s.tenantId).where("id", "in", e.itens).execute();
      // a conta de origem que ficou sem nada é encerrada (a mesa volta a ficar livre)
      const sobra = await tx.selectFrom("comanda_item").select("id").where("tenant_id", "=", s.tenantId).where("comanda_id", "=", id).where("status", "!=", "cancelado").executeTakeFirst();
      if (!sobra) await tx.updateTable("comanda").set({ status: "cancelada", fechada_em: a.agora(), atualizado_em: a.agora() }).where("id", "=", id).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: cm.loja_id, tela: "mesas_comandas", acao: "transferir_itens", entidade: "comanda", entidadeId: id, depois: { itens: e.itens.length, para: alvo } });
      return { origem: sobra ? await detalheComanda(tx, s.tenantId, id) : null, destino: await detalheComanda(tx, s.tenantId, alvo) };
    });
    return c.json(r);
  });

  /** Fechar a conta: vira venda (mesmas regras do caixa) com taxa de serviço opcional. */
  /** Fecha a comanda: vira venda (com a taxa de serviço quando pedida). Usado pelo garçom, pelo caixa e pelo totem já pago. */
  async function fecharComanda(tx: Tx, s: Sessao, id: string, e: { pagamentos: { forma: Forma; valor: number; detalhe?: string | undefined }[]; taxa_servico: boolean; cpf_nota?: string | undefined; cliente_id?: string | undefined }, tela: "mesas_comandas" | "totem" = "mesas_comandas") {
    const d = await detalheComanda(tx, s.tenantId, id);
    if (!d) throw naoEncontrado("Comanda");
    const cm = await tx.selectFrom("comanda").select("loja_id").where("id", "=", id).executeTakeFirstOrThrow();
    exigirTela(s.acesso, tela, cm.loja_id);
    if (d.status !== "aberta" && d.status !== "conta") throw new ErroApi(409, "comanda_fechada", "Esta comanda já foi fechada.");
    const validos = d.itens.filter((i) => i.status !== "cancelado");
    if (!validos.length) throw new ErroApi(422, "comanda_vazia", "A comanda não tem itens.");
    const prods = await tx.selectFrom("produto").select(["id", "codigo", "controla_estoque"]).where("tenant_id", "=", s.tenantId).where("id", "in", [...new Set(validos.map((i) => i.produto_id))]).execute();
    const entrada: (ItemEntrada & { produto: { id: string; codigo: string; descricao: string; unidade: string; controla_estoque: number } })[] = validos.map((i) => {
      const p = prods.find((x) => x.id === i.produto_id);
      return { produto: { id: i.produto_id, codigo: p?.codigo ?? "", descricao: i.descricao, unidade: i.unidade, controla_estoque: p?.controla_estoque ?? 0 }, precoUnitario: i.preco_unitario, quantidade: i.quantidade, desconto: 0 };
    });
    if (e.taxa_servico && d.taxa_servico > 0) {
      // taxa de serviço como item de serviço (sem estoque, fora do ICMS); o produto é criado na primeira vez
      await travarSequencia(tx, "produto-taxa", s.tenantId);
      let taxa = await tx.selectFrom("produto").select(["id", "codigo"]).where("tenant_id", "=", s.tenantId).where("codigo", "=", CODIGO_TAXA).where("apagado_em", "is", null).executeTakeFirst();
      if (!taxa) {
        taxa = { id: uuidv7(), codigo: CODIGO_TAXA };
        await tx
          .insertInto("produto")
          .values({ id: taxa.id, tenant_id: s.tenantId, codigo: CODIGO_TAXA, descricao: "Taxa de serviço", tipo: "servico", unidade: "UN", por_peso: 0, preco: 0, custo: null, controla_estoque: 0, estoque_minimo: null, categoria_id: null, ncm: null, cest: null, modelo_tributario_id: null, ativo: 1, busca: "taxa de servico", setor: null, no_cardapio: 0, ...a.controle() })
          .execute();
      }
      entrada.push({ produto: { id: taxa.id, codigo: CODIGO_TAXA, descricao: "Taxa de serviço (10%)", unidade: "UN", controla_estoque: 0 }, precoUnitario: d.taxa_servico, quantidade: 1000, desconto: 0 });
    }
    const terminal = terminalLocal();
    const sessao = await sessaoAberta(tx, s.tenantId, s.usuarioId, cm.loja_id, terminal);
    if (!sessao && e.pagamentos.some((x) => x.forma === "dinheiro")) throw new ErroApi(409, "caixa_fechado", "Para receber em dinheiro, abra o caixa.");
    const vendaId = uuidv7();
    const venda = await gravarVenda(a, tx, {
      tenantId: s.tenantId, usuarioId: s.usuarioId, loja: cm.loja_id, terminal, sessaoId: sessao?.id ?? null, id: vendaId, itens: entrada, desconto: 0,
      pagamentos: e.pagamentos, clienteId: e.cliente_id ?? null, cpfNota: e.cpf_nota?.replace(/\D/g, "") || null,
    });
    const ctl = a.controle();
    await tx.updateTable("comanda").set({ status: "fechada", fechada_em: a.agora(), venda_id: vendaId, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", id).execute();
    if (d.mesa_id) await tx.updateTable("mesa_chamado").set({ atendido_em: a.agora(), atualizado_em: a.agora() }).where("tenant_id", "=", s.tenantId).where("mesa_id", "=", d.mesa_id).where("atendido_em", "is", null).execute();
    return { venda, comanda_id: id };
  }

  rota("POST", "/v1/comandas/:id/fechar", { tela: "mesas_comandas" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(
      c,
      z.object({
        pagamentos: z.array(z.object({ forma: z.enum(FORMAS), valor: centavos.min(1), detalhe: z.string().max(100).optional() })).min(1).max(10),
        taxa_servico: z.boolean().default(true),
        cpf_nota: z.string().optional(),
        cliente_id: z.uuid().optional(),
      }),
    );
    const r = await a.emTenant(s.tenantId, (tx) => fecharComanda(tx, s, id, e));
    return c.json(r, 201);
  });

  rota("POST", "/v1/chamados/:id/atender", { tela: "mesas_comandas" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    await a.emTenant(s.tenantId, async (tx) => {
      const ch = await tx.selectFrom("mesa_chamado").select("loja_id").where("tenant_id", "=", s.tenantId).where("id", "=", id).executeTakeFirst();
      if (!ch) throw naoEncontrado("Chamado");
      exigirTela(s.acesso, "mesas_comandas", ch.loja_id);
      await tx.updateTable("mesa_chamado").set({ atendido_em: a.agora(), atualizado_em: a.agora() }).where("id", "=", id).execute();
    });
    return c.body(null, 204);
  });

  // ================= produção (cozinha, bar) =================
  // ---------------- áreas de produção ----------------
  /** Chave da área: o que fica no produto e na impressora ("Cozinha 1" -> "cozinha 1"). */
  const chaveArea = (nome: string) => nome.trim().toLowerCase().replace(/\s+/g, " ").slice(0, 30);

  /** Áreas cadastradas + as que já estão em uso em produto ou impressora (de antes do cadastro existir). */
  rota("GET", "/v1/areas-producao", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const cad = await tx.selectFrom("area_producao").select(["id", "nome", "chave", "ordem"]).where("tenant_id", "=", s.tenantId).where("ativo", "=", 1).where("apagado_em", "is", null).orderBy("ordem").orderBy("nome").execute();
      const usadas = [
        ...(await tx.selectFrom("produto").select("setor").distinct().where("tenant_id", "=", s.tenantId).where("setor", "is not", null).where("apagado_em", "is", null).execute()).map((x) => x.setor!),
        ...(await tx.selectFrom("impressora").select("setor").distinct().where("tenant_id", "=", s.tenantId).where("setor", "is not", null).where("apagado_em", "is", null).execute()).map((x) => x.setor!),
      ];
      const extras = [...new Set(usadas.map(chaveArea))].filter((k) => k && !cad.some((x) => x.chave === k)).map((k) => ({ id: null as string | null, nome: k.charAt(0).toUpperCase() + k.slice(1), chave: k, ordem: 999 }));
      return [...cad.map((x) => ({ ...x, id: x.id as string | null })), ...extras];
    });
    return c.json(r);
  });

  rota("POST", "/v1/areas-producao", { tela: "produtos" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ nome: z.string().trim().min(2).max(30) }));
    const chave = chaveArea(e.nome);
    let id = uuidv7();
    await a.emTenant(s.tenantId, async (tx) => {
      const ja = await tx.selectFrom("area_producao").select(["id", "apagado_em"]).where("tenant_id", "=", s.tenantId).where("chave", "=", chave).executeTakeFirst();
      if (ja && !ja.apagado_em) throw new ErroApi(409, "area_existe", "Já existe uma área com esse nome.");
      const n = Number((await tx.selectFrom("area_producao").select((eb) => eb.fn.countAll().as("n")).where("tenant_id", "=", s.tenantId).executeTakeFirst())?.n ?? 0);
      if (ja) {
        id = ja.id;
        await tx.updateTable("area_producao").set({ nome: e.nome, ativo: 1, apagado_em: null, atualizado_em: a.agora() }).where("id", "=", ja.id).execute();
      }
      else await tx.insertInto("area_producao").values({ id, tenant_id: s.tenantId, nome: e.nome, chave, ordem: n + 1, ativo: 1, ...a.controle() }).execute();
    });
    return c.json({ id, chave }, 201);
  });

  /** Renomear leva junto os produtos e as impressoras da área. */
  rota("PATCH", "/v1/areas-producao/:id", { tela: "produtos" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ nome: z.string().trim().min(2).max(30).optional(), ordem: z.number().int().min(0).max(9999).optional() }));
    await a.emTenant(s.tenantId, async (tx) => {
      const ar = await tx.selectFrom("area_producao").selectAll().where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
      if (!ar) throw naoEncontrado("Área");
      const ctl = a.controle();
      const nova = e.nome ? chaveArea(e.nome) : ar.chave;
      if (nova !== ar.chave) {
        const dup = await tx.selectFrom("area_producao").select("id").where("tenant_id", "=", s.tenantId).where("chave", "=", nova).where("apagado_em", "is", null).executeTakeFirst();
        if (dup) throw new ErroApi(409, "area_existe", "Já existe uma área com esse nome.");
        await tx.updateTable("produto").set({ setor: nova, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("tenant_id", "=", s.tenantId).where("setor", "=", ar.chave).execute();
        await tx.updateTable("impressora").set({ setor: nova, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("tenant_id", "=", s.tenantId).where("setor", "=", ar.chave).execute();
      }
      await tx.updateTable("area_producao").set({ ...(e.nome ? { nome: e.nome, chave: nova } : {}), ...(e.ordem !== undefined ? { ordem: e.ordem } : {}), atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", id).execute();
    });
    return c.json({ id });
  });

  /** Apagar a área: os produtos dela passam a "sai pronto" e a impressora volta a ser do caixa. */
  rota("DELETE", "/v1/areas-producao/:id", { tela: "produtos" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    await a.emTenant(s.tenantId, async (tx) => {
      const ar = await tx.selectFrom("area_producao").selectAll().where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
      if (!ar) throw naoEncontrado("Área");
      const ctl = a.controle();
      await tx.updateTable("produto").set({ setor: null, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("tenant_id", "=", s.tenantId).where("setor", "=", ar.chave).execute();
      await tx.updateTable("impressora").set({ setor: null, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("tenant_id", "=", s.tenantId).where("setor", "=", ar.chave).execute();
      await tx.updateTable("area_producao").set({ apagado_em: a.agora(), atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", id).execute();
    });
    return c.body(null, 204);
  });

  rota("GET", "/v1/producao", { tela: "cozinha" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDe(s, c.req.query("loja"), "cozinha");
    const setor = c.req.query("setor");
    const r = await a.emTenant(s.tenantId, async (tx) => {
      let q = tx
        .selectFrom("comanda_item as i")
        .innerJoin("comanda as c", "c.id", "i.comanda_id")
        .leftJoin("mesa as m", "m.id", "c.mesa_id")
        .select(["i.id", "i.comanda_id", "i.descricao", "i.quantidade", "i.unidade", "i.obs", "i.setor", "i.status", "i.canal", "i.momento", "c.numero as comanda_numero", "c.canal as comanda_canal", "c.cliente_nome", "m.numero as mesa"])
        .where("i.tenant_id", "=", s.tenantId)
        .where("c.loja_id", "=", loja)
        .where("i.status", "in", ["pendente", "preparo", "pronto"])
        .where("i.setor", "is not", null);
      if (setor) q = q.where("i.setor", "=", setor);
      const comandas = await q.orderBy("i.momento").execute();
      // delivery: itens com área de produção dos pedidos que já podem ser feitos (pagos ou pagamento na entrega)
      let qd = tx
        .selectFrom("pedido_item as i")
        .innerJoin("pedido as p", "p.id", "i.pedido_id")
        .innerJoin("entrega as e", "e.pedido_id", "p.id")
        .innerJoin("produto as pr", "pr.id", "i.produto_id")
        .select(["i.id", "i.pedido_id", "i.descricao", "i.quantidade", "i.unidade", "pr.setor", "i.producao", "p.momento", "p.numero", "e.nome"])
        .where("i.tenant_id", "=", s.tenantId)
        .where("p.loja_id", "=", loja)
        .where("e.status", "=", "aguardando")
        .where("p.status", "in", ["aberto", "em_separacao", "pronto"])
        .where("pr.setor", "is not", null)
        .where((w) => w.or([w("i.producao", "is", null), w("i.producao", "in", ["pendente", "preparo", "pronto"])]));
      if (setor) qd = qd.where("pr.setor", "=", setor);
      const entregas = (await qd.orderBy("p.momento").orderBy("i.ordem").execute()).map((i) => ({
        id: i.id,
        comanda_id: i.pedido_id,
        descricao: i.descricao,
        quantidade: i.quantidade,
        unidade: i.unidade,
        obs: null,
        setor: i.setor,
        status: i.producao ?? "pendente",
        canal: "delivery",
        momento: i.momento,
        comanda_numero: i.numero,
        comanda_canal: "delivery",
        cliente_nome: i.nome,
        mesa: null,
      }));
      return [...comandas, ...entregas].sort((x, y) => x.momento - y.momento);
    });
    return c.json(r);
  });

  rota("POST", "/v1/producao/:id/status", { tela: "cozinha" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ status: z.enum(["preparo", "pronto", "pendente"]) }));
    await a.emTenant(s.tenantId, async (tx) => {
      const it = await tx.selectFrom("comanda_item as i").innerJoin("comanda as c", "c.id", "i.comanda_id").select(["c.loja_id", "i.status", "i.comanda_id"]).where("i.tenant_id", "=", s.tenantId).where("i.id", "=", id).executeTakeFirst();
      if (!it) {
        // item do delivery: anda na cozinha e leva o pedido junto (começou -> preparando; tudo pronto -> pronto)
        const pi = await tx.selectFrom("pedido_item as i").innerJoin("pedido as p", "p.id", "i.pedido_id").innerJoin("entrega as e", "e.pedido_id", "p.id").select(["i.pedido_id", "p.loja_id", "p.status", "e.status as etapa"]).where("i.tenant_id", "=", s.tenantId).where("i.id", "=", id).executeTakeFirst();
        if (!pi) throw naoEncontrado("Item");
        exigirTela(s.acesso, "cozinha", pi.loja_id);
        if (pi.etapa !== "aguardando" || !["aberto", "em_separacao", "pronto"].includes(pi.status)) throw new ErroApi(409, "item_encerrado", "Este pedido já saiu da produção.");
        await tx.updateTable("pedido_item").set({ producao: e.status, pronto_em: e.status === "pronto" ? a.agora() : null, atualizado_em: a.agora() }).where("id", "=", id).execute();
        const itens = await tx.selectFrom("pedido_item as i").innerJoin("produto as pr", "pr.id", "i.produto_id").select(["i.producao"]).where("i.pedido_id", "=", pi.pedido_id).where("pr.setor", "is not", null).execute();
        const todosProntos = itens.length > 0 && itens.every((x) => x.producao === "pronto");
        const para = todosProntos ? "pronto" : e.status !== "pendente" || itens.some((x) => x.producao === "preparo" || x.producao === "pronto") ? "em_separacao" : "aberto";
        if (para !== pi.status) {
          await tx.updateTable("pedido").set({ status: para, atualizado_em: a.agora() }).where("id", "=", pi.pedido_id).execute();
          await tx
            .insertInto("pedido_status_hist")
            .values({ id: uuidv7(), tenant_id: s.tenantId, pedido_id: pi.pedido_id, de: pi.status, para, usuario_id: s.usuarioId, momento: a.agora(), ...a.controle() })
            .execute();
        }
        return;
      }
      exigirTela(s.acesso, "cozinha", it.loja_id);
      if (it.status === "cancelado" || it.status === "entregue") throw new ErroApi(409, "item_encerrado", "Este item já saiu da produção.");
      await tx.updateTable("comanda_item").set({ status: e.status, pronto_em: e.status === "pronto" ? a.agora() : null, atualizado_em: a.agora() }).where("id", "=", id).execute();
      // tudo pronto: a senha do pedido vai sozinha para "Pronto, pode retirar" na TV
      if (e.status === "pronto" && it.comanda_id) await pedidoProntoFood(tx, a, s.tenantId, it.comanda_id);
    });
    return c.body(null, 204);
  });

  // ================= cardápio público do QR (sem login) =================
  const conferir = new Map<string, number[]>();
  /** Limite simples por token: 20 pedidos/chamados por 10 minutos (o QR é público). */
  const travaQr = (token: string) => {
    const agora = Date.now();
    const lista = (conferir.get(token) ?? []).filter((t) => agora - t < 600_000);
    if (lista.length >= 20) throw new ErroApi(429, "muitos_pedidos", "Muitos pedidos seguidos nesta mesa. Chame o garçom.");
    lista.push(agora);
    conferir.set(token, lista);
  };
  async function mesaDoToken(token: string) {
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) throw naoEncontrado("Mesa");
    let ix = await a.semTenant((tx) => tx.selectFrom("mesa_qr_indice").select(["tenant_id", "loja_id", "mesa_id"]).where("token", "=", token).executeTakeFirst());
    // no aparelho e no computador da loja o índice público não desce (só existe na nuvem): acha pela própria mesa, para o
    // tablet de autoatendimento funcionar mesmo sem internet (achado no teste do tablet, 12/12)
    if (!ix) {
      const m = await a.semTenant((tx) => tx.selectFrom("mesa").select(["tenant_id", "loja_id", "id"]).where("token_qr", "=", token).where("apagado_em", "is", null).executeTakeFirst());
      if (m) ix = { tenant_id: m.tenant_id, loja_id: m.loja_id, mesa_id: m.id };
    }
    if (!ix) throw naoEncontrado("Mesa");
    const m = await a.emTenant(ix.tenant_id, (tx) => tx.selectFrom("mesa").select(["numero", "nome", "ativa", "token_qr"]).where("id", "=", ix.mesa_id).where("apagado_em", "is", null).executeTakeFirst());
    if (!m || m.ativa !== 1 || m.token_qr !== token) throw naoEncontrado("Mesa");
    return { ...ix, numero: m.numero, nome: m.nome };
  }

  rota("GET", "/v1/publico/mesas/:token", { publica: true }, async (c) => {
    const ix = await mesaDoToken(c.req.param("token") ?? "");
    const r = await a.emTenant(ix.tenant_id, async (tx) => {
      const loja = await tx.selectFrom("loja").select("nome").where("id", "=", ix.loja_id).executeTakeFirst();
      const t = await tx.selectFrom("tenant").select("nome").where("id", "=", ix.tenant_id).executeTakeFirst();
      const cm = await comandaDaMesa(tx, ix.tenant_id, ix.mesa_id);
      return {
        loja: loja?.nome ?? t?.nome ?? "",
        mesa: { numero: ix.numero, nome: ix.nome },
        cardapio: await cardapio(tx, ix.tenant_id),
        // o cliente vê o que já foi pedido e o total, sem dados de quem lançou
        comanda: cm ? { status: cm.status, itens: cm.itens.filter((i) => i.status !== "cancelado").map((i) => ({ descricao: i.descricao, quantidade: i.quantidade, total: i.total, status: i.status, obs: i.obs })), subtotal: cm.subtotal, taxa_servico: cm.taxa_servico, total_com_taxa: cm.total_com_taxa } : null,
      };
    });
    return c.json(r);
  });

  rota("POST", "/v1/publico/mesas/:token/pedido", { publica: true }, async (c) => {
    const token = c.req.param("token") ?? "";
    const ix = await mesaDoToken(token);
    travaQr(token);
    const e = await corpo(c, z.object({ itens: ItensPedido, nome: z.string().trim().max(40).optional() }));
    const r = await a.emTenant(ix.tenant_id, async (tx) => {
      const l = await lancar(tx, a, { tenantId: ix.tenant_id, loja: ix.loja_id, mesaId: ix.mesa_id, origem: "qr", usuarioId: null, itens: e.itens, clienteNome: e.nome ?? null });
      return { comanda: l.comandaId, itens: l.lancados.length };
    });
    return c.json({ ok: true, itens: r.itens }, 201);
  });

  rota("POST", "/v1/publico/mesas/:token/chamar", { publica: true }, async (c) => {
    const token = c.req.param("token") ?? "";
    const ix = await mesaDoToken(token);
    travaQr(token);
    const e = await corpo(c, z.object({ tipo: z.enum(["garcom", "conta"]) }));
    await a.emTenant(ix.tenant_id, async (tx) => {
      // não repete o mesmo chamado em aberto
      const ja = await tx.selectFrom("mesa_chamado").select("id").where("tenant_id", "=", ix.tenant_id).where("mesa_id", "=", ix.mesa_id).where("tipo", "=", e.tipo).where("atendido_em", "is", null).executeTakeFirst();
      if (!ja) await tx.insertInto("mesa_chamado").values({ id: uuidv7(), tenant_id: ix.tenant_id, loja_id: ix.loja_id, mesa_id: ix.mesa_id, tipo: e.tipo, momento: a.agora(), atendido_em: null, ...a.controle() }).execute();
      if (e.tipo === "conta") await tx.updateTable("comanda").set({ status: "conta", atualizado_em: a.agora() }).where("tenant_id", "=", ix.tenant_id).where("mesa_id", "=", ix.mesa_id).where("status", "=", "aberta").execute();
    });
    return c.json({ ok: true }, 201);
  });
}
