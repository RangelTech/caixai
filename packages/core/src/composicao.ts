/**
 * Produto que consome outro produto (spec 73 §9.3). Regras puras (sem banco), usadas pela API e pelo caixa instalado.
 *  - Receita: vender o hambúrguer baixa pão, carne, queijo (com a perda de preparo).
 *  - Rendimento/desmontagem: o quarto traseiro vira picanha, alcatra..., o que sobra é perda; o custo é rateado pelo peso
 *    vezes o fator de valor de cada corte.
 * Quantidades em milésimos (1000 = 1 un. ou 1 kg); percentuais em pontos-base (10000 = 100%); dinheiro em centavos.
 */

export interface ItemReceita {
  insumo_id: string;
  /** quanto do insumo vai em 1 unidade do produto (milésimos) */
  quantidade: number;
  /** perda de preparo (pontos-base): 1000 = 10% a mais do insumo */
  perda_bp?: number | null;
}

/** Quanto de cada insumo sai do estoque ao vender `quantidade` (milésimos) do produto. */
export function baixaDaReceita(receita: ItemReceita[], quantidade: number): { insumo_id: string; quantidade: number }[] {
  const por = new Map<string, number>();
  for (const r of receita) {
    const q = Math.round(((r.quantidade * quantidade) / 1000) * (1 + (r.perda_bp ?? 0) / 10_000));
    if (q > 0) por.set(r.insumo_id, (por.get(r.insumo_id) ?? 0) + q);
  }
  return [...por.entries()].map(([insumo_id, q]) => ({ insumo_id, quantidade: q }));
}

/** Custo de 1 unidade do produto pela receita (centavos), ou null se algum insumo não tem custo. */
export function custoDaReceita(receita: ItemReceita[], custos: Map<string, number | null>): number | null {
  let t = 0;
  for (const r of receita) {
    const c = custos.get(r.insumo_id);
    if (c === null || c === undefined) return null;
    t += (c * r.quantidade * (1 + (r.perda_bp ?? 0) / 10_000)) / 1000;
  }
  return Math.round(t);
}

export interface ErroComposicao {
  erro: string;
}

/** Confere a receita: sem o próprio produto, sem insumo repetido, quantidade positiva. */
export function conferirReceita(produtoId: string, receita: ItemReceita[]): string | null {
  const vistos = new Set<string>();
  for (const r of receita) {
    if (r.insumo_id === produtoId) return "O produto não pode ser insumo dele mesmo.";
    if (vistos.has(r.insumo_id)) return "Insumo repetido na receita: junte numa linha só.";
    vistos.add(r.insumo_id);
    if (!Number.isInteger(r.quantidade) || r.quantidade <= 0) return "Quantidade do insumo precisa ser maior que zero.";
    if (r.perda_bp != null && (r.perda_bp < 0 || r.perda_bp > 9000)) return "Perda entre 0% e 90%.";
  }
  return null;
}

export interface Destino {
  produto_id: string;
  /** quanto rendeu de fato (milésimos) */
  quantidade: number;
  /** peso do valor no rateio (pontos-base; 10000 = vale o mesmo por kg que a média) */
  fator_bp?: number | null;
  /** rendimento esperado (pontos-base da origem), para comparar */
  rendimento_bp?: number | null;
}

export interface ResultadoDesmontagem {
  destinos: { produto_id: string; quantidade: number; custo_unitario: number | null; rendimento_real_bp: number; rendimento_esperado_bp: number | null }[];
  quantidade_destinos: number;
  /** o que não virou produto (osso, sebo, quebra), na unidade da origem */
  perda: number;
  perda_bp: number;
  custo_total: number | null;
}

/**
 * Desmontagem: `quantidade` (milésimos) da origem com custo unitário `custoOrigem` (centavos por 1000) vira os destinos.
 * O custo total da origem é dividido entre os destinos proporcional a quantidade × fator; a perda não leva custo (o custo
 * dela fica embutido nos cortes, que é como o açougue precifica).
 */
export function desmontar(quantidade: number, custoOrigem: number | null, destinos: Destino[]): ResultadoDesmontagem {
  if (!Number.isInteger(quantidade) || quantidade <= 0) throw new Error("Quantidade da origem precisa ser maior que zero.");
  if (!destinos.length) throw new Error("Informe pelo menos um produto que saiu da desmontagem.");
  const soma = destinos.reduce((t, d) => t + d.quantidade, 0);
  if (destinos.some((d) => !Number.isInteger(d.quantidade) || d.quantidade <= 0)) throw new Error("Cada produto precisa de quantidade maior que zero.");
  if (soma > quantidade) throw new Error("Os produtos somam mais que a origem. Confira os pesos.");
  const custoTotal = custoOrigem === null ? null : Math.round((custoOrigem * quantidade) / 1000);
  const pesos = destinos.map((d) => d.quantidade * ((d.fator_bp ?? 10_000) / 10_000));
  const somaPesos = pesos.reduce((t, p) => t + p, 0) || 1;
  return {
    destinos: destinos.map((d, i) => ({
      produto_id: d.produto_id,
      quantidade: d.quantidade,
      // custo do destino por 1000 (1 kg/un.) = parte do custo total / quantidade
      custo_unitario: custoTotal === null ? null : Math.round(((custoTotal * pesos[i]!) / somaPesos / d.quantidade) * 1000),
      rendimento_real_bp: Math.round((d.quantidade / quantidade) * 10_000),
      rendimento_esperado_bp: d.rendimento_bp ?? null,
    })),
    quantidade_destinos: soma,
    perda: quantidade - soma,
    perda_bp: Math.round(((quantidade - soma) / quantidade) * 10_000),
    custo_total: custoTotal,
  };
}
