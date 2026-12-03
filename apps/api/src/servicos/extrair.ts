/**
 * Tira o texto de um arquivo ou página para a base de conhecimento da IA (spec 79 §4), sem biblioteca externa:
 * PDF (fluxos FlateDecode, operadores Tj/TJ), Excel .xlsx (zip + sharedStrings + planilhas), CSV, texto, markdown e HTML.
 * Não é perfeito para PDF escaneado (imagem): aí devolve pouco texto e a tela avisa.
 */
import { inflateRawSync, inflateSync } from "node:zlib";

const LIMITE = 200_000;

/** HTML → texto: tira script/style/nav, troca blocos por quebra de linha e decodifica entidades comuns. */
export function textoDeHtml(html: string): { titulo: string | null; texto: string } {
  const titulo = /<title[^>]*>([^<]{1,200})<\/title>/i.exec(html)?.[1]?.trim() ?? null;
  const t = html
    .replace(/<(script|style|noscript|svg|nav|footer|header|iframe)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article)[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n)))
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
  return { titulo: titulo ? decodeURIComponentSeguro(titulo) : null, texto: t.slice(0, LIMITE) };
}
const decodeURIComponentSeguro = (t: string) => t.replace(/&amp;/g, "&").replace(/&#39;/g, "'");

/** Lê os arquivos de um .zip (só os que o filtro quer). Suporta "stored" e "deflate". */
export function lerZip(buf: Buffer, quer: (nome: string) => boolean): Map<string, Buffer> {
  const saida = new Map<string, Buffer>();
  // acha o diretório central pelo registro de fim (EOCD)
  let fim = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      fim = i;
      break;
    }
  }
  if (fim < 0) throw new Error("zip inválido");
  const total = buf.readUInt16LE(fim + 10);
  let p = buf.readUInt32LE(fim + 16);
  for (let k = 0; k < total; k++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const metodo = buf.readUInt16LE(p + 10);
    const tamComp = buf.readUInt32LE(p + 20);
    const nLen = buf.readUInt16LE(p + 28);
    const eLen = buf.readUInt16LE(p + 30);
    const cLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const nome = buf.subarray(p + 46, p + 46 + nLen).toString("utf8");
    p += 46 + nLen + eLen + cLen;
    if (!quer(nome)) continue;
    const ln = buf.readUInt16LE(local + 26);
    const le = buf.readUInt16LE(local + 28);
    const ini = local + 30 + ln + le;
    const dados = buf.subarray(ini, ini + tamComp);
    saida.set(nome, metodo === 0 ? Buffer.from(dados) : inflateRawSync(dados));
  }
  return saida;
}

const desescapar = (t: string) => t.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

