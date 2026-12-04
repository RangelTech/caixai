/**
 * Catálogo de modelos tributários prontos por ramo e regime (spec 81 itens 44 e 45). Ponto de partida, Goiás primeiro:
 * sempre "confira com o seu contador". Cada modelo leva `catalogo` no perfil, que a sugestão pelo NCM usa para achar
 * o modelo da empresa.
 */
import type { PerfilTributario } from "@caixai/fiscal";
import { cestsDoNcm } from "./cest.js";

export type ChaveCatalogo = "tributada" | "cesta_basica" | "hortifruti" | "bebida_st" | "cigarro" | "medicamento" | "perfumaria" | "refeicao" | "autopecas" | "servico_peca_st";
export type RamoCatalogo = "mercado" | "farmacia" | "restaurante" | "loja" | "distribuidora" | "oficina";

export const RAMOS_CATALOGO: { ramo: RamoCatalogo; nome: string; modelos: ChaveCatalogo[] }[] = [
  { ramo: "mercado", nome: "Mercado, mercearia, padaria", modelos: ["tributada", "cesta_basica", "hortifruti", "bebida_st", "cigarro", "perfumaria"] },
  { ramo: "farmacia", nome: "Farmácia e drogaria", modelos: ["tributada", "medicamento", "perfumaria"] },
  { ramo: "restaurante", nome: "Restaurante, lanchonete, hamburgueria", modelos: ["refeicao", "bebida_st", "tributada"] },
  { ramo: "loja", nome: "Loja (roupas, calçados, variedades)", modelos: ["tributada", "perfumaria"] },
  { ramo: "distribuidora", nome: "Distribuidora e atacado", modelos: ["tributada", "cesta_basica", "bebida_st", "cigarro"] },
  { ramo: "oficina", nome: "Oficina e autopeças", modelos: ["tributada", "autopecas"] },
];

interface Modelo {
  nome: string;
  explica: string;
  /** perfil sem as alíquotas do regime normal (entram em perfilDo) */
  perfil: PerfilTributario;
  /** começos de NCM que puxam esse modelo na sugestão */
  ncms: string[];
}

const MODELOS: Record<ChaveCatalogo, Modelo> = {
  tributada: { nome: "Tributada (padrão)", explica: "Mercadoria comum: ICMS normal, PIS/COFINS normal.", perfil: { icms: "tributado", pis_cofins: "tributado" }, ncms: [] },
  cesta_basica: {
    nome: "Cesta básica",
    explica: "Arroz, feijão, leite, carnes, café, açúcar, óleo, farinhas: PIS/COFINS alíquota zero (Lei 10.925). Em GO a carga de ICMS é reduzida por benefício: o contador informa o cBenef.",
    perfil: { icms: "tributado", pis_cofins: "aliquota_zero" },
    ncms: ["1006", "0713", "0401", "0402", "0405", "0201", "0202", "0203", "0206", "0207", "0901", "1701", "1507", "1106", "1101", "1902", "0409", "0302", "0303"],
  },
  hortifruti: { nome: "Hortifrúti", explica: "Verdura, legume, fruta e ovo in natura: ICMS isento, PIS/COFINS alíquota zero.", perfil: { icms: "isento", pis_cofins: "aliquota_zero" }, ncms: ["0701", "0702", "0703", "0704", "0705", "0706", "0707", "0708", "0709", "0714", "0803", "0804", "0805", "0806", "0807", "0808", "0809", "0810", "0407"] },
  bebida_st: { nome: "Bebida com ST", explica: "Refrigerante, cerveja, água, suco, energético: ICMS já recolhido pelo fornecedor (ST), PIS/COFINS alíquota zero na revenda.", perfil: { icms: "st_anterior", pis_cofins: "aliquota_zero" }, ncms: ["2201", "2202", "2203", "2204", "2205", "2206", "2208"] },
  cigarro: { nome: "Cigarro", explica: "Cigarro e fumo: ICMS já recolhido pelo fabricante (ST), PIS/COFINS monofásico.", perfil: { icms: "st_anterior", pis_cofins: "monofasico" }, ncms: ["2402", "2403"] },
  medicamento: { nome: "Medicamento", explica: "Medicamento: ICMS por substituição tributária (já recolhido na compra) e PIS/COFINS monofásico (lista positiva).", perfil: { icms: "st_anterior", pis_cofins: "monofasico" }, ncms: ["3003", "3004", "3002", "3005", "3006"] },
  perfumaria: { nome: "Perfumaria e higiene", explica: "Perfume, maquiagem, xampu, sabonete, creme dental: ICMS com ST e PIS/COFINS monofásico.", perfil: { icms: "st_anterior", pis_cofins: "monofasico" }, ncms: ["3303", "3304", "3305", "3306", "3307", "3401"] },
  refeicao: { nome: "Refeição (produção própria)", explica: "Prato, lanche e porção feitos na casa: ICMS normal (CFOP de produção própria), PIS/COFINS normal.", perfil: { icms: "tributado", pis_cofins: "tributado", producao_propria: true }, ncms: ["2106", "1905", "1602", "1601"] },
  autopecas: { nome: "Autopeças com ST", explica: "Peça de carro e moto, pneu, bateria, óleo: ICMS já recolhido (ST), PIS/COFINS monofásico.", perfil: { icms: "st_anterior", pis_cofins: "monofasico" }, ncms: ["8708", "8714", "4011", "4013", "8507", "8511", "8512", "8421", "8409", "8483", "2710", "3403"] },
  servico_peca_st: { nome: "Peça com ST (genérico)", explica: "Mercadoria que veio com ICMS já recolhido pelo fornecedor.", perfil: { icms: "st_anterior", pis_cofins: "tributado" }, ncms: [] },
};

