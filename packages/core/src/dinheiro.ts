/**
 * Dinheiro sempre em centavos inteiros. Nunca float.
 * Quantidade sempre em milésimos (1 un = 1000, 1 kg = 1000, 250 g = 250).
 */

export type Centavos = number;
export type Milesimos = number;

export class ErroValor extends Error {
  constructor(mensagem: string) {
    super(mensagem);
    this.name = "ErroValor";
  }
}

export function garantirCentavos(valor: number, campo = "valor"): Centavos {
  if (!Number.isSafeInteger(valor)) {
    throw new ErroValor(`${campo} precisa ser um inteiro em centavos (recebido: ${valor})`);
  }
  return valor;
}

export function garantirMilesimos(valor: number, campo = "quantidade"): Milesimos {
  if (!Number.isSafeInteger(valor)) {
    throw new ErroValor(`${campo} precisa ser um inteiro em milésimos (recebido: ${valor})`);
  }
  return valor;
}

/** Divisão inteira com arredondamento meio para cima (o padrão do cupom fiscal). Funciona com negativos. */
export function dividirArredondando(numerador: number, divisor: number): number {
  if (divisor === 0) throw new ErroValor("divisão por zero");
  const sinal = Math.sign(numerador) * Math.sign(divisor);
  const n = Math.abs(numerador);
  const d = Math.abs(divisor);
  const q = Math.floor(n / d);
  const resto = n - q * d;
  const arredondado = resto * 2 >= d ? q + 1 : q;
  return sinal * arredondado;
}

/** Total de um item: preço unitário (centavos) × quantidade (milésimos), arredondado ao centavo. */
export function totalItem(precoUnitario: Centavos, quantidade: Milesimos): Centavos {
  garantirCentavos(precoUnitario, "preço unitário");
  garantirMilesimos(quantidade);
  const bruto = BigInt(precoUnitario) * BigInt(quantidade);
  const q = bruto / 1000n;
  const resto = bruto - q * 1000n;
  const abs = resto < 0n ? -resto : resto;
  let r = q;
  if (abs * 2n >= 1000n) r += bruto < 0n ? -1n : 1n;
  return Number(r);
}

/** Percentual em pontos-base (1% = 100) aplicado a um valor, arredondado ao centavo. */
export function percentual(valor: Centavos, pontosBase: number): Centavos {
  garantirCentavos(valor);
  if (!Number.isSafeInteger(pontosBase)) throw new ErroValor("percentual em pontos-base inteiros (1% = 100)");
  return dividirArredondando(valor * pontosBase, 10_000);
}

/**
 * Rateia um valor (ex.: desconto da venda) entre itens, proporcional aos pesos,
 * sem perder nem sobrar centavo: o resto vai para os maiores restos.
 */
export function ratear(total: Centavos, pesos: readonly Centavos[]): Centavos[] {
  garantirCentavos(total, "total a ratear");
  if (pesos.length === 0) {
    if (total !== 0) throw new ErroValor("não há itens para ratear");
    return [];
  }
  pesos.forEach((p, i) => {
    garantirCentavos(p, `peso ${i}`);
    if (p < 0) throw new ErroValor("pesos do rateio não podem ser negativos");
  });
  const soma = pesos.reduce((a, b) => a + b, 0);
  if (soma === 0) {
    // sem peso: divide igual
    return ratear(total, pesos.map(() => 1));
  }
  const sinal = total < 0 ? -1 : 1;
  const abs = Math.abs(total);
  const partes = pesos.map((p) => {
    const bruto = BigInt(abs) * BigInt(p);
    const base = bruto / BigInt(soma);
    return { base: Number(base), resto: Number(bruto - base * BigInt(soma)) };
  });
  let falta = abs - partes.reduce((a, p) => a + p.base, 0);
  const ordem = partes
    .map((p, i) => ({ i, resto: p.resto }))
    .sort((a, b) => b.resto - a.resto || a.i - b.i);
  const resultado = partes.map((p) => p.base);
  for (const { i } of ordem) {
    if (falta === 0) break;
    resultado[i] = (resultado[i] ?? 0) + 1;
    falta--;
  }
  return resultado.map((v) => v * sinal);
}

/** Converte texto digitado ("12,34", "1.234,5", "R$ 7") em centavos. */
export function deTexto(texto: string): Centavos {
  const limpo = texto.replace(/R\$/i, "").replace(/\s/g, "");
  if (!/^-?\d{1,3}(\.\d{3})*(,\d{1,2})?$|^-?\d+(,\d{1,2})?$/.test(limpo)) {
    throw new ErroValor(`valor inválido: "${texto}"`);
  }
  const negativo = limpo.startsWith("-");
  const [inteiro = "0", decimal = ""] = limpo.replace("-", "").replace(/\./g, "").split(",");
  const centavos = Number(inteiro) * 100 + Number(decimal.padEnd(2, "0"));
  return negativo ? -centavos : centavos;
}

const formatador = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

export function formatar(valor: Centavos): string {
  garantirCentavos(valor);
  return formatador.format(valor / 100);
}

/** Formata quantidade: unidade sem casas quando inteira; peso com 3 casas. */
export function formatarQuantidade(q: Milesimos, porPeso = false): string {
  garantirMilesimos(q);
  if (!porPeso && q % 1000 === 0) return String(q / 1000);
  return (q / 1000).toLocaleString("pt-BR", { minimumFractionDigits: porPeso ? 3 : 0, maximumFractionDigits: 3 });
}
