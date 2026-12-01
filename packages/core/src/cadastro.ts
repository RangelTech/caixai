/**
 * Regras de cadastro (spec 67 §3): códigos de barras, etiqueta de balança, documentos, busca.
 * Tudo puro: roda igual no caixa offline e na nuvem.
 */
import type { Centavos, Milesimos } from "./dinheiro.js";

// ---------------- códigos de barras (GTIN) ----------------

/** Dígito verificador GTIN (módulo 10, pesos 3 e 1 a partir da direita). */
export function digitoGtin(semDigito: string): number {
  let soma = 0;
  for (let i = 0; i < semDigito.length; i++) {
    const d = Number(semDigito[semDigito.length - 1 - i]);
    soma += d * (i % 2 === 0 ? 3 : 1);
  }
  return (10 - (soma % 10)) % 10;
}

/** EAN-8, UPC-A (12), EAN-13 e GTIN-14 com dígito conferido. */
export function gtinValido(codigo: string): boolean {
  if (!/^\d+$/.test(codigo) || ![8, 12, 13, 14].includes(codigo.length)) return false;
  return digitoGtin(codigo.slice(0, -1)) === Number(codigo.at(-1));
}

/** Tira espaços e hífens; mantém só dígitos e letras (código interno pode ter letras). */
export function normalizarCodigo(c: string): string {
  return c.replace(/[\s.-]/g, "").toUpperCase();
}

// ---------------- etiqueta de balança ----------------

/**
 * Etiqueta da balança (EAN-13 começando com 2): `2` + código do produto + valor + dígito.
 * O valor é o preço total (centavos) ou o peso (gramas), conforme a balança está configurada.
 */
export interface LayoutBalanca {
  digitosCodigo: 4 | 5 | 6;
  valor: "preco" | "peso";
}

export const LAYOUT_BALANCA_PADRAO: LayoutBalanca = { digitosCodigo: 5, valor: "preco" };

export type LeituraBalanca = { codigoProduto: string; preco: Centavos; peso?: never } | { codigoProduto: string; peso: Milesimos; preco?: never };

export function lerEtiquetaBalanca(codigo: string, layout: LayoutBalanca = LAYOUT_BALANCA_PADRAO): LeituraBalanca | null {
  if (codigo.length !== 13 || codigo[0] !== "2" || !gtinValido(codigo)) return null;
  const cod = codigo.slice(1, 1 + layout.digitosCodigo);
  const valor = Number(codigo.slice(1 + layout.digitosCodigo, 12));
  if (!Number.isFinite(valor)) return null;
  // peso em gramas = milésimos de kg
  return layout.valor === "preco" ? { codigoProduto: cod, preco: valor } : { codigoProduto: cod, peso: valor };
}

// ---------------- documentos ----------------

export const soDigitos = (s: string) => s.replace(/\D/g, "");

export function cpfValido(cpf: string): boolean {
  const d = soDigitos(cpf);
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  const dv = (n: number) => {
    let s = 0;
    for (let i = 0; i < n; i++) s += Number(d[i]) * (n + 1 - i);
    const r = (s * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return dv(9) === Number(d[9]) && dv(10) === Number(d[10]);
}

export function cnpjValido(cnpj: string): boolean {
  const d = soDigitos(cnpj);
  if (d.length !== 14 || /^(\d)\1{13}$/.test(d)) return false;
  const dv = (n: number) => {
    const pesos = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const s = pesos.reduce((acc, p, i) => acc + p * Number(d[i]), 0);
    const r = s % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return dv(12) === Number(d[12]) && dv(13) === Number(d[13]);
}

export function documentoValido(doc: string): boolean {
  const d = soDigitos(doc);
  return d.length === 11 ? cpfValido(d) : d.length === 14 ? cnpjValido(d) : false;
}

// ---------------- busca ----------------

/** Texto de busca: minúsculo, sem acento, espaços simples. Gravado junto do produto/cliente. */
export function textoBusca(...partes: (string | null | undefined)[]): string {
  return partes
    .filter(Boolean)
    .join(" ")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

// ---------------- produto ----------------

export const UNIDADES = ["UN", "KG", "G", "L", "ML", "M", "M2", "M3", "CX", "PCT", "DZ", "PAR", "H"] as const;
export type Unidade = (typeof UNIDADES)[number];

export interface ProdutoEntrada {
  descricao: string;
  tipo: "produto" | "servico";
  unidade: string;
  porPeso: boolean;
  preco: Centavos;
  custo: Centavos | null;
  codigos: readonly string[];
  ncm: string | null;
}

export interface Problema {
  campo: string;
  mensagem: string;
}

export function validarProduto(p: ProdutoEntrada): Problema[] {
  const r: Problema[] = [];
  if (p.descricao.trim().length < 2) r.push({ campo: "descricao", mensagem: "Descreva o produto." });
  if (p.descricao.length > 120) r.push({ campo: "descricao", mensagem: "Descrição com até 120 letras." });
  if (!UNIDADES.includes(p.unidade as Unidade)) r.push({ campo: "unidade", mensagem: "Unidade inválida." });
  if (!Number.isSafeInteger(p.preco) || p.preco < 0) r.push({ campo: "preco", mensagem: "Preço inválido." });
  if (p.custo !== null && (!Number.isSafeInteger(p.custo) || p.custo < 0)) r.push({ campo: "custo", mensagem: "Custo inválido." });
  if (p.porPeso && !["KG", "G", "L", "ML", "M"].includes(p.unidade)) r.push({ campo: "unidade", mensagem: "Venda por peso precisa de unidade KG, G, L, ML ou M." });
  if (p.tipo === "servico" && p.porPeso) r.push({ campo: "porPeso", mensagem: "Serviço não é vendido por peso." });
  if (p.ncm !== null && !/^\d{8}$/.test(p.ncm)) r.push({ campo: "ncm", mensagem: "NCM tem 8 números." });
  const vistos = new Set<string>();
  for (const c of p.codigos) {
    const n = normalizarCodigo(c);
    if (!n) continue;
    if (vistos.has(n)) r.push({ campo: "codigos", mensagem: `Código repetido: ${n}` });
    vistos.add(n);
    if (/^\d+$/.test(n) && [8, 12, 13, 14].includes(n.length) && !gtinValido(n)) r.push({ campo: "codigos", mensagem: `Código de barras ${n} com dígito errado. Confira a leitura.` });
  }
  return r;
}

/** Margem em pontos-base (1% = 100) sobre o preço. Sem custo ou preço zero: null. */
export function margem(preco: Centavos, custo: Centavos | null): number | null {
  if (custo === null || preco <= 0) return null;
  return Math.round(((preco - custo) * 10_000) / preco);
}

// ---------------- estoque ----------------

export const TIPOS_MOVIMENTO = ["entrada", "venda", "ajuste", "inventario", "cancelamento", "devolucao", "transformacao"] as const;
export type TipoMovimento = (typeof TIPOS_MOVIMENTO)[number];

/** Sinal que cada tipo de movimento exige (o saldo é a soma, então o sinal é a regra). */
export function validarMovimento(tipo: string, quantidade: number): string | null {
  if (!TIPOS_MOVIMENTO.includes(tipo as TipoMovimento)) return "Tipo de movimento inválido.";
  if (!Number.isSafeInteger(quantidade) || quantidade === 0) return "Quantidade inválida.";
  if ((tipo === "entrada" || tipo === "cancelamento" || tipo === "devolucao") && quantidade < 0) return "Entrada, cancelamento e devolução somam ao estoque.";
  if (tipo === "venda" && quantidade > 0) return "Venda tira do estoque.";
  return null;
}
