/**
 * Orçamento e pedido em PDF (A4) para mandar ao cliente: cabeçalho da loja, cliente, itens, totais, pagamento
 * combinado e validade. Mesmo traço do DANFE, sem valor fiscal.
 */
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";

export interface DocumentoComercial {
  tipo: "Orçamento" | "Pedido";
  numero: number;
  emitidoEm: string; // dd/mm/aaaa
  validade?: string | null; // dd/mm/aaaa
  /** logo: data URL JPEG ou PNG (spec 83); outro formato é ignorado. */
  empresa: { nome: string; documento?: string | null; endereco?: string | null; telefone?: string | null; logo?: string | null };
  cliente?: { nome: string; documento?: string | null; telefone?: string | null; endereco?: string | null } | null;
  vendedor?: string | null;
  itens: { codigo: string; descricao: string; unidade: string; quantidade: number; precoUnitario: number; desconto: number; total: number }[];
  subtotal: number;
  desconto: number;
  frete?: number;
  total: number;
  pagamento?: string | null;
  entrega?: string | null;
  observacao?: string | null;
}

const MM = 72 / 25.4;
const A4 = { w: 210 * MM, h: 297 * MM };
const M = 14 * MM;
const seguro = (t: string) => t.replace(/[^\x20-\x7E\xA0-\xFF]/g, "?");
const reais = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }).replace(/ /g, " ");
const qtd = (q: number) => (q % 1000 === 0 ? String(q / 1000) : (q / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 3 }));

function cortar(t: string, f: PDFFont, tam: number, larg: number): string {
  let s = seguro(t);
  if (f.widthOfTextAtSize(s, tam) <= larg) return s;
  while (s.length > 1 && f.widthOfTextAtSize(`${s}...`, tam) > larg) s = s.slice(0, -1);
  return `${s}...`;
}

