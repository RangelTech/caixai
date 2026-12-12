/**
 * Gancho do food na senha e chamada (spec 85 §3): só age quando a loja ligou o módulo no modelo "food".
 *  - pedido do totem → vira senha da fila Pedidos com o MESMO número da comanda (o que o cliente já viu no totem);
 *  - a cozinha marca o último item pronto → a senha é chamada no primeiro balcão de retirada e aparece em "Pronto" na TV.
 * Nunca lança erro para quem chamou: o pedido e a cozinha seguem iguais com o módulo desligado ou com qualquer dado faltando.
 */
import { codigoSenha, hojeEm, uuidv7 } from "@caixai/core";
import type { Armazem, Tx } from "@caixai/db";
import { randomBytes } from "node:crypto";

async function filaFood(tx: Tx, tenantId: string, loja: string) {
  const cf = await tx.selectFrom("fila_config").select(["modelo"]).where("tenant_id", "=", tenantId).where("loja_id", "=", loja).where("apagado_em", "is", null).executeTakeFirst();
  if (cf?.modelo !== "food") return null;
  return tx.selectFrom("fila").select(["id", "nome", "letra"]).where("tenant_id", "=", tenantId).where("loja_id", "=", loja).where("ativo", "=", 1).where("apagado_em", "is", null).orderBy("ordem").executeTakeFirst();
}

/** Pedido novo no totem: cria a senha com o número da comanda. Devolve o código (ex.: P042) ou null. */
export async function senhaDoPedidoFood(tx: Tx, a: Armazem, o: { tenantId: string; loja: string; comandaId: string; numero: number; nome: string | null }): Promise<string | null> {
  const f = await filaFood(tx, o.tenantId, o.loja);
  if (!f) return null;
  const dia = hojeEm("America/Sao_Paulo", a.agora());
  // o número da comanda não pode repetir uma senha emitida à mão no mesmo dia (a constraint aborta a transação do pedido)
  const repetida = await tx.selectFrom("fila_senha").select("id").where("tenant_id", "=", o.tenantId).where("fila_emissao_id", "=", f.id).where("dia", "=", dia).where("numero", "=", o.numero).executeTakeFirst();
  if (repetida) return null;
  const agora = a.agora();
  const codigo = codigoSenha(f.letra, o.numero);
  await tx
    .insertInto("fila_senha")
    .values({ id: uuidv7(), tenant_id: o.tenantId, loja_id: o.loja, fila_id: f.id, fila_emissao_id: f.id, dia, numero: o.numero, codigo, prioridade: "normal", status: "aguardando", nome: o.nome?.replace(/\s*\(viagem\)$/, "") || null, telefone: null, cliente_id: null, meio: "pedido", emitida_em: agora, entrou_fila_em: agora, chamada_em: null, chamadas: 0, ponto_id: null, ponto_nome: null, atendente_id: null, atendimento_em: null, encerrada_em: null, token_publico: randomBytes(12).toString("base64url"), historico_json: JSON.stringify([{ etapa: f.nome, em: agora }]), ref_tipo: "comanda", ref_id: o.comandaId, ...a.controle() })
    .execute();
  return codigo;
}

/** A cozinha mexeu num item: se todos os itens da comanda estão prontos, chama a senha do pedido no balcão de retirada. */
export async function pedidoProntoFood(tx: Tx, a: Armazem, tenantId: string, comandaId: string): Promise<void> {
  const s = await tx.selectFrom("fila_senha").select(["id", "loja_id", "chamadas"]).where("tenant_id", "=", tenantId).where("ref_tipo", "=", "comanda").where("ref_id", "=", comandaId).where("status", "=", "aguardando").executeTakeFirst();
  if (!s) return;
  const itens = await tx.selectFrom("comanda_item").select(["status"]).where("tenant_id", "=", tenantId).where("comanda_id", "=", comandaId).where("status", "!=", "cancelado").execute();
  if (!itens.length || !itens.every((i) => i.status === "pronto" || i.status === "entregue")) return;
  const p = await tx.selectFrom("fila_ponto").select(["id", "nome"]).where("tenant_id", "=", tenantId).where("loja_id", "=", s.loja_id).where("ativo", "=", 1).where("apagado_em", "is", null).orderBy("ordem").executeTakeFirst();
  if (!p) return;
  const k = a.controle();
  await tx.updateTable("fila_senha").set({ status: "chamada", chamada_em: a.agora(), chamadas: s.chamadas + 1, ponto_id: p.id, ponto_nome: p.nome, atualizado_em: k.atualizado_em, versao: k.versao, origem: k.origem, sinc: k.sinc }).where("id", "=", s.id).execute();
}

