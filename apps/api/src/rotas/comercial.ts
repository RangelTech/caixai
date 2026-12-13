import { filtroBusca, palavrasDe } from "../servicos/busca.js";
import { travarSequencia } from "../servicos/trava.js";
import {
  FORMAS,
  ErroVenda,
  RESERVA_ESTOQUE,
  calcularVenda,
  exigeAutorizacaoDesconto,
  exigirTela,
  hojeEm,
  orcamentoValido,
  somarDiasIso,
  textoBusca,
  transicaoValida,
  uuidv7,
  type ItemEntrada,
  type StatusPedido,
  precoNaQuantidade,
  telasDoUsuario,
  linkRastreio,
} from "@caixai/core";
import type { Tx } from "@caixai/db";
import { gerarDocumentoComercialPdf } from "@caixai/fiscal";
import { sql } from "kysely";
import { z } from "zod";
import type { Contexto, Sessao } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { aplicarAdicionais } from "../servicos/adicionais.js";
import { TETO_DESCONTO_PB, autorizar } from "../servicos/autorizacao.js";
import { sessaoAberta } from "../servicos/caixa.js";
import { auditar, logoDaEmpresa } from "../servicos/empresa.js";
import { gravarVenda } from "../servicos/vendas.js";
import { saldos } from "./estoque.js";

const centavos = z.number().int().min(0).max(1_000_000_000_00);
const Autorizacao = z.object({ usuario_id: z.uuid(), pin: z.string().regex(/^\d{4,8}$/) }).optional();
const Itens = z.array(z.object({ produto_id: z.uuid(), quantidade: z.number().int().min(1), desconto: centavos.optional() })).min(1).max(500);

type Produto = { id: string; codigo: string; descricao: string; unidade: string; por_peso: number; preco: number; controla_estoque: number };

function lojaDe(s: Sessao, pedida: string | undefined): string {
  const l = pedida ?? (s.acesso.lojas.length === 1 ? s.acesso.lojas[0] : undefined);
  if (!l) throw new ErroApi(422, "escolher_loja", "Escolha a loja.");
  exigirTela(s.acesso, "pedidos", l);
  return l;
}

const pdfResposta = (c: { body: (b: ArrayBuffer, s: 200, h: Record<string, string>) => Response }, b: Uint8Array, nome: string) =>
  c.body(b as unknown as ArrayBuffer, 200, { "content-type": "application/pdf", "content-disposition": `inline; filename="${nome}"` });
const dataBr = (ms: number | string) => (typeof ms === "string" ? ms.split("-").reverse().join("/") : new Date(ms - 3 * 3_600_000).toISOString().slice(0, 10).split("-").reverse().join("/"));
const NOME_FORMA: Record<string, string> = { dinheiro: "Dinheiro", pix: "Pix", cartao_credito: "Cartão de crédito", cartao_debito: "Cartão de débito", crediario: "Crediário", boleto: "Boleto", outro: "Outro" };

/** PDF do orçamento ou do pedido para o cliente (sem valor fiscal). */
async function pdfDocumento(tx: Tx, tenantId: string, tipo: "orcamento" | "pedido", r: Record<string, any>): Promise<Uint8Array> {
  const empresa = await tx.selectFrom("tenant").select(["nome", "documento"]).where("id", "=", tenantId).executeTakeFirst();
  const loja = await tx.selectFrom("loja").select(["nome", "cnpj", "telefone", "endereco_json"]).where("tenant_id", "=", tenantId).where("id", "=", r.loja_id).executeTakeFirst();
  const end = loja?.endereco_json ? (typeof loja.endereco_json === "string" ? JSON.parse(loja.endereco_json) : loja.endereco_json) : null;
  const endTxt = end ? [end.logradouro && `${end.logradouro}, ${end.numero ?? "s/n"}`, end.bairro, end.municipio && `${end.municipio}/${end.uf ?? ""}`].filter(Boolean).join(" - ") : null;
  const cli = r.cliente?.id ? await tx.selectFrom("cliente").select(["nome", "documento", "telefone", "endereco_json"]).where("tenant_id", "=", tenantId).where("id", "=", r.cliente.id).executeTakeFirst() : null;
  const ce = cli?.endereco_json ? (typeof cli.endereco_json === "string" ? JSON.parse(cli.endereco_json) : cli.endereco_json) : null;
  const pg = r.pagamento as { forma?: string; prazos?: number[] } | null | undefined;
  const pagamento = pg?.forma ? `${NOME_FORMA[pg.forma] ?? pg.forma}${pg.prazos?.length ? ` em ${pg.prazos.join("/")} dias` : ""}` : null;
  const entrega = tipo === "pedido" ? (r.transporte === "transportadora" ? `Transportadora${r.transportadora?.nome ? `: ${r.transportadora.nome}` : ""}` : r.transporte === "entrega" || r.entrega === true ? `Entrega${r.endereco ? `: ${r.endereco}` : ""}` : "Retira no balcão") : null;
  return gerarDocumentoComercialPdf({
    tipo: tipo === "orcamento" ? "Orçamento" : "Pedido",
    numero: r.numero,
    emitidoEm: dataBr(r.momento),
    validade: tipo === "orcamento" && r.validade ? dataBr(String(r.validade)) : null,
    empresa: { nome: loja?.nome || empresa?.nome || "Loja", documento: loja?.cnpj ?? empresa?.documento ?? null, endereco: endTxt, telefone: loja?.telefone ?? null, logo: await logoDaEmpresa(tx, tenantId) },
    cliente: cli ? { nome: cli.nome, documento: cli.documento, telefone: cli.telefone, endereco: ce ? [ce.logradouro && `${ce.logradouro}, ${ce.numero ?? "s/n"}`, ce.bairro, ce.municipio && `${ce.municipio}/${ce.uf ?? ""}`].filter(Boolean).join(" - ") : null } : null,
    vendedor: r.vendedor ?? null,
    itens: (r.itens ?? []).map((i: Record<string, any>) => ({ codigo: i.codigo, descricao: i.descricao, unidade: i.unidade, quantidade: i.quantidade, precoUnitario: i.preco_unitario, desconto: i.desconto ?? 0, total: i.total })),
    subtotal: r.subtotal ?? r.total,
    desconto: r.desconto ?? 0,
    frete: tipo === "pedido" ? (r.taxa_entrega ?? 0) : 0,
    total: r.total + (tipo === "pedido" ? (r.taxa_entrega ?? 0) : 0),
    pagamento,
    entrega,
    observacao: r.observacao ?? null,
  });
}

