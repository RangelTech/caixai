/**
 * Maquininhas Smart POS que funcionam com o Caixaí pela ConnectTEF (lista publicada em connecttef.com.br, por adquirente).
 * Ao mudar a lista da ConnectTEF, atualizar aqui. "passos" = a adquirente pede um componente a mais na instalação.
 */
export type AdquirenteCompativel = { nome: string; modelos: string[]; passos?: string };

export const MAQUININHAS_COMPATIVEIS: AdquirenteCompativel[] = [
  { nome: "Stone", modelos: ["Positivo L400", "Positivo L300", "APOS A8", "P2", "T8"] },
  { nome: "Cielo", modelos: ["L300", "L400", "N950", "LIO On (V3)", "DX8000"] },
  { nome: "Rede", modelos: ["L400"] },
  { nome: "Getnet", modelos: ["APOS A8", "N910", "P2", "P3", "DX8000"] },
  { nome: "PagBank", modelos: ["GPOS780", "P2", "PAX A930", "PAX A50", "PAX SK800"] },
  { nome: "Mercado Pago", modelos: ["Point Smart", "Point Pro 3", "Point Mini"] },
  { nome: "Sicredi", modelos: ["DX8000", "P2"], passos: "instala também o m-SiTef" },
  { nome: "Sicoob/Sipag", modelos: ["P2", "DX8000", "X990"] },
  { nome: "Caixa", modelos: ["DX8000", "P2"], passos: "instala também o m-SiTef" },
  { nome: "Bin", modelos: ["DX8000", "P2"], passos: "instala também o m-SiTef" },
  { nome: "Vero", modelos: ["P2", "L300", "A11", "N950", "N950K"] },
  { nome: "Fiserv", modelos: ["DX8000", "P2"] },
  { nome: "Clover", modelos: ["Flex", "Mini"] },
  { nome: "Cappta", modelos: ["P2", "L300", "PAX D150", "PAX D180", "PAX A920", "PAX A920 Pro", "PAX A910", "PAX A77"] },
  { nome: "Adiq", modelos: ["P2", "L300", "PAX D150", "PAX D180", "PAX A920", "PAX A920 Pro", "PAX A910", "PAX A77"] },
  { nome: "Pinbank", modelos: ["PAX A910", "PAX A920", "P2"] },
  { nome: "Interpag", modelos: ["N910"] },
];

/**
 * Quanto custa no Caixaí (spec 80): Mercado Pago é integração nativa, sem custo; as outras Smart POS passam pela
 * ConnectTEF e custam R$ 45 por maquininha que vendeu no mês (maquininha parada não paga).
 */
export const PRECO_MAQUININHA_CENTAVOS = 4500;
export const precoMaquininha = (adquirente: string) => (adquirente === "Mercado Pago" ? 0 : PRECO_MAQUININHA_CENTAVOS);

/** Ainda em homologação na ConnectTEF: não prometer ao cliente. */
export const ADQUIRENTES_EM_BREVE = ["PicPay", "C6", "BRB", "Dock"];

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
