import { ImagemSuave } from "./Movimento";
/**
 * Jornada interativa de um ramo (spec 73 §7b): uma faixa fixa com as pessoas do negócio e, para cada pessoa, os passos à
 * esquerda e a tela à direita, presa enquanto o texto rola. O passo do meio da tela é o ativo e a imagem troca com ele.
 * No celular cada passo traz a própria tela embaixo do texto.
 */
import { useEffect, useRef, useState } from "react";
import { cn } from "../ui/base";
import type { Passo, Pessoa } from "./ramos";

function Moldura({ p, className }: { p: Passo; className?: string | undefined }) {
  if (p.cel)
    return (
      <div className={cn("mx-auto w-[min(290px,72vw)] rounded-[34px] bg-[#04161E] p-2 shadow-[0_30px_80px_-20px_rgba(4,22,30,0.55)] ring-1 ring-white/10", className)}>
        <div className="aspect-[390/780] overflow-hidden rounded-[26px] bg-white">
          <ImagemSuave src={p.img} alt={p.titulo} className="size-full" />
        </div>
      </div>
    );
  return (
    <div className={cn("w-full overflow-hidden rounded-2xl border border-[#0B2A36]/10 bg-white shadow-[0_30px_80px_-20px_rgba(4,22,30,0.45)]", className)}>
      <div className="flex items-center gap-1.5 border-b border-zinc-100 bg-zinc-50 px-3 py-2">
        <span className="size-2.5 rounded-full bg-[#FF6B1A]/70" />
        <span className="size-2.5 rounded-full bg-zinc-300" />
        <span className="size-2.5 rounded-full bg-zinc-300" />
        <span className="ml-3 truncate text-[11px] text-zinc-400">caixai.rangeltech.net</span>
      </div>
      <div className="aspect-[1440/900] overflow-hidden">
        <ImagemSuave src={p.img} alt={p.titulo} className="size-full" />
      </div>
    </div>
  );
}

