/**
 * Cálculo tributário determinístico da nota (NF-e/NFC-e 4.00).
 *
 * Dinheiro em centavos inteiros, quantidade em milésimos e alíquota em pontos-base (1800 = 18,00%).
 * Nada aqui consulta rede ou IA: a mesma entrada sempre dá a mesma nota. Os perfis tributários são
 * cadastro da empresa e precisam do aval do contador antes de produção.
 */

export type Regime = "mei" | "simples" | "simples_excesso" | "presumido" | "real";

/** CRT do emitente: 1 Simples, 2 Simples com excesso de sublimite, 3 Regime Normal, 4 MEI. */
export const CRT: Record<Regime, 1 | 2 | 3 | 4> = { mei: 4, simples: 1, simples_excesso: 2, presumido: 3, real: 3 };

/** Simples e MEI informam o ICMS por CSOSN; excesso de sublimite e regime normal, por CST. */
export const usaCsosn = (r: Regime) => r === "mei" || r === "simples";

export type ComportamentoIcms =
  | "tributado"
  | "reducao" // base reduzida
  | "st_anterior" // ICMS já cobrado por substituição tributária na compra
  | "substituto" // a empresa retém o ICMS-ST na venda
  | "isento"
  | "nao_tributado"
  | "imune"
  | "suspenso";

export type ComportamentoPisCofins = "tributado" | "monofasico" | "aliquota_zero" | "isento";

export interface PerfilTributario {
  icms: ComportamentoIcms;
  /** Alíquota interna do ICMS. */
  aliq_icms_bp?: number;
  /** Alíquota interestadual (12%, 7% ou 4%); importado (origem 1, 2, 3 e 8) usa 4% sozinho. */
  aliq_icms_inter_bp?: number;
  /** Percentual de redução da base (CST 20). */
  reducao_bc_bp?: number;
  /** Código de benefício fiscal da UF (cBenef, ex.: GO821005). GO, PR, RJ, RS, SC e DF exigem quando o CST tem redução, isenção, não incidência ou diferimento. */
  cbenef?: string;
  /** Simples com permissão de crédito (CSOSN 101/201). */
  credito_sn_bp?: number;
  /** Substituto: margem de valor agregado e alíquota interna do destino. */
  mva_bp?: number;
  aliq_icms_st_bp?: number;
  aliq_ipi_bp?: number;
  pis_cofins: ComportamentoPisCofins;
  /** Produção própria muda o CFOP (x101 em vez de x102). */
  producao_propria?: boolean;
  /** Carga aproximada (Lei 12.741, tabela IBPT) para o "valor aproximado dos tributos". */
  aprox_federal_bp?: number;
  aprox_estadual_bp?: number;
  /** Reforma (LC 214/2025): CST do IBS/CBS (3 dígitos) e classificação tributária (6 dígitos, tabela oficial). Padrão 000 / 000001. */
  cst_ibscbs?: string;
  cclass_trib?: string;
  /** Redução de alíquota do IBS/CBS prevista para a classificação (ex.: 6000 = 60%). */
  reducao_ibscbs_bp?: number;
}

export type Operacao = "venda" | "devolucao_compra" | "transferencia" | "remessa" | "devolucao_venda";
/** idDest: 1 interna, 2 interestadual, 3 exterior. */
export type Destino = "interna" | "interestadual" | "exterior";
export const ID_DEST: Record<Destino, 1 | 2 | 3> = { interna: 1, interestadual: 2, exterior: 3 };

export interface ItemEntrada {
  ncm: string;
  cest?: string | null;
  /** Origem da mercadoria (0 nacional ... 8). */
  origem: number;
  quantidade: number; // milésimos
  valor_unitario: number; // centavos
  desconto?: number;
  frete?: number;
  outras?: number;
  perfil: PerfilTributario;
}

