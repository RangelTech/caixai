import { insumosDaVenda } from "../rotas/composicao.js";
import { conferirReceitasVenda, regrasFarmacia, saidasPorLote, type ReceitaVenda } from "./farmaciaVenda.js";
import { ErroVenda, calcularVenda, conferirCrediario, conferirPagamentos, parcelasCrediario, uuidv7, type Forma, type ItemEntrada, type Totais, parcelasPorPrazos } from "@caixai/core";
import { travarSequencia } from "./trava.js";
import type { Armazem, Tx } from "@caixai/db";
import { sql } from "kysely";
import { ErroApi } from "../erros.js";
import { emAbertoPorCliente } from "./caixa.js";
import { auditar } from "./empresa.js";
import { debitarVales } from "../rotas/trocas.js";

/** Venda completa (itens, pagamentos, parcelas, operador, cliente) para tela, cupom e nota. */
export async function detalheVenda(tx: Tx, tenantId: string, id: string) {
  const v = await tx.selectFrom("venda").selectAll().where("tenant_id", "=", tenantId).where("id", "=", id).executeTakeFirst();
  if (!v) return null;
  const itens = await tx.selectFrom("venda_item").select(["id", "ordem", "produto_id", "codigo", "descricao", "unidade", "quantidade", "preco_unitario", "desconto", "total"]).where("tenant_id", "=", tenantId).where("venda_id", "=", id).orderBy("ordem").execute();
  const pagamentos = await tx.selectFrom("pagamento").select(["forma", "valor", "detalhe"]).where("tenant_id", "=", tenantId).where("venda_id", "=", id).execute();
  const titulos = await tx.selectFrom("titulo_receber").select(["parcela", "parcelas", "vencimento", "valor", "status"]).where("tenant_id", "=", tenantId).where("origem_id", "=", id).orderBy("parcela").execute();
  const operador = await tx.selectFrom("usuario").select("nome").where("id", "=", v.operador_id).executeTakeFirst();
  const cliente = v.cliente_id ? await tx.selectFrom("cliente").select(["nome", "documento", "email", "telefone"]).where("id", "=", v.cliente_id).executeTakeFirst() : undefined;
  // nota de mercadoria (NFC-e/NF-e) e NFS-e dos serviços são separadas: venda mista tem as duas
  const notas = await tx.selectFrom("nota_fiscal").select(["id", "modelo", "numero", "serie", "chave", "status", "motivo"]).where("tenant_id", "=", tenantId).where("venda_id", "=", id).where("apagado_em", "is", null).orderBy("momento", "desc").execute();
  const nota = notas.find((n) => n.modelo !== 0);
  const nfse = notas.find((n) => n.modelo === 0);
  const tipos = itens.length ? await tx.selectFrom("produto").select(["id", "tipo"]).where("tenant_id", "=", tenantId).where("id", "in", itens.map((i) => i.produto_id)).execute() : [];
  const servicos = new Set(tipos.filter((t) => t.tipo === "servico").map((t) => t.id));
  const { versao: _v, sinc: _s, origem: _o, apagado_em: _a, ...limpo } = v;
  return {
    ...limpo, operador: operador?.nome ?? null, cliente: cliente ?? null, itens, pagamentos, titulos, nota: nota ?? null, nfse: nfse ?? null,
    tem_servico: itens.some((i) => servicos.has(i.produto_id)), tem_mercadoria: itens.some((i) => !servicos.has(i.produto_id)),
  };
}

export interface ItemVenda extends ItemEntrada {
  produto: { id: string; codigo: string; descricao: string; unidade: string; controla_estoque: number };
}

