import { useQuery } from "@tanstack/react-query";
import { Loader2, Mic, MicOff } from "lucide-react";
import { useEffect, useRef, useState, type TextareaHTMLAttributes } from "react";
import { api, BASE, token } from "../api";
import { cn } from "./base";
import { juntarDitado, MSG_VOZ_FORA, MSG_VOZ_OFFLINE, nomeGravacao, SessaoVoz, urlVoz, type EstadoVoz, type MicrofoneAberto, type SocketVoz } from "./voz";

/** O que a nossa API oferece de voz (o caixa offline não responde: o microfone fica desligado). */
export function useVozDisponivel() {
  return useQuery({ queryKey: ["voz-disponivel"], queryFn: () => api<{ ao_vivo: boolean; gravacao: boolean }>("GET", "/v1/voz/disponivel"), staleTime: 10 * 60_000, retry: false });
}

/** Converte o microfone em PCM16 mono 16 kHz, em pedaços de 100 ms (o formato do relay de voz). */
const WORKLET = `class P extends AudioWorkletProcessor{constructor(){super();this.r=sampleRate/16000;this.p=0;this.b=new Int16Array(1600);this.n=0}
process(e){const c=e[0]&&e[0][0];if(!c)return true;for(let i=0;i<c.length;i++){this.p+=1;if(this.p>=this.r){this.p-=this.r;const s=Math.max(-1,Math.min(1,c[i]));this.b[this.n++]=s<0?s*32768:s*32767;if(this.n===this.b.length){this.port.postMessage(this.b.buffer,[this.b.buffer]);this.b=new Int16Array(1600);this.n=0}}}return true}}
registerProcessor("pcm16",P)`;

/** Microfone do navegador: grava a fala inteira (plano B) e, ao mesmo tempo, solta o PCM para a voz ao vivo. */
export async function microfoneDoNavegador(): Promise<MicrofoneAberto> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
  const tipo = ["audio/webm;codecs=opus", "audio/mp4", "audio/webm", "audio/ogg;codecs=opus"].find((t) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported?.(t)) ?? "";
  const partes: Blob[] = [];
  let rec: MediaRecorder | null = null;
  try {
    rec = new MediaRecorder(stream, tipo ? { mimeType: tipo } : undefined);
    rec.ondataavailable = (e) => {
      if (e.data.size) partes.push(e.data);
    };
    rec.start(1000);
  } catch {
    rec = null;
  }
  let ctx: AudioContext;
  try {
    ctx = new AudioContext({ sampleRate: 16000 });
  } catch {
    ctx = new AudioContext();
  }
  void ctx.resume().catch(() => undefined);
  const fonte = ctx.createMediaStreamSource(stream);
  const analisador = ctx.createAnalyser();
  analisador.fftSize = 512;
  fonte.connect(analisador);
  const amostras = new Uint8Array(analisador.fftSize);
  let aoPcm: ((b: ArrayBuffer) => void) | null = null;
  try {
    const url = URL.createObjectURL(new Blob([WORKLET], { type: "application/javascript" }));
    await ctx.audioWorklet.addModule(url);
    URL.revokeObjectURL(url);
    const no = new AudioWorkletNode(ctx, "pcm16");
    no.port.onmessage = (e) => aoPcm?.(e.data as ArrayBuffer);
    // o nó só processa ligado ao fim do grafo; volume zero para não dar eco
    const mudo = ctx.createGain();
    mudo.gain.value = 0;
    fonte.connect(no).connect(mudo).connect(ctx.destination);
  } catch {
    /* sem AudioWorklet: fica só a gravação inteira (plano B) */
  }
  return {
    aoPcm(fn) {
      aoPcm = fn;
    },
    nivel() {
      analisador.getByteTimeDomainData(amostras);
      let s = 0;
      for (const v of amostras) s += ((v - 128) / 128) ** 2;
      return Math.min(1, Math.sqrt(s / amostras.length) * 5);
    },
    parar: () =>
      new Promise<Blob | null>((r) => {
        aoPcm = null;
        const fim = () => {
          for (const t of stream.getTracks()) t.stop();
          void ctx.close().catch(() => undefined);
          r(partes.length ? new Blob(partes, { type: rec?.mimeType || tipo || "audio/webm" }) : null);
        };
        if (rec && rec.state !== "inactive") {
          rec.onstop = fim;
          rec.stop();
        } else fim();
      }),
  };
}

async function transcreverGravacao(g: Blob): Promise<string> {
  const fd = new FormData();
  fd.append("arquivo", new File([g], nomeGravacao(g.type), { type: g.type || "audio/webm" }));
  const t = token.ler();
  const r = await fetch(`${BASE}/v1/voz/transcrever`, { method: "POST", headers: t ? { authorization: `Bearer ${t}` } : {}, body: fd });
  const j = (await r.json().catch(() => ({}))) as { texto?: string; mensagem?: string };
  if (!r.ok) throw new Error(j.mensagem ?? MSG_VOZ_FORA);
  return j.texto ?? "";
}

