/**
 * Reforma tributária do consumo (EC 132/2023, LC 214/2025): IBS (estados e municípios) e CBS (União).
 * O cronograma fica TODO aqui, num lugar só. Alíquotas em pontos-base (90 = 0,90%).
 *
 * - 2026: ano de teste. CBS 0,9% e IBS 0,1% (estadual) destacados na nota; quem cumpre as obrigações acessórias
 *   não recolhe (compensa com PIS/COFINS). Simples Nacional e MEI ficam fora do destaque.
 * - 2027 e 2028: CBS na alíquota de referência (fixada pelo Senado) e fim do PIS/COFINS; IBS 0,1% (0,05% UF + 0,05% município).
 * - 2029 a 2032: ICMS e ISS caem 10%, 20%, 30% e 40%; o IBS sobe na mesma proporção.
 * - 2033: regime pleno (ICMS e ISS extintos).
 *
 * As alíquotas de referência de 2027 em diante ainda não foram publicadas: o ano fica como "a definir" e a empresa
 * (ou o contador) informa na configuração fiscal até a publicação. Nada aqui é inventado.
 */

export interface AliquotasReforma {
  cbs_bp: number;
  ibs_uf_bp: number;
  ibs_mun_bp: number;
}

export interface AnoReforma {
  ano: number;
  fase: "teste" | "cbs_plena" | "transicao" | "pleno";
  /** Alíquotas conhecidas; null = ainda não publicadas (exige informar). */
  aliquotas: AliquotasReforma | null;
  /** Fração do ICMS/ISS que ainda vale (1 = inteiro). */
  icmsIssRestante: number;
  /** PIS/COFINS ainda existem no ano. */
  pisCofins: boolean;
  /** O IBS/CBS é só destacado, sem recolhimento efetivo (2026). */
  soDestaque: boolean;
}

const TRANSICAO: Record<number, number> = { 2029: 0.9, 2030: 0.8, 2031: 0.7, 2032: 0.6 };

export function anoReforma(ano: number): AnoReforma {
  if (ano <= 2025) return { ano, fase: "teste", aliquotas: null, icmsIssRestante: 1, pisCofins: true, soDestaque: false };
  if (ano === 2026) return { ano, fase: "teste", aliquotas: { cbs_bp: 90, ibs_uf_bp: 10, ibs_mun_bp: 0 }, icmsIssRestante: 1, pisCofins: true, soDestaque: true };
  if (ano <= 2028) return { ano, fase: "cbs_plena", aliquotas: null, icmsIssRestante: 1, pisCofins: false, soDestaque: false };
  if (ano <= 2032) return { ano, fase: "transicao", aliquotas: null, icmsIssRestante: TRANSICAO[ano]!, pisCofins: false, soDestaque: false };
  return { ano, fase: "pleno", aliquotas: null, icmsIssRestante: 0, pisCofins: false, soDestaque: false };
}

export class ErroReforma extends Error {
  constructor(m: string) {
    super(m);
    this.name = "ErroReforma";
  }
}

/**
 * Alíquotas do IBS/CBS que valem na data da nota. `informadas` = as que a empresa cadastrou para anos ainda sem
 * publicação oficial (ou para corrigir a de teste). Sem nenhuma das duas, a emissão para com mensagem clara.
 */
export function aliquotasReforma(ano: number, informadas?: Partial<Record<string, AliquotasReforma>> | null): AliquotasReforma | null {
  if (ano < 2026) return null;
  const propria = informadas?.[String(ano)];
  if (propria) return propria;
  const a = anoReforma(ano).aliquotas;
  if (!a) throw new ErroReforma(`As alíquotas de IBS/CBS de ${ano} ainda não foram publicadas no sistema. Informe-as na configuração fiscal (com o seu contador).`);
  return a;
}

/** cClassTrib padrão: tributação integral (CST 000). Os demais códigos vêm da tabela oficial e ficam no modelo tributário. */
export const CLASSIFICACAO_PADRAO = { cst: "000", cClassTrib: "000001" } as const;
