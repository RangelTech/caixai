/**
 * PDF de uma tabela qualquer (relatórios, listagens, relatório montado): A4 deitado, cabeçalho repetido em cada página,
 * números à direita, rodapé com página e data. Usado para ENVIAR por e-mail/WhatsApp (na tela, o PDF sai pela impressão).
 */
import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";

export type CelulaPdf = string | number | null | undefined;

export interface TabelaPdf {
  titulo: string;
  subtitulo?: string | undefined;
  colunas: string[];
  linhas: CelulaPdf[][];
  /** quem gerou (nome da loja) */
  rodape?: string | undefined;
}

/** A fonte padrão do PDF só tem o alfabeto latino (WinAnsi): troca o resto por equivalente ou tira. */
export function textoPdf(t: string): string {
  return t
    .replace(/[–—]/g, "-")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/…/g, "...")
    .replace(/[  ]/g, " ")
    .replace(/[^\x20-\x7E¡-ÿ]/g, "");
}

const fmt = (v: CelulaPdf): string => (v === null || v === undefined ? "" : typeof v === "number" ? v.toLocaleString("pt-BR", { maximumFractionDigits: 3 }) : textoPdf(String(v)));

function cortar(t: string, f: PDFFont, tam: number, larg: number): string {
  if (f.widthOfTextAtSize(t, tam) <= larg) return t;
  let s = t;
  while (s.length > 1 && f.widthOfTextAtSize(s + "...", tam) > larg) s = s.slice(0, -1);
  return s + "...";
}

/** Quebra o texto em linhas que cabem na largura (palavra por palavra; palavra maior que a linha é cortada). */
export function quebrar(t: string, f: PDFFont, tam: number, larg: number): string[] {
  const saida: string[] = [];
  for (const par of t.split(/\r?\n/)) {
    let linha = "";
    for (const p of par.split(/\s+/).filter(Boolean)) {
      const tenta = linha ? `${linha} ${p}` : p;
      if (f.widthOfTextAtSize(tenta, tam) <= larg) linha = tenta;
      else {
        if (linha) saida.push(linha);
        linha = f.widthOfTextAtSize(p, tam) <= larg ? p : cortar(p, f, tam, larg);
      }
    }
    saida.push(linha);
  }
  return saida.length ? saida : [""];
}

export async function gerarPdfTabela(d: TabelaPdf): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(textoPdf(d.titulo));
  pdf.setCreator("Gesthor");
  const f = await pdf.embedFont(StandardFonts.Helvetica);
  const fb = await pdf.embedFont(StandardFonts.HelveticaBold);
  const L = 842;
  const A = 595;
  const M = 32;
  const util = L - 2 * M;
  const tam = 8.5;
  const alt = 16;
  const textos = d.linhas.map((l) => d.colunas.map((_, j) => fmt(l[j])));
  const numerica = d.colunas.map((_, j) => d.linhas.length > 0 && d.linhas.every((l) => l[j] === null || l[j] === undefined || l[j] === "" || typeof l[j] === "number"));
  // largura proporcional ao maior texto da coluna (cabeçalho incluso), com piso e teto
  const pesos = d.colunas.map((c, j) => {
    const maior = Math.max(fb.widthOfTextAtSize(textoPdf(c), tam), ...textos.slice(0, 300).map((l) => f.widthOfTextAtSize(l[j] ?? "", tam)));
    return Math.min(260, Math.max(40, maior + 10));
  });
  const soma = pesos.reduce((t, p) => t + p, 0);
  const largs = pesos.map((p) => (p / soma) * util);
  const azul = rgb(0.043, 0.165, 0.212);
  const cinza = rgb(0.4, 0.4, 0.4);
  const gerado = new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });

  let pagina = pdf.addPage([L, A]);
  let y = A - M;
  const cabecalhoPagina = (primeira: boolean) => {
    if (primeira) {
      pagina.drawText(cortar(textoPdf(d.titulo), fb, 16, util), { x: M, y: y - 16, size: 16, font: fb, color: azul });
      y -= 22;
      const sub = [d.subtitulo ? textoPdf(d.subtitulo) : "", `${d.linhas.length} linha(s)`, `gerado em ${gerado}`].filter(Boolean).join("  -  ");
      pagina.drawText(cortar(sub, f, 9, util), { x: M, y: y - 10, size: 9, font: f, color: cinza });
      y -= 22;
    }
    pagina.drawRectangle({ x: M, y: y - alt, width: util, height: alt, color: azul });
    let x = M;
    d.colunas.forEach((c, j) => {
      const t = cortar(textoPdf(c), fb, tam, largs[j]! - 8);
      const w = fb.widthOfTextAtSize(t, tam);
      pagina.drawText(t, { x: numerica[j] ? x + largs[j]! - 4 - w : x + 4, y: y - alt + 5, size: tam, font: fb, color: rgb(1, 1, 1) });
      x += largs[j]!;
    });
    y -= alt;
  };
  cabecalhoPagina(true);
  const entre = 11;
  textos.forEach((l, i) => {
    const partes = l.map((t, j) => (numerica[j] ? [t] : quebrar(t, f, tam, largs[j]! - 8).slice(0, 44)));
    const h = Math.max(alt, 5 + Math.max(...partes.map((p) => p.length)) * entre);
    if (y - h < M + 18) {
      pagina = pdf.addPage([L, A]);
      y = A - M;
      cabecalhoPagina(false);
    }
    if (i % 2 === 1) pagina.drawRectangle({ x: M, y: y - h, width: util, height: h, color: rgb(0.965, 0.973, 0.976) });
    let x = M;
    partes.forEach((ps, j) => {
      ps.forEach((c, k) => {
        const w = f.widthOfTextAtSize(c, tam);
        pagina.drawText(c, { x: numerica[j] ? x + largs[j]! - 4 - w : x + 4, y: y - 11 - k * entre, size: tam, font: f, color: rgb(0.1, 0.1, 0.1) });
      });
      x += largs[j]!;
    });
    y -= h;
  });
  if (!textos.length) pagina.drawText("Nenhuma linha.", { x: M + 4, y: y - 14, size: 10, font: f, color: cinza });
  const paginas = pdf.getPages();
  paginas.forEach((p, i) => {
    const r = `${d.rodape ? textoPdf(d.rodape) + " - " : ""}Gesthor - pagina ${i + 1} de ${paginas.length}`;
    p.drawText(r, { x: M, y: 16, size: 8, font: f, color: cinza });
  });
  return pdf.save();
}
