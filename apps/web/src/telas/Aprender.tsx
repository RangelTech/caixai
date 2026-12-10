/**
 * Central "Aprender" (spec 94 §7): passo a passo de cada tarefa, filtrado pelo ramo; os casos de negócios como o seu; e o
 * atalho para perguntar ao Sócio. Mesmo conteúdo do checklist "Montar com o Sócio" (packages/core/montagem.ts).
 */
import { ArrowRight, BookOpen, Search, Sparkles } from "lucide-react";
import { useState } from "react";
import { NOME_RAMO } from "@caixai/core";
import { useIa } from "../ia/contexto";
import { Titulo, cn } from "../ui/base";
import { useMontagem } from "./Montar";

export function Aprender() {
  const m = useMontagem();
  const ia = useIa();
  const [busca, setBusca] = useState("");
  const [aberto, setAberto] = useState<string | null>(null);
  const q = busca.trim().toLowerCase();
  const lista = (m.data?.tutoriais ?? []).filter((t) => !q || t.titulo.toLowerCase().includes(q) || t.passos.some((p) => p.toLowerCase().includes(q)));
  return (
    <>
      <Titulo titulo="Aprender" descricao={m.data ? `Passo a passo para ${NOME_RAMO[m.data.ramo].toLowerCase()}` : "Passo a passo de cada tarefa"} />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <section className="min-w-0">
          <label className="flex h-12 items-center gap-3 rounded-2xl border border-zinc-200 bg-white px-4">
            <Search className="size-5 text-zinc-400" aria-hidden />
            <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="O que você quer fazer? Ex.: Pix, loja online, nota" className="h-full w-full bg-transparent text-[15px] outline-none" aria-label="Buscar no passo a passo" />
          </label>
          <ul className="mt-4 flex flex-col gap-3" data-tutoriais>
            {lista.map((t) => (
              <li key={t.id} data-tutorial={t.id} className="rounded-2xl border border-zinc-200 bg-white">
                <button type="button" aria-expanded={aberto === t.id} onClick={() => setAberto(aberto === t.id ? null : t.id)} className="flex w-full items-center gap-4 p-5 text-left">
                  <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-zinc-100">
                    <BookOpen className="size-5 text-zinc-700" aria-hidden />
                  </span>
                  <span className="flex-1 font-semibold">{t.titulo}</span>
                  <span className="text-sm text-zinc-400">{t.passos.length} passos</span>
                </button>
                {aberto === t.id && (
                  <div className="border-t border-zinc-100 px-5 pb-5 pt-4">
                    <ol className="list-decimal space-y-2 pl-5 text-[15px] text-zinc-700">
                      {t.passos.map((p) => (
                        <li key={p}>{p}</li>
                      ))}
                    </ol>
                    <div className="mt-4 flex flex-wrap gap-2">
                      <a href={`#${t.caminho}`} className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#111113] px-4 text-sm font-semibold text-white">
                        Fazer agora <ArrowRight className="size-4" aria-hidden />
                      </a>
                      {t.guia && (
                        <a href={`#/ajuda/${t.guia}`} data-guia={t.guia} className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-zinc-200 px-4 text-sm font-semibold">
                          <BookOpen className="size-4" aria-hidden /> Guia com prints
                        </a>
                      )}
                      <button type="button" onClick={() => ia?.abrir(`Me ajude com: ${t.titulo.toLowerCase()}`, false)} className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-zinc-200 px-4 text-sm font-semibold">
                        <Sparkles className="size-4 text-[#1F8F66]" aria-hidden /> Pedir ao Sócio
                      </button>
                    </div>
                  </div>
                )}
              </li>
            ))}
            {m.data && !lista.length && <li className="rounded-2xl border border-dashed border-zinc-300 p-6 text-center text-zinc-500">Nada com esse nome. Pergunte ao Sócio: ele sabe o sistema inteiro.</li>}
          </ul>
        </section>
        <aside className="flex flex-col gap-4">
          <a href="#/montar" className="rounded-3xl bg-[#111113] p-6 text-white">
            <img src="./icone.svg" alt="" className="size-10" />
            <p className="mt-4 text-lg font-semibold">Montar com o Sócio</p>
            <p className="mt-1 text-sm text-zinc-400">O checklist do seu negócio, com o Sócio fazendo junto.</p>
          </a>
          {m.data && (
            <a href={`./#/solucoes/${m.data.ramo === "outro" ? "" : m.data.ramo}`} target="_blank" rel="noreferrer" className={cn("rounded-3xl border border-zinc-200 bg-white p-6 transition hover:bg-zinc-50")} data-casos>
              <p className="font-semibold">Casos de negócios como o seu</p>
              <p className="mt-1 text-sm text-zinc-500">O dia a dia de cada pessoa do negócio, com as telas de verdade.</p>
              <span className="mt-3 inline-flex items-center gap-1 text-sm font-semibold text-[#1F8F66]">
                Ver os casos <ArrowRight className="size-4" aria-hidden />
              </span>
            </a>
          )}
        </aside>
      </div>
    </>
  );
}
