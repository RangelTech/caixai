import { Maximize2, Plus, Sparkles, X } from "lucide-react";
import { useState } from "react";
import { cn } from "../ui/base";
import { Chat } from "./Chat";
import { useIa } from "./contexto";

/**
 * Gaveta lateral da IA (spec 67 §22.2): abre por cima da tela atual SEM fundo escuro,
 * então a tela continua visível e utilizável. No celular ocupa a tela toda.
 */
export function GavetaIa() {
  const ia = useIa();
  const [conversa, setConversa] = useState<string | null>(null);
  const [chave, setChave] = useState(0);
  if (!ia) return null;
  return (
    <aside
      aria-label="Sócio"
      aria-hidden={!ia.aberto}
      className={cn(
        "fixed inset-y-0 right-0 z-[60] flex w-full flex-col border-l border-zinc-200 bg-white shadow-[0_0_40px_rgba(0,0,0,0.08)] transition-[translate,opacity] duration-300 sm:w-[420px]",
        ia.aberto ? "translate-x-0 opacity-100" : "pointer-events-none translate-x-full opacity-0",
      )}
    >
      <header className="flex items-center gap-3 border-b border-zinc-100 px-5 py-4">
        <div className="flex size-8 items-center justify-center rounded-xl bg-zinc-900 text-white">
          <Sparkles className="size-4" aria-hidden />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-[15px] font-semibold">Sócio</div>
          {ia.contexto && <div className="truncate text-xs text-zinc-500">Vendo: {ia.contexto.titulo}</div>}
        </div>
        <button
          aria-label="Nova conversa"
          title="Nova conversa"
          onClick={() => (setConversa(null), setChave((k) => k + 1))}
          className="rounded-lg p-2 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900"
        >
          <Plus className="size-4" />
        </button>
        <a aria-label="Abrir em tela cheia" title="Abrir em tela cheia (F1 fecha e abre)" href={`#/ia${conversa ? `?c=${conversa}` : ""}`} onClick={ia.fechar} className="rounded-lg p-2 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900">
          <Maximize2 className="size-4" />
        </a>
        <button aria-label="Fechar" title="Fechar (F1)" onClick={ia.fechar} className="rounded-lg p-2 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900">
          <X className="size-4" />
        </button>
      </header>
      {ia.aberto && <Chat key={chave} compacto conversaId={conversa} aoMudarConversa={setConversa} contexto={ia.contexto} perguntaInicial={ia.pergunta} />}
    </aside>
  );
}

/** Botão "Pergunte ao Sócio" que aparece no cabeçalho de toda tela. */
export function BotaoIa() {
  const ia = useIa();
  if (!ia) return null;
  return (
    <button
      onClick={() => ia.abrir()}
      title="Fale com o Sócio (F1)"
      className="inline-flex h-10 items-center gap-2 rounded-xl border border-zinc-200 bg-white px-3.5 text-sm font-medium text-zinc-700 shadow-sm transition-all hover:border-zinc-300 hover:text-zinc-900 active:scale-[0.98]"
    >
      <Sparkles className="size-4 text-violet-600" aria-hidden /> Pergunte ao Sócio
    </button>
  );
}

/** "?" ao lado de um campo difícil: abre a IA já perguntando sobre ele. */
export function PerguntaCampo({ pergunta }: { pergunta: string }) {
  const ia = useIa();
  if (!ia) return null;
  return (
    <button
      type="button"
      onClick={() => ia.abrir(pergunta, true)}
      aria-label={`Perguntar ao Sócio: ${pergunta}`}
      title="Chamar o Sócio"
      className="inline-flex size-5 items-center justify-center rounded-full border border-zinc-300 text-[11px] font-semibold text-zinc-500 transition-colors hover:border-violet-400 hover:text-violet-700"
    >
      ?
    </button>
  );
}
