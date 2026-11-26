import { formatar } from "@caixai/core";
import { Escpos } from "./escpos.js";
import { colunas, quebrar } from "./cupom.js";

/** O que o DANFCE mostra (sai do XML autorizado; ver dadosDanfce no @caixai/fiscal). */
export interface DadosDanfce {
  emitente: { razao: string; cnpj: string; ie: string | null; endereco: string };
  itens: { codigo: string; descricao: string; quantidade: string; unidade: string; unitario: number; total: number }[];
  vProd: number;
  vDesc: number;
  vNF: number;
  pagamentos: { tPag: string; valor: number }[];
  troco: number;
  vTotTrib: number;
  chave: string;
  urlChave: string;
  qrCode: string;
  numero: number;
  serie: number;
  dhEmi: string;
  protocolo: string | null;
  dhRecbto: string | null;
  consumidor: string | null;
  homologacao: boolean;
  contingencia: boolean;
}

const NOME_TPAG: Record<string, string> = { "01": "Dinheiro", "02": "Cheque", "03": "Cartão de Crédito", "04": "Cartão de Débito", "05": "Crédito Loja", "10": "Vale Alimentação", "11": "Vale Refeição", "15": "Boleto", "16": "Depósito", "17": "PIX", "90": "Sem pagamento", "99": "Outros" };
const reais = (c: number) => formatar(c).replace(/[  ]/g, " ").replace(/^R\$\s?/, "");
const dataHora = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)} ${iso.slice(11, 19)}`;
const doc = (d: string) => (d.length === 14 ? d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5") : d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4"));

/** DANFCE (leiaute do Manual de Especificações Técnicas do DANFE NFC-e e QR Code) para impressora térmica. */
export function montarDanfce(d: DadosDanfce, largura: 32 | 48 = 48, abrirGaveta = false): Uint8Array {
  const p = new Escpos();
  const traco = "-".repeat(largura);
  if (abrirGaveta) p.abrirGaveta();

  // I - emitente
  p.alinhar("centro").negrito(true);
  for (const l of quebrar(d.emitente.razao, largura)) p.linha(l);
  p.negrito(false);
  const ident = `CNPJ: ${doc(d.emitente.cnpj)}${d.emitente.ie ? `  IE: ${d.emitente.ie}` : ""}`;
  for (const l of ident.length <= largura ? [ident] : [`CNPJ: ${doc(d.emitente.cnpj)}`, `IE: ${d.emitente.ie}`]) p.linha(l);
  for (const l of quebrar(d.emitente.endereco, largura)) p.linha(l);
  for (const l of quebrar("Documento Auxiliar da Nota Fiscal de Consumidor Eletrônica", largura)) p.linha(l);
  const aviso = (t: string) => {
    p.negrito(true);
    for (const l of quebrar(t, largura)) p.linha(l);
    p.negrito(false);
  };
  if (d.homologacao) aviso("EMITIDA EM AMBIENTE DE HOMOLOGAÇÃO - SEM VALOR FISCAL");
  if (d.contingencia) aviso("EMITIDA EM CONTINGÊNCIA - Pendente de autorização");

  // II - itens
  p.alinhar("esquerda").linha(traco).linha(colunas("Cód  Descrição", "Total", largura));
  d.itens.forEach((it) => {
    for (const l of quebrar(`${it.codigo} ${it.descricao}`, largura)) p.linha(l);
    p.linha(colunas(`  ${it.quantidade} ${it.unidade} x ${reais(it.unitario)}`, reais(it.total), largura));
  });

  // III - totais
  p.linha(traco).linha(colunas("Qtde. total de itens", String(d.itens.length), largura));
  p.linha(colunas("Valor total R$", reais(d.vProd), largura));
  if (d.vDesc > 0) p.linha(colunas("Desconto R$", reais(d.vDesc), largura));
  p.negrito(true).linha(colunas("Valor a Pagar R$", reais(d.vNF), largura)).negrito(false);
  p.linha(colunas("FORMA PAGAMENTO", "VALOR PAGO R$", largura));
  for (const pg of d.pagamentos) p.linha(colunas(NOME_TPAG[pg.tPag] ?? pg.tPag, reais(pg.valor), largura));
  if (d.troco > 0) p.linha(colunas("Troco R$", reais(d.troco), largura));

  // IV - consulta pela chave
  p.linha(traco).alinhar("centro").negrito(true).linha("Consulte pela Chave de Acesso em").negrito(false);
  for (const l of quebrar(d.urlChave, largura)) p.linha(l);
  const blocos = d.chave.replace(/(\d{4})(?=\d)/g, "$1 ");
  for (const l of quebrar(blocos, largura)) p.linha(l);

  // V - consumidor
  p.linha(traco);
  for (const l of quebrar(d.consumidor ? `CONSUMIDOR - CPF/CNPJ ${doc(d.consumidor)}` : "CONSUMIDOR NÃO IDENTIFICADO", largura)) p.linha(l);

  // VI - identificação e protocolo
  p.linha(traco).negrito(true).linha(`NFC-e nº ${String(d.numero).padStart(9, "0")} Série ${String(d.serie).padStart(3, "0")}`).negrito(false).linha(dataHora(d.dhEmi));
  if (d.protocolo) p.negrito(true).linha("Protocolo de autorização:").negrito(false).linha(d.protocolo);
  if (d.dhRecbto) p.negrito(true).linha("Data de autorização:").negrito(false).linha(dataHora(d.dhRecbto));

  // VII - QR Code
  p.avancar(1).qrCode(d.qrCode, largura === 32 ? 4 : 5).avancar(1);

  // tributos (Lei 12.741)
  if (d.vTotTrib > 0) for (const l of quebrar(`Tributos Totais Incidentes (Lei Federal 12.741/2012): R$ ${reais(d.vTotTrib)}`, largura)) p.linha(l);
  return p.avancar(3).cortar().bytes();
}
