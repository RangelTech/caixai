/** Peças comuns do site (home e páginas por ramo): cabeçalho com menu sanduíche, rodapé, chamadas e molduras dos prints. */
import { ChevronDown, Menu, MessageCircle, Store, X } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { cn } from "../ui/base";
import { RAMOS } from "./ramos";

export const WHATS_DEMO = "https://wa.me/5562985613482?text=" + encodeURIComponent("Olá! Quero uma demonstração do Caixaí para o meu negócio.");
export const LARANJA = "bg-[#FF6B1A] text-white hover:bg-[#FF8240]";

/** Vai para uma âncora da home (de qualquer página do site). */
export function irPara(id: string) {
  return (e: React.MouseEvent) => {
    e.preventDefault();
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: "smooth" });
    else {
      window.location.hash = "/";
      setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: "smooth" }), 400);
    }
  };
}

export function BotaoDemo({ className, children = "Pedir uma demonstração" }: { className?: string; children?: ReactNode }) {
  return (
    <a href={WHATS_DEMO} target="_blank" rel="noreferrer" className={cn("inline-flex items-center justify-center gap-2 rounded-2xl px-7 py-4 text-[15px] font-bold shadow-lg shadow-[#FF6B1A]/25 transition", LARANJA, className)}>
      <MessageCircle className="size-4" aria-hidden /> {children}
    </a>
  );
}

export function Tela({ src, alt, className }: { src: string; alt: string; className?: string }) {
  return (
    <div className={cn("overflow-hidden rounded-2xl border border-[#0B2A36]/10 bg-white shadow-[0_30px_80px_-20px_rgba(4,22,30,0.45)]", className)}>
      <div className="flex items-center gap-1.5 border-b border-zinc-100 bg-zinc-50 px-3 py-2">
        <span className="size-2.5 rounded-full bg-zinc-300" />
        <span className="size-2.5 rounded-full bg-zinc-300" />
        <span className="size-2.5 rounded-full bg-zinc-300" />
      </div>
      <img src={src} alt={alt} loading="lazy" className="block w-full" />
    </div>
  );
}

export function Celular({ src, alt, className }: { src: string; alt: string; className?: string }) {
  return (
    <div className={cn("rounded-[34px] bg-[#04161E] p-2 shadow-[0_30px_80px_-20px_rgba(4,22,30,0.55)] ring-1 ring-white/10", className)}>
      <div className="overflow-hidden rounded-[26px] bg-white">
        <img src={src} alt={alt} loading="lazy" className="block w-full" />
      </div>
    </div>
  );
}

const NAV: [string, string][] = [
  ["ia", "IA"],
  ["bancos", "Bancos e Pix"],
  ["fiscal", "Fiscal"],
  ["planos", "Planos"],
  ["suporte", "Suporte"],
  ["sobre", "Onde estamos"],
];

export function Cabecalho() {
  const [aberto, setAberto] = useState(false);
  const [solucoes, setSolucoes] = useState(false);
  useEffect(() => {
    const f = () => (setAberto(false), setSolucoes(false));
    window.addEventListener("hashchange", f);
    return () => window.removeEventListener("hashchange", f);
  }, []);
  return (
    <header className="sticky top-0 z-40 border-b border-white/5 bg-[#061A22]/95 text-white backdrop-blur">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-4 sm:px-6">
        <a href="#/" className="flex items-center gap-2 text-lg font-bold tracking-tight">
          <span className="flex size-8 items-center justify-center rounded-lg bg-[#FF6B1A] text-white">
            <Store className="size-4" aria-hidden />
          </span>
          Caixaí
        </a>
        <nav className="hidden items-center gap-7 text-sm text-zinc-300 lg:flex">
          <div className="relative" onMouseLeave={() => setSolucoes(false)}>
            <button type="button" onClick={() => setSolucoes(!solucoes)} onMouseEnter={() => setSolucoes(true)} className="flex items-center gap-1 hover:text-white" aria-expanded={solucoes}>
              Soluções <ChevronDown className="size-4" aria-hidden />
            </button>
            {solucoes && (
              <div className="absolute left-1/2 top-full w-[560px] -translate-x-1/2 pt-3">
                <div className="grid grid-cols-2 gap-1 rounded-2xl border border-white/10 bg-[#0B2A36] p-2 shadow-2xl">
                  {RAMOS.map((r) => (
                    <a key={r.id} href={`#/solucoes/${r.id}`} className="flex items-start gap-3 rounded-xl p-3 hover:bg-white/5">
                      <r.icone className="mt-0.5 size-5 shrink-0 text-[#FF6B1A]" aria-hidden />
                      <span>
                        <span className="block font-semibold text-white">{r.nome}</span>
                        <span className="mt-0.5 block text-xs leading-snug text-zinc-400">{r.destaques.slice(0, 2).join(" · ")}</span>
                      </span>
                    </a>
                  ))}
                </div>
              </div>
            )}
          </div>
          {NAV.map(([id, nome]) => (
            <a key={id} href={`#${id}`} onClick={irPara(id)} className="hover:text-white">
              {nome}
            </a>
          ))}
        </nav>
        <div className="flex items-center gap-2">
          <a href="#/entrar" className="hidden rounded-xl px-4 py-2 text-sm font-medium text-zinc-300 hover:text-white sm:block">
            Entrar
          </a>
          <a href={WHATS_DEMO} target="_blank" rel="noreferrer" className={cn("hidden rounded-xl px-4 py-2 text-sm font-semibold sm:block", LARANJA)}>
            Pedir demonstração
          </a>
          <button type="button" className="grid size-10 place-items-center rounded-xl border border-white/15 lg:hidden" aria-label={aberto ? "Fechar menu" : "Abrir menu"} aria-expanded={aberto} onClick={() => setAberto(!aberto)}>
            {aberto ? <X className="size-5" aria-hidden /> : <Menu className="size-5" aria-hidden />}
          </button>
        </div>
      </div>
      {aberto && (
        <div className="max-h-[calc(100dvh-72px)] overflow-y-auto border-t border-white/10 bg-[#061A22] px-4 pb-6 lg:hidden">
          <div className="pt-4 text-xs font-bold uppercase tracking-wider text-zinc-500">Soluções</div>
          <div className="mt-2 flex flex-col">
            {RAMOS.map((r) => (
              <a key={r.id} href={`#/solucoes/${r.id}`} className="flex items-center gap-3 rounded-xl px-2 py-3 text-[15px] hover:bg-white/5">
                <r.icone className="size-5 text-[#FF6B1A]" aria-hidden /> {r.nome}
              </a>
            ))}
          </div>
          <div className="mt-4 text-xs font-bold uppercase tracking-wider text-zinc-500">Caixaí</div>
          <div className="mt-2 flex flex-col">
            {NAV.map(([id, nome]) => (
              <a key={id} href={`#${id}`} onClick={(e) => (setAberto(false), irPara(id)(e))} className="rounded-xl px-2 py-3 text-[15px] hover:bg-white/5">
                {nome}
              </a>
            ))}
            <a href="#/entrar" className="rounded-xl px-2 py-3 text-[15px] hover:bg-white/5">
              Entrar
            </a>
          </div>
          <BotaoDemo className="mt-4 w-full" />
        </div>
      )}
    </header>
  );
}

