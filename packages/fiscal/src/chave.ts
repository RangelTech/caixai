/**
 * Chave de acesso da NF-e/NFC-e (44 dígitos), leiaute 4.00:
 * cUF(2) AAMM(4) CNPJ(14) mod(2) serie(3) nNF(9) tpEmis(1) cNF(8) cDV(1)
 */

/** Código IBGE da UF usado na chave e no cUF. */
export const CODIGO_UF: Record<string, number> = {
  RO: 11, AC: 12, AM: 13, RR: 14, PA: 15, AP: 16, TO: 17, MA: 21, PI: 22, CE: 23, RN: 24, PB: 25, PE: 26, AL: 27, SE: 28, BA: 29,
  MG: 31, ES: 32, RJ: 33, SP: 35, PR: 41, SC: 42, RS: 43, MS: 50, MT: 51, GO: 52, DF: 53,
};

export type ModeloNota = 55 | 57 | 65;

/** 1 normal; 9 contingência off-line da NFC-e; 4 EPEC; 6 SVC-AN; 7 SVC-RS. */
export type TipoEmissao = 1 | 4 | 6 | 7 | 9;

export interface PartesChave {
  uf: string;
  /** Data de emissão; usa ano e mês no fuso de Brasília (o chamador passa a data já correta). */
  ano: number;
  mes: number;
  cnpj: string;
  modelo: ModeloNota;
  serie: number;
  numero: number;
  tpEmis: TipoEmissao;
  /** Código numérico aleatório de 8 dígitos. Nunca igual ao número da nota. */
  cNF: number;
}

export class ErroChave extends Error {
  constructor(m: string) {
    super(m);
    this.name = "ErroChave";
  }
}

/** Dígito verificador módulo 11 com pesos 2..9 da direita para a esquerda; resto 0 ou 1 dá 0. */
export function dvModulo11(base: string): number {
  let soma = 0;
  let peso = 2;
  for (let i = base.length - 1; i >= 0; i--) {
    soma += Number(base[i]) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const resto = soma % 11;
  return resto < 2 ? 0 : 11 - resto;
}

const pad = (n: number, t: number) => String(n).padStart(t, "0");

export function montarChave(p: PartesChave): string {
  const cuf = CODIGO_UF[p.uf];
  if (!cuf) throw new ErroChave(`UF desconhecida: ${p.uf}`);
  const cnpj = p.cnpj.replace(/\D/g, "");
  if (cnpj.length !== 14) throw new ErroChave("CNPJ precisa ter 14 dígitos");
  if (p.serie < 0 || p.serie > 999) throw new ErroChave("série fora de 0..999");
  if (p.numero < 1 || p.numero > 999_999_999) throw new ErroChave("número fora de 1..999999999");
  if (p.cNF < 0 || p.cNF > 99_999_999) throw new ErroChave("cNF precisa ter até 8 dígitos");
  if (p.cNF === p.numero) throw new ErroChave("cNF não pode ser igual ao número da nota");
  const base = `${pad(cuf, 2)}${pad(p.ano % 100, 2)}${pad(p.mes, 2)}${cnpj}${pad(p.modelo, 2)}${pad(p.serie, 3)}${pad(p.numero, 9)}${p.tpEmis}${pad(p.cNF, 8)}`;
  return base + dvModulo11(base);
}

export function chaveValida(chave: string): boolean {
  return /^\d{44}$/.test(chave) && dvModulo11(chave.slice(0, 43)) === Number(chave[43]);
}

/** Desmonta a chave (para conferir XML de fornecedor, consulta e DANFE). */
export function lerChave(chave: string) {
  if (!chaveValida(chave)) throw new ErroChave("chave inválida");
  const uf = Object.entries(CODIGO_UF).find(([, c]) => c === Number(chave.slice(0, 2)))?.[0];
  return {
    uf,
    ano: 2000 + Number(chave.slice(2, 4)),
    mes: Number(chave.slice(4, 6)),
    cnpj: chave.slice(6, 20),
    modelo: Number(chave.slice(20, 22)) as ModeloNota,
    serie: Number(chave.slice(22, 25)),
    numero: Number(chave.slice(25, 34)),
    tpEmis: Number(chave[34]) as TipoEmissao,
    cNF: Number(chave.slice(35, 43)),
  };
}

/** cNF aleatório de 8 dígitos, diferente do número da nota. */
export function sortearCNF(numero: number, aleatorio: () => number = Math.random): number {
  for (;;) {
    const c = Math.floor(aleatorio() * 100_000_000);
    if (c !== numero) return c;
  }
}

/** Formata em blocos de 4 para DANFE/DANFCE. */
export function chaveEmBlocos(chave: string): string {
  return chave.replace(/(\d{4})(?=\d)/g, "$1 ");
}
