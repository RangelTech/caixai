/**
 * Fluxo comercial (spec 67 §21.1): orçamento → pedido → venda → nota.
 * O status do pedido só anda por transição válida, igual no caixa e na nuvem.
 */

export const STATUS_PEDIDO = ["aberto", "em_separacao", "pronto", "em_rota", "faturado", "entregue", "cancelado"] as const;
export type StatusPedido = (typeof STATUS_PEDIDO)[number];

export const NOME_STATUS_PEDIDO: Record<StatusPedido, string> = {
  aberto: "Aberto",
  em_separacao: "Em separação",
  pronto: "Pronto",
  em_rota: "Em rota",
  faturado: "Faturado",
  entregue: "Entregue",
  cancelado: "Cancelado",
};

const TRANSICOES: Record<StatusPedido, readonly StatusPedido[]> = {
  aberto: ["em_separacao", "pronto", "faturado", "cancelado"],
  em_separacao: ["pronto", "aberto", "faturado", "cancelado"],
  pronto: ["faturado", "em_rota", "em_separacao", "cancelado"],
  // em rota antes de faturar (delivery: fatura na volta) ou depois (pedido faturado saindo para entrega)
  em_rota: ["faturado", "entregue", "pronto", "cancelado"],
  faturado: ["em_rota", "entregue"],
  entregue: [],
  cancelado: [],
};

export function transicaoValida(de: string, para: string): boolean {
  return (TRANSICOES as Record<string, readonly string[]>)[de]?.includes(para) ?? false;
}

/** Próximo passo natural (o botão principal da tela). */
export function proximoStatus(s: StatusPedido, entrega: boolean): StatusPedido | null {
  if (s === "aberto") return "em_separacao";
  if (s === "em_separacao") return "pronto";
  if (s === "pronto") return "faturado";
  if (s === "faturado") return entrega ? "em_rota" : "entregue";
  if (s === "em_rota") return "entregue";
  return null;
}

/** Pedido nesses status segura o estoque (reserva), sem movimentar: a baixa só acontece ao faturar. */
export const RESERVA_ESTOQUE: readonly StatusPedido[] = ["aberto", "em_separacao", "pronto", "em_rota"];

/** Orçamento vale até a data (inclusive). */
export function orcamentoValido(validade: string, hoje: string): boolean {
  return hoje <= validade;
}

export function somarDiasIso(iso: string, dias: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}
