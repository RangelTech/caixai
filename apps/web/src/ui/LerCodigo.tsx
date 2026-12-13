import { useEffect, useRef, useState } from "react";
import { ScanBarcode, X } from "lucide-react";
import { contextoDeSom } from "./som";

/**
 * Ler código de barras pela câmera (spec 97 §4: app Android). Usa o leitor nativo do aparelho (BarcodeDetector) e o
 * ZXing em JS puro (funciona sem internet: vai junto no pacote, carregado só quando abre): sozinho onde o nativo não
 * existe, e junto com ele quando o nativo não leu nada em 1,5 s.
 */

const FORMATOS = ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "itf", "qr_code"];

/** Aparelho de toque com câmera (celular, tablet). No computador o leitor USB já "digita" o código. */
export function cameraDisponivel(): boolean {
  if (typeof window === "undefined" || !navigator.mediaDevices?.getUserMedia) return false;
  return window.matchMedia?.("(pointer: coarse)").matches ?? false;
}

function bipe() {
  try {
    navigator.vibrate?.(60);
    const c = contextoDeSom();
    if (!c) return;
    const o = c.createOscillator();
    const g = c.createGain();
    o.frequency.value = 1800;
    g.gain.value = 0.08;
    o.connect(g).connect(c.destination);
    o.start();
    o.stop(c.currentTime + 0.08);
  } catch {
    // som é enfeite
  }
}

type Detector = { detect: (v: HTMLVideoElement) => Promise<{ rawValue: string }[]> };

async function criarDetectorNativo(): Promise<Detector | null> {
  const BD = (window as unknown as { BarcodeDetector?: { new (o: { formats: string[] }): Detector; getSupportedFormats?: () => Promise<string[]> } }).BarcodeDetector;
  if (!BD) return null;
  try {
    const suportados = (await BD.getSupportedFormats?.()) ?? FORMATOS;
    const formats = FORMATOS.filter((f) => suportados.includes(f));
    return formats.length ? new BD({ formats }) : null;
  } catch {
    return null;
  }
}

export function LeitorCamera({ aoLer, aoFechar, titulo = "Aponte para o código de barras" }: { aoLer: (codigo: string) => void; aoFechar: () => void; titulo?: string | undefined }) {
  const video = useRef<HTMLVideoElement>(null);
  const [erro, setErro] = useState<string | null>(null);
  // a tela de trás pode redesenhar à vontade: a câmera não reinicia
  const avisar = useRef(aoLer);
  avisar.current = aoLer;

  useEffect(() => {
    let vivo = true;
    let fluxo: MediaStream | null = null;
    let pararZxing: (() => void) | null = null;
    let quadro = 0;
    const lido = (c: string) => {
      if (!vivo || !c) return;
      vivo = false;
      bipe();
      avisar.current(c.trim());
    };
    (async () => {
      try {
        fluxo = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
      } catch {
        setErro("Sem acesso à câmera. Libere a câmera para o Gesthor nas configurações do aparelho.");
        return;
      }
      const v = video.current;
      if (!vivo || !v) return fluxo.getTracks().forEach((t) => t.stop());
      v.srcObject = fluxo;
      await v.play().catch(() => undefined);
      const nativo = await criarDetectorNativo();
      if (nativo) {
        const olhar = async () => {
          if (!vivo) return;
          try {
            const r = await nativo.detect(v);
            if (r[0]?.rawValue) return lido(r[0].rawValue);
          } catch {
            // quadro ainda sem imagem
          }
          quadro = requestAnimationFrame(() => void olhar());
        };
        void olhar();
        // o leitor nativo existe mas pode não ler nada (Android sem os serviços do Google, ou o módulo de leitura
        // ainda não baixado: achado no BlueStacks, T15). Se em 1,5 s não leu, o ZXing entra junto; vale o primeiro.
        await new Promise((r) => setTimeout(r, 1500));
        if (!vivo) return;
      }
      const { BrowserMultiFormatReader } = await import("@zxing/browser");
      if (!vivo) return;
      const leitor = new BrowserMultiFormatReader();
      const controle = await leitor.decodeFromVideoElement(v, (r) => r && lido(r.getText()));
      if (!vivo) return controle.stop();
      pararZxing = () => controle.stop();
    })();
    return () => {
      vivo = false;
      cancelAnimationFrame(quadro);
      pararZxing?.();
      fluxo?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  return (
    <div role="dialog" aria-modal="true" aria-label="Ler código pela câmera" className="fixed inset-0 z-[80] flex flex-col bg-black">
      <div className="flex items-center justify-between px-4 pb-3 pt-[max(env(safe-area-inset-top),16px)] text-white">
        <p className="text-[15px] font-medium">{titulo}</p>
        <button type="button" onClick={aoFechar} aria-label="Fechar câmera" className="grid size-11 place-items-center rounded-full bg-white/10 transition hover:bg-white/20">
          <X className="size-5" />
        </button>
      </div>
      <div className="relative min-h-0 flex-1">
        <video ref={video} playsInline muted className="absolute inset-0 size-full object-cover" />
        <div className="pointer-events-none absolute inset-0 grid place-items-center">
          <div className="h-40 w-[78%] max-w-md rounded-3xl border-2 border-white/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]" />
        </div>
        {erro && <p className="absolute inset-x-6 bottom-10 rounded-2xl bg-white p-4 text-[15px] text-zinc-800">{erro}</p>}
      </div>
    </div>
  );
}

/** Botão de câmera para colocar ao lado de um campo de código. Só aparece em aparelho de toque. */
export function BotaoCamera({ aoLer, className = "", titulo }: { aoLer: (codigo: string) => void; className?: string; titulo?: string }) {
  const [aberto, setAberto] = useState(false);
  if (!cameraDisponivel()) return null;
  return (
    <>
      <button type="button" onClick={() => setAberto(true)} aria-label="Ler código pela câmera" title="Ler código pela câmera" className={`grid size-11 shrink-0 place-items-center rounded-xl text-zinc-600 transition hover:bg-zinc-100 active:scale-95 ${className}`}>
        <ScanBarcode className="size-6" />
      </button>
      {aberto && (
        <LeitorCamera
          titulo={titulo}
          aoFechar={() => setAberto(false)}
          aoLer={(c) => {
            setAberto(false);
            aoLer(c);
          }}
        />
      )}
    </>
  );
}
