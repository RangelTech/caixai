/**
 * Ditado (spec 89 §9): a fala vira texto enquanto a pessoa fala, pela ponte `/v1/voz` (websocket) da nossa API, que repassa ao
 * relay de voz do 9Router. A gravação inteira roda junto desde o começo: se a voz ao vivo não abrir ou cair antes do 1º
 * texto, a gravação vai para `/v1/voz/transcrever` (plano B) e a pessoa só espera um pouco mais. O áudio nunca é guardado.
 *
 * Esta parte não depende do navegador (o websocket, o microfone e o envio entram por fora), para ser testada sem áudio.
 */

export type EstadoVoz = "parado" | "abrindo" | "ouvindo" | "transcrevendo" | "erro";

export const VOZ_MAX_MS = 6 * 60_000;
export const VOZ_MAX_BYTES = 25 * 1024 * 1024;
export const MSG_VOZ_FORA = "O ditado está indisponível agora. Escreva ou tente em instantes.";
export const MSG_VOZ_OFFLINE = "O ditado precisa de internet.";
export const MSG_SEM_MICROFONE = "Libere o microfone para ditar (no cadeado ao lado do endereço).";

/** Websocket mínimo (o do navegador serve). */
export interface SocketVoz {
  readyState: number;
  binaryType?: string;
  send(d: string | ArrayBuffer): void;
  close(code?: number, motivo?: string): void;
  onopen: ((e: unknown) => void) | null;
  onmessage: ((e: { data: unknown }) => void) | null;
  onclose: ((e: { code?: number; reason?: string }) => void) | null;
  onerror: ((e: unknown) => void) | null;
}

/** O microfone aberto: manda pedaços PCM16 16 kHz e guarda a gravação inteira (para o plano B). */
export interface MicrofoneAberto {
  aoPcm(fn: (pcm: ArrayBuffer) => void): void;
  /** Para tudo e devolve a gravação inteira (webm/opus ou mp4/aac). */
  parar(): Promise<Blob | null>;
  /** Nível do som de 0 a 1, para a onda. */
  nivel(): number;
}

export interface DepsVoz {
  abrirSocket(): SocketVoz;
  abrirMicrofone(): Promise<MicrofoneAberto>;
  transcrever(gravacao: Blob): Promise<string>;
  token(): string | null;
  /** Para testes: relógio de espera. */
  esperar?: (ms: number) => Promise<void>;
}

export interface EventosVoz {
  estado(e: EstadoVoz, erro?: string): void;
  /** Texto acumulado desta fala (substitui o anterior). */
  texto(t: string): void;
}

const ABERTO = 1;

/** Junta o que já estava no campo com o que foi ditado, sem espaço duplo. */
export function juntarDitado(base: string, ditado: string): string {
  const d = ditado.trim();
  if (!d) return base;
  if (!base.trim()) return d;
  return /\s$/.test(base) ? base + d : `${base} ${d}`;
}

/** Endereço do websocket de voz a partir da base da API ("" = mesma origem). */
export function urlVoz(base: string, origem: string): string {
  const u = new URL(base || origem);
  u.protocol = u.protocol === "https:" ? "wss:" : "ws:";
  u.pathname = `${u.pathname.replace(/\/$/, "")}/v1/voz`;
  u.search = "";
  return u.toString();
}

/** Nome do arquivo com a extensão certa (o Whisper reconhece o formato pelo nome). */
export function nomeGravacao(tipo: string): string {
  if (/mp4|aac|m4a/.test(tipo)) return "fala.mp4";
  if (/ogg/.test(tipo)) return "fala.ogg";
  if (/wav/.test(tipo)) return "fala.wav";
  return "fala.webm";
}

/** Uma fala: abre, ouve, para. Use uma por toque no microfone. */
export class SessaoVoz {
  private socket: SocketVoz | null = null;
  private mic: MicrofoneAberto | null = null;
  private textoAtual = "";
  private aoVivo = false;
  private terminou = false;
  private limite: ReturnType<typeof setTimeout> | null = null;
  private fimDaFala: (() => void) | null = null;
  private cancelado = false;
  private recusa: string | null = null;