export interface NovaVenda {
  tenantId: string;
  usuarioId: string;
  loja: string;
  terminal: string | null;
  sessaoId: string | null;
  id: string;
  itens: ItemVenda[];
  desconto: number;
  pagamentos: { forma: Forma; valor: number; detalhe?: string | undefined }[];
  clienteId: string | null;
  cpfNota: string | null;
  crediario?: { parcelas: number; primeiro_vencimento: string; intervalo: "mensal" | number } | undefined;
  /** Boleto: prazos em dias a partir de hoje (ex.: [30, 60, 90]); cada parcela vira título "boleto a emitir". */
  boleto?: { prazos: number[] } | undefined;
  /** Chamado com os totais: devolve quem autorizou o desconto (ou null), ou lança se faltar autorização. */
  autorizarDesconto?: (t: Totais) => Promise<string | null>;
  /** De onde veio (pedido), para a trilha orçamento → pedido → venda → nota. */
  origem?: { tipo: "pedido"; id: string };
  /** Farmácia (spec 73 §8.5): receita de cada item que retém receita. */
  receitas?: ReceitaVenda[] | undefined;
}

const erroVenda = (e: unknown): never => {
  if (e instanceof ErroVenda) throw new ErroApi(422, e.codigo, e.message);
  throw e;
};

/**
 * Grava uma venda com todas as regras (totais, pagamentos, crediário, estoque, títulos).
 * Única porta de entrada: o caixa e o faturamento de pedido passam por aqui.
 */
