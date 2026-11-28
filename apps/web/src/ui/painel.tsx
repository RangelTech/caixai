import { ArrowLeft, X } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** Painel lateral para formulários (em vez de tabela enorme ou modal apertado). */
export function PainelLateral({ aberto, titulo, aoFechar, children, rodape }: { aberto: boolean; titulo: string; aoFechar: () => void; children: ReactNode; rodape?: ReactNode }) {
  useEffect(() => {
    if (!aberto) return;
    const f = (e: KeyboardEvent) => e.key === "Escape" && aoFechar();
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  }, [aberto, aoFechar]);
  if (!aberto) return null;
  // portal no body: a página tem animação com transform, que prenderia o position:fixed dentro dela
  return createPortal(
    <div className="fixed inset-0 z-40 flex justify-end">
      <div className="absolute inset-0 bg-zinc-900/20 backdrop-blur-[2px]" onClick={aoFechar} aria-hidden />
      <section role="dialog" aria-modal="true" aria-label={titulo} className="entrar relative flex h-full w-full max-w-[520px] flex-col bg-white shadow-xl">
        <header className="flex items-center justify-between border-b border-zinc-100 px-8 py-6">
          <h2 className="text-lg font-semibold">{titulo}</h2>
          <button onClick={aoFechar} className="rounded-lg p-2 text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-900" aria-label="Fechar">
            <X className="size-4" />
          </button>
        </header>
        <div className="flex-1 overflow-y-auto px-8 py-6">{children}</div>
        {rodape && <footer className="flex justify-end gap-3 border-t border-zinc-100 px-8 py-4">{rodape}</footer>}
      </section>
    </div>,
    document.body,
  );
}

export function Abas({ abas, atual }: { abas: { caminho: string; nome: string }[]; atual: string }) {
  return (
    <div className="mb-8 flex gap-1 rounded-xl bg-zinc-100 p-1" role="tablist">
      {abas.map((a) => (
        <a
          key={a.caminho}
          role="tab"
          aria-selected={atual === a.caminho}
          href={`#${a.caminho}`}
          className={`rounded-lg px-4 py-2 text-sm font-medium transition-all ${atual === a.caminho ? "bg-white text-zinc-900 shadow-sm" : "text-zinc-600 hover:text-zinc-900"}`}
        >
          {a.nome}
        </a>
      ))}
    </div>
  );
}

/**
 * Tela cheia para cadastro e documento (pedido, orçamento, produto...): cabeçalho fixo com voltar e as ações,
 * conteúdo rolando por baixo. Esc fecha. Regra do produto: nada de painel estreito para trabalho de verdade.
 */
export function TelaCheia({ titulo, subtitulo, aoFechar, acoes, children, rotulo }: { titulo: string; subtitulo?: ReactNode; aoFechar: () => void; acoes?: ReactNode; children: ReactNode; rotulo?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // telas empilhadas (compras > pedido > receber): o Esc fecha só a de cima
    const f = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || (e.target as HTMLElement).closest("[data-sem-esc]")) return;
      const abertas = document.querySelectorAll("[data-tela-cheia]");
      if (abertas[abertas.length - 1] === ref.current) aoFechar();
    };
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  }, [aoFechar]);
  return createPortal(
    <div ref={ref} data-tela-cheia role="dialog" aria-modal="true" aria-label={rotulo ?? titulo} className="fixed inset-0 z-40 flex flex-col bg-zinc-50">
      <header className="flex shrink-0 items-center gap-3 border-b border-zinc-200/80 bg-white px-4 py-3 sm:px-8">
        <button type="button" onClick={aoFechar} aria-label="Voltar" className="rounded-xl p-2.5 text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-900">
          <ArrowLeft className="size-5" />
        </button>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-lg font-semibold">{titulo}</h2>
          {subtitulo && <div className="truncate text-sm text-zinc-500">{subtitulo}</div>}
        </div>
        {acoes && <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">{acoes}</div>}
      </header>
      <div className="flex-1 overflow-y-auto overscroll-contain">{children}</div>
    </div>,
    document.body,
  );
}