export interface ItemCalculado {
  cfop: string;
  vProd: number;
  vDesc: number;
  vFrete: number;
  vOutro: number;
  icms: {
    orig: number;
    cst?: string | undefined;
    csosn?: string | undefined;
    vBC: number;
    pICMS: number;
    vICMS: number;
    pRedBC: number;
    vBCST: number;
    pMVAST: number;
    pICMSST: number;
    vICMSST: number;
    pCredSN: number;
    vCredICMSSN: number;
  };
  ipi: { cst: string; vBC: number; pIPI: number; vIPI: number } | null;
  pis: { cst: string; vBC: number; p: number; v: number };
  cofins: { cst: string; vBC: number; p: number; v: number };
  /** Reforma tributária (2026: CBS 0,9% e IBS 0,1%, informativos, só regime normal). */
  ibscbs: {
    cst: string;
    cClassTrib: string;
    vBC: number;
    /** Redução da alíquota (pontos-base) — vai no gRed de cada ente. */
    pRed: number;
    /** Alíquotas cheias (pontos-base) e efetivas depois da redução (pontos-base com 2 casas: 1 = 0,0001%). */
    pIBSUF: number;
    pIBSMun: number;
    pCBS: number;
    efetIBSUF: number;
    efetIBSMun: number;
    efetCBS: number;
    vIBSUF: number;
    vIBSMun: number;
    vCBS: number;
  } | null;
  vTotTrib: number;
  /** Quanto o item soma no total da nota. */
  vItem: number;
}

export class ErroFiscal extends Error {
  constructor(
    public codigo: string,
    m: string,
  ) {
    super(m);
    this.name = "ErroFiscal";
  }
}

const IMPORTADO = new Set([1, 2, 3, 8]);
const COM_ST = new Set<ComportamentoIcms>(["st_anterior", "substituto"]);
/** Arredonda pela regra comum (meio para cima) em centavos. */
const pct = (base: number, bp: number) => Math.round((base * bp) / 10000);

export function cfopPara(op: Operacao, destino: Destino, perfil: PerfilTributario): string {
  const pre = op === "devolucao_venda" ? { interna: "1", interestadual: "2", exterior: "3" }[destino] : { interna: "5", interestadual: "6", exterior: "7" }[destino];
  const st = COM_ST.has(perfil.icms);
  const prop = !!perfil.producao_propria;
  let fim: string;
  switch (op) {
    case "venda":
      if (destino === "exterior") fim = prop ? "101" : "102";
      else if (perfil.icms === "substituto") fim = prop ? "401" : "403";
      else if (perfil.icms === "st_anterior") fim = destino === "interna" ? "405" : "102";
      else fim = prop ? "101" : "102";
      break;
    case "devolucao_compra":
      fim = st ? "411" : "202";
      break;
    case "devolucao_venda":
      fim = st ? "411" : "202";
      break;
    case "transferencia":
      fim = st ? "409" : prop ? "151" : "152";
      break;
    case "remessa":
      fim = "949";
      break;
  }
  return pre + fim;
}

function codigoIcms(regime: Regime, p: PerfilTributario): { cst?: string; csosn?: string } {
  if (usaCsosn(regime)) {
    const credito = (p.credito_sn_bp ?? 0) > 0;
    const m: Record<ComportamentoIcms, string> = {
      tributado: credito ? "101" : "102",
      reducao: credito ? "101" : "102",
      st_anterior: "500",
      substituto: credito ? "201" : "202",
      isento: "400",
      nao_tributado: "400",
      imune: "300",
      suspenso: "900",
    };
    return { csosn: m[p.icms] };
  }
  const m: Record<ComportamentoIcms, string> = {
    tributado: "00",
    reducao: "20",
    st_anterior: "60",
    substituto: "10",
    isento: "40",
    nao_tributado: "41",
    imune: "41",
    suspenso: "50",
  };
  return { cst: m[p.icms] };
}

