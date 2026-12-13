import { ArrowLeft } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * Formulário de cadastro e detalhe. Regra do produto (Lucas, 28/11): cadastro abre em TELA CHEIA, nunca em painel
 * estreito na lateral. Mantém o nome e as props antigas para todas as telas mudarem juntas: o conteúdo fica num
 * cartão centralizado e os botões numa barra fixa embaixo.
 */
export function PainelLateral({ aberto, titulo, aoFechar, children, rodape }: { aberto: boolean; titulo: string; aoFechar: () => void; children: ReactNode; rodape?: ReactNode }) {
  if (!aberto) return null;
  return (
    <TelaCheia titulo={titulo} aoFechar={aoFechar} rodape={rodape}>
      <div className="mx-auto w-full max-w-2xl px-4 py-6 sm:px-8 sm:py-10">
        <div className="entrar rounded-2xl border border-zinc-200/80 bg-white p-6 shadow-xs sm:p-8">{children}</div>
      </div>
    </TelaCheia>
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
export function TelaCheia({ titulo, subtitulo, aoFechar, acoes, children, rotulo, rodape }: { titulo: string; subtitulo?: ReactNode; aoFechar: () => void; acoes?: ReactNode; children: ReactNode; rotulo?: string; rodape?: ReactNode }) {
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
    <div ref={ref} data-tela-cheia role="dialog" aria-modal="true" aria-label={rotulo ?? titulo} className="fixed inset-0 z-40 flex flex-col bg-zinc-50 [--abas:0px]">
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
      {rodape && (
        <footer className="shrink-0 border-t border-zinc-200/80 bg-white px-4 py-3 sm:px-8">
          <div className="mx-auto flex w-full max-w-2xl flex-wrap justify-end gap-3">{rodape}</div>
        </footer>
      )}
    </div>,
    document.body,
  );
}
