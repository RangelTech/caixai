/**
 * Regras da venda (spec 67 §14): totais, desconto, pagamentos, troco, crediário.
 * Puro: o caixa offline e a nuvem calculam igual, centavo por centavo.
 */
import { ErroValor, percentual, ratear, totalItem, type Centavos, type Milesimos } from "./dinheiro.js";

export const FORMAS = ["dinheiro", "pix", "cartao_credito", "cartao_debito", "crediario", "boleto", "outro", "vale_refeicao", "vale_alimentacao", "cheque", "vale_troca"] as const;
export type Forma = (typeof FORMAS)[number];

export const NOME_FORMA: Record<Forma, string> = {
  dinheiro: "Dinheiro",
  pix: "Pix",
  cartao_credito: "Cartão de crédito",
  cartao_debito: "Cartão de débito",
  crediario: "Crediário",
  boleto: "Boleto",
  outro: "Outro",
  vale_refeicao: "Vale-refeição",
  vale_alimentacao: "Vale-alimentação",
  cheque: "Cheque",
  vale_troca: "Vale-troca",
};

/** Prazos de boleto mais usados (dias depois da venda). O vendedor também digita os seus (ex.: 10/20/35). */
export const PRAZOS_COMUNS: readonly { nome: string; dias: number[] }[] = [
  { nome: "À vista (7 dias)", dias: [7] },
  { nome: "15 dias", dias: [15] },
  { nome: "15/30", dias: [15, 30] },
  { nome: "28 dias", dias: [28] },
  { nome: "30 dias", dias: [30] },
  { nome: "30/60", dias: [30, 60] },
  { nome: "30/60/90", dias: [30, 60, 90] },
  { nome: "28/56/84", dias: [28, 56, 84] },
];

/** "30/60/90" ou "10, 20" -> [30, 60, 90]: dias crescentes de 1 a 365, no máximo 24 parcelas. */
export function lerPrazos(t: string): number[] | null {
  const d = t.split(/[\s/,;+-]+/).filter(Boolean).map(Number);
  if (!d.length || d.length > 24 || d.some((x) => !Number.isInteger(x) || x < 0 || x > 365)) return null;
  for (let i = 1; i < d.length; i++) if (d[i]! <= d[i - 1]!) return null;
  return d;
}