export function Rodape() {
  return (
    <footer className="bg-[#061A22] text-zinc-400">
      <div className="mx-auto grid max-w-7xl gap-10 px-4 py-14 sm:grid-cols-2 sm:px-6 lg:grid-cols-4">
        <div>
          <div className="flex items-center gap-2 text-lg font-bold text-white">
            <span className="grid size-8 place-items-center rounded-lg bg-[#FF6B1A]">
              <Store className="size-4" aria-hidden />
            </span>
            Caixaí
          </div>
          <p className="mt-3 text-sm leading-relaxed">Um produto da Rangel Tech, software house com mais de 12 anos construindo sistemas para negócios.</p>
          <p className="mt-3 text-sm leading-relaxed">Av. Rio Grande do Sul, 343, sala 03, Setor Campinas, Goiânia, GO</p>
        </div>
        <div>
          <div className="text-sm font-bold text-white">Soluções</div>
          <ul className="mt-3 flex flex-col gap-2 text-sm">
            {RAMOS.map((r) => (
              <li key={r.id}>
                <a href={`#/solucoes/${r.id}`} className="hover:text-white">
                  {r.nome}
                </a>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <div className="text-sm font-bold text-white">Caixaí</div>
          <ul className="mt-3 flex flex-col gap-2 text-sm">
            {NAV.map(([id, nome]) => (
              <li key={id}>
                <a href={`#${id}`} onClick={irPara(id)} className="hover:text-white">
                  {nome}
                </a>
              </li>
            ))}
            <li>
              <a href="#/termos" className="hover:text-white">
                Termos de uso
              </a>
            </li>
            <li>
              <a href="#/privacidade" className="hover:text-white">
                Privacidade
              </a>
            </li>
          </ul>
        </div>
        <div>
          <div className="text-sm font-bold text-white">Fale com um especialista</div>
          <p className="mt-3 text-sm leading-relaxed">Mostramos o Caixaí funcionando no seu tipo de negócio, com os seus produtos.</p>
          <BotaoDemo className="mt-4 px-5 py-3" />
        </div>
      </div>
      <div className="border-t border-white/5">
        <div className="mx-auto flex max-w-7xl flex-col justify-between gap-2 px-4 py-6 text-xs sm:flex-row sm:px-6">
          <span>Caixaí · Rangel Tech</span>
          <a href="#/entrar" className="hover:text-white">
            Já sou cliente: entrar
          </a>
        </div>
      </div>
      {/* celular: chamada fixa no rodapé */}
      <div className="fixed inset-x-0 bottom-0 z-30 flex gap-2 border-t border-white/10 bg-[#061A22]/95 p-3 backdrop-blur sm:hidden">
        <a href="#planos" onClick={irPara("planos")} className="flex-1 rounded-xl border border-white/15 py-3 text-center text-[15px] font-bold text-white">
          Ver planos
        </a>
        <a href={WHATS_DEMO} target="_blank" rel="noreferrer" className={cn("flex-1 rounded-xl py-3 text-center text-[15px] font-bold", LARANJA)}>
          Pedir demonstração
        </a>
      </div>
    </footer>
  );
}