export interface ContextoCalculo {
  regime: Regime;
  operacao: Operacao;
  destino: Destino;
  /** Grupo IBS/CBS (2026 em diante). Simples e MEI ficam fora, a não ser que optem pelo regime regular. */
  reforma?: { cbs_bp: number; ibs_uf_bp: number; ibs_mun_bp: number } | null;
  /** tpRegimeIBSCBS (NT 2026.005): opção do Simples pelo regime regular, ou regime normal com opção pendente. */
  tpRegimeIBSCBS?: TipoRegimeIbsCbs | null;
  /** Estado que já valida o grupo IBS/CBS em toda nota, inclusive do Simples (AM, medido em homologação em 02/12/2026). */
  exigeIbscbs?: boolean;
}

/** Estados cuja SEFAZ recusa nota sem o grupo IBS/CBS mesmo no Simples (rejeição 1115 em homologação). */
export const UF_EXIGE_IBSCBS = new Set(["AM"]);

/** 1 Simples com regime regular do IBS/CBS; 2 e 3 regime normal com opção pendente pelo Simples (sem regime regular); 4 idem, com regime regular. */
export type TipoRegimeIbsCbs = 1 | 2 | 3 | 4;

/** O emitente destaca IBS/CBS pelo regime regular? Regime normal sim (menos 2 e 3); Simples/MEI só com a opção 1. */
export function ibscbsRegular(regime: Regime, tp?: TipoRegimeIbsCbs | null): boolean {
  if (CRT[regime] === 3) return tp !== 2 && tp !== 3;
  return tp === 1;
}

/** Combinações válidas de CRT e tpRegimeIBSCBS (1 só com CRT 1 ou 2; 2 a 4 só com CRT 3). */
export function conferirTipoRegime(regime: Regime, tp?: TipoRegimeIbsCbs | null): string | null {
  if (!tp) return null;
  const crt = CRT[regime];
  if (tp === 1 && crt !== 1 && crt !== 2) return "a opção pelo regime regular do IBS/CBS (tipo 1) é só para empresa do Simples Nacional (MEI não pode)";
  if (tp !== 1 && crt !== 3) return "os tipos 2, 3 e 4 são para empresa do regime normal com opção pendente pelo Simples";
  return null;
}

export const REFORMA_2026 = { cbs_bp: 90, ibs_uf_bp: 10, ibs_mun_bp: 0 };

export function validarItem(i: ItemEntrada): void {
  if (!/^\d{8}$/.test(i.ncm)) throw new ErroFiscal("ncm", `NCM precisa ter 8 dígitos (recebido: ${i.ncm})`);
  if (COM_ST.has(i.perfil.icms) && !/^\d{7}$/.test(i.cest ?? "")) throw new ErroFiscal("cest", "produto com substituição tributária precisa de CEST (7 dígitos)");
  if (!Number.isInteger(i.origem) || i.origem < 0 || i.origem > 8) throw new ErroFiscal("origem", "origem da mercadoria fora de 0..8");
  if (!Number.isSafeInteger(i.quantidade) || i.quantidade <= 0) throw new ErroFiscal("quantidade", "quantidade inválida");
  if (!Number.isSafeInteger(i.valor_unitario) || i.valor_unitario < 0) throw new ErroFiscal("valor", "valor unitário inválido");
  const tributa = i.perfil.icms === "tributado" || i.perfil.icms === "reducao" || i.perfil.icms === "substituto";
  if (tributa && i.perfil.aliq_icms_bp === undefined) throw new ErroFiscal("aliquota", "perfil tributado sem alíquota de ICMS");
  if (i.perfil.icms === "substituto" && (i.perfil.mva_bp === undefined || i.perfil.aliq_icms_st_bp === undefined)) throw new ErroFiscal("st", "substituto precisa de MVA e alíquota de ST");
}