export async function gravarVenda(a: Armazem, tx: Tx, n: NovaVenda) {
  let totais: Totais;
  let pagto: { troco: number };
  try {
    totais = calcularVenda(n.itens, n.desconto);
    pagto = conferirPagamentos(totais.total, n.pagamentos);
  } catch (err) {
    return erroVenda(err);
  }
  const autorizadoPor = n.autorizarDesconto ? await n.autorizarDesconto(totais) : null;

  const valorCrediario = n.pagamentos.filter((p) => p.forma === "crediario").reduce((x, p) => x + p.valor, 0);
  let parcelas: ReturnType<typeof parcelasCrediario> = [];
  if (valorCrediario > 0) {
    if (!n.clienteId) throw new ErroApi(422, "cliente_obrigatorio", "Consumidor final não compra no crediário: identifique o cliente.");
    if (!n.crediario) throw new ErroApi(422, "parcelas", "Informe as parcelas do crediário.");
    const cli = await tx.selectFrom("cliente").select(["id", "limite_credito", "bloqueado"]).where("tenant_id", "=", n.tenantId).where("id", "=", n.clienteId).where("apagado_em", "is", null).executeTakeFirst();
    if (!cli) throw new ErroApi(422, "cliente_inexistente", "Cliente não encontrado.");
    const aberto = (await emAbertoPorCliente(tx, n.tenantId, [cli.id])).get(cli.id) ?? 0;
    const recusa = conferirCrediario({ bloqueado: cli.bloqueado === 1, limite: cli.limite_credito, emAberto: aberto }, valorCrediario);
    if (recusa) throw new ErroApi(422, "crediario_recusado", recusa);
    try {
      parcelas = parcelasCrediario(valorCrediario, n.crediario.parcelas, n.crediario.primeiro_vencimento, n.crediario.intervalo);
    } catch (err) {
      return erroVenda(err);
    }
  }
  const valorBoleto = n.pagamentos.filter((p) => p.forma === "boleto").reduce((x, p) => x + p.valor, 0);
  let parcelasBoleto: ReturnType<typeof parcelasPorPrazos> = [];
  if (valorBoleto > 0) {
    if (!n.clienteId) throw new ErroApi(422, "cliente_obrigatorio", "Boleto precisa de um cliente (com CPF ou CNPJ).");
    const cli = await tx.selectFrom("cliente").select(["documento"]).where("tenant_id", "=", n.tenantId).where("id", "=", n.clienteId).where("apagado_em", "is", null).executeTakeFirst();
    if (!cli) throw new ErroApi(422, "cliente_inexistente", "Cliente não encontrado.");
    const doc = (cli.documento ?? "").replace(/\D/g, "");
    if (doc.length !== 11 && doc.length !== 14) throw new ErroApi(422, "cliente_sem_documento", "Para boleto, cadastre o CPF ou CNPJ do cliente.");
    try {
      parcelasBoleto = parcelasPorPrazos(valorBoleto, n.boleto?.prazos?.length ? n.boleto.prazos : [30], new Date(a.agora() - 3 * 3_600_000).toISOString().slice(0, 10));
    } catch (err) {
      return erroVenda(err);
    }
  }
  if (valorCrediario <= 0 && n.clienteId) {
    const cli = await tx.selectFrom("cliente").select("id").where("tenant_id", "=", n.tenantId).where("id", "=", n.clienteId).executeTakeFirst();
    if (!cli) throw new ErroApi(422, "cliente_inexistente", "Cliente não encontrado.");
  }

  await travarSequencia(tx, "venda", n.tenantId, n.loja, n.terminal);
  let qNumero = tx.selectFrom("venda").select(sql<string>`coalesce(max(numero), 0)`.as("n")).where("tenant_id", "=", n.tenantId).where("loja_id", "=", n.loja);
  qNumero = n.terminal ? qNumero.where("terminal_id", "=", n.terminal) : qNumero.where("terminal_id", "is", null);
  const numero = Number((await qNumero.executeTakeFirst())?.n ?? 0) + 1;
  const agora = a.agora();

  await tx
    .insertInto("venda")
    .values({
      id: n.id, tenant_id: n.tenantId, loja_id: n.loja, sessao_id: n.sessaoId, terminal_id: n.terminal, numero, operador_id: n.usuarioId, cliente_id: n.clienteId,
      status: "concluida", subtotal: totais.subtotal, desconto: totais.descontoTotal, total: totais.total, troco: pagto.troco, cpf_nota: n.cpfNota,
      autorizado_por: autorizadoPor, momento: agora, cancelada_em: null, cancelada_por: null, motivo_cancelamento: null, ...a.controle(),
    })
    .execute();
  for (const [i, it] of n.itens.entries()) {
    const calc = totais.itens[i]!;
    await tx
      .insertInto("venda_item")
      .values({ id: uuidv7(), tenant_id: n.tenantId, venda_id: n.id, ordem: i + 1, produto_id: it.produto.id, codigo: it.produto.codigo, descricao: it.produto.descricao, unidade: it.produto.unidade, quantidade: it.quantidade, preco_unitario: it.precoUnitario, desconto: calc.descontoItem + calc.descontoRateado, total: calc.total, ...a.controle() })
      .execute();
  }
  // baixa de estoque: produto com receita baixa os insumos (spec 73 §9.3); os outros, o próprio produto.
  // Farmácia (§8.5): produto com lote sai do lote que vence primeiro; lote vencido bloqueia; receita retida é gravada.
  const baixas = await insumosDaVenda(tx, n.tenantId, n.itens.map((it) => ({ produto_id: it.produto.id, descricao: it.produto.descricao, quantidade: it.quantidade, controla_estoque: it.produto.controla_estoque })));
  const regras = await regrasFarmacia(tx, n.tenantId, [...baixas.map((b) => b.produto_id), ...n.itens.map((i) => i.produto.id)]);
  const hojeBr = new Date(agora - 3 * 3_600_000).toISOString().slice(0, 10);
  conferirReceitasVenda(n.itens.map((i) => ({ produto_id: i.produto.id, descricao: i.produto.descricao })), regras, n.receitas, hojeBr);
  const lotesDoItem = new Map<string, string | null>();
  for (const b of baixas) {
    const descricao = n.itens.find((i) => i.produto.id === b.produto_id)?.produto.descricao ?? "Produto";
    const partes = regras.get(b.produto_id)?.controla_lote ? await saidasPorLote(tx, n.tenantId, n.loja, b.produto_id, descricao, b.quantidade, hojeBr) : [{ lote_id: null, quantidade: b.quantidade }];
    if (!lotesDoItem.has(b.produto_id)) lotesDoItem.set(b.produto_id, partes[0]?.lote_id ?? null);
    for (const p of partes)
      await tx
        .insertInto("estoque_mov")
        .values({ id: uuidv7(), tenant_id: n.tenantId, loja_id: n.loja, produto_id: b.produto_id, tipo: "venda", quantidade: -p.quantidade, custo_unitario: null, origem_tipo: n.origem?.tipo ?? "venda", origem_id: n.id, motivo: b.motivo, usuario_id: n.usuarioId, momento: agora, lote_id: p.lote_id, ...a.controle() })
        .execute();
  }
  for (const r of n.receitas ?? []) {
    const it = n.itens.find((i) => i.produto.id === r.produto_id);
    if (!it || !regras.get(r.produto_id)?.retem_receita) continue;
    await tx
      .insertInto("venda_receita")
      .values({ id: uuidv7(), tenant_id: n.tenantId, venda_id: n.id, produto_id: r.produto_id, lote_id: lotesDoItem.get(r.produto_id) ?? null, quantidade: it.quantidade, prescritor: r.prescritor.trim(), conselho: r.conselho, numero_conselho: r.numero_conselho.replace(/\D/g, ""), uf_conselho: r.uf_conselho, data_receita: r.data_receita, tipo_receita: r.tipo_receita ?? regras.get(r.produto_id)?.lista_344 ?? "", paciente: r.paciente.trim(), paciente_documento: r.paciente_documento ?? null, comprador: r.comprador ?? null, comprador_documento: r.comprador_documento ?? null, numero_notificacao: r.numero_notificacao || null, comprador_tipo_doc: r.comprador_tipo_doc ?? null, comprador_orgao: r.comprador_orgao ?? null, comprador_uf: r.comprador_uf ?? null, veterinario: r.veterinario ? 1 : 0, uso_prolongado: r.uso_prolongado == null ? null : r.uso_prolongado ? 1 : 0, paciente_idade: r.paciente_idade ?? null, paciente_unidade_idade: r.paciente_unidade_idade ?? null, paciente_sexo: r.paciente_sexo ?? null, cid: r.cid || null, momento: agora, ...a.controle() })
      .execute();
  }
  // vale-troca (spec 99 §8): confere código, validade e saldo e já desconta, na mesma transação da venda
  await debitarVales(a, tx, { tenantId: n.tenantId }, n.pagamentos);
  for (const p of n.pagamentos) await tx.insertInto("pagamento").values({ id: uuidv7(), tenant_id: n.tenantId, venda_id: n.id, forma: p.forma, valor: p.valor, detalhe: p.detalhe ?? null, ...a.controle() }).execute();
  for (const p of parcelas) {
    await tx
      .insertInto("titulo_receber")
      .values({ id: uuidv7(), tenant_id: n.tenantId, loja_id: n.loja, cliente_id: n.clienteId!, origem_tipo: "venda", origem_id: n.id, parcela: p.numero, parcelas: parcelas.length, vencimento: p.vencimento, valor: p.valor, status: "aberto", momento: agora, forma: null, ...a.controle() })
      .execute();
  }
  for (const p of parcelasBoleto) {
    await tx
      .insertInto("titulo_receber")
      .values({ id: uuidv7(), tenant_id: n.tenantId, loja_id: n.loja, cliente_id: n.clienteId!, origem_tipo: "venda", origem_id: n.id, parcela: p.numero, parcelas: parcelasBoleto.length, vencimento: p.vencimento, valor: p.valor, status: "aberto", momento: agora, forma: "boleto", boleto_status: "a_emitir", ...a.controle() })
      .execute();
  }
  if (autorizadoPor) await auditar(a, tx, { tenantId: n.tenantId, usuarioId: n.usuarioId, lojaId: n.loja, tela: "pdv", acao: "desconto_autorizado", entidade: "venda", entidadeId: n.id, autorizadoPor, depois: { desconto: totais.descontoTotal } });
  return (await detalheVenda(tx, n.tenantId, n.id))!;
}
