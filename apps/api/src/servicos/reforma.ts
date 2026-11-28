/**
 * Reforma tributária pelo NCM: em quais anexos da LC 214/2025 o NCM aparece (redução de 60% ou alíquota zero) e o
 * cClassTrib oficial de cada um. É SUGESTÃO: o anexo costuma ter condição (ex.: "exceto", "em conformidade com a
 * legislação"), por isso a tela mostra o texto do item para a pessoa conferir.
 */
import { ANEXOS_LC214, CCLASSTRIB, REFORMA_FONTE } from "../dados/reforma.js";

export interface SugestaoReforma {
  anexo: string;
  titulo: string;
  cst: string;
  cclass_trib: string;
  reducao_pct: number;
  itens: string[];
}

export const fonteReforma = () => REFORMA_FONTE;

export function sugestaoReforma(ncm: string): SugestaoReforma[] {
  const d = ncm.replace(/\D/g, "");
  if (d.length !== 8) return [];
  const r: (SugestaoReforma & { prefixo: number })[] = [];
  for (const a of ANEXOS_LC214) {
    let prefixo = 0;
    const itens: string[] = [];
    for (const [cods, desc] of a.itens) {
      const p = Math.max(0, ...cods.filter((c) => d.startsWith(c)).map((c) => c.length));
      if (p) (prefixo = Math.max(prefixo, p), itens.push(desc));
    }
    if (prefixo) r.push({ anexo: a.anexo, titulo: a.titulo, cst: "200", cclass_trib: a.cclass, reducao_pct: a.reducao, itens: itens.slice(0, 3), prefixo });
  }
  // o mais específico primeiro; empate: a alíquota zero (cesta básica, hortícolas) antes da redução de 60%
  return r.sort((x, y) => y.prefixo - x.prefixo || y.reducao_pct - x.reducao_pct).map(({ prefixo: _p, ...s }) => s);
}

export function buscarCclass(q: string) {
  const t = q.trim().toLowerCase();
  return CCLASSTRIB.filter(([cst, cc, nome]) => !t || cc.startsWith(t) || cst === t || nome.toLowerCase().includes(t))
    .slice(0, 30)
    .map(([cst, cclass_trib, nome, red_ibs, red_cbs, nfce, nfe]) => ({ cst, cclass_trib, nome, reducao_pct: Math.max(red_ibs, red_cbs), nfce, nfe }));
}

export function cclassExiste(cc: string) {
  return CCLASSTRIB.find(([, c]) => c === cc) ?? null;
}