  constructor(
    private readonly d: DepsVoz,
    private readonly ev: EventosVoz,
  ) {}

  get texto() {
    return this.textoAtual;
  }

  nivel() {
    return this.mic?.nivel() ?? 0;
  }

  async iniciar() {
    this.ev.estado("abrindo");
    try {
      this.mic = await this.d.abrirMicrofone();
    } catch {
      this.terminou = true;
      this.ev.estado("erro", MSG_SEM_MICROFONE);
      return;
    }
    this.limite = setTimeout(() => void this.parar(), VOZ_MAX_MS);
    // a fala já está sendo gravada; o ao vivo é um bônus
    this.ev.estado("ouvindo");
    this.abrirAoVivo();
  }

  private abrirAoVivo() {
    let s: SocketVoz;
    try {
      s = this.d.abrirSocket();
    } catch {
      return;
    }
    this.socket = s;
    s.binaryType = "arraybuffer";
    s.onopen = () => s.send(JSON.stringify({ type: "Auth", token: this.d.token() ?? "" }));
    s.onmessage = (e) => {
      if (typeof e.data !== "string") return;
      let m: { type?: string; data?: string } = {};
      try {
        m = JSON.parse(e.data);
      } catch {
        return;
      }
      if (m.type === "Pronto") {
        this.aoVivo = true;
        this.mic?.aoPcm((pcm) => {
          if (s.readyState === ABERTO) s.send(pcm);
        });
      } else if (m.type === "TranscriptText" && typeof m.data === "string") {
        this.textoAtual = m.data;
        if (!this.cancelado) this.ev.texto(m.data);
      } else if (m.type === "TranscriptEndpoint") {
        this.fimDaFala?.();
      } else if (m.type === "Error" && m.data && !this.textoAtual) {
        // recusado pela ponte (limite, cota, sessão): guarda a mensagem; sem texto ao vivo, a gravação resolve no fim
        this.recusa = m.data;
      }
    };
    s.onerror = () => undefined;
    s.onclose = () => {
      this.aoVivo = false;
      this.fimDaFala?.();
    };
  }

  /** Para de ouvir. O texto final já foi entregue por `texto` quando a promessa termina. */
  async parar() {
    if (this.terminou) return;
    this.terminou = true;
    if (this.limite) clearTimeout(this.limite);
    const esperar = this.d.esperar ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    const gravacao = this.mic ? await this.mic.parar().catch(() => null) : null;
    const s = this.socket;
    if (s && s.readyState === ABERTO && this.aoVivo) {
      // pede o fim da fala e espera o último texto (até 2 s)
      const fim = new Promise<void>((r) => (this.fimDaFala = r));
      s.send(JSON.stringify({ type: "CloseStream" }));
      await Promise.race([fim, esperar(2000)]);
    }
    this.fimDaFala = null;
    s?.close(1000, "fim");
    if (this.textoAtual.trim()) {
      this.ev.texto(this.textoAtual);
      this.ev.estado("parado");
      return;
    }
    // plano B: a voz ao vivo não deu texto; manda a gravação inteira
    if (this.recusa && /teste acabaram|assinatura|Entre novamente/.test(this.recusa)) {
      this.ev.estado("erro", this.recusa);
      return;
    }
    if (!gravacao || gravacao.size < 800) {
      this.ev.estado("parado");
      return;
    }
    if (gravacao.size > VOZ_MAX_BYTES) {
      this.ev.estado("erro", "A gravação passou de 25 MB. Fale em partes menores.");
      return;
    }
    this.ev.estado("transcrevendo");
    try {
      const t = (await this.d.transcrever(gravacao)).trim();
      this.textoAtual = t;
      if (t) this.ev.texto(t);
      this.ev.estado("parado");
    } catch (e) {
      this.ev.estado("erro", e instanceof Error && e.message && !/fetch|network/i.test(e.message) ? e.message : MSG_VOZ_FORA);
    }
  }

  /** Cancela sem entregar texto (o componente saiu da tela). */
  cancelar() {
    this.cancelado = true;
    this.terminou = true;
    if (this.limite) clearTimeout(this.limite);
    void this.mic?.parar().catch(() => null);
    this.socket?.close(1000, "fim");
  }
}