export function calcularItem(ctx: ContextoCalculo, i: ItemEntrada): ItemCalculado {
  validarItem(i);
  const p = i.perfil;
  const vProd = Math.round((i.quantidade * i.valor_unitario) / 1000);
  const vDesc = i.desconto ?? 0;
  const vFrete = i.frete ?? 0;
  const vOutro = i.outras ?? 0;
  if (vDesc > vProd) throw new ErroFiscal("desconto", "desconto maior que o valor do item");
  const liquido = vProd - vDesc + vFrete + vOutro;
  const { cst, csosn } = codigoIcms(ctx.regime, p);

  // IPI (só quando o perfil tem alíquota: indústria ou equiparado)
  const ipi = (p.aliq_ipi_bp ?? 0) > 0 ? { cst: "50", vBC: liquido, pIPI: p.aliq_ipi_bp!, vIPI: pct(liquido, p.aliq_ipi_bp!) } : null;

  // ICMS próprio
  const aliq = ctx.destino === "interestadual" ? (IMPORTADO.has(i.origem) ? 400 : (p.aliq_icms_inter_bp ?? 1200)) : (p.aliq_icms_bp ?? 0);
  const icms = { orig: i.origem, cst, csosn, vBC: 0, pICMS: 0, vICMS: 0, pRedBC: 0, vBCST: 0, pMVAST: 0, pICMSST: 0, vICMSST: 0, pCredSN: 0, vCredICMSSN: 0 };
  const destacaProprio = !usaCsosn(ctx.regime) && (p.icms === "tributado" || p.icms === "reducao" || p.icms === "substituto");
  const red = p.icms === "reducao" ? (p.reducao_bc_bp ?? 0) : 0;
  const baseProprio = liquido - pct(liquido, red);
  const icmsProprio = pct(baseProprio, aliq);
  if (destacaProprio) {
    Object.assign(icms, { vBC: baseProprio, pICMS: aliq, vICMS: icmsProprio, pRedBC: red });
  }
  if (usaCsosn(ctx.regime) && (p.credito_sn_bp ?? 0) > 0 && (csosn === "101" || csosn === "201")) {
    Object.assign(icms, { pCredSN: p.credito_sn_bp!, vCredICMSSN: pct(liquido, p.credito_sn_bp!) });
  }
  if (p.icms === "substituto") {
    const vBCST = pct(liquido + (ipi?.vIPI ?? 0), 10000 + p.mva_bp!);
    const vICMSST = Math.max(pct(vBCST, p.aliq_icms_st_bp!) - icmsProprio, 0);
    Object.assign(icms, { vBCST, pMVAST: p.mva_bp!, pICMSST: p.aliq_icms_st_bp!, vICMSST });
  }

  // PIS e COFINS
  const pc = (cst: string, aliqP: number, aliqC: number, base: number) => ({
    pis: { cst, vBC: aliqP ? base : 0, p: aliqP, v: pct(base, aliqP) },
    cofins: { cst, vBC: aliqC ? base : 0, p: aliqC, v: pct(base, aliqC) },
  });
  // ICMS sai da base do PIS/COFINS (tema 69 do STF, Lei 14.592/2023)
  const basePc = Math.max(liquido - (destacaProprio ? icms.vICMS : 0), 0);
  const especial = { monofasico: "04", aliquota_zero: "06", isento: "07" } as const;
  let pisCofins;
  if (p.pis_cofins !== "tributado") pisCofins = pc(especial[p.pis_cofins], 0, 0, 0);
  else if (ctx.regime === "presumido") pisCofins = pc("01", 65, 300, basePc);
  else if (ctx.regime === "real") pisCofins = pc("01", 165, 760, basePc);
  else pisCofins = pc("49", 0, 0, 0); // Simples/MEI: recolhido no DAS

  // IBS/CBS (informativo em 2026, regime normal)
  let ibscbs: ItemCalculado["ibscbs"] = null;
  if ((ctx.reforma || ctx.exigeIbscbs) && (ibscbsRegular(ctx.regime, ctx.tpRegimeIBSCBS) || ctx.exigeIbscbs)) {
    const r = ctx.reforma ?? REFORMA_2026;
    // base: valor da operação sem ICMS, PIS e COFINS (transição, LC 214/2025; conferir com a regra de validação da NT vigente)
    // CST 4xx (imunidade, não incidência): sem base nem valor
    const semIncidencia = (p.cst_ibscbs ?? "000").startsWith("4");
    const vBC = semIncidencia ? 0 : Math.max(liquido - (destacaProprio ? icms.vICMS : 0) - pisCofins.pis.v - pisCofins.cofins.v, 0);
    const red = p.reducao_ibscbs_bp ?? 0;
    // alíquota efetiva em centésimos de ponto-base (4 casas no percentual): 90 bp com 60% de redução = 36 bp
    const efet = (bp: number) => Math.round((bp * (10000 - red)) / 100) / 100;
    const val = (bp: number) => Math.round((vBC * efet(bp)) / 10000);
    ibscbs = {
      cst: p.cst_ibscbs ?? "000",
      cClassTrib: p.cclass_trib ?? "000001",
      vBC,
      pRed: red,
      pIBSUF: r.ibs_uf_bp,
      pIBSMun: r.ibs_mun_bp,
      pCBS: r.cbs_bp,
      efetIBSUF: efet(r.ibs_uf_bp),
      efetIBSMun: efet(r.ibs_mun_bp),
      efetCBS: efet(r.cbs_bp),
      vIBSUF: val(r.ibs_uf_bp),
      vIBSMun: val(r.ibs_mun_bp),
      vCBS: val(r.cbs_bp),
    };
  }

  const vTotTrib = pct(liquido, (p.aprox_federal_bp ?? 0) + (p.aprox_estadual_bp ?? 0));
  const vItem = liquido + icms.vICMSST + (ipi?.vIPI ?? 0);
  return { cfop: cfopPara(ctx.operacao, ctx.destino, p), vProd, vDesc, vFrete, vOutro, icms, ipi, ...pisCofins, ibscbs, vTotTrib, vItem };
}

