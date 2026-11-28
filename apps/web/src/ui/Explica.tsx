import { Sparkles } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

/** Abre a IA com a pergunta (a gaveta da IA escuta este evento; sem IA na tela, nada acontece). */
export function perguntarIa(pergunta: string) {
  window.dispatchEvent(new CustomEvent("caixai:perguntar", { detail: pergunta }));
}

/**
 * Interrogação pequena ao lado do nome do campo: passar o mouse ou tocar mostra o que é o campo, em português simples;
 * embaixo, "Perguntar à IA" para tirar a dúvida com os dados da empresa.
 */
export function Explica({ texto, pergunta }: { texto: string; pergunta?: string }) {
  const [aberto, setAberto] = useState(false);
  const id = useId();
  const caixa = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!aberto) return;
    const fora = (e: MouseEvent) => !caixa.current?.contains(e.target as Node) && setAberto(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setAberto(false);
    document.addEventListener("mousedown", fora);
    document.addEventListener("keydown", esc);
    return () => (document.removeEventListener("mousedown", fora), document.removeEventListener("keydown", esc));
  }, [aberto]);
  return (
    <span ref={caixa} className="relative inline-flex" onMouseEnter={() => setAberto(true)} onMouseLeave={() => setAberto(false)}>
      <button
        type="button"
        aria-label="O que é isto?"
        aria-expanded={aberto}
        aria-controls={id}
        onClick={(e) => (e.preventDefault(), setAberto((x) => !x))}
        className="inline-flex size-[18px] items-center justify-center rounded-full border border-zinc-300 text-[11px] font-semibold text-zinc-500 transition-colors hover:border-zinc-500 hover:text-zinc-800"
      >
        ?
      </button>
      {aberto && (
        <span id={id} role="tooltip" className="absolute left-1/2 top-6 z-40 w-72 -translate-x-1/2 rounded-2xl border border-zinc-200 bg-white p-4 text-left text-sm font-normal leading-relaxed text-zinc-700 shadow-xl">
          {texto}
          {pergunta && (
            <button type="button" onClick={() => (setAberto(false), perguntarIa(pergunta))} className="mt-3 flex items-center gap-1.5 text-sm font-medium text-violet-700 hover:underline">
              <Sparkles className="size-3.5" aria-hidden /> Perguntar à IA
            </button>
          )}
        </span>
      )}
    </span>
  );
}