const NORMAL = new Set(["presumido", "real", "simples_excesso"]);

/** Perfil pronto para o regime da loja (no regime normal entra a alíquota interna de GO, 19%, e a interestadual de 12%). */
export function perfilDo(chave: ChaveCatalogo, regime: string | null | undefined): PerfilTributario & { catalogo: ChaveCatalogo } {
  const base = { ...MODELOS[chave].perfil, catalogo: chave };
  if (!NORMAL.has(regime ?? "") || base.icms !== "tributado") return base;
  return { ...base, aliq_icms_bp: 1900, aliq_icms_inter_bp: 1200 };
}

export function modelosDoRamo(ramo: RamoCatalogo, regime: string | null | undefined) {
  const r = RAMOS_CATALOGO.find((x) => x.ramo === ramo);
  if (!r) return null;
  return r.modelos.map((chave) => ({ chave, nome: MODELOS[chave].nome, explica: MODELOS[chave].explica, perfil: perfilDo(chave, regime) }));
}

/** CFOP do fornecedor que diz "ICMS já recolhido por substituição" (5401, 5403, 5405, 6401, 6403, 6404...). */
const CFOP_ST = /^[56]40[1-5]$/;

/**
 * Qual modelo do catálogo combina com o produto: pelo NCM (começo mais longo), senão pelo CFOP do fornecedor (veio
 * com ST), senão pelo NCM ter CEST (produto da substituição tributária).
 */
export function sugerirChave(ncm: string | null | undefined, cfopFornecedor?: string | null): { chave: ChaveCatalogo; motivo: string } | null {
  const d = (ncm ?? "").replace(/\D/g, "");
  if (d.length >= 4) {
    let melhor: { chave: ChaveCatalogo; p: number } | null = null;
    for (const [chave, m] of Object.entries(MODELOS) as [ChaveCatalogo, Modelo][]) {
      for (const n of m.ncms) if (d.startsWith(n) && n.length > (melhor?.p ?? 0)) melhor = { chave, p: n.length };
    }
    if (melhor) return { chave: melhor.chave, motivo: `NCM ${d.slice(0, 4)}.${d.slice(4, 6)}.${d.slice(6)} costuma ser ${MODELOS[melhor.chave].nome.toLowerCase()}` };
  }
  if (cfopFornecedor && CFOP_ST.test(cfopFornecedor.replace(/\D/g, ""))) return { chave: "servico_peca_st", motivo: `o fornecedor vendeu com CFOP ${cfopFornecedor} (ICMS já recolhido por ST)` };
  // venda porta a porta é regra de quem vende assim (cosmético por catálogo), não vale para a loja
  if (d.length === 8 && cestsDoNcm(d).some((x) => !/porta a porta/i.test(x.segmento))) return { chave: "servico_peca_st", motivo: "esse NCM está na substituição tributária (tem CEST)" };
  return null;
}

type ModeloDaEmpresa = { id: string; nome: string; perfil_json: string; padrao: number };

const sem = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Acha, entre os modelos da empresa, o que corresponde à chave: marcado pelo catálogo, depois pelo nome, depois pelo comportamento. */
export function modeloDaChave(modelos: ModeloDaEmpresa[], chave: ChaveCatalogo): ModeloDaEmpresa | null {
  const perfis = modelos.map((m) => ({ m, p: JSON.parse(m.perfil_json) as PerfilTributario & { catalogo?: string } }));
  const marcado = perfis.find((x) => x.p.catalogo === chave);
  if (marcado) return marcado.m;
  const palavra = sem(MODELOS[chave].nome.split(/[ (]/)[0]!);
  const porNome = chave !== "tributada" && chave !== "servico_peca_st" ? perfis.find((x) => sem(x.m.nome).includes(palavra)) : undefined;
  if (porNome) return porNome.m;
  const alvo = MODELOS[chave].perfil;
  if (alvo.icms === "st_anterior") return perfis.find((x) => x.p.icms === "st_anterior" && x.p.pis_cofins === alvo.pis_cofins)?.m ?? perfis.find((x) => x.p.icms === "st_anterior")?.m ?? null;
  if (chave === "tributada") return modelos.find((m) => m.padrao === 1) ?? null;
  return null;
}

export function nomeDaChave(chave: ChaveCatalogo) {
  return MODELOS[chave].nome;
}