export interface TotaisNota {
  vBC: number;
  vICMS: number;
  vBCST: number;
  vST: number;
  vProd: number;
  vFrete: number;
  vDesc: number;
  vOutro: number;
  vIPI: number;
  vPIS: number;
  vCOFINS: number;
  vCredICMSSN: number;
  vIBS: number;
  vCBS: number;
  vTotTrib: number;
  vNF: number;
}

export function totalizar(itens: ItemCalculado[]): TotaisNota {
  const t: TotaisNota = { vBC: 0, vICMS: 0, vBCST: 0, vST: 0, vProd: 0, vFrete: 0, vDesc: 0, vOutro: 0, vIPI: 0, vPIS: 0, vCOFINS: 0, vCredICMSSN: 0, vIBS: 0, vCBS: 0, vTotTrib: 0, vNF: 0 };
  for (const i of itens) {
    t.vBC += i.icms.vBC;
    t.vICMS += i.icms.vICMS;
    t.vBCST += i.icms.vBCST;
    t.vST += i.icms.vICMSST;
    t.vProd += i.vProd;
    t.vFrete += i.vFrete;
    t.vDesc += i.vDesc;
    t.vOutro += i.vOutro;
    t.vIPI += i.ipi?.vIPI ?? 0;
    t.vPIS += i.pis.v;
    t.vCOFINS += i.cofins.v;
    t.vCredICMSSN += i.icms.vCredICMSSN;
    t.vIBS += (i.ibscbs?.vIBSUF ?? 0) + (i.ibscbs?.vIBSMun ?? 0);
    t.vCBS += i.ibscbs?.vCBS ?? 0;
    t.vTotTrib += i.vTotTrib;
    t.vNF += i.vItem;
  }
  return t;
}

export function calcularNota(ctx: ContextoCalculo, itens: ItemEntrada[]) {
  if (itens.length === 0) throw new ErroFiscal("itens", "nota sem itens");
  if (itens.length > 990) throw new ErroFiscal("itens", "nota com mais de 990 itens");
  const calculados = itens.map((i) => calcularItem(ctx, i));
  return { crt: CRT[ctx.regime], idDest: ID_DEST[ctx.destino], itens: calculados, totais: totalizar(calculados) };
}
