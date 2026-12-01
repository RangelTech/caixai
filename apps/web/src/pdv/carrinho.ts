import { calcularVenda, precoNaQuantidade, type Totais } from "@caixai/core";

/** Produto como o caixa conhece (vem de /v1/pdv/produto). */
export interface ProdutoCaixa {
  id: string;
  codigo: string;
  descricao: string;
  unidade: string;
  por_peso: boolean;
  preco: number;
  /** Atacado: a partir de atacado_min (milésimos) sai por preco_atacado. */
  preco_atacado?: number | null;
  atacado_min?: number | null;
  /** Miniatura da busca (só online). */
  foto?: string | null;
  adicionais?: { id: string; nome: string; preco: number; grupo?: string | null; grupo_min?: number | null; grupo_max?: number | null }[];
}

export interface ItemCarrinho {
  chave: string;
  produto: ProdutoCaixa;
  quantidade: number;
  /** Etiqueta da balança lida (o servidor confere e usa o preço/peso dela). */
  etiqueta?: string;
  /** Total da etiqueta de preço. */
  totalFixo?: number;
  /** Adicionais escolhidos (o produto da linha já vem com nome e preço somados). */
  extras?: string[];
}

export interface Carrinho {
  id: string;
  itens: ItemCarrinho[];
  desconto: number;
  cliente: { id: string; nome: string; disponivel: number; bloqueado: boolean } | null;
  cpfNota: string;
}

export type Acao =
  | { tipo: "adicionar"; produto: ProdutoCaixa; quantidade: number; etiqueta?: string; totalFixo?: number; extras?: string[] }
  | { tipo: "remover"; chave: string }
  | { tipo: "quantidade"; chave: string; quantidade: number }
  | { tipo: "desconto"; valor: number }
  | { tipo: "cliente"; cliente: Carrinho["cliente"] }
  | { tipo: "cpf"; cpf: string }
  | { tipo: "nova"; id: string };

export const carrinhoVazio = (id: string): Carrinho => ({ id, itens: [], desconto: 0, cliente: null, cpfNota: "" });

let seq = 0;
const novaChave = () => `i${Date.now().toString(36)}${(seq++).toString(36)}`;

export function reduzir(c: Carrinho, a: Acao): Carrinho {
  switch (a.tipo) {
    case "adicionar": {
      // mesmo produto por unidade, sem etiqueta: soma na linha que já existe (o último item lido fica no fim)
      if (!a.produto.por_peso && !a.etiqueta) {
        const chave = [...(a.extras ?? [])].sort().join(",");
        const i = c.itens.findIndex((x) => x.produto.id === a.produto.id && !x.etiqueta && [...(x.extras ?? [])].sort().join(",") === chave);
        if (i >= 0) {
          const atual = c.itens[i]!;
          const resto = c.itens.filter((_, n) => n !== i);
          return { ...c, itens: [...resto, { ...atual, quantidade: atual.quantidade + a.quantidade }] };
        }
      }
      const item: ItemCarrinho = { chave: novaChave(), produto: a.produto, quantidade: a.quantidade, ...(a.etiqueta ? { etiqueta: a.etiqueta } : {}), ...(a.totalFixo !== undefined ? { totalFixo: a.totalFixo } : {}), ...(a.extras?.length ? { extras: a.extras } : {}) };
      return { ...c, itens: [...c.itens, item] };
    }
    case "remover":
      return { ...c, itens: c.itens.filter((x) => x.chave !== a.chave), desconto: c.itens.length <= 1 ? 0 : c.desconto };
    case "quantidade":
      return { ...c, itens: c.itens.map((x) => (x.chave === a.chave && !x.etiqueta ? { ...x, quantidade: a.quantidade } : x)) };
    case "desconto":
      return { ...c, desconto: Math.max(0, a.valor) };
    case "cliente":
      return { ...c, cliente: a.cliente };
    case "cpf":
      return { ...c, cpfNota: a.cpf };
    case "nova":
      return carrinhoVazio(a.id);
  }
}

/** Mesmo cálculo do servidor, para a tela mostrar o total certo antes de enviar. */
export function totais(c: Carrinho): Totais | null {
  if (!c.itens.length) return null;
  try {
    return calcularVenda(
      c.itens.map((i) => ({ precoUnitario: precoDoItem(i), quantidade: i.quantidade, ...(i.totalFixo !== undefined ? { totalFixo: i.totalFixo } : {}) })),
      c.desconto,
    );
  } catch {
    return calcularVenda(c.itens.map((i) => ({ precoUnitario: precoDoItem(i), quantidade: i.quantidade, ...(i.totalFixo !== undefined ? { totalFixo: i.totalFixo } : {}) })));
  }
}

/** "3*7894900011517" → 3 unidades do código; "0,5*1" → meio kg do código 1. Sem "*": quantidade padrão. */
export function lerEntrada(texto: string, quantidadePadrao = 1000): { codigo: string; quantidade: number } | null {
  const t = texto.trim();
  if (!t) return null;
  const m = /^(\d+(?:[.,]\d{1,3})?)\s*[*xX]\s*(\S+)$/.exec(t);
  if (m) {
    const q = Math.round(Number(m[1]!.replace(",", ".")) * 1000);
    return q > 0 ? { codigo: m[2]!, quantidade: q } : null;
  }
  return { codigo: t, quantidade: quantidadePadrao };
}

/** Corpo do POST /v1/vendas a partir do carrinho e dos pagamentos. */
export function corpoVenda(
  c: Carrinho,
  pagamentos: { forma: string; valor: number }[],
  extras: { crediario?: { parcelas: number; primeiro_vencimento: string }; autorizacao?: { usuario_id: string; pin: string }; receitas?: unknown[] } = {},
) {
  return {
    id: c.id,
    itens: c.itens.map((i) => (i.etiqueta ? { produto_id: i.produto.id, etiqueta: i.etiqueta } : { produto_id: i.produto.id, quantidade: i.quantidade, ...(i.extras?.length ? { adicionais: i.extras } : {}) })),
    desconto: c.desconto,
    pagamentos,
    ...(c.cliente ? { cliente_id: c.cliente.id } : {}),
    ...(c.cpfNota.trim() ? { cpf_nota: c.cpfNota } : {}),
    ...extras,
  };
}

/** Preço unitário do item no carrinho: atacado pela quantidade (com adicionais, o preço já é o montado). */
export function precoDoItem(i: ItemCarrinho): number {
  return i.extras?.length || i.totalFixo !== undefined ? i.produto.preco : precoNaQuantidade(i.produto, i.quantidade);
}
