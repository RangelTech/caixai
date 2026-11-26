/**
 * Relógio lógico híbrido (HLC). Ordena eventos de terminais diferentes mesmo com
 * relógio de parede adiantado ou atrasado, e é o critério de "último a gravar vence"
 * nos cadastros (spec 67 §6.4).
 *
 * Forma serializada (ordenável como texto): "<ms 15 dígitos>-<contador 5 dígitos>-<nó>".
 */

export interface Hlc {
  ms: number;
  contador: number;
  no: string;
}

export const DERIVA_MAXIMA_MS = 5 * 60 * 1000;

export class ErroRelogio extends Error {
  constructor(m: string) {
    super(m);
    this.name = "ErroRelogio";
  }
}

export class RelogioHibrido {
  private ultimo: Hlc;

  constructor(
    private readonly no: string,
    private readonly agora: () => number = Date.now,
  ) {
    if (!no || no.includes("-")) throw new ErroRelogio("nó do relógio precisa ser um texto sem hífen");
    this.ultimo = { ms: 0, contador: 0, no };
  }

  /** Carimbo para um evento criado aqui. */
  tick(): Hlc {
    const fisico = this.agora();
    if (fisico > this.ultimo.ms) {
      this.ultimo = { ms: fisico, contador: 0, no: this.no };
    } else {
      this.ultimo = { ms: this.ultimo.ms, contador: this.ultimo.contador + 1, no: this.no };
    }
    return { ...this.ultimo };
  }

  /** Ajusta o relógio ao receber um carimbo de outro nó. */
  receber(remoto: Hlc): Hlc {
    const fisico = this.agora();
    if (remoto.ms - fisico > DERIVA_MAXIMA_MS) {
      throw new ErroRelogio(`relógio remoto ${remoto.no} adiantado demais (${remoto.ms - fisico} ms)`);
    }
    const ms = Math.max(fisico, this.ultimo.ms, remoto.ms);
    let contador: number;
    if (ms === this.ultimo.ms && ms === remoto.ms) contador = Math.max(this.ultimo.contador, remoto.contador) + 1;
    else if (ms === this.ultimo.ms) contador = this.ultimo.contador + 1;
    else if (ms === remoto.ms) contador = remoto.contador + 1;
    else contador = 0;
    this.ultimo = { ms, contador, no: this.no };
    return { ...this.ultimo };
  }
}

export function serializar(h: Hlc): string {
  return `${String(h.ms).padStart(15, "0")}-${String(h.contador).padStart(5, "0")}-${h.no}`;
}

export function desserializar(s: string): Hlc {
  const m = /^(\d{15})-(\d{5})-(.+)$/.exec(s);
  if (!m) throw new ErroRelogio(`carimbo inválido: ${s}`);
  return { ms: Number(m[1]), contador: Number(m[2]), no: m[3] as string };
}

export function comparar(a: Hlc, b: Hlc): number {
  return a.ms - b.ms || a.contador - b.contador || (a.no < b.no ? -1 : a.no > b.no ? 1 : 0);
}
