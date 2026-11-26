import type { ReactNode } from "react";

/** Moldura das telas de entrada (login, criar empresa, ativar computador). */
export function Entrada({ titulo, descricao, children, rodape }: { titulo: string; descricao: string; children: ReactNode; rodape?: ReactNode }) {
  return (
    <main className="flex min-h-full items-center justify-center px-6 py-12">
      <div className="entrar w-full max-w-[420px]">
        <div className="mb-8 flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-xl bg-zinc-900 text-lg font-bold text-white">C</div>
          <span className="text-lg font-semibold tracking-tight">Caixaí</span>
        </div>
        <h1 className="text-[28px] font-bold tracking-tight">{titulo}</h1>
        <p className="mt-2 text-[15px] text-zinc-500">{descricao}</p>
        <div className="mt-8">{children}</div>
        {rodape && <div className="mt-8 text-sm text-zinc-500">{rodape}</div>}
      </div>
    </main>
  );
}