/** Parcelas do boleto pelos prazos (dias a partir da data base, AAAA-MM-DD). Centavos que sobram vão nas primeiras. */
export function parcelasPorPrazos(valor: Centavos, dias: readonly number[], base: string): Parcela[] {
  if (!dias.length || dias.length > 24) throw new ErroVenda("parcelas", "De 1 a 24 parcelas.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(base)) throw new ErroVenda("vencimento", "Data base inválida.");
  const valores = ratear(valor, dias.map(() => 1));
  return valores.map((v, i) => ({ numero: i + 1, vencimento: somarDias(base, dias[i]!), valor: v }));
}

/**
 * Preço de atacado: a partir de `atacado_min` (milésimos) o item sai por `preco_atacado`. Vale no caixa, no pedido
 * e no orçamento (mesma regra nos três). Sem atacado configurado, ou atacado mais caro que o varejo, fica o preço normal.
 */
export function precoNaQuantidade(p: { preco: number; preco_atacado?: number | null; atacado_min?: number | null }, quantidade: number): number {
  if (p.preco_atacado == null || !p.atacado_min || p.atacado_min <= 0 || p.preco_atacado >= p.preco) return p.preco;
  return quantidade >= p.atacado_min ? p.preco_atacado : p.preco;
}

export interface ItemEntrada {
  precoUnitario: Centavos;
  quantidade: Milesimos;
  /** Desconto em centavos no item (já em valor, não em %). */
  desconto?: Centavos;
  /** Total fixo (etiqueta de balança com preço): o total é este, não preço × quantidade. */
  totalFixo?: Centavos;
}

export interface ItemCalculado {
  bruto: Centavos;
  descontoItem: Centavos;
  /** Parte do desconto da venda que cabe a este item (para a nota fiscal). */
  descontoRateado: Centavos;
  total: Centavos;
}

export interface Totais {
  itens: ItemCalculado[];
  subtotal: Centavos;
  descontoItens: Centavos;
  descontoVenda: Centavos;
  descontoTotal: Centavos;
  total: Centavos;
}

export class ErroVenda extends Error {
  constructor(
    public readonly codigo: string,
    mensagem: string,
  ) {
    super(mensagem);
    this.name = "ErroVenda";
  }
}

export function calcularVenda(itens: readonly ItemEntrada[], descontoVenda: Centavos = 0): Totais {
  if (itens.length === 0) throw new ErroVenda("sem_itens", "A venda não tem itens.");
  if (!Number.isSafeInteger(descontoVenda) || descontoVenda < 0) throw new ErroValor("desconto da venda inválido");
  const brutos = itens.map((i, n) => {
    if (i.quantidade <= 0) throw new ErroVenda("quantidade", `Quantidade inválida no item ${n + 1}.`);
    if (i.precoUnitario < 0) throw new ErroVenda("preco", `Preço inválido no item ${n + 1}.`);
    const bruto = i.totalFixo ?? totalItem(i.precoUnitario, i.quantidade);
    const d = i.desconto ?? 0;
    if (d < 0 || d > bruto) throw new ErroVenda("desconto_item", `Desconto maior que o item ${n + 1}.`);
    return { bruto, d };
  });
  const subtotal = brutos.reduce((a, b) => a + b.bruto, 0);
  const descontoItens = brutos.reduce((a, b) => a + b.d, 0);
  const liquido = subtotal - descontoItens;
  if (descontoVenda > liquido) throw new ErroVenda("desconto", "Desconto maior que a venda.");
  const rateio = ratear(descontoVenda, brutos.map((b) => b.bruto - b.d));
  const calc = brutos.map((b, n) => ({ bruto: b.bruto, descontoItem: b.d, descontoRateado: rateio[n] ?? 0, total: b.bruto - b.d - (rateio[n] ?? 0) }));
  return { itens: calc, subtotal, descontoItens, descontoVenda, descontoTotal: descontoItens + descontoVenda, total: liquido - descontoVenda };
}

/** Desconto em % (pontos-base) convertido em centavos sobre um valor. */
export const descontoPercentual = (valor: Centavos, pontosBase: number): Centavos => percentual(valor, pontosBase);

/** O desconto total passou do teto (em pontos-base sobre o subtotal)? Aí precisa de autorização. */
export function exigeAutorizacaoDesconto(t: Totais, tetoPontosBase: number): boolean {
  if (t.descontoTotal === 0) return false;
  return t.descontoTotal * 10_000 > t.subtotal * tetoPontosBase;
}

export interface PagamentoEntrada {
  forma: Forma;
  valor: Centavos;
}

/**
 * Confere os pagamentos de uma venda: soma cobre o total, troco só do dinheiro,
 * formas sem troco não passam do que falta (ninguém passa cartão a mais).
 */
export function conferirPagamentos(total: Centavos, pagamentos: readonly PagamentoEntrada[]): { troco: Centavos; recebido: Centavos } {
  if (pagamentos.length === 0) throw new ErroVenda("sem_pagamento", "Escolha a forma de pagamento.");
  let semDinheiro = 0;
  let dinheiro = 0;
  for (const p of pagamentos) {
    if (!FORMAS.includes(p.forma)) throw new ErroVenda("forma", "Forma de pagamento inválida.");
    if (!Number.isSafeInteger(p.valor) || p.valor <= 0) throw new ErroVenda("valor_pagamento", "Valor de pagamento inválido.");
    if (p.forma === "dinheiro") dinheiro += p.valor;
    else semDinheiro += p.valor;
  }
  if (semDinheiro > total) throw new ErroVenda("excesso", "Cartão, Pix e crediário não podem passar do total da venda.");
  const recebido = semDinheiro + dinheiro;
  if (recebido < total) throw new ErroVenda("falta", `Falta receber ${((total - recebido) / 100).toFixed(2).replace(".", ",")}.`);
  const troco = recebido - total;
  if (troco > dinheiro) throw new ErroVenda("troco", "Troco maior que o dinheiro recebido.");
  return { troco, recebido };
}

/** Quanto de cada pagamento fica no caixa (dinheiro descontado o troco). */
export function valorEfetivo(pagamentos: readonly PagamentoEntrada[], troco: Centavos): Map<Forma, Centavos> {
  const m = new Map<Forma, Centavos>();
  for (const p of pagamentos) m.set(p.forma, (m.get(p.forma) ?? 0) + p.valor);
  if (troco > 0) m.set("dinheiro", (m.get("dinheiro") ?? 0) - troco);
  return m;
}

// ---------------- crediário ----------------

export interface Parcela {
  numero: number;
  vencimento: string; // AAAA-MM-DD
  valor: Centavos;
}

function somarDias(iso: string, dias: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

function somarMeses(iso: string, meses: number): string {
  const [a, m, d] = iso.split("-").map(Number) as [number, number, number];
  const alvo = new Date(Date.UTC(a, m - 1 + meses, 1, 12));
  const ultimoDia = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0, 12)).getUTCDate();
  alvo.setUTCDate(Math.min(d, ultimoDia)); // 31/01 + 1 mês = 28 ou 29/02
  return alvo.toISOString().slice(0, 10);
}

