/**
 * Maquininhas Smart POS que funcionam com o Gesthor pela ConnectTEF: tabela oficial da apresentação comercial para
 * revendas (ConnectTEF, 24/09/2026). Ao receber tabela nova, atualizar aqui. "passos" = componente a mais na instalação.
 * Mercado Pago também funciona pela integração própria do Gesthor (Point), sem a ConnectTEF.
 */
export type AdquirenteCompativel = { nome: string; modelos: string[]; passos?: string };

export const MAQUININHAS_COMPATIVEIS: AdquirenteCompativel[] = [
  { nome: "Mercado Pago", modelos: ["Point Smart", "Point Pro 3", "Point Mini", "A910", "N950"] },
  { nome: "Stone", modelos: ["Positivo L400", "Positivo L300", "APOS A8", "P2", "T8"] },
  { nome: "Cielo", modelos: ["DX8000", "L300", "L400"] },
  { nome: "Rede", modelos: ["L400"] },
  { nome: "Getnet", modelos: ["APOS A8", "N910", "P2", "P3", "DX8000"] },
  { nome: "PagSeguro (PagBank)", modelos: ["GPOS780", "P2", "PAX A930", "PAX A50", "PAX SK800"] },
  { nome: "Sicoob", modelos: ["P2", "DX8000", "X990"] },
  { nome: "Sicredi", modelos: ["DX8000", "P2"], passos: "instala também o m-SiTef" },
  { nome: "Caixa", modelos: ["DX8000", "P2"], passos: "instala também o m-SiTef" },
  { nome: "Bin", modelos: ["DX8000", "P2"], passos: "instala também o m-SiTef" },
  { nome: "Fiserv", modelos: ["DX8000", "P2"] },
  { nome: "Vero", modelos: ["P2", "L300", "A11", "N950", "N950K"] },
  { nome: "C6 Bank", modelos: ["P3"] },
  { nome: "PicPay", modelos: ["P2"] },
  { nome: "BRB", modelos: ["P2"] },
  { nome: "Dock", modelos: ["DX8000"] },
  { nome: "Adiq", modelos: ["P2", "L300", "PAX D150", "PAX D180", "PAX A920", "PAX A910", "PAX A77", "PAX A920 Pro"] },
  { nome: "Phoebus", modelos: ["P2", "L300", "PAX D150", "PAX D180", "PAX A920", "PAX A910", "PAX A77", "PAX A920 Pro"] },
  { nome: "Pinbank", modelos: ["P2", "PAX A910", "PAX A920"] },
  { nome: "Interpag", modelos: ["N910"] },
];

/**
 * Quanto custa no Gesthor (spec 80): Mercado Pago é integração nativa, sem custo; as outras Smart POS passam pela
 * ConnectTEF e custam R$ 45 por maquininha que vendeu no mês (maquininha parada não paga).
 */
export const PRECO_MAQUININHA_CENTAVOS = 4500;
export const precoMaquininha = (adquirente: string) => (adquirente === "Mercado Pago" ? 0 : PRECO_MAQUININHA_CENTAVOS);

/** Ainda em homologação na ConnectTEF: não prometer ao cliente. */
export const ADQUIRENTES_EM_BREVE = ["Safra Pay"];

const sem = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");

/** Procura por adquirente ou modelo ("p2", "stone", "l400"); vazio devolve tudo. */
export function procurarMaquininha(busca: string): AdquirenteCompativel[] {
  const b = sem(busca);
  if (!b) return MAQUININHAS_COMPATIVEIS;
  return MAQUININHAS_COMPATIVEIS.flatMap((a) => {
    if (sem(a.nome).includes(b)) return [a];
    const modelos = a.modelos.filter((m) => sem(m).includes(b));
    return modelos.length ? [{ ...a, modelos }] : [];
  });
}
