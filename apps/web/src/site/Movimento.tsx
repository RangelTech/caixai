/**
 * Movimento do site (spec 79 §5). Princípios: curto (300–600 ms), só opacidade/translate/escala/blur (GPU), entra quando
 * aparece e sai de leve quando some, nada pisca, e tudo para com "reduzir movimento" do sistema.
 * Peças: Revelar (entrada/saída ao rolar, com atraso em cascata), FaixaCorrida (marquee), FundoParalaxe, ImagemSuave
 * (lazy + esqueleto + fade) e a classe .vidro (glassmorphism).
 */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { cn } from "../ui/base";

const reduzir = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;

/** Entra subindo e aparecendo quando chega na tela; ao sair por baixo, volta discreto (sai de leve). */
export function Revelar({ children, atraso = 0, className, como = "div", de = "baixo" }: { children: ReactNode; atraso?: number; className?: string; como?: "div" | "li" | "section"; de?: "baixo" | "esquerda" | "direita" | "zoom" }) {
  const ref = useRef<HTMLElement | null>(null);
  const [visivel, setVisivel] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || reduzir() || typeof IntersectionObserver === "undefined") return setVisivel(true);
    const obs = new IntersectionObserver(
      ([e]) => {
        if (!e) return;
        // só "sai" quando passa para baixo da tela (rolando para cima): quem já leu não vê nada sumir
        if (e.isIntersecting) setVisivel(true);
        else if (e.boundingClientRect.top > 0) setVisivel(false);
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.08 },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, []);
  const Tag = como as "div";
  return (
    <Tag ref={ref as React.RefObject<HTMLDivElement>} data-revelar={de} data-visivel={visivel ? "1" : "0"} className={cn("revelar", className)} style={{ transitionDelay: visivel ? `${atraso}ms` : "0ms" } as CSSProperties}>
      {children}
    </Tag>
  );
}

/** Faixa corrida infinita (marquee): duplica o conteúdo e desliza; para no hover; bordas somem no gradiente. */
export function FaixaCorrida({ itens, segundos = 40, escuro = false, inverso = false }: { itens: ReactNode[]; segundos?: number; escuro?: boolean; inverso?: boolean }) {
  return (
    <div className={cn("faixa group relative overflow-hidden", escuro ? "[--borda:#0A0A0C]" : "[--borda:#ffffff]")} aria-hidden>
      <div className="faixa-trilho flex w-max gap-10 py-1 group-hover:[animation-play-state:paused]" style={{ animationDuration: `${segundos}s`, animationDirection: inverso ? "reverse" : "normal" }}>
        {[0, 1].map((k) => (
          <div key={k} className="flex shrink-0 items-center gap-10">
            {itens.map((x, i) => (
              <span key={`${k}-${i}`} className="shrink-0">
                {x}
              </span>
            ))}
          </div>
        ))}
      </div>
      <div className="pointer-events-none absolute inset-y-0 left-0 w-24 bg-gradient-to-r from-[var(--borda)] to-transparent" />
      <div className="pointer-events-none absolute inset-y-0 right-0 w-24 bg-gradient-to-l from-[var(--borda)] to-transparent" />
    </div>
  );
}

