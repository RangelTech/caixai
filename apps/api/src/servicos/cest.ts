/**
 * CEST pelo NCM (Convênio ICMS 142/18). Um NCM pode cair em mais de um CEST (ex.: refrigerante em lata, pet, vidro);
 * a tela mostra as opções e a pessoa escolhe. NCM sem CEST = produto fora da substituição tributária.
 */
import { CEST_TABELA } from "../dados/cest.js";

export interface ItemCest {
  cest: string;
  descricao: string;
  segmento: string;
}

const PORTA_A_PORTA = /porta a porta/i;

export function cestsDoNcm(ncm: string): ItemCest[] {
  const d = ncm.replace(/\D/g, "");
  if (d.length !== 8) return [];
  const achados: { item: ItemCest; prefixo: number }[] = [];
  for (const [cest, ncms, descricao, segmento] of CEST_TABELA) {
    const p = Math.max(0, ...ncms.filter((n) => d.startsWith(n)).map((n) => n.length));
    if (p) achados.push({ item: { cest, descricao, segmento }, prefixo: p });
  }
  // o mais específico primeiro; venda porta a porta (regra de quem vende assim) por último
  return achados
    .sort((x, y) => Number(PORTA_A_PORTA.test(x.item.segmento)) - Number(PORTA_A_PORTA.test(y.item.segmento)) || y.prefixo - x.prefixo || x.item.cest.localeCompare(y.item.cest))
    .map((x) => x.item);
}

export function cestExiste(cest: string): boolean {
  return CEST_TABELA.some(([c]) => c === cest);
}
