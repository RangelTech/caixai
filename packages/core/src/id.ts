/**
 * UUIDv7 (RFC 9562): os 48 primeiros bits são o tempo em ms, então ids gerados
 * offline em terminais diferentes não colidem e ficam ordenados pela criação.
 * Dentro do mesmo gerador o id nunca volta no tempo, mesmo que o relógio volte.
 */

function bytesAleatorios(n: number): Uint8Array {
  const b = new Uint8Array(n);
  globalThis.crypto.getRandomValues(b);
  return b;
}

export class GeradorUuidv7 {
  private ultimoMs = -1;
  private seq = 0;

  gerar(agoraMs: number = Date.now()): string {
    const b = bytesAleatorios(16);
    let ms = agoraMs;
    if (ms <= this.ultimoMs) {
      ms = this.ultimoMs;
      this.seq++;
      if (this.seq > 0xfff) {
        ms = this.ultimoMs + 1;
        this.seq = 0;
      }
    } else {
      // começa numa sequência baixa e aleatória, para sobrar espaço no mesmo ms
      this.seq = (((b[6] ?? 0) & 0x07) << 8) | (b[7] ?? 0);
    }
    this.ultimoMs = ms;

    const t = BigInt(ms);
    for (let i = 0; i < 6; i++) b[i] = Number((t >> BigInt(40 - 8 * i)) & 0xffn);
    b[6] = 0x70 | ((this.seq >> 8) & 0x0f);
    b[7] = this.seq & 0xff;
    b[8] = 0x80 | ((b[8] ?? 0) & 0x3f);

    const hex = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
}

const padrao = new GeradorUuidv7();

export function uuidv7(agoraMs?: number): string {
  return padrao.gerar(agoraMs);
}

const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function ehUuid(v: unknown): v is string {
  return typeof v === "string" && RE_UUID.test(v);
}

/** Momento (ms) gravado num UUIDv7. */
export function msDoUuidv7(id: string): number {
  return Number.parseInt(id.replace(/-/g, "").slice(0, 12), 16);
}