/** Manchas de luz no fundo que andam mais devagar que a página (paralaxe). Fica atrás do conteúdo. */
export function FundoParalaxe({ className }: { className?: string }) {
  const a = useRef<HTMLDivElement>(null);
  const b = useRef<HTMLDivElement>(null);
  const c = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (reduzir()) return;
    let raf = 0;
    const mover = () => {
      raf = 0;
      const y = window.scrollY;
      if (a.current) a.current.style.transform = `translate3d(0, ${y * 0.18}px, 0)`;
      if (b.current) b.current.style.transform = `translate3d(0, ${y * -0.1}px, 0)`;
      if (c.current) c.current.style.transform = `translate3d(${y * 0.05}px, ${y * 0.3}px, 0)`;
    };
    const aoRolar = () => {
      if (!raf) raf = requestAnimationFrame(mover);
    };
    window.addEventListener("scroll", aoRolar, { passive: true });
    return () => (window.removeEventListener("scroll", aoRolar), cancelAnimationFrame(raf));
  }, []);
  return (
    <div className={cn("pointer-events-none absolute inset-0 overflow-hidden", className)} aria-hidden>
      <div ref={a} className="absolute -right-32 -top-40 size-[640px] rounded-full bg-[#1F8F66]/35 blur-[110px] will-change-transform" />
      <div ref={b} className="absolute -left-40 bottom-[-160px] size-[560px] rounded-full bg-[#2ECF94]/14 blur-[100px] will-change-transform" />
      <div ref={c} className="absolute left-1/3 top-1/4 size-[320px] rounded-full bg-[#8EEBC4]/10 blur-[90px] will-change-transform" />
      <div className="absolute inset-0 bg-[linear-gradient(to_right,rgba(255,255,255,0.035)_1px,transparent_1px),linear-gradient(to_bottom,rgba(255,255,255,0.035)_1px,transparent_1px)] bg-[size:64px_64px] [mask-image:radial-gradient(ellipse_70%_60%_at_50%_30%,black,transparent)]" />
    </div>
  );
}

/** Imagem preguiçosa: só baixa perto da tela, mostra esqueleto enquanto carrega e aparece com fade. */
export function ImagemSuave({ src, alt, className, classeImg }: { src: string; alt: string; className?: string; classeImg?: string }) {
  const [ok, setOk] = useState(false);
  return (
    <span className={cn("relative block overflow-hidden", className)}>
      {!ok && <span className="esqueleto absolute inset-0 rounded-none" aria-hidden />}
      <img src={src} alt={alt} loading="lazy" decoding="async" onLoad={() => setOk(true)} className={cn("block w-full transition duration-700", ok ? "scale-100 opacity-100 blur-0" : "scale-[1.02] opacity-0 blur-sm", classeImg)} />
    </span>
  );
}

/** CSS das peças (vai uma vez na página). */
export const CSS_MOVIMENTO = `
.revelar{transition:opacity .6s cubic-bezier(.22,1,.36,1),transform .6s cubic-bezier(.22,1,.36,1),filter .6s ease;will-change:opacity,transform}
.revelar[data-visivel="0"]{opacity:0;filter:blur(4px)}
.revelar[data-visivel="0"][data-revelar="baixo"]{transform:translate3d(0,28px,0)}
.revelar[data-visivel="0"][data-revelar="esquerda"]{transform:translate3d(-28px,0,0)}
.revelar[data-visivel="0"][data-revelar="direita"]{transform:translate3d(28px,0,0)}
.revelar[data-visivel="0"][data-revelar="zoom"]{transform:scale(.96)}
.revelar[data-visivel="1"]{opacity:1;transform:none;filter:none}
@keyframes faixa{from{transform:translate3d(0,0,0)}to{transform:translate3d(-50%,0,0)}}
.faixa-trilho{animation:faixa linear infinite}
.vidro{background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.16);backdrop-filter:blur(18px) saturate(140%);-webkit-backdrop-filter:blur(18px) saturate(140%);box-shadow:0 1px 0 rgba(255,255,255,.08) inset,0 20px 60px -30px rgba(0,0,0,.6)}
.vidro-claro{background:rgba(255,255,255,.65);border:1px solid rgba(255,255,255,.8);backdrop-filter:blur(16px) saturate(160%);-webkit-backdrop-filter:blur(16px) saturate(160%);box-shadow:0 20px 50px -30px rgba(4,22,30,.35)}
@keyframes brilho{from{background-position:200% 0}to{background-position:-200% 0}}
.esqueleto{background:linear-gradient(90deg,#f4f4f5 25%,#e4e4e7 37%,#f4f4f5 63%);background-size:400% 100%;animation:brilho 1.4s ease infinite}
@media (prefers-reduced-motion:reduce){.revelar{transition:none!important;opacity:1!important;transform:none!important;filter:none!important}.faixa-trilho{animation:none}}
`;