/**
 * Vendedor externo: tem a força de vendas e não tem "Pedidos da equipe". Só vê e mexe nos pedidos e orçamentos
 * que ele mesmo lançou, e não fatura (quem fatura é o escritório). Perfis sem força de vendas continuam vendo tudo.
 */
function soDoVendedor(s: Sessao): boolean {
  if (s.acesso.dono) return false;
  const t = telasDoUsuario(s.acesso);
  return t.has("forca_vendas") && !t.has("pedidos_equipe");
}
function conferirVendedor(s: Sessao, vendedorId: string | null | undefined, oque: "Pedido" | "Orçamento"): void {
  if (soDoVendedor(s) && vendedorId !== s.usuarioId) throw naoEncontrado(oque);
}

/** Monta os itens com o preço do cadastro e confere quantidades. */
async function precificar(tx: Tx, tenantId: string, itens: (z.infer<typeof Itens>[number] & { adicionais?: string[] | undefined })[], desconto: number) {
  const ids = [...new Set(itens.map((i) => i.produto_id))];
  const ps = await tx.selectFrom("produto").select(["id", "codigo", "descricao", "unidade", "por_peso", "preco", "controla_estoque", "preco_atacado", "atacado_min"]).where("tenant_id", "=", tenantId).where("id", "in", ids).where("ativo", "=", 1).where("apagado_em", "is", null).execute();
  const porId = new Map(ps.map((p) => [p.id, p as Produto]));
  const adics = await tx.selectFrom("adicional").select(["id", "produto_id", "nome", "preco", "grupo", "grupo_min", "grupo_max"]).where("tenant_id", "=", tenantId).where("produto_id", "in", ids).where("ativo", "=", 1).where("apagado_em", "is", null).execute();
  const entrada = itens.map((i, n) => {
    const p0 = porId.get(i.produto_id);
    if (!p0) throw new ErroApi(422, "produto_inexistente", `Produto do item ${n + 1} não encontrado ou inativo.`);
    // adicionais (bacon, queijo...) somam no preço e entram no nome do item; grupo do combo é obrigatório
    const p = { ...p0, ...aplicarAdicionais(p0, i.adicionais ?? [], adics) };
    if (p.por_peso !== 1 && i.quantidade % 1000 !== 0) throw new ErroApi(422, "quantidade_fracionada", `"${p.descricao}" é vendido por unidade.`);
    return { produto: p, precoUnitario: i.adicionais?.length ? p.preco : precoNaQuantidade(p0, i.quantidade), quantidade: i.quantidade, ...(i.desconto ? { desconto: i.desconto } : {}) };
  });
  try {
    return { entrada, totais: calcularVenda(entrada, desconto) };
  } catch (e) {
    if (e instanceof ErroVenda) throw new ErroApi(422, e.codigo, e.message);
    throw e;
  }
}

async function proximoNumero(tx: Tx, tabela: "orcamento" | "pedido", tenantId: string, loja: string): Promise<number> {
  await travarSequencia(tx, tabela, tenantId, loja);
  const r = await (tx as unknown as { selectFrom: (t: string) => any }).selectFrom(tabela).select(sql<string>`coalesce(max(numero), 0)`.as("n")).where("tenant_id", "=", tenantId).where("loja_id", "=", loja).executeTakeFirst();
  return Number(r?.n ?? 0) + 1;
}