/**
 * Check-in da agenda (spec 85 §9.1): o paciente/cliente chegou → senha na primeira fila da loja (qualquer modelo com o
 * módulo ligado), com o próximo número do dia. Uma senha por horário: chegar de novo não emite outra.
 */
export async function senhaDoCheckin(tx: Tx, a: Armazem, o: { tenantId: string; loja: string; agendamentoId: string; nome: string | null; telefone: string | null; clienteId: string | null }): Promise<string | null> {
  const cf = await tx.selectFrom("fila_config").select(["modelo"]).where("tenant_id", "=", o.tenantId).where("loja_id", "=", o.loja).where("apagado_em", "is", null).executeTakeFirst();
  if (!cf?.modelo) return null;
  const f = await tx.selectFrom("fila").select(["id", "nome", "letra"]).where("tenant_id", "=", o.tenantId).where("loja_id", "=", o.loja).where("ativo", "=", 1).where("apagado_em", "is", null).orderBy("ordem").executeTakeFirst();
  if (!f) return null;
  const dia = hojeEm("America/Sao_Paulo", a.agora());
  const ja = await tx.selectFrom("fila_senha").select("codigo").where("tenant_id", "=", o.tenantId).where("ref_tipo", "=", "agendamento").where("ref_id", "=", o.agendamentoId).where("dia", "=", dia).executeTakeFirst();
  if (ja) return ja.codigo;
  const ult = await tx.selectFrom("fila_senha").select((eb) => eb.fn.max("numero").as("n")).where("tenant_id", "=", o.tenantId).where("fila_emissao_id", "=", f.id).where("dia", "=", dia).executeTakeFirst();
  const numero = Number(ult?.n ?? 0) + 1;
  const agora = a.agora();
  const codigo = codigoSenha(f.letra, numero);
  await tx
    .insertInto("fila_senha")
    .values({ id: uuidv7(), tenant_id: o.tenantId, loja_id: o.loja, fila_id: f.id, fila_emissao_id: f.id, dia, numero, codigo, prioridade: "normal", status: "aguardando", nome: o.nome, telefone: o.telefone?.replace(/\D/g, "") || null, cliente_id: o.clienteId, meio: "agenda", emitida_em: agora, entrou_fila_em: agora, chamada_em: null, chamadas: 0, ponto_id: null, ponto_nome: null, atendente_id: null, atendimento_em: null, encerrada_em: null, token_publico: randomBytes(12).toString("base64url"), historico_json: JSON.stringify([{ etapa: f.nome, em: agora }]), ref_tipo: "agendamento", ref_id: o.agendamentoId, ...a.controle() })
    .execute();
  return codigo;
}

/** "Chamar no painel" do consultório: chama na TV a senha do horário (ponto escolhido ou o primeiro). Devolve o que a TV fala. */
export async function chamarSenhaDoHorario(tx: Tx, a: Armazem, o: { tenantId: string; agendamentoId: string; pontoId?: string | null; atendenteId: string }): Promise<{ codigo: string; ponto: string } | null> {
  const dia = hojeEm("America/Sao_Paulo", a.agora());
  const s = await tx.selectFrom("fila_senha").select(["id", "loja_id", "codigo", "chamadas", "status"]).where("tenant_id", "=", o.tenantId).where("ref_tipo", "=", "agendamento").where("ref_id", "=", o.agendamentoId).where("dia", "=", dia).executeTakeFirst();
  if (!s || s.status === "encerrada") return null;
  let q = tx.selectFrom("fila_ponto").select(["id", "nome"]).where("tenant_id", "=", o.tenantId).where("loja_id", "=", s.loja_id).where("ativo", "=", 1).where("apagado_em", "is", null);
  if (o.pontoId) q = q.where("id", "=", o.pontoId);
  const p = await q.orderBy("ordem").executeTakeFirst();
  if (!p) return null;
  const k = a.controle();
  await tx.updateTable("fila_senha").set({ status: "chamada", chamada_em: a.agora(), chamadas: s.chamadas + 1, ponto_id: p.id, ponto_nome: p.nome, atendente_id: o.atendenteId, atualizado_em: k.atualizado_em, versao: k.versao, origem: k.origem, sinc: k.sinc }).where("id", "=", s.id).execute();
  return { codigo: s.codigo, ponto: p.nome };
}