/**
 * Parcelas do crediário. O resto de centavos vai para as primeiras parcelas.
 * Intervalo "mensal" mantém o dia (com ajuste de fim de mês); número = dias corridos.
 */
export function parcelasCrediario(valor: Centavos, quantidade: number, primeiroVencimento: string, intervalo: "mensal" | number = "mensal"): Parcela[] {
  if (!Number.isInteger(quantidade) || quantidade < 1 || quantidade > 24) throw new ErroVenda("parcelas", "De 1 a 24 parcelas.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(primeiroVencimento)) throw new ErroVenda("vencimento", "Data de vencimento inválida.");
  const valores = ratear(valor, Array.from({ length: quantidade }, () => 1));
  return valores.map((v, i) => ({
    numero: i + 1,
    vencimento: intervalo === "mensal" ? somarMeses(primeiroVencimento, i) : somarDias(primeiroVencimento, i * intervalo),
    valor: v,
  }));
}

/** Pode comprar no crediário? Devolve o motivo da recusa ou null. */
export function conferirCrediario(c: { bloqueado: boolean; limite: Centavos; emAberto: Centavos }, valor: Centavos): string | null {
  if (c.bloqueado) return "Cliente bloqueado para o crediário.";
  if (c.limite <= 0) return "Cliente sem limite de crédito.";
  const disponivel = c.limite - c.emAberto;
  if (valor > disponivel) return `Limite insuficiente: disponível ${(Math.max(disponivel, 0) / 100).toFixed(2).replace(".", ",")}.`;
  return null;
}

// ---------------- caixa do dia ----------------

export interface ResumoCaixa {
  abertura: Centavos;
  suprimentos: Centavos;
  sangrias: Centavos;
  porForma: Record<Forma, Centavos>;
  /** Dinheiro que deve estar na gaveta. */
  dinheiroEsperado: Centavos;
}

export function resumoCaixa(abertura: Centavos, movimentos: readonly { tipo: "sangria" | "suprimento"; valor: Centavos }[], recebimentos: readonly { forma: Forma; valor: Centavos }[]): ResumoCaixa {
  const porForma = Object.fromEntries(FORMAS.map((f) => [f, 0])) as Record<Forma, Centavos>;
  for (const r of recebimentos) porForma[r.forma] += r.valor;
  const suprimentos = movimentos.filter((m) => m.tipo === "suprimento").reduce((a, m) => a + m.valor, 0);
  const sangrias = movimentos.filter((m) => m.tipo === "sangria").reduce((a, m) => a + m.valor, 0);
  return { abertura, suprimentos, sangrias, porForma, dinheiroEsperado: abertura + suprimentos - sangrias + porForma.dinheiro };
}