function BlocoPessoa({ pessoa, indice, total }: { pessoa: Pessoa; indice: number; total: number }) {
  const [ativo, setAtivo] = useState(0);
  const refs = useRef<(HTMLDivElement | null)[]>([]);
  useEffect(() => {
    const obs = new IntersectionObserver(
      (es) => {
        for (const e of es) if (e.isIntersecting) setAtivo(Number((e.target as HTMLElement).dataset.i));
      },
      { rootMargin: "-45% 0px -45% 0px" },
    );
    for (const el of refs.current) if (el) obs.observe(el);
    return () => obs.disconnect();
  }, []);
  const ir = (i: number) => refs.current[i]?.scrollIntoView({ behavior: "smooth", block: "center" });
  return (
    <div id={`pessoa-${indice}`} className="scroll-mt-40 border-t border-zinc-200 py-16 first:border-t-0 lg:py-20">
      <div className="max-w-3xl">
        <span className="text-sm font-bold uppercase tracking-wider text-[#FF6B1A]">
          {String(indice + 1).padStart(2, "0")} / {String(total).padStart(2, "0")} · {pessoa.quem}
        </span>
        <h3 className="mt-2 text-3xl font-extrabold leading-tight tracking-tight sm:text-4xl">{pessoa.frase}</h3>
      </div>
      <div className="mt-10 grid gap-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-16">
        <div>
          {pessoa.passos.map((p, i) => (
            <div
              key={p.titulo}
              ref={(el) => {
                refs.current[i] = el;
              }}
              data-i={i}
              className={cn("flex flex-col justify-center lg:min-h-[62vh]", pessoa.passos.length === 1 && "lg:min-h-[48vh]")}
            >
              <button type="button" onClick={() => ir(i)} className={cn("group flex gap-5 rounded-3xl p-5 text-left transition lg:p-6", ativo === i ? "bg-[#F3F6F7]" : "lg:opacity-45 lg:hover:opacity-80")}>
                <span className={cn("grid size-10 shrink-0 place-items-center rounded-full text-sm font-extrabold transition", ativo === i ? "bg-[#FF6B1A] text-white" : "bg-[#0B2A36]/10 text-[#0B2A36]")}>{i + 1}</span>
                <span>
                  <span className="block text-xl font-bold leading-snug">{p.titulo}</span>
                  <span className="mt-2 block text-[16px] leading-relaxed text-zinc-600">{p.texto}</span>
                </span>
              </button>
              {/* celular: a tela vem logo abaixo do passo */}
              <div className="mt-5 lg:hidden">
                <Moldura p={p} />
              </div>
            </div>
          ))}
        </div>
        {/* computador: a tela fica presa e troca com o passo */}
        <div className="hidden lg:block">
          <div className="sticky top-32">
            <div className="relative grid h-[min(70vh,640px)] place-items-center">
              {pessoa.passos.map((p, i) => (
                <div key={p.titulo} className={cn("absolute inset-0 flex items-center justify-center transition-all duration-500", ativo === i ? "translate-y-0 scale-100 opacity-100" : "pointer-events-none translate-y-4 scale-[0.98] opacity-0")} aria-hidden={ativo !== i}>
                  <Moldura p={p} className={p.cel ? "w-[300px]" : undefined} />
                </div>
              ))}
            </div>
            {pessoa.passos.length > 1 && (
              <div className="mt-4 flex justify-center gap-2">
                {pessoa.passos.map((p, i) => (
                  <button key={p.titulo} type="button" onClick={() => ir(i)} aria-label={`Passo ${i + 1}: ${p.titulo}`} className={cn("h-1.5 rounded-full transition-all", ativo === i ? "w-8 bg-[#FF6B1A]" : "w-3 bg-zinc-300 hover:bg-zinc-400")} />
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export function Jornada({ pessoas, curto }: { pessoas: Pessoa[]; curto: string }) {
  const [atual, setAtual] = useState(0);
  useEffect(() => {
    const obs = new IntersectionObserver(
      (es) => {
        for (const e of es) if (e.isIntersecting) setAtual(Number(e.target.id.replace("pessoa-", "")));
      },
      { rootMargin: "-30% 0px -60% 0px" },
    );
    pessoas.forEach((_, i) => {
      const el = document.getElementById(`pessoa-${i}`);
      if (el) obs.observe(el);
    });
    return () => obs.disconnect();
  }, [pessoas]);
  return (
    <section id="jornada" className="bg-white">
      <div className="mx-auto max-w-7xl px-4 pt-20 sm:px-6 lg:pt-28">
        <span className="text-sm font-bold uppercase tracking-wider text-[#FF6B1A]">A jornada, pessoa por pessoa</span>
        <h2 className="mt-2 max-w-3xl text-4xl font-extrabold leading-[1.05] tracking-tight sm:text-5xl">Um dia {["farmácia", "academia", "moda", "clínica"].includes(curto.toLowerCase()) ? "na sua" : "no seu"} {curto.toLowerCase()}, com o Caixaí.</h2>
        <p className="mt-4 max-w-2xl text-lg leading-relaxed text-zinc-600">Cada pessoa vê só o que é dela. Role a página: as telas ao lado são do sistema de verdade, numa empresa de demonstração.</p>
      </div>
      {/* faixa das pessoas, presa embaixo do cabeçalho */}
      <div className="sticky top-[72px] z-30 mt-8 border-y border-zinc-200 bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl gap-2 overflow-x-auto px-4 py-3 sm:px-6">
          {pessoas.map((p, i) => (
            <a
              key={p.quem}
              href={`#pessoa-${i}`}
              onClick={(e) => {
                e.preventDefault();
                document.getElementById(`pessoa-${i}`)?.scrollIntoView({ behavior: "smooth" });
              }}
              className={cn("flex shrink-0 items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold transition", atual === i ? "bg-[#0B2A36] text-white" : "bg-[#F3F6F7] text-[#0B2A36] hover:bg-zinc-200")}
            >
              <span className={cn("grid size-5 place-items-center rounded-full text-[11px]", atual === i ? "bg-[#FF6B1A]" : "bg-white")}>{i + 1}</span>
              {p.quem}
            </a>
          ))}
        </div>
      </div>
      <div className="mx-auto max-w-7xl px-4 sm:px-6">
        {pessoas.map((p, i) => (
          <BlocoPessoa key={p.quem} pessoa={p} indice={i} total={pessoas.length} />
        ))}
      </div>
    </section>
  );
}
