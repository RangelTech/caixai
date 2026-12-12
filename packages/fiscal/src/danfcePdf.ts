/**
 * DANFCE (cupom da NFC-e) em PDF estreito de 80 mm, com o QR Code da consulta: para a loja sem impressora mandar o
 * cupom ao cliente pelo celular (spec 97 §3: NFC-e emitida no aparelho, cupom em PDF/imagem). Mesmo conteúdo do
 * cupom térmico: emitente, itens, totais, pagamento, consulta pela chave, QR, protocolo ou aviso de contingência.
 */
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import QRCode from "qrcode";
import { dadosDanfce } from "./danfce.js";

const NOME_TPAG: Record<string, string> = { "01": "Dinheiro", "02": "Cheque", "03": "Cartao de Credito", "04": "Cartao de Debito", "05": "Credito Loja", "10": "Vale Alimentacao", "11": "Vale Refeicao", "15": "Boleto", "16": "Deposito", "17": "PIX", "90": "Sem pagamento", "99": "Outros" };
const LARG = 226; // 80 mm em pontos
const MARGEM = 10;
const UTIL = LARG - 2 * MARGEM;
const seguro = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\x20-\x7E]/g, "?");
const reais = (c: number) => (c / 100).toFixed(2).replace(".", ",").replace(/\B(?=(\d{3})+(?!\d))/g, ".");
const dataHora = (iso: string) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)} ${iso.slice(11, 19)}` : "");
const doc = (d: string) => (d.length === 14 ? d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5") : d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4"));

type Linha = { texto: string; fonte: "n" | "b"; tam: number; alinhar: "e" | "c" | "d"; direita?: string };

function quebrar(t: string, f: PDFFont, tam: number, largura: number): string[] {
  const palavras = seguro(t).split(/\s+/).filter(Boolean);
  const linhas: string[] = [];
  let atual = "";
  for (const p of palavras) {
    const tenta = atual ? `${atual} ${p}` : p;
    if (f.widthOfTextAtSize(tenta, tam) <= largura) atual = tenta;
    else {
      if (atual) linhas.push(atual);
      atual = p;
    }
  }
  if (atual) linhas.push(atual);
  return linhas.length ? linhas : [""];
}

export async function gerarDanfcePdf(xml: string): Promise<Uint8Array> {
  const d = dadosDanfce(xml);
  const pdf = await PDFDocument.create();
  pdf.setTitle(`NFC-e ${d.numero}`);
  pdf.setProducer("Gesthor");
  const fn = await pdf.embedFont(StandardFonts.Helvetica);
  const fb = await pdf.embedFont(StandardFonts.HelveticaBold);
  const fonte = (l: Linha) => (l.fonte === "b" ? fb : fn);

  // monta as linhas primeiro para saber a altura da página
  const L: (Linha | { sep: true } | { espaco: number })[] = [];
  const add = (texto: string, o: Partial<Linha> = {}) => {
    const l: Linha = { texto, fonte: "n", tam: 7.5, alinhar: "e", ...o };
    if (l.direita !== undefined) return void L.push(l);
    for (const t of quebrar(texto, fonte(l), l.tam, UTIL)) L.push({ ...l, texto: t });
  };
  const sep = () => L.push({ sep: true });

  add(d.emitente.razao, { fonte: "b", tam: 9, alinhar: "c" });
  add(`CNPJ ${doc(d.emitente.cnpj)}${d.emitente.ie ? `  IE ${d.emitente.ie}` : ""}`, { alinhar: "c" });
  add(d.emitente.endereco, { alinhar: "c" });
  sep();
  add("Documento Auxiliar da Nota Fiscal de Consumidor Eletronica", { fonte: "b", alinhar: "c" });
  if (d.homologacao) add("EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL", { fonte: "b", alinhar: "c" });
  if (d.contingencia) add("EMITIDA EM CONTINGENCIA - Pendente de autorizacao", { fonte: "b", alinhar: "c" });
  sep();
  add("Codigo  Descricao", { fonte: "b", direita: "Total" });
  for (const i of d.itens) {
    add(`${i.codigo}  ${i.descricao}`);
    add(`   ${i.quantidade} ${i.unidade} x ${reais(i.unitario)}`, { direita: reais(i.total) });
  }
  sep();
  add("Qtde. total de itens", { direita: String(d.itens.length) });
  add("Valor total R$", { direita: reais(d.vProd) });
  if (d.vDesc > 0) add("Desconto R$", { direita: reais(d.vDesc) });
  add("Valor a pagar R$", { fonte: "b", tam: 9, direita: reais(d.vNF) });
  add("FORMA PAGAMENTO", { fonte: "b", direita: "VALOR PAGO R$" });
  for (const p of d.pagamentos) add(NOME_TPAG[p.tPag] ?? "Outros", { direita: reais(p.valor) });
  if (d.troco > 0) add("Troco R$", { direita: reais(d.troco) });
  sep();
  add("Consulte pela Chave de Acesso em", { alinhar: "c" });
  add(d.urlChave, { alinhar: "c" });
  add((d.chave.match(/.{1,4}/g) ?? []).join(" "), { fonte: "b", tam: 7, alinhar: "c" });
  sep();
  add(d.consumidor ? `CONSUMIDOR - CPF/CNPJ ${doc(d.consumidor)}` : "CONSUMIDOR NAO IDENTIFICADO", { alinhar: "c" });
  add(`NFC-e n. ${d.numero}  Serie ${d.serie}  ${dataHora(d.dhEmi)}`, { fonte: "b", alinhar: "c" });
  if (d.protocolo) add(`Protocolo de autorizacao: ${d.protocolo}  ${dataHora(d.dhRecbto ?? "")}`, { alinhar: "c" });
  else if (d.contingencia) add("Via do consumidor - transmitida a SEFAZ quando a internet voltar", { alinhar: "c" });
  const qrLado = 120;
  L.push({ espaco: 6 });
  const posQr = L.length;
  L.push({ espaco: qrLado + 6 });
  if (d.vTotTrib > 0) add(`Tributos totais incidentes (Lei 12.741/2012): R$ ${reais(d.vTotTrib)}`, { alinhar: "c" });

  const alturaLinha = (l: Linha) => l.tam + 3;
  const altura = MARGEM * 2 + L.reduce((s, l) => s + ("sep" in l ? 8 : "espaco" in l ? l.espaco : alturaLinha(l)), 0);
  const pg: PDFPage = pdf.addPage([LARG, altura]);
  let y = altura - MARGEM;
  L.forEach((l, k) => {
    if ("sep" in l) {
      y -= 4;
      pg.drawLine({ start: { x: MARGEM, y }, end: { x: LARG - MARGEM, y }, thickness: 0.5, color: rgb(0.6, 0.6, 0.6), dashArray: [2, 2] });
      y -= 4;
      return;
    }
    if ("espaco" in l) {
      if (k === posQr && d.qrCode) {
        const qr = QRCode.create(d.qrCode, { errorCorrectionLevel: "M" });
        const n = qr.modules.size;
        const m = qrLado / n;
        const x0 = (LARG - qrLado) / 2;
        const topo = y;
        for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.modules.get(r, c)) pg.drawRectangle({ x: x0 + c * m, y: topo - (r + 1) * m, width: m + 0.05, height: m + 0.05, color: rgb(0, 0, 0) });
      }
      y -= l.espaco;
      return;
    }
    const f = fonte(l);
    y -= alturaLinha(l);
    const t = seguro(l.texto);
    const w = f.widthOfTextAtSize(t, l.tam);
    const x = l.alinhar === "c" ? (LARG - w) / 2 : l.alinhar === "d" ? LARG - MARGEM - w : MARGEM;
    pg.drawText(t, { x, y, size: l.tam, font: f, color: rgb(0.1, 0.1, 0.1) });
    if (l.direita !== undefined) {
      const dt = seguro(l.direita);
      pg.drawText(dt, { x: LARG - MARGEM - f.widthOfTextAtSize(dt, l.tam), y, size: l.tam, font: f, color: rgb(0.1, 0.1, 0.1) });
    }
  });
  return pdf.save();
}