/** Excel .xlsx → texto: cada linha vira "col1 | col2 | ...", com o nome da aba antes. */
export function textoDeXlsx(buf: Buffer): string {
  const z = lerZip(buf, (n) => n === "xl/sharedStrings.xml" || n === "xl/workbook.xml" || /^xl\/worksheets\/sheet\d+\.xml$/.test(n));
  const comp = z.get("xl/sharedStrings.xml")?.toString("utf8") ?? "";
  const strings = [...comp.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => desescapar([...m[1]!.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join("")));
  const nomesAbas = [...(z.get("xl/workbook.xml")?.toString("utf8") ?? "").matchAll(/<sheet[^>]*name="([^"]+)"/g)].map((m) => desescapar(m[1]!));
  const folhas = [...z.keys()].filter((n) => n.startsWith("xl/worksheets/")).sort((a, b) => Number(/(\d+)/.exec(a)![1]) - Number(/(\d+)/.exec(b)![1]));
  const partes: string[] = [];
  folhas.forEach((f, i) => {
    const xml = z.get(f)!.toString("utf8");
    partes.push(`## ${nomesAbas[i] ?? `Aba ${i + 1}`}`);
    for (const row of xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
      const cels: string[] = [];
      for (const c of row[1]!.matchAll(/<c([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const attrs = c[1] ?? "";
        const corpo = c[2] ?? "";
        const v = /<v>([\s\S]*?)<\/v>/.exec(corpo)?.[1];
        const inline = /<is>[\s\S]*?<t[^>]*>([\s\S]*?)<\/t>/.exec(corpo)?.[1];
        let txt = "";
        if (/t="s"/.test(attrs) && v !== undefined) txt = strings[Number(v)] ?? "";
        else if (inline !== undefined) txt = desescapar(inline);
        else if (v !== undefined) txt = desescapar(v);
        cels.push(txt.trim());
      }
      if (cels.some(Boolean)) partes.push(cels.join(" | "));
      if (partes.join("\n").length > LIMITE) break;
    }
  });
  return partes.join("\n").slice(0, LIMITE);
}

/** Decodifica uma string literal de PDF "(...)" com escapes. */
function literalPdf(s: string): string {
  return s.replace(/\\([nrtbf()\\]|[0-7]{1,3})/g, (_, e: string) => {
    if (/^[0-7]/.test(e)) return String.fromCharCode(parseInt(e, 8));
    return ({ n: "\n", r: "\r", t: "\t", b: "", f: "", "(": "(", ")": ")", "\\": "\\" } as Record<string, string>)[e] ?? e;
  });
}

/** String hexadecimal de PDF "<48656C6C6F>" (fontes simples: 1 byte por letra). */
function hexPdf(h: string): string {
  const l = h.replace(/\s+/g, "");
  return Buffer.from(l.length % 2 ? l + "0" : l, "hex").toString("latin1");
}

/** PDF → texto (PDFs gerados por programas: notas, catálogos, tabelas de preço). */
export function textoDePdf(buf: Buffer): string {
  const bin = buf.toString("latin1");
  const partes: string[] = [];
  const re = /stream\r?\n/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(bin))) {
    const ini = m.index + m[0].length;
    const fim = bin.indexOf("endstream", ini);
    if (fim < 0) break;
    const dic = bin.slice(Math.max(0, m.index - 400), m.index);
    let dados = buf.subarray(ini, fim);
    let conteudo: string;
    try {
      conteudo = /FlateDecode/.test(dic.slice(dic.lastIndexOf("<<"))) ? inflateSync(dados).toString("latin1") : dados.toString("latin1");
    } catch {
      try {
        dados = dados.subarray(0, dados.length - 2);
        conteudo = inflateSync(dados).toString("latin1");
      } catch {
        re.lastIndex = fim;
        continue;
      }
    }
    re.lastIndex = fim;
    if (!/(Tj|TJ|'|")\s/.test(conteudo) || !/BT[\s\S]*ET/.test(conteudo)) continue;
    for (const bloco of conteudo.matchAll(/BT([\s\S]*?)ET/g)) {
      const linha: string[] = [];
      for (const op of bloco[1]!.matchAll(/\[((?:\\.|[^\]])*)\]\s*TJ|\(((?:\\.|[^)\\])*)\)\s*(?:Tj|'|")|(T\*|Td|TD)|<([0-9A-Fa-f\s]+)>\s*Tj/g)) {
        if (op[4] !== undefined) linha.push(hexPdf(op[4]));
        else if (op[3]) {
          if (linha.length) partes.push(linha.join(""));
          linha.length = 0;
        } else if (op[1] !== undefined) {
          const pedacos = [...op[1].matchAll(/\(((?:\\.|[^)\\])*)\)|(-?\d+(?:\.\d+)?)|<([0-9A-Fa-f\s]+)>/g)];
          for (const p of pedacos) {
            if (p[3] !== undefined) linha.push(hexPdf(p[3]));
            else if (p[1] !== undefined) linha.push(literalPdf(p[1]));
            else if (p[2] && Number(p[2]) < -200) linha.push(" ");
          }
        } else if (op[2] !== undefined) linha.push(literalPdf(op[2]));
      }
      if (linha.length) partes.push(linha.join(""));
    }
    if (partes.join("\n").length > LIMITE) break;
  }
  return partes
    .map((l) => l.replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/g, "").trim())
    .filter(Boolean)
    .join("\n")
    .slice(0, LIMITE);
}

export type TipoArquivo = "pdf" | "planilha" | "texto" | "html";
/** Escolhe o extrator pelo nome/mime e devolve o texto. */
export function extrairTexto(nome: string, mime: string, buf: Buffer): { tipo: TipoArquivo; texto: string } {
  const n = nome.toLowerCase();
  if (n.endsWith(".pdf") || mime === "application/pdf") return { tipo: "pdf", texto: textoDePdf(buf) };
  if (n.endsWith(".xlsx") || mime.includes("spreadsheetml")) return { tipo: "planilha", texto: textoDeXlsx(buf) };
  if (n.endsWith(".html") || n.endsWith(".htm") || mime === "text/html") return { tipo: "html", texto: textoDeHtml(buf.toString("utf8")).texto };
  if (n.endsWith(".csv")) return { tipo: "planilha", texto: buf.toString("utf8").replace(/^﻿/, "").slice(0, LIMITE) };
  return { tipo: "texto", texto: buf.toString("utf8").replace(/^﻿/, "").slice(0, LIMITE) };
}

/** Pedaços de ~900 caracteres (quebrando em linha) para buscar só o que interessa à pergunta. */
export function pedacos(texto: string, tam = 900): string[] {
  const out: string[] = [];
  let atual = "";
  for (const l of texto.split("\n")) {
    if (atual.length + l.length > tam && atual) {
      out.push(atual);
      atual = "";
    }
    atual += (atual ? "\n" : "") + l.slice(0, tam * 2);
  }
  if (atual) out.push(atual);
  return out;
}

const PARADAS = new Set("a o e de da do das dos em no na nos nas um uma uns umas para por com sem que se ou ao aos as os é eu você voce vc tem ter qual quais quanto como onde quando me te lhe isso essa esse esta este oi olá ola bom dia boa tarde noite obrigado obrigada pra pro".split(" "));
const termos = (t: string) =>
  t
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 2 && !PARADAS.has(w));

/** Escolhe os pedaços mais parecidos com a pergunta (contagem de termos com peso pela raridade). */
export function maisRelevantes(pecas: { origem: string; texto: string }[], pergunta: string, n = 6): { origem: string; texto: string }[] {
  const q = [...new Set(termos(pergunta))];
  if (!q.length || !pecas.length) return pecas.slice(0, Math.min(n, 2));
  const docs = pecas.map((p) => termos(p.texto));
  const df = new Map<string, number>();
  for (const d of docs) for (const w of new Set(d)) df.set(w, (df.get(w) ?? 0) + 1);
  const N = docs.length;
  const pont = docs.map((d, i) => {
    const tf = new Map<string, number>();
    for (const w of d) tf.set(w, (tf.get(w) ?? 0) + 1);
    let s = 0;
    for (const w of q) {
      // prefixo também conta (camiseta / camisetas)
      let f = tf.get(w) ?? 0;
      if (!f) for (const [k, v] of tf) if (k.startsWith(w.slice(0, Math.max(4, w.length - 2)))) f += v * 0.6;
      if (f) s += (Math.log(1 + N / (df.get(w) ?? 1)) * f) / (f + 1.2);
    }
    return { i, s };
  });
  return pont
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .slice(0, n)
    .map((x) => pecas[x.i]!);
}
