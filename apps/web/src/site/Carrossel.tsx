/** Carrossel de passos com print real: lista numerada à esquerda (desktop), print à direita, troca sozinho e pausa no mouse. */
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useState } from "react";
import { cn } from "../ui/base";
import { Celular, Tela } from "./Moldura";
import type { Passo } from "./ramos";

export function Carrossel({ passos, rotulo, tempo = 7000, escuro = false }: { passos: (Passo & { quem?: string })[]; rotulo?: string; tempo?: number; escuro?: boolean }) {
  const [i, setI] = useState(0);
  const [pausa, setPausa] = useState(false);
  const p = passos[Math.min(i, passos.length - 1)]!;
  const ir = (n: number) => setI((n + passos.length) % passos.length);
  useEffect(() => {
    setI(0);
  }, [passos]);
  useEffect(() => {
    if (pausa || passos.length < 2) return;
    const t = setTimeout(() => setI((x) => (x + 1) % passos.length), tempo);
    return () => clearTimeout(t);
  }, [i, pausa, passos.length, tempo]);
  const txt = escuro ? "text-white" : "text-[#111113]";
  const sub = escuro ? "text-zinc-300" : "text-zinc-600";
  return (
    <div className="grid items-center gap-10 lg:grid-cols-[380px_1fr]" onMouseEnter={() => setPausa(true)} onMouseLeave={() => setPausa(false)} aria-roledescription="carrossel" aria-label={rotulo}>
      <ol className="hidden flex-col gap-1 lg:flex">
        {passos.map((x, k) => (
          <li key={x.titulo + k}>
            <button type="button" onClick={() => setI(k)} className={cn("relative w-full rounded-2xl py-3.5 pl-14 pr-4 text-left transition", k === i ? (escuro ? "bg-white/10" : "bg-white shadow-[0_10px_30px_-12px_rgba(4,22,30,0.25)]") : escuro ? "hover:bg-white/5" : "hover:bg-white/60")}>
              <span className={cn("absolute left-4 top-3.5 grid size-7 place-items-center rounded-full text-xs font-bold", k === i ? "bg-[#2ECF94] text-[#0A0A0C]" : escuro ? "bg-white/10 text-zinc-300" : "bg-zinc-200 text-zinc-600")}>{k + 1}</span>
              {x.quem && <span className="block text-[11px] font-bold uppercase tracking-wider text-[#2ECF94]">{x.quem}</span>}
              <span className={cn("block font-semibold", k === i ? txt : escuro ? "text-zinc-400" : "text-zinc-600")}>{x.titulo}</span>
              {k === i && <span className={cn("mt-1 block text-sm leading-relaxed", sub)}>{x.texto}</span>}
            </button>
          </li>
        ))}
      </ol>
      <div className="min-w-0">
        <div className="relative grid min-h-[300px] place-items-center overflow-hidden rounded-3xl bg-gradient-to-br from-[#111113] via-[#1C1C1F] to-[#0D0D0F] p-4 sm:min-h-[500px] sm:p-10">
          <div className="pointer-events-none absolute -right-24 -top-24 size-80 rounded-full bg-[#2ECF94]/25 blur-3xl" />
          <div key={i} className="relative w-full animate-[surgir_.35s_ease-out]">
            {p.cel ? <Celular src={p.img} alt={p.titulo} className="mx-auto w-[220px] sm:w-[270px]" /> : <Tela src={p.img} alt={p.titulo} />}
          </div>
        </div>
        <div className="mt-5 lg:hidden">
          {p.quem && <div className="text-xs font-bold uppercase tracking-wider text-[#2ECF94]">{p.quem}</div>}
          <div className={cn("mt-1 text-lg font-bold", txt)}>
            {i + 1}. {p.titulo}
          </div>
          <p className={cn("mt-1 text-[15px] leading-relaxed", sub)}>{p.texto}</p>
        </div>
        <div className="mt-5 flex items-center justify-between gap-4">
          <div className="flex flex-wrap gap-1.5">
            {passos.map((x, k) => (
              <button key={x.titulo + k} type="button" aria-label={`Passo ${k + 1}`} onClick={() => setI(k)} className={cn("h-2 rounded-full transition-all", k === i ? "w-8 bg-[#2ECF94]" : escuro ? "w-2 bg-white/25" : "w-2 bg-zinc-300")} />
            ))}
          </div>
          <div className="flex gap-2">
            <button type="button" aria-label="Anterior" onClick={() => ir(i - 1)} className={cn("grid size-11 place-items-center rounded-full border", escuro ? "border-white/20 text-white" : "border-zinc-200 bg-white text-[#111113]")}>
              <ChevronLeft className="size-5" aria-hidden />
            </button>
            <button type="button" aria-label="Próximo" onClick={() => ir(i + 1)} className="grid size-11 place-items-center rounded-full bg-[#2ECF94] text-[#0A0A0C]">
              <ChevronRight className="size-5" aria-hidden />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export const ANIMACOES = `@keyframes surgir{from{opacity:0;transform:translateY(12px) scale(.985)}to{opacity:1;transform:none}}`;