export async function gerarDocumentoComercialPdf(d: DocumentoComercial): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`${d.tipo} ${d.numero}`);
  pdf.setProducer("Gesthor");
  const f = await pdf.embedFont(StandardFonts.Helvetica);
  const fb = await pdf.embedFont(StandardFonts.HelveticaBold);
  const cinza = rgb(0.42, 0.42, 0.45);
  const linha = rgb(0.86, 0.86, 0.88);
  let pg: PDFPage = pdf.addPage([A4.w, A4.h]);
  let y = A4.h - M;
  const texto = (t: string, x: number, yy: number, tam = 10, fonte = f, cor = rgb(0.1, 0.1, 0.12)) => pg.drawText(seguro(t), { x, y: yy, size: tam, font: fonte, color: cor });
  const direita = (t: string, xFim: number, yy: number, tam = 10, fonte = f) => texto(t, xFim - fonte.widthOfTextAtSize(seguro(t), tam), yy, tam, fonte);
  const larg = A4.w - 2 * M;

  // cabeçalho (com o logo da empresa à esquerda, quando houver)
  let xe = M;
  const lg = /^data:image\/(png|jpeg);base64,(.+)$/.exec(d.empresa.logo ?? "");
  if (lg) {
    try {
      const bytes = Uint8Array.from(Buffer.from(lg[2]!, "base64"));
      const img = lg[1] === "png" ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes);
      const alt = 44;
      const w = Math.min(110, (img.width / img.height) * alt);
      const h = (img.height / img.width) * w;
      pg.drawImage(img, { x: M, y: y - h + 10, width: w, height: h });
      xe = M + w + 10;
    } catch {
      // logo inválido não impede o documento
    }
  }
  const largNome = larg * 0.62 - (xe - M);
  texto(cortar(d.empresa.nome, fb, 16, largNome), xe, y - 4, 16, fb);
  direita(`${d.tipo} nº ${d.numero}`, A4.w - M, y - 4, 16, fb);
  y -= 22;
  const sub = [d.empresa.documento ? `CNPJ/CPF ${d.empresa.documento}` : "", d.empresa.telefone ?? ""].filter(Boolean).join("  ·  ");
  if (sub) texto(sub, xe, y, 9, f, cinza);
  direita(`Emitido em ${d.emitidoEm}`, A4.w - M, y, 9);
  y -= 12;
  if (d.empresa.endereco) texto(cortar(d.empresa.endereco, f, 9, largNome), xe, y, 9, f, cinza);
  if (lg && xe > M) y -= 8;
  if (d.validade) direita(`Válido até ${d.validade}`, A4.w - M, y, 9, fb);
  y -= 14;
  pg.drawLine({ start: { x: M, y }, end: { x: A4.w - M, y }, thickness: 0.8, color: linha });
  y -= 18;

  // cliente
  if (d.cliente) {
    texto("CLIENTE", M, y, 8, fb, cinza);
    y -= 13;
    texto(cortar(d.cliente.nome, fb, 11, larg), M, y, 11, fb);
    y -= 13;
    const c2 = [d.cliente.documento ? `CPF/CNPJ ${d.cliente.documento}` : "", d.cliente.telefone ?? ""].filter(Boolean).join("  ·  ");
    if (c2) (texto(c2, M, y, 9, f, cinza), (y -= 12));
    if (d.cliente.endereco) (texto(cortar(d.cliente.endereco, f, 9, larg), M, y, 9, f, cinza), (y -= 12));
    y -= 8;
  }

  // itens
  const col = { cod: M, desc: M + 22 * MM, qtd: A4.w - M - 78 * MM, un: A4.w - M - 52 * MM, total: A4.w - M };
  const cabecalhoItens = () => {
    pg.drawRectangle({ x: M, y: y - 4, width: larg, height: 16, color: rgb(0.95, 0.95, 0.96) });
    texto("CÓDIGO", col.cod + 4, y, 8, fb, cinza);
    texto("DESCRIÇÃO", col.desc, y, 8, fb, cinza);
    direita("QTD", col.qtd, y, 8, fb);
    direita("PREÇO UN.", col.un + 18 * MM, y, 8, fb);
    direita("TOTAL", col.total - 4, y, 8, fb);
    y -= 18;
  };
  cabecalhoItens();
  for (const it of d.itens) {
    if (y < M + 90) {
      pg = pdf.addPage([A4.w, A4.h]);
      y = A4.h - M;
      cabecalhoItens();
    }
    texto(cortar(it.codigo, f, 9, 20 * MM), col.cod + 4, y, 9);
    texto(cortar(it.descricao, f, 9.5, col.qtd - col.desc - 16 * MM), col.desc, y, 9.5);
    direita(`${qtd(it.quantidade)} ${it.unidade}`, col.qtd, y, 9);
    direita(reais(it.precoUnitario), col.un + 18 * MM, y, 9);
    direita(reais(it.total), col.total - 4, y, 9.5, fb);
    if (it.desconto) (y -= 11, direita(`desconto ${reais(it.desconto)}`, col.total - 4, y, 8));
    y -= 6;
    pg.drawLine({ start: { x: M, y }, end: { x: A4.w - M, y }, thickness: 0.4, color: linha });
    y -= 12;
  }

  // totais
  y -= 4;
  const tot = (rot: string, v: string, forte = false) => {
    direita(rot, A4.w - M - 40 * MM, y, forte ? 11 : 10, forte ? fb : f);
    direita(v, A4.w - M - 4, y, forte ? 13 : 10, forte ? fb : f);
    y -= forte ? 18 : 14;
  };
  tot("Subtotal", reais(d.subtotal));
  if (d.desconto) tot("Desconto", `- ${reais(d.desconto)}`);
  if (d.frete) tot("Frete / entrega", reais(d.frete));
  tot("Total", reais(d.total), true);

  // condições
  y -= 6;
  const bloco = (rot: string, t: string | null | undefined) => {
    if (!t) return;
    texto(rot, M, y, 8, fb, cinza);
    y -= 12;
    for (const parte of seguro(t).match(/.{1,110}(\s|$)/g) ?? [t]) (texto(parte.trim(), M, y, 9.5), (y -= 12));
    y -= 6;
  };
  bloco("PAGAMENTO", d.pagamento);
  bloco("ENTREGA", d.entrega);
  bloco("VENDEDOR", d.vendedor);
  bloco("OBSERVAÇÃO", d.observacao);
  texto("Documento sem valor fiscal. A nota fiscal sai no faturamento.", M, M - 2, 8, f, cinza);
  return pdf.save();
}
