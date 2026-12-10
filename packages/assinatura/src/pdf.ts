import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import QRCode from "qrcode";

/**
 * Documento final (spec 92 §4.3): o PDF original + página de assinaturas + página de evidências + QR para a verificação
 * pública. Nunca altera as páginas originais. O selo PAdES vem depois, sobre este resultado.
 */

export interface SignatarioFinal {
  nome: string;
  papel: string;
  /** já mascarado (ex.: ***.982.247-**) */
  documento: string | null;
  tipo: "avancada" | "icp";
  assinado_em: number;
  canal: string;
}
export interface EventoFinal { em: number; texto: string; hash: string }

export interface DadosFinal {
  titulo: string;
  emissor: string;
  codigo: string;
  url_verificar: string;
  hash_original: string;
  signatarios: SignatarioFinal[];
  eventos: EventoFinal[];
}

const quando = (ms: number) => new Date(ms).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });
const TIPO: Record<SignatarioFinal["tipo"], string> = { avancada: "Assinatura eletrônica avançada", icp: "Certificado digital ICP-Brasil" };

/** O Helvetica padrão só tem WinAnsi: troca o que não cabe (setas, emoji) para não quebrar o PDF. */
const limpar = (t: string) => t.replace(/[^\x20-\x7E -ÿ]/g, "?");

function quebrar(texto: string, fonte: PDFFont, tam: number, largura: number): string[] {
  const linhas: string[] = [];
  let atual = "";
  for (const p of limpar(texto).split(/\s+/)) {
    const t = atual ? `${atual} ${p}` : p;
    if (fonte.widthOfTextAtSize(t, tam) > largura && atual) {
      linhas.push(atual);
      atual = p;
    } else atual = t;
  }
  if (atual) linhas.push(atual);
  return linhas;
}

export async function montarDocumentoFinal(original: Uint8Array, d: DadosFinal): Promise<Uint8Array> {
  const doc = await PDFDocument.load(original, { updateMetadata: false });
  const reg = await doc.embedFont(StandardFonts.Helvetica);
  const neg = await doc.embedFont(StandardFonts.HelveticaBold);
  const qrPng = await QRCode.toBuffer(d.url_verificar, { type: "png", margin: 1, width: 240, errorCorrectionLevel: "M" });
  const qr = await doc.embedPng(qrPng);
  const [L, A] = [595.28, 841.89];
  const M = 56;
  const cinza = rgb(0.42, 0.45, 0.5);

  let pag: PDFPage = doc.addPage([L, A]);
  let y = A - M;
  const linha = (t: string, o: { f?: PDFFont; tam?: number; cor?: ReturnType<typeof rgb>; esp?: number } = {}) => {
    const tam = o.tam ?? 10;
    for (const l of quebrar(t, o.f ?? reg, tam, L - 2 * M - 130)) {
      if (y < M + 40) {
        pag = doc.addPage([L, A]);
        y = A - M;
      }
      pag.drawText(l, { x: M, y, size: tam, font: o.f ?? reg, color: o.cor ?? rgb(0.09, 0.09, 0.11) });
      y -= tam + (o.esp ?? 4);
    }
  };
  const cabecalho = (titulo: string) => {
    pag.drawImage(qr, { x: L - M - 110, y: A - M - 110, width: 110, height: 110 });
    linha(titulo, { f: neg, tam: 16, esp: 8 });
    linha(d.titulo, { tam: 11 });
    linha(`Emitido por ${d.emissor} pela plataforma Gesthor (Rangel Tech)`, { tam: 9, cor: cinza });
    linha(`Código de verificação: ${d.codigo}`, { f: neg, tam: 10 });
    linha(d.url_verificar, { tam: 8, cor: cinza, esp: 14 });
  };

  cabecalho("Página de assinaturas");
  for (const s of d.signatarios) {
    linha(s.nome, { f: neg, tam: 12, esp: 2 });
    linha(`${s.papel}${s.documento ? ` · ${s.documento}` : ""}`, { tam: 10, esp: 2 });
    linha(`${TIPO[s.tipo]} · ${quando(s.assinado_em)} (horário de Brasília) · ${s.canal}`, { tam: 9, cor: cinza, esp: 12 });
  }
  linha(`Hash SHA-256 do documento original: ${d.hash_original}`, { tam: 8, cor: cinza, esp: 6 });
  linha("As partes aceitaram assinar por meio eletrônico (MP 2.200-2/2001, art. 10, §2º). A integridade pode ser conferida no endereço acima.", { tam: 8, cor: cinza });

  pag = doc.addPage([L, A]);
  y = A - M;
  cabecalho("Página de evidências");
  for (const e of d.eventos) {
    linha(`${quando(e.em)} · ${e.texto}`, { tam: 9, esp: 1 });
    linha(e.hash, { tam: 6.5, cor: cinza, esp: 6 });
  }
  return doc.save({ useObjectStreams: false });
}

/** CPF com o meio aparecendo (LGPD): 529.982.247-25 → ***.982.247-** */
export function mascararDocumento(doc: string | null | undefined): string | null {
  const d = (doc ?? "").replace(/\D/g, "");
  if (d.length === 11) return `***.${d.slice(3, 6)}.${d.slice(6, 9)}-**`;
  if (d.length === 14) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
  return null;
}

/**
 * PDF a partir do texto do contrato (caminho B, spec 92 §2.2). Linha que começa com "# " vira título; "## " ou
 * "CLÁUSULA" vira subtítulo; o resto, parágrafo. Rodapé com página e o código do contrato.
 */
export async function textoParaPdf(titulo: string, texto: string, o: { emissor: string; codigo: string }): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(limpar(titulo));
  doc.setProducer("Gesthor (Rangel Tech)");
  const reg = await doc.embedFont(StandardFonts.Helvetica);
  const neg = await doc.embedFont(StandardFonts.HelveticaBold);
  const [L, A] = [595.28, 841.89];
  const M = 64;
  let pag = doc.addPage([L, A]);
  let y = A - M;
  const nova = () => {
    pag = doc.addPage([L, A]);
    y = A - M;
  };
  const escrever = (t: string, f: PDFFont, tam: number, depois: number, centro = false) => {
    for (const l of quebrar(t, f, tam, L - 2 * M)) {
      if (y < M + 30) nova();
      const x = centro ? (L - f.widthOfTextAtSize(l, tam)) / 2 : M;
      pag.drawText(l, { x, y, size: tam, font: f, color: rgb(0.09, 0.09, 0.11) });
      y -= tam + 4;
    }
    y -= depois;
  };
  escrever(titulo.toUpperCase(), neg, 14, 12, true);
  for (const bruto of texto.replace(/\r/g, "").split("\n")) {
    const l = bruto.trim();
    if (!l) continue;
    if (l.startsWith("# ")) escrever(l.slice(2), neg, 13, 8, true);
    else if (l.startsWith("## ") || /^CL[ÁA]USULA\b/i.test(l)) escrever(l.replace(/^##\s+/, ""), neg, 11, 4);
    else escrever(l, reg, 10.5, 6);
  }
  const n = doc.getPageCount();
  doc.getPages().forEach((p, i) => p.drawText(limpar(`${o.emissor} · contrato ${o.codigo} · página ${i + 1} de ${n}`), { x: M, y: 28, size: 7.5, font: reg, color: rgb(0.45, 0.47, 0.52) }));
  return doc.save({ useObjectStreams: false });
}

/** O arquivo abre como PDF? */
export async function pdfAbre(b: Uint8Array): Promise<boolean> {
  try {
    await PDFDocument.load(b, { updateMetadata: false });
    return true;
  } catch {
    return false;
  }
}