export function registrarComercial({ a, rota, corpo, idDaRota, terminalLocal }: Contexto) {
  const hoje = () => hojeEm("America/Sao_Paulo", a.agora());

  async function gravarItens(tx: Tx, tabela: "orcamento_item" | "pedido_item", pai: "orcamento_id" | "pedido_id", paiId: string, tenantId: string, entrada: { produto: Produto; precoUnitario: number; quantidade: number }[], totais: ReturnType<typeof calcularVenda>) {
    for (const [n, it] of entrada.entries()) {
      const calc = totais.itens[n]!;
      await (tx as unknown as { insertInto: (t: string) => any })
        .insertInto(tabela)
        .values({ id: uuidv7(), tenant_id: tenantId, [pai]: paiId, ordem: n + 1, produto_id: it.produto.id, codigo: it.produto.codigo, descricao: it.produto.descricao, unidade: it.produto.unidade, quantidade: it.quantidade, preco_unitario: it.precoUnitario, desconto: calc.descontoItem + calc.descontoRateado, total: calc.total, ...a.controle() })
        .execute();
    }
  }

  async function historico(tx: Tx, tenantId: string, pedidoId: string, de: string | null, para: string, usuarioId: string) {
    await tx.insertInto("pedido_status_hist").values({ id: uuidv7(), tenant_id: tenantId, pedido_id: pedidoId, de, para, usuario_id: usuarioId, momento: a.agora(), ...a.controle() }).execute();
  }

  async function detalhe(tx: Tx, tenantId: string, tipo: "orcamento" | "pedido", id: string) {
    const t = tx as unknown as { selectFrom: (t: string) => any };
    const cab = await t.selectFrom(tipo).selectAll().where("tenant_id", "=", tenantId).where("id", "=", id).executeTakeFirst();
    if (!cab) return null;
    const itens = await t.selectFrom(`${tipo}_item`).select(["produto_id", "codigo", "descricao", "unidade", "quantidade", "preco_unitario", "desconto", "total"]).where("tenant_id", "=", tenantId).where(`${tipo}_id`, "=", id).orderBy("ordem").execute();
    const cliente = cab.cliente_id ? await tx.selectFrom("cliente").select(["id", "nome", "telefone", "documento", "email"]).where("id", "=", cab.cliente_id).executeTakeFirst() : null;
    const vendedor = await tx.selectFrom("usuario").select("nome").where("id", "=", cab.vendedor_id).executeTakeFirst();
    const extra =
      tipo === "pedido"
        ? { historico: await tx.selectFrom("pedido_status_hist as h").leftJoin("usuario as u", "u.id", "h.usuario_id").select(["h.de", "h.para", "h.momento", "u.nome as usuario"]).where("h.tenant_id", "=", tenantId).where("h.pedido_id", "=", id).orderBy("h.momento").execute() }
        : {};
    const { versao: _v, sinc: _s, origem: _o, apagado_em: _a, pagamento_json: _pj, ...limpo } = cab;
    const transportadora = tipo === "pedido" && cab.transportadora_id ? ((await tx.selectFrom("transportadora").select(["id", "nome", "documento"]).where("id", "=", cab.transportadora_id).executeTakeFirst()) ?? null) : null;
    const pedidoExtra =
      tipo === "pedido"
        ? {
            entrega: cab.entrega === 1,
            transporte: cab.transporte ?? (cab.entrega === 1 ? "entrega" : "retira"),
            transportadora,
            pagamento: cab.pagamento_json ? JSON.parse(cab.pagamento_json) : null,
            // loja online: pago pelo site (cobrança paga) e o link de rastreio para o lojista conferir
            pago_online: cab.via === "online" ? !!(await tx.selectFrom("cobranca").select("id").where("tenant_id", "=", tenantId).where("origem_tipo", "=", "pedido").where("origem_id", "=", id).where("status", "=", "pago").executeTakeFirst()) : false,
            link_rastreio: linkRastreio(cab.rastreio_transportadora ?? null, cab.rastreio_codigo ?? null),
          }
        : {};
    return { ...limpo, ...pedidoExtra, itens, cliente, vendedor: vendedor?.nome ?? null, ...extra };
  }

  // ================= orçamentos =================
  const EntradaOrcamento = z.object({ id: z.uuid().optional(), loja_id: z.uuid().optional(), cliente_id: z.uuid().nullable().optional(), itens: Itens, desconto: centavos.default(0), validade_dias: z.number().int().min(1).max(90).default(7), observacao: z.string().max(500).nullable().optional(), autorizacao: Autorizacao });

  rota("POST", "/v1/orcamentos", { tela: "pedidos" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, EntradaOrcamento);
    const loja = lojaDe(s, e.loja_id);
    const id = e.id ?? uuidv7();
    const r = await a.emTenant(s.tenantId, async (tx) => {
      // reenvio do celular com sinal fraco: devolve o que já foi gravado
      const ja = await detalhe(tx, s.tenantId, "orcamento", id);
      if (ja) return ja;
      const { entrada, totais } = await precificar(tx, s.tenantId, e.itens, e.desconto);
      if (exigeAutorizacaoDesconto(totais, TETO_DESCONTO_PB)) await autorizar(tx, s, loja, e.autorizacao, "Desconto acima de 10%");
      const numero = await proximoNumero(tx, "orcamento", s.tenantId, loja);
      await tx
        .insertInto("orcamento")
        .values({ id, tenant_id: s.tenantId, loja_id: loja, numero, cliente_id: e.cliente_id ?? null, vendedor_id: s.usuarioId, status: "aberto", validade: somarDiasIso(hoje(), e.validade_dias), subtotal: totais.subtotal, desconto: totais.descontoTotal, total: totais.total, observacao: e.observacao ?? null, pedido_id: null, momento: a.agora(), ...a.controle() })
        .execute();
      await gravarItens(tx, "orcamento_item", "orcamento_id", id, s.tenantId, entrada, totais);
      return detalhe(tx, s.tenantId, "orcamento", id);
    });
    return c.json(r, 201);
  });

  rota("GET", "/v1/orcamentos", { tela: "pedidos" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDe(s, c.req.query("loja"));
    const h = hoje();
    const busca = filtroBusca(palavrasDe(c.req.query("q")), { alias: "o", clienteAlias: "cl", itens: { tabela: "orcamento_item", fk: "orcamento_id" } });
    const r = await a.emTenant(s.tenantId, (tx) => {
      let q = tx.selectFrom("orcamento as o").leftJoin("cliente as cl", "cl.id", "o.cliente_id").leftJoin("usuario as u", "u.id", "o.vendedor_id").select(["o.id", "o.numero", "o.status", "o.validade", "o.total", "o.momento", "o.pedido_id", "cl.nome as cliente", "u.nome as vendedor"]).where("o.tenant_id", "=", s.tenantId).where("o.loja_id", "=", loja).where("o.apagado_em", "is", null);
      if (soDoVendedor(s)) q = q.where("o.vendedor_id", "=", s.usuarioId);
      if (busca) q = q.where(busca);
      return q.orderBy("o.momento", "desc").limit(300).execute();
    });
    // vencido é calculado: a data passa sozinha
    return c.json(r.map((o) => ({ ...o, status: o.status === "aberto" && !orcamentoValido(o.validade, h) ? "vencido" : o.status })));
  });

  rota("GET", "/v1/orcamentos/:id", { tela: "pedidos" }, async (c) => {
    const s = c.get("sessao");
    const r = await a.emTenant(s.tenantId, (tx) => detalhe(tx, s.tenantId, "orcamento", idDaRota(c)));
    if (!r) throw naoEncontrado("Orçamento");
    conferirVendedor(s, r.vendedor_id, "Orçamento");
    if (c.req.query("pdf") === "1") return pdfResposta(c, await a.emTenant(s.tenantId, (tx) => pdfDocumento(tx, s.tenantId, "orcamento", r)), `orcamento-${r.numero}.pdf`);
    return c.json(r);
  });

  rota("POST", "/v1/orcamentos/:id/recusar", { tela: "pedidos" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    await a.emTenant(s.tenantId, async (tx) => {
      const o = await tx.selectFrom("orcamento").select(["status", "vendedor_id"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).executeTakeFirst();
      if (!o) throw naoEncontrado("Orçamento");
      conferirVendedor(s, o.vendedor_id, "Orçamento");
      if (o.status !== "aberto") throw new ErroApi(409, "orcamento_fechado", "Este orçamento já foi aprovado ou recusado.");
      const ctl = a.controle();
      await tx.updateTable("orcamento").set({ status: "recusado", atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("tenant_id", "=", s.tenantId).where("id", "=", id).execute();
    });
    return c.json({ id, status: "recusado" });
  });

  /** Cliente aprovou: vira pedido com os mesmos itens e preços do orçamento. */
  rota("POST", "/v1/orcamentos/:id/aprovar", { tela: "pedidos" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ entrega: z.boolean().default(false), endereco: z.string().max(300).nullable().optional(), previsto_para: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional() }));
    const pedidoId = uuidv7();
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const o = await tx.selectFrom("orcamento").selectAll().where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
      if (!o) throw naoEncontrado("Orçamento");
      exigirTela(s.acesso, "pedidos", o.loja_id);
      conferirVendedor(s, o.vendedor_id, "Orçamento");
      if (o.status !== "aberto") throw new ErroApi(409, "orcamento_fechado", "Este orçamento já foi aprovado ou recusado.");
      if (!orcamentoValido(o.validade, hoje())) throw new ErroApi(409, "orcamento_vencido", "Orçamento vencido. Faça um novo com os preços de hoje.");
      if (e.entrega && !e.endereco) throw new ErroApi(422, "endereco", "Informe o endereço da entrega.");
      const numero = await proximoNumero(tx, "pedido", s.tenantId, o.loja_id);
      await tx
        .insertInto("pedido")
        .values({ id: pedidoId, tenant_id: s.tenantId, loja_id: o.loja_id, numero, orcamento_id: o.id, cliente_id: o.cliente_id, vendedor_id: o.vendedor_id, status: "aberto", entrega: e.entrega ? 1 : 0, endereco: e.endereco ?? null, taxa_entrega: 0, subtotal: o.subtotal, desconto: o.desconto, total: o.total, observacao: o.observacao, previsto_para: e.previsto_para ?? null, venda_id: null, momento: a.agora(), ...a.controle() })
        .execute();
      const itens = await tx.selectFrom("orcamento_item").selectAll().where("tenant_id", "=", s.tenantId).where("orcamento_id", "=", o.id).orderBy("ordem").execute();
      for (const it of itens) {
        await tx.insertInto("pedido_item").values({ id: uuidv7(), tenant_id: s.tenantId, pedido_id: pedidoId, ordem: it.ordem, produto_id: it.produto_id, codigo: it.codigo, descricao: it.descricao, unidade: it.unidade, quantidade: it.quantidade, preco_unitario: it.preco_unitario, desconto: it.desconto, total: it.total, ...a.controle() }).execute();
      }
      const ctl = a.controle();
      await tx.updateTable("orcamento").set({ status: "aprovado", pedido_id: pedidoId, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("tenant_id", "=", s.tenantId).where("id", "=", o.id).execute();
      await historico(tx, s.tenantId, pedidoId, null, "aberto", s.usuarioId);
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: o.loja_id, tela: "pedidos", acao: "aprovar_orcamento", entidade: "orcamento", entidadeId: o.id, depois: { pedido: pedidoId } });
      return detalhe(tx, s.tenantId, "pedido", pedidoId);
    });
    return c.json(r, 201);
  });

  // ================= pedidos =================
  const Pagamento = z.object({ forma: z.enum(FORMAS), prazos: z.array(z.number().int().min(0).max(365)).max(24).optional(), parcelas: z.number().int().min(1).max(24).optional() });
  const EntradaPedido = EntradaOrcamento.omit({ validade_dias: true }).extend({
    entrega: z.boolean().default(false),
    endereco: z.string().max(300).nullable().optional(),
    previsto_para: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    /** retira no balcão, entrega da loja ou transportadora (a NF-e leva a transportadora e o frete). */
    transporte: z.enum(["retira", "entrega", "transportadora"]).optional(),
    transportadora_id: z.uuid().nullable().optional(),
    frete: centavos.default(0),
    mod_frete: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(9)]).nullable().optional(),
    volumes: z.number().int().min(1).max(100000).nullable().optional(),
    peso_bruto_g: z.number().int().min(1).max(100_000_000).nullable().optional(),
    pagamento: Pagamento.nullable().optional(),
  });

  rota("POST", "/v1/pedidos", { tela: "pedidos" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, EntradaPedido);
    const loja = lojaDe(s, e.loja_id);
    const transporte = e.transporte ?? (e.entrega ? "entrega" : "retira");
    if (transporte === "entrega" && !e.endereco) throw new ErroApi(422, "endereco", "Informe o endereço da entrega.");
    if (transporte === "transportadora" && !e.transportadora_id) throw new ErroApi(422, "transportadora", "Escolha a transportadora.");
    if (e.pagamento?.forma === "boleto" && !e.cliente_id) throw new ErroApi(422, "cliente_obrigatorio", "Boleto precisa de um cliente.");
    const id = e.id ?? uuidv7();
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const ja = await detalhe(tx, s.tenantId, "pedido", id);
      if (ja) return ja;
      const { entrada, totais } = await precificar(tx, s.tenantId, e.itens, e.desconto);
      if (exigeAutorizacaoDesconto(totais, TETO_DESCONTO_PB)) await autorizar(tx, s, loja, e.autorizacao, "Desconto acima de 10%");
      const numero = await proximoNumero(tx, "pedido", s.tenantId, loja);
      await tx
        .insertInto("pedido")
        .values({
          id, tenant_id: s.tenantId, loja_id: loja, numero, orcamento_id: null, cliente_id: e.cliente_id ?? null, vendedor_id: s.usuarioId, status: "aberto",
          entrega: transporte === "entrega" ? 1 : 0, endereco: e.endereco ?? null, taxa_entrega: transporte === "retira" ? 0 : e.frete, subtotal: totais.subtotal, desconto: totais.descontoTotal, total: totais.total,
          observacao: e.observacao ?? null, previsto_para: e.previsto_para ?? null, venda_id: null, momento: a.agora(),
          transporte, transportadora_id: transporte === "transportadora" ? (e.transportadora_id ?? null) : null,
          mod_frete: e.mod_frete ?? (transporte === "retira" ? 9 : transporte === "entrega" ? 0 : 1), volumes: e.volumes ?? null, peso_bruto_g: e.peso_bruto_g ?? null,
          pagamento_json: e.pagamento ? JSON.stringify(e.pagamento) : null, ...a.controle(),
        })
        .execute();
      await gravarItens(tx, "pedido_item", "pedido_id", id, s.tenantId, entrada, totais);
      await historico(tx, s.tenantId, id, null, "aberto", s.usuarioId);
      return detalhe(tx, s.tenantId, "pedido", id);
    });
    return c.json(r, 201);
  });

  rota("GET", "/v1/pedidos", { tela: "pedidos" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDe(s, c.req.query("loja"));
    const status = c.req.query("status");
    const r = await a.emTenant(s.tenantId, async (tx) => {
      let q = tx.selectFrom("pedido as p").leftJoin("cliente as cl", "cl.id", "p.cliente_id").leftJoin("usuario as u", "u.id", "p.vendedor_id").select(["p.id", "p.numero", "p.status", "p.total", "p.taxa_entrega", "p.entrega", "p.previsto_para", "p.momento", "p.venda_id", "p.orcamento_id", "p.via", "p.frete_tipo", "p.frete_nome", "p.pagamento_json", "p.desistencia_em", "p.rastreio_codigo", "cl.nome as cliente", "u.nome as vendedor"]).where("p.tenant_id", "=", s.tenantId).where("p.loja_id", "=", loja).where("p.apagado_em", "is", null);
      if (status) q = q.where("p.status", "=", status);
      // loja online: só os pedidos do site (filtro "Online")
      if (c.req.query("via") === "online") q = q.where("p.via", "=", "online");
      if (soDoVendedor(s)) q = q.where("p.vendedor_id", "=", s.usuarioId);
      const busca = filtroBusca(palavrasDe(c.req.query("q")), { alias: "p", clienteAlias: "cl", itens: { tabela: "pedido_item", fk: "pedido_id" } });
      if (busca) q = q.where(busca);
      const ps = await q.orderBy("p.momento", "desc").limit(300).execute();
      const online = ps.filter((p) => p.via === "online").map((p) => p.id);
      const pagos = new Set(online.length ? (await tx.selectFrom("cobranca").select("origem_id").where("tenant_id", "=", s.tenantId).where("origem_tipo", "=", "pedido").where("origem_id", "in", online).where("status", "=", "pago").execute()).map((x) => x.origem_id) : []);
      return ps.map(({ pagamento_json, ...p }) => ({ ...p, pago_online: pagos.has(p.id), pagar_na_entrega: p.via === "online" && !!pagamento_json && (JSON.parse(pagamento_json) as { forma?: string }).forma === "na_entrega" }));
    });
    return c.json(r.map((p) => ({ ...p, entrega: p.entrega === 1 })));
  });

  /** Catálogo de quem vende (força de vendas): preço e quanto tem disponível, sem dar acesso ao cadastro de produtos. */
  rota("GET", "/v1/pedidos/catalogo", { tela: "pedidos" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDe(s, c.req.query("loja"));
    const palavras = textoBusca(c.req.query("q") ?? "").split(" ").filter(Boolean).slice(0, 6);
    const r = await a.emTenant(s.tenantId, async (tx) => {
      let q = tx.selectFrom("produto").select(["id", "codigo", "descricao", "unidade", "por_peso", "preco", "controla_estoque", "preco_atacado", "atacado_min", "categoria_id", "marca", "referencia", "tipo"]).where("tenant_id", "=", s.tenantId).where("ativo", "=", 1).where("apagado_em", "is", null).where("codigo", "not in", ["TAXA-ENTREGA", "TAXA-SERVICO"]);
      const cat = c.req.query("categoria");
      if (cat && /^[0-9a-f-]{36}$/i.test(cat)) q = q.where("categoria_id", "=", cat);
      // ids=...: o "pedir de novo" da força de vendas pega os produtos do último pedido
      const ids = (c.req.query("ids") ?? "").split(",").filter((x) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 60);
      if (ids.length) q = q.where("id", "in", ids);
      else for (const p of palavras) q = q.where("busca", "like", `%${p}%`);
      // navegando sem busca (lista do pedido) traz mais; buscando, os 40 melhores
      const ps = await q.orderBy("descricao").limit(ids.length ? 60 : palavras.length ? 40 : 300).execute();
      const sal = await saldos(tx, s.tenantId, loja, ps.map((p) => p.id));
      const res = await reservas(tx, s.tenantId, loja);
      // foto (endereço público e leve): o vendedor na rua mostra o produto ao cliente
      const fotos = new Map(
        ps.length ? (await tx.selectFrom("produto_foto").select(["id", "produto_id"]).where("tenant_id", "=", s.tenantId).where("produto_id", "in", ps.map((p) => p.id)).where("apagado_em", "is", null).execute()).map((f) => [f.produto_id, `/v1/publico/fotos/${s.tenantId}/${f.id}.jpg`]) : [],
      );
      return ps.map((p) => ({ ...p, por_peso: p.por_peso === 1, disponivel: p.controla_estoque === 1 ? (sal.get(p.id) ?? 0) - (res.get(p.id) ?? 0) : null, foto: fotos.get(p.id) ?? null }));
    });
    return c.json(r);
  });

  rota("GET", "/v1/pedidos/:id", { tela: "pedidos" }, async (c) => {
    const s = c.get("sessao");
    const r = await a.emTenant(s.tenantId, (tx) => detalhe(tx, s.tenantId, "pedido", idDaRota(c)));
    if (!r) throw naoEncontrado("Pedido");
    conferirVendedor(s, r.vendedor_id, "Pedido");
    if (c.req.query("pdf") === "1") return pdfResposta(c, await a.emTenant(s.tenantId, (tx) => pdfDocumento(tx, s.tenantId, "pedido", r)), `pedido-${r.numero}.pdf`);
    return c.json(r);
  });

  // ---- Conferência da expedição com o leitor de código (spec 99 §4.3): bate item a item antes de liberar ----
  async function itensParaConferir(tx: Tx, tenantId: string, pedidoId: string) {
    const itens = await tx.selectFrom("pedido_item").select(["produto_id", "descricao", "unidade", "quantidade"]).where("tenant_id", "=", tenantId).where("pedido_id", "=", pedidoId).execute();
    const ids = [...new Set(itens.map((i) => i.produto_id))];
    const prods = ids.length ? await tx.selectFrom("produto").select(["id", "codigo"]).where("tenant_id", "=", tenantId).where("id", "in", ids).execute() : [];
    const extras = ids.length ? await tx.selectFrom("produto_codigo").select(["produto_id", "codigo"]).where("tenant_id", "=", tenantId).where("produto_id", "in", ids).where("apagado_em", "is", null).execute() : [];
    const porProduto = new Map<string, { produto_id: string; descricao: string; unidade: string; quantidade: number; codigos: string[] }>();
    for (const i of itens) {
      const x = porProduto.get(i.produto_id) ?? { produto_id: i.produto_id, descricao: i.descricao, unidade: i.unidade, quantidade: 0, codigos: [...new Set([prods.find((p) => p.id === i.produto_id)?.codigo, ...extras.filter((e) => e.produto_id === i.produto_id).map((e) => e.codigo)].filter((c): c is string => !!c))] };
      x.quantidade += i.quantidade;
      porProduto.set(i.produto_id, x);
    }
    return [...porProduto.values()];
  }

  rota("GET", "/v1/pedidos/:id/conferencia", { tela: "pedidos" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const p = await tx.selectFrom("pedido").select(["loja_id", "status", "conferido_em"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
      if (!p) throw naoEncontrado("Pedido");
      exigirTela(s.acesso, "pedidos", p.loja_id);
      return { status: p.status, conferido_em: p.conferido_em, itens: await itensParaConferir(tx, s.tenantId, id) };
    });
    return c.json(r);
  });

  rota("POST", "/v1/pedidos/:id/conferencia", { tela: "pedidos" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ itens: z.array(z.object({ produto_id: z.uuid(), quantidade: z.number().int().min(0) })).max(500) }));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const p = await tx.selectFrom("pedido").select(["loja_id", "status", "numero"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
      if (!p) throw naoEncontrado("Pedido");
      exigirTela(s.acesso, "pedidos", p.loja_id);
      if (!["aberto", "em_separacao"].includes(p.status)) throw new ErroApi(409, "pedido_ja_saiu", "Só confere pedido em separação.");
      const esperado = await itensParaConferir(tx, s.tenantId, id);
      const dif = esperado
        .map((x) => ({ descricao: x.descricao, pedido: x.quantidade, lido: e.itens.find((i) => i.produto_id === x.produto_id)?.quantidade ?? 0 }))
        .filter((x) => x.pedido !== x.lido);
      const estranhos = e.itens.filter((i) => i.quantidade > 0 && !esperado.some((x) => x.produto_id === i.produto_id));
      if (dif.length || estranhos.length)
        throw new ErroApi(422, "conferencia_divergente", `Não bate: ${[...dif.map((d) => `${d.descricao} (pedido ${d.pedido / 1000}, lido ${d.lido / 1000})`), ...(estranhos.length ? [`${estranhos.length} produto(s) que não são do pedido`] : [])].join("; ")}.`, { diferencas: dif, estranhos: estranhos.length });
      const ctl = a.controle();
      await tx.updateTable("pedido").set({ conferido_em: a.agora(), conferido_por: s.usuarioId, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("tenant_id", "=", s.tenantId).where("id", "=", id).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: p.loja_id, tela: "pedidos", acao: "conferir_expedicao", entidade: "pedido", entidadeId: id, depois: { numero: p.numero } });
      return { conferido: true };
    });
    return c.json(r);
  });

  rota("POST", "/v1/pedidos/:id/status", { tela: "pedidos" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ para: z.enum(["aberto", "em_separacao", "pronto", "em_rota", "entregue", "cancelado"]), motivo: z.string().max(200).optional() }));
    await a.emTenant(s.tenantId, async (tx) => {
      const p = await tx.selectFrom("pedido").select(["status", "loja_id", "vendedor_id", "via"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
      if (!p) throw naoEncontrado("Pedido");
      exigirTela(s.acesso, "pedidos", p.loja_id);
      conferirVendedor(s, p.vendedor_id, "Pedido");
      // pedido da loja online anda pelos botões dele (confere o pagamento e avisa o cliente)
      if (p.via === "online") throw new ErroApi(409, "pedido_online", "Pedido da loja online: use os botões do pedido online (separar, pronto, enviar, entregue).");
      // pedido com entrega (delivery, iFood) sai e é entregue pelo quadro de Delivery: lá escolhe o entregador e fatura;
      // mudar só o pedido deixava o quadro parado em "Prontos" (achado no ensaio da homologação do iFood, 11/12/2026)
      if (e.para === "em_rota" || e.para === "entregue") {
        const en = await tx.selectFrom("entrega").select("status").where("tenant_id", "=", s.tenantId).where("pedido_id", "=", id).where("status", "not in", ["cancelada", "expirada"]).executeTakeFirst();
        if (en) throw new ErroApi(409, "pedido_delivery", "Pedido de entrega: marque a saída e a entrega no quadro de Delivery (lá você escolhe o entregador).");
      }
      // o vendedor externo só cancela o dele; separar, despachar e entregar é com o escritório
      if (soDoVendedor(s) && e.para !== "cancelado") throw new ErroApi(403, "sem_permissao", "Quem anda com o pedido (separação, entrega) é o escritório.");
      if (!transicaoValida(p.status, e.para)) throw new ErroApi(409, "transicao_invalida", `Um pedido ${p.status.replace("_", " ")} não pode ir para ${e.para.replace("_", " ")}.`);
      if (e.para === "cancelado" && !e.motivo?.trim()) throw new ErroApi(422, "motivo", "Diga o motivo do cancelamento.");
      const ctl = a.controle();
      await tx.updateTable("pedido").set({ status: e.para, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc, ...(e.motivo ? { observacao: e.motivo } : {}) }).where("tenant_id", "=", s.tenantId).where("id", "=", id).execute();
      await historico(tx, s.tenantId, id, p.status, e.para, s.usuarioId);
    });
    return c.json({ id, status: e.para });
  });

  const EntradaFaturar = z.object({
    pagamentos: z.array(z.object({ forma: z.enum(FORMAS), valor: centavos.min(1), detalhe: z.string().max(100).optional() })).min(1).max(10),
    crediario: z.object({ parcelas: z.number().int().min(1).max(24), primeiro_vencimento: z.string(), intervalo: z.union([z.literal("mensal"), z.number().int().min(1).max(90)]).default("mensal") }).optional(),
    boleto: z.object({ prazos: z.array(z.number().int().min(0).max(365)).min(1).max(24) }).optional(),
    cpf_nota: z.string().optional(),
  });

  /** Produto de serviço da taxa de entrega (criado na primeira entrega cobrada). */
  async function produtoTaxaEntrega(tx: Tx, tenantId: string) {
    await travarSequencia(tx, "produto-taxa", tenantId);
    const ja = await tx.selectFrom("produto").select(["id", "codigo", "descricao", "unidade", "controla_estoque"]).where("tenant_id", "=", tenantId).where("codigo", "=", "TAXA-ENTREGA").where("apagado_em", "is", null).executeTakeFirst();
    if (ja) return ja;
    const id = uuidv7();
    await tx
      .insertInto("produto")
      .values({ id, tenant_id: tenantId, codigo: "TAXA-ENTREGA", descricao: "Taxa de entrega", tipo: "servico", unidade: "UN", por_peso: 0, preco: 0, custo: null, controla_estoque: 0, estoque_minimo: null, categoria_id: null, ncm: null, cest: null, modelo_tributario_id: null, ativo: 1, busca: "taxa de entrega", setor: null, no_cardapio: 0, ...a.controle() })
      .execute();
    return { id, codigo: "TAXA-ENTREGA", descricao: "Taxa de entrega", unidade: "UN", controla_estoque: 0 };
  }

  /** Faturar = gerar a venda com os preços do pedido (mesmas regras do caixa) e a taxa de entrega; dinheiro exige caixa aberto. */
  /** Fatura o pedido. `tela`: quem autoriza (o escritório fatura pela tela Pedidos; o delivery entregue, pela tela Delivery). */
  async function faturarPedido(tx: Tx, s: Sessao, id: string, e: z.infer<typeof EntradaFaturar>, tela: "pedidos" | "delivery" = "pedidos") {
    const p = await tx.selectFrom("pedido").selectAll().where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
    if (!p) throw naoEncontrado("Pedido");
    exigirTela(s.acesso, tela, p.loja_id);
    if (!transicaoValida(p.status, "faturado")) throw new ErroApi(409, "transicao_invalida", "Este pedido não pode ser faturado.");
    const itens = await tx.selectFrom("pedido_item as i").innerJoin("produto as pr", "pr.id", "i.produto_id").select(["i.produto_id", "i.codigo", "i.descricao", "i.unidade", "i.quantidade", "i.preco_unitario", "i.desconto", "i.total", "pr.controla_estoque"]).where("i.tenant_id", "=", s.tenantId).where("i.pedido_id", "=", id).orderBy("i.ordem").execute();
    const terminal = terminalLocal();
    const sessao = await sessaoAberta(tx, s.tenantId, s.usuarioId, p.loja_id, terminal);
    if (!sessao && e.pagamentos.some((x) => x.forma === "dinheiro")) throw new ErroApi(409, "caixa_fechado", "Para receber em dinheiro, abra o caixa.");
    // preço e desconto do pedido (congelados); o desconto já foi autorizado quando o pedido foi feito
    const entrada: (ItemEntrada & { produto: { id: string; codigo: string; descricao: string; unidade: string; controla_estoque: number } })[] = itens.map((i) => ({
      produto: { id: i.produto_id, codigo: i.codigo, descricao: i.descricao, unidade: i.unidade, controla_estoque: i.controla_estoque },
      precoUnitario: i.preco_unitario,
      quantidade: i.quantidade,
      desconto: i.desconto,
    }));
    // frete cobrado do cliente (entrega da loja ou envio por transportadora, ex.: loja online) entra na venda
    if (p.entrega === 1 && p.taxa_entrega > 0 && (p.transporte ?? "entrega") !== "retira") entrada.push({ produto: await produtoTaxaEntrega(tx, s.tenantId), precoUnitario: p.taxa_entrega, quantidade: 1000, desconto: 0 });
    const vendaId = uuidv7();
    const venda = await gravarVenda(a, tx, {
      tenantId: s.tenantId, usuarioId: s.usuarioId, loja: p.loja_id, terminal, sessaoId: sessao?.id ?? null, id: vendaId, itens: entrada, desconto: 0,
      pagamentos: e.pagamentos, clienteId: p.cliente_id, cpfNota: e.cpf_nota?.replace(/\D/g, "") || null, crediario: e.crediario, boleto: e.boleto ?? (p.pagamento_json ? ((JSON.parse(p.pagamento_json) as { prazos?: number[] }).prazos?.length ? { prazos: (JSON.parse(p.pagamento_json) as { prazos: number[] }).prazos } : undefined) : undefined), origem: { tipo: "pedido", id },
    });
    const ctl = a.controle();
    await tx.updateTable("pedido").set({ status: "faturado", venda_id: vendaId, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("tenant_id", "=", s.tenantId).where("id", "=", id).execute();
    await historico(tx, s.tenantId, id, p.status, "faturado", s.usuarioId);
    return venda;
  }

  rota("POST", "/v1/pedidos/:id/faturar", { tela: "pedidos" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, EntradaFaturar);
    if (soDoVendedor(s)) throw new ErroApi(403, "sem_permissao", "Quem fatura o pedido é o escritório. O seu pedido já está na fila dele.");
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const p = await tx.selectFrom("pedido").select(["via", "pagamento_json"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).executeTakeFirst();
      // pago pelo site: fatura sozinho ao enviar/entregar (com a forma do pagamento); faturar à mão cobraria de novo
      if (p?.via === "online" && (JSON.parse(p.pagamento_json ?? "{}") as { forma?: string }).forma === "online") throw new ErroApi(409, "pedido_online", "Pedido pago pela loja online: ele fatura sozinho quando você marcar o envio ou a entrega.");
      return faturarPedido(tx, s, id, e);
    });
    return c.json(r, 201);
  });

  /** Quanto de cada produto está reservado por pedidos em andamento (para o estoque disponível). */
  rota("GET", "/v1/estoque/reservas", { tela: "estoque" }, async (c) => {
    const s = c.get("sessao");
    const loja = c.req.query("loja") ?? s.acesso.lojas[0];
    if (!loja) throw new ErroApi(422, "escolher_loja", "Escolha a loja.");
    const r = await a.emTenant(s.tenantId, (tx) => reservas(tx, s.tenantId, loja));
    return c.json(Object.fromEntries(r));
  });

  return {
    faturarPedido,
    historico,
    /** PDF do orçamento ou do pedido (envio por e-mail). */
    async pdf(tenantId: string, tipo: "pedido" | "orcamento", id: string) {
      return a.emTenant(tenantId, async (tx) => {
        const r = await detalhe(tx, tenantId, tipo, id);
        if (!r) return null;
        const det = r as unknown as { numero: number; total: number; taxa_entrega?: number; cliente: { id: string } | null; loja_id: string };
        return { pdf: await pdfDocumento(tx, tenantId, tipo, r), numero: det.numero, total: det.total + (det.taxa_entrega ?? 0), clienteId: det.cliente?.id ?? null, lojaId: det.loja_id };
      });
    },
    /** Orçamento montado pela IA do atendimento (spec 88 §5): preço do cadastro, sem desconto; validade da loja. */
    async criarOrcamentoCanal(tx: Tx, o: { tenantId: string; loja: string; usuarioId: string; itens: { produto_id: string; quantidade: number }[]; clienteId: string | null; observacao: string; validadeDias?: number }) {
      const { entrada, totais } = await precificar(tx, o.tenantId, o.itens, 0);
      const id = uuidv7();
      const numero = await proximoNumero(tx, "orcamento", o.tenantId, o.loja);
      await tx
        .insertInto("orcamento")
        .values({ id, tenant_id: o.tenantId, loja_id: o.loja, numero, cliente_id: o.clienteId, vendedor_id: o.usuarioId, status: "aberto", validade: somarDiasIso(hoje(), o.validadeDias ?? 7), subtotal: totais.subtotal, desconto: 0, total: totais.total, observacao: o.observacao.slice(0, 500), pedido_id: null, momento: a.agora(), ...a.controle() })
        .execute();
      await gravarItens(tx, "orcamento_item", "orcamento_id", id, o.tenantId, entrada, totais);
      return { id, numero, total: totais.total, itens: entrada.map((x) => ({ descricao: x.produto.descricao, quantidade: x.quantidade })) };
    },
    /** Pedido anotado fora da tela (atendente do WhatsApp/Instagram): entra como "aberto" para a loja confirmar. */
    async criarPedidoCanal(tx: Tx, o: { tenantId: string; loja: string; usuarioId: string; itens: { produto_id: string; quantidade: number; adicionais?: string[] | undefined }[]; entrega: boolean; endereco: string | null; observacao: string; clienteId: string | null; taxaEntrega?: number }) {
      const { entrada, totais } = await precificar(tx, o.tenantId, o.itens, 0);
      const id = uuidv7();
      const numero = await proximoNumero(tx, "pedido", o.tenantId, o.loja);
      await tx
        .insertInto("pedido")
        .values({ id, tenant_id: o.tenantId, loja_id: o.loja, numero, orcamento_id: null, cliente_id: o.clienteId, vendedor_id: o.usuarioId, status: "aberto", entrega: o.entrega ? 1 : 0, endereco: o.endereco, taxa_entrega: o.entrega ? (o.taxaEntrega ?? 0) : 0, subtotal: totais.subtotal, desconto: totais.descontoTotal, total: totais.total, observacao: o.observacao.slice(0, 500), previsto_para: null, venda_id: null, momento: a.agora(), ...a.controle() })
        .execute();
      await gravarItens(tx, "pedido_item", "pedido_id", id, o.tenantId, entrada, totais);
      await historico(tx, o.tenantId, id, null, "aberto", o.usuarioId);
      return { id, numero, total: totais.total, itens: entrada.map((e, n) => ({ descricao: e.produto.descricao, quantidade: e.quantidade, total: totais.itens[n]!.total })) };
    },
  };
}

export async function reservas(tx: Tx, tenantId: string, loja: string): Promise<Map<string, number>> {
  const r = await tx
    .selectFrom("pedido_item as i")
    .innerJoin("pedido as p", "p.id", "i.pedido_id")
    .select(["i.produto_id", sql<string>`coalesce(sum(i.quantidade), 0)`.as("q")])
    .where("p.tenant_id", "=", tenantId)
    .where("p.loja_id", "=", loja)
    .where("p.status", "in", RESERVA_ESTOQUE as StatusPedido[])
    // em rota já faturado: o estoque já saiu na venda, não reserva de novo
    .where("p.venda_id", "is", null)
    .where("p.apagado_em", "is", null)
    .groupBy("i.produto_id")
    .execute();
  return new Map(r.map((x) => [x.produto_id, Number(x.q)]));
}
