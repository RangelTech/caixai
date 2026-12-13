/** Sacola do pedido (cardápio do QR, garçom e totem): mesma regra nos três. Quantidade em milésimos, preço em centavos. */

export interface ProdutoCardapio {
  id: string;
  /** código de barras/interno: o totem de varejo lê pelo leitor (spec 94 §3) */
  codigo?: string;
  descricao: string;
  preco: number;
  unidade: string;
  por_peso: boolean;
  /** Endereço da foto (cardápio/totem); null = sem foto. */
  foto?: string | null;
  /** Oferecer no totem antes de pagar (spec 99 §4.1). */
  oferta?: boolean;
  /** Extras pagos (bacon, queijo...). */
  adicionais?: { id: string; nome: string; preco: number; grupo?: string | null; grupo_min?: number | null; grupo_max?: number | null }[];
}

export interface GrupoCardapio {
  id: string;
  nome: string;
  produtos: ProdutoCardapio[];
}

export interface ItemSacola {
  produto: ProdutoCardapio;
  /** Unidades inteiras (o cardápio não vende por peso pelo celular). */
  qtd: number;
  obs: string;
  /** Adicionais escolhidos (o produto da linha já vem com nome e preço somados). */
  extras?: string[];
}

export type Sacola = ItemSacola[];

/** Soma 1 (ou o passo dado) ao produto; a mesma combinação produto+observação vira uma linha só. */
export function somar(s: Sacola, produto: ProdutoCardapio, passo = 1, obs = "", extras: string[] = []): Sacola {
  const chave = [...extras].sort().join(",");
  const i = s.findIndex((x) => x.produto.id === produto.id && x.obs === obs && [...(x.extras ?? [])].sort().join(",") === chave);
  if (i < 0) return passo > 0 ? [...s, { produto, qtd: passo, obs, ...(extras.length ? { extras } : {}) }] : s;
  const qtd = s[i]!.qtd + passo;
  return qtd <= 0 ? s.filter((_, k) => k !== i) : s.map((x, k) => (k === i ? { ...x, qtd } : x));
}

/** Quantas unidades do produto estão na sacola (todas as observações). */
export function quantidadeDe(s: Sacola, produtoId: string): number {
  return s.filter((x) => x.produto.id === produtoId).reduce((t, x) => t + x.qtd, 0);
}

export function obsDe(s: Sacola, indice: number, obs: string): Sacola {
  return s.map((x, k) => (k === indice ? { ...x, obs: obs.slice(0, 140) } : x));
}

export function totalSacola(s: Sacola): number {
  return s.reduce((t, x) => t + x.produto.preco * x.qtd, 0);
}

export function contarItens(s: Sacola): number {
  return s.reduce((t, x) => t + x.qtd, 0);
}

/** Formato da API: quantidade em milésimos. */
export function itensParaApi(s: Sacola): { produto_id: string; quantidade: number; obs?: string; adicionais?: string[] }[] {
  return s.map((x) => ({ produto_id: x.produto.id, quantidade: x.qtd * 1000, ...(x.obs.trim() ? { obs: x.obs.trim() } : {}), ...(x.extras?.length ? { adicionais: x.extras } : {}) }));
}

/** O produto com os adicionais escolhidos: nome "X-Burguer + Bacon" e preço somado (o servidor confere). */
export function comAdicionais<T extends { descricao: string; preco: number; adicionais?: ProdutoCardapio["adicionais"] }>(p: T, escolhidos: string[]): T {
  const ex = (p.adicionais ?? []).filter((a) => escolhidos.includes(a.id));
  if (!ex.length) return p;
  return { ...p, descricao: `${p.descricao} + ${ex.map((a) => a.nome).join(", ")}`, preco: p.preco + ex.reduce((t, a) => t + a.preco, 0) };
}

/** Tira uma unidade da última linha daquele produto (qualquer combinação de adicionais). */
export function tirarUm(s: Sacola, produtoId: string): Sacola {
  for (let i = s.length - 1; i >= 0; i--) {
    const x = s[i]!;
    if (x.produto.id === produtoId) return x.qtd <= 1 ? s.filter((_, k) => k !== i) : s.map((y, k) => (k === i ? { ...y, qtd: y.qtd - 1 } : y));
  }
  return s;
}

/** Procura no cardápio (sem acento, sem diferença de maiúscula). */
export function filtrarCardapio(grupos: GrupoCardapio[], termo: string): GrupoCardapio[] {
  const n = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const q = n(termo.trim());
  if (!q) return grupos;
  return grupos.map((g) => ({ ...g, produtos: g.produtos.filter((p) => n(p.descricao).includes(q)) })).filter((g) => g.produtos.length);
}

/** "há 5 min" para itens e mesas. */
export function haQuanto(momento: number, agora = Date.now()): string {
  const min = Math.max(0, Math.floor((agora - momento) / 60000));
  if (min < 1) return "agora";
  if (min < 60) return `há ${min} min`;
  const h = Math.floor(min / 60);
  return `há ${h}h${String(min % 60).padStart(2, "0")}`;
}

/** Unidades a partir dos milésimos da API ("2", "0,5"). */
export function qtdTela(mil: number): string {
  return (mil / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 3 });
}

/** Ofertas do totem antes de pagar (spec 99 §4.1): produtos marcados que ainda não estão na sacola, no máximo 3. */
export function ofertasPara(grupos: GrupoCardapio[], s: Sacola): ProdutoCardapio[] {
  const tem = new Set(s.map((i) => i.produto.id));
  return grupos.flatMap((g) => g.produtos).filter((p) => p.oferta && !tem.has(p.id) && !p.por_peso).slice(0, 3);
}