/**
 * Botão de microfone (spec 89 §9.3): toca para falar, toca de novo para parar. O texto cai no campo enquanto a pessoa fala,
 * junto do que já estava escrito, para conferir antes de enviar. Nunca apaga o que já estava no campo.
 */
export function Microfone({
  valor,
  aoMudar,
  rotulo = "Ditar",
  className,
  desligado = false,
}: {
  valor: string;
  aoMudar: (v: string) => void;
  rotulo?: string;
  className?: string;
  desligado?: boolean;
}) {
  const disp = useVozDisponivel();
  const [estado, setEstado] = useState<EstadoVoz>("parado");
  const [erro, setErro] = useState<string | null>(null);
  const [nivel, setNivel] = useState(0);
  const sessao = useRef<SessaoVoz | null>(null);
  const base = useRef("");
  const muda = useRef(aoMudar);
  muda.current = aoMudar;

  useEffect(() => {
    return () => {
      sessao.current?.cancelar();
    };
  }, []);
  useEffect(() => {
    if (estado !== "ouvindo") {
      setNivel(0);
      return;
    }
    const id = setInterval(() => setNivel(sessao.current?.nivel() ?? 0), 90);
    return () => {
      clearInterval(id);
    };
  }, [estado]);
  useEffect(() => {
    if (!erro) return;
    const id = setTimeout(() => setErro(null), 7000);
    return () => {
      clearTimeout(id);
    };
  }, [erro]);

  const semInternet = disp.isError || (typeof navigator !== "undefined" && navigator.onLine === false);
  const indisponivel = disp.data ? !disp.data.ao_vivo && !disp.data.gravacao : false;
  const bloqueado = desligado || semInternet || indisponivel || disp.isLoading;

  const alternar = async () => {
    if (estado === "ouvindo") {
      await sessao.current?.parar();
      return;
    }
    if (estado !== "parado" && estado !== "erro") return;
    setErro(null);
    base.current = valor;
    const s = new SessaoVoz(
      {
        abrirSocket: () => {
          if (!disp.data?.ao_vivo) throw new Error("sem voz ao vivo");
          return new WebSocket(urlVoz(BASE, location.origin)) as unknown as SocketVoz;
        },
        abrirMicrofone: microfoneDoNavegador,
        transcrever: transcreverGravacao,
        token: () => token.ler(),
      },
      {
        estado: (e, m) => {
          setEstado(e);
          if (m) setErro(m);
        },
        texto: (t) => muda.current(juntarDitado(base.current, t)),
      },
    );
    sessao.current = s;
    await s.iniciar();
  };

  const titulo = semInternet ? MSG_VOZ_OFFLINE : indisponivel ? MSG_VOZ_FORA : estado === "ouvindo" ? "Parar o ditado" : estado === "transcrevendo" ? "Passando a fala para texto…" : rotulo;
  const ouvindo = estado === "ouvindo";
  return (
    <span className="relative inline-flex shrink-0">
      <button
        type="button"
        aria-label={titulo}
        title={titulo}
        aria-pressed={ouvindo}
        data-voz={estado}
        disabled={bloqueado || estado === "abrindo" || estado === "transcrevendo"}
        onClick={() => void alternar()}
        className={cn(
          "flex size-10 items-center justify-center rounded-xl transition-colors disabled:opacity-30",
          ouvindo ? "bg-zinc-900 text-white" : "text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900",
          className,
        )}
      >
        {estado === "abrindo" || estado === "transcrevendo" ? (
          <Loader2 className="size-4 animate-spin" aria-hidden />
        ) : ouvindo ? (
          <span className="flex h-4 items-center gap-[3px]" aria-hidden>
            {[0.6, 1, 0.75, 0.9].map((f, i) => (
              <span key={i} className="w-[3px] rounded-full bg-white transition-[height] duration-100" style={{ height: `${Math.max(3, Math.round(16 * Math.min(1, nivel * f + 0.12)))}px` }} />
            ))}
          </span>
        ) : semInternet || indisponivel ? (
          <MicOff className="size-4" aria-hidden />
        ) : (
          <Mic className="size-4" aria-hidden />
        )}
      </button>
      {erro && (
        <span role="alert" className="absolute bottom-full right-0 z-20 mb-2 w-64 rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs leading-relaxed text-zinc-700 shadow-sm">
          {erro}
        </span>
      )}
    </span>
  );
}

/** Campo de texto com o microfone no canto (evolução, OS, observações): o ditado cai no fim do que já estava escrito. */
export function TextoComVoz({
  valor,
  aoMudar,
  rotuloVoz = "Ditar",
  className,
  ...resto
}: Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "value" | "onChange"> & { valor: string; aoMudar: (v: string) => void; rotuloVoz?: string }) {
  return (
    <span className="relative flex flex-col">
      <textarea {...resto} value={valor} onChange={(e) => aoMudar(e.target.value)} className={cn(className, "pr-12")} />
      <span className="absolute bottom-1.5 right-1.5">
        <Microfone valor={valor} aoMudar={aoMudar} rotulo={rotuloVoz} desligado={!!resto.disabled} className="size-9" />
      </span>
    </span>
  );
}
