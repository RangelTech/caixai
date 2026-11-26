/**
 * Comandos ESC/POS para impressora térmica (Epson, Elgin, Bematech, Daruma, Tanca e genéricas).
 * Texto em CP850 (padrão dessas impressoras no Brasil), para os acentos saírem certos.
 */

const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

/** Unicode → CP850 para o que aparece em cupom brasileiro. */
const CP850: Record<string, number> = {
  Ç: 0x80, ü: 0x81, é: 0x82, â: 0x83, ä: 0x84, à: 0x85, ç: 0x87, ê: 0x88, è: 0x8a, ï: 0x8b, î: 0x8c, Ä: 0x8e,
  É: 0x90, ô: 0x93, ö: 0x94, ò: 0x95, û: 0x96, ù: 0x97, Ö: 0x99, Ü: 0x9a, á: 0xa0, í: 0xa1, ó: 0xa2, ú: 0xa3,
  ñ: 0xa4, Ñ: 0xa5, ª: 0xa6, º: 0xa7, Á: 0xb5, Â: 0xb6, À: 0xb7, ã: 0xc6, Ã: 0xc7, Ê: 0xd2, Í: 0xd6, Ó: 0xe0,
  Ô: 0xe2, õ: 0xe4, Õ: 0xe5, Ú: 0xe9, "°": 0xf8, "·": 0xfa,
};

export const DE_CP850: Record<number, string> = Object.fromEntries(Object.entries(CP850).map(([k, v]) => [v, k]));

export function codificar(texto: string): number[] {
  const r: number[] = [];
  for (const ch of texto) {
    const c = ch.codePointAt(0)!;
    if (c >= 0x20 && c < 0x7f) r.push(c);
    else if (CP850[ch] !== undefined) r.push(CP850[ch]!);
    else {
      // sem equivalente: tira o acento; se ainda não der, "?"
      const base = ch.normalize("NFD").replace(/[̀-ͯ]/g, "");
      const b = base.codePointAt(0) ?? 0x3f;
      r.push(b >= 0x20 && b < 0x7f ? b : 0x3f);
    }
  }
  return r;
}

export type Alinhamento = "esquerda" | "centro" | "direita";

/** Monta os bytes de um impresso, comando por comando. */
export class Escpos {
  private b: number[] = [ESC, 0x40, ESC, 0x74, 2]; // inicializa + página de código CP850

  alinhar(a: Alinhamento): this {
    this.b.push(ESC, 0x61, a === "esquerda" ? 0 : a === "centro" ? 1 : 2);
    return this;
  }
  negrito(ligado: boolean): this {
    this.b.push(ESC, 0x45, ligado ? 1 : 0);
    return this;
  }
  /** Fonte dupla (altura e largura). */
  grande(ligado: boolean): this {
    this.b.push(GS, 0x21, ligado ? 0x11 : 0x00);
    return this;
  }
  texto(t: string): this {
    this.b.push(...codificar(t));
    return this;
  }
  linha(t = ""): this {
    return this.texto(t).avancar(1);
  }
  avancar(n = 1): this {
    for (let i = 0; i < n; i++) this.b.push(LF);
    return this;
  }
  /** Avança o papel e corta (parcial). */
  cortar(): this {
    this.b.push(GS, 0x56, 66, 3);
    return this;
  }
  /** Pulso para abrir a gaveta ligada à impressora. */
  abrirGaveta(): this {
    this.b.push(ESC, 0x70, 0, 25, 250);
    return this;
  }
  /** QR Code (modelo 2, correção M) pelo comando GS ( k; módulo de 1 a 16 pontos. */
  qrCode(dados: string, modulo = 5): this {
    const d = Array.from(new TextEncoder().encode(dados));
    const n = d.length + 3;
    this.b.push(GS, 0x28, 0x6b, 4, 0, 0x31, 0x41, 0x32, 0x00); // modelo 2
    this.b.push(GS, 0x28, 0x6b, 3, 0, 0x31, 0x43, Math.min(Math.max(modulo, 1), 16)); // tamanho do módulo
    this.b.push(GS, 0x28, 0x6b, 3, 0, 0x31, 0x45, 0x31); // correção M
    this.b.push(GS, 0x28, 0x6b, n & 0xff, n >> 8, 0x31, 0x50, 0x30, ...d); // guarda
    this.b.push(GS, 0x28, 0x6b, 3, 0, 0x31, 0x51, 0x30); // imprime
    return this;
  }
  bytes(): Uint8Array {
    return Uint8Array.from(this.b);
  }
}

/**
 * Lê bytes ESC/POS e devolve o texto impresso (linhas) e os comandos vistos.
 * Usado nos testes e pelo emulador de impressora.
 */
export function decodificar(bytes: Uint8Array): { linhas: string[]; cortes: number; gaveta: number; negrito: string[]; qrs: string[] } {
  const linhas: string[] = [];
  const negrito: string[] = [];
  let atual = "";
  let emNegrito = false;
  let trechoNegrito = "";
  let cortes = 0;
  let gaveta = 0;
  const qrs: string[] = [];
  for (let i = 0; i < bytes.length; i++) {
    const c = bytes[i]!;
    if (c === ESC) {
      const cmd = bytes[i + 1];
      if (cmd === 0x40) i += 1;
      else if (cmd === 0x74 || cmd === 0x61) i += 2;
      else if (cmd === 0x45) {
        emNegrito = bytes[i + 2] === 1;
        if (!emNegrito && trechoNegrito.trim()) negrito.push(trechoNegrito.trim());
        trechoNegrito = "";
        i += 2;
      } else if (cmd === 0x70) {
        gaveta++;
        i += 4;
      } else i += 1;
      continue;
    }
    if (c === GS) {
      const cmd = bytes[i + 1];
      if (cmd === 0x28 && bytes[i + 2] === 0x6b) {
        const tam = bytes[i + 3]! + (bytes[i + 4]! << 8);
        if (bytes[i + 6] === 0x50) qrs.push(new TextDecoder().decode(bytes.subarray(i + 8, i + 5 + tam)));
        i += 4 + tam;
      } else if (cmd === 0x21) i += 2;
      else if (cmd === 0x56) {
        cortes++;
        i += 3;
      } else i += 1;
      continue;
    }
    if (c === LF) {
      linhas.push(atual);
      atual = "";
      if (emNegrito) trechoNegrito += " ";
      continue;
    }
    const ch = c < 0x80 ? String.fromCharCode(c) : (DE_CP850[c] ?? "?");
    atual += ch;
    if (emNegrito) trechoNegrito += ch;
  }
  if (atual) linhas.push(atual);
  return { linhas, cortes, gaveta, negrito, qrs };
}
