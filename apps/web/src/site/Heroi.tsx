import { FundoParalaxe } from "./Movimento";
/**
 * Abertura da home (spec 76 §2): o tipo de negócio troca sozinho no título e a tela real ao lado troca junto, para quem
 * chega ver na hora que o Gesthor é do ramo dele (antes a capa era só de restaurante).
 */
import { Check, CreditCard, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { cn } from "../ui/base";
import { CONTEUDO } from "./conteudoRamo";
import { irPara, LARANJA, Tela, WHATS_ORCAMENTO } from "./Moldura";
import { RAMOS } from "./ramos";
import { SocioAoVivo } from "./SocioDemo";
import { PLANOS } from "@caixai/core";

/** Como o ramo aparece no título: "o sistema que o seu ___ precisava". */
const NO_TITULO: Record<string, string> = {
  mercado: "mercado",
  food: "restaurante",
  atacado: "atacado",
  auto: "oficina",
  veiculos: "revenda",
  farmacia: "farmácia",
  moda: "loja",
  academia: "academia",
  clinica: "clínica",
  beleza: "salão",
  campo: "equipe de campo",
  eletronicos: "comércio",
  escola: "escola",
};
const ORDEM = ["mercado", "food", "atacado", "auto", "veiculos", "farmacia", "moda", "academia", "clinica", "beleza", "escola", "campo", "eletronicos"];
/** Gênero do artigo: "o seu mercado" / "a sua farmácia". */
const FEMININO = new Set(["revenda", "equipe de campo", "oficina", "farmácia", "loja", "academia", "clínica", "escola"]);

/** Primeira tela, antes do carrossel: título genérico ("o seu negócio") e um painel que serve a qualquer ramo. */
const GERAL = { palavra: "negócio", tela: "/site/c/supermercado/16_relatorios.webp", legenda: "Relatórios de vendas por dia, produto, pagamento e vendedor." };

export function Heroi() {
  // -1 = abertura genérica; depois gira pelos ramos
  const [i, setI] = useState(-1);
  const [parado, setParado] = useState(false);
  useEffect(() => {
    if (parado || window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) return;
    const t = setTimeout(() => setI((x) => (x + 1) % ORDEM.length), i === -1 ? 4000 : 3200);
    return () => clearTimeout(t);
  }, [parado, i]);
  const id = i >= 0 ? ORDEM[i]! : null;
  const palavra = id ? NO_TITULO[id]! : GERAL.palavra;
  const ramo = id ? RAMOS.find((r) => r.id === id)! : null;
  const fem = FEMININO.has(palavra);

  return (
    <section className="relative overflow-hidden bg-[#0A0A0C] text-white">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_80%_60%_at_75%_0%,rgba(20,90,110,0.6),transparent_70%)]" />
      <FundoParalaxe />
      <div className="relative mx-auto grid max-w-7xl items-center gap-14 px-4 pb-16 pt-12 sm:px-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] lg:pb-24 lg:pt-20">
        <div className="flex flex-col gap-7 animate-[entra_.6s_ease-out]">
          <span className="flex flex-wrap items-center gap-2">
            <span className="flex w-fit items-center gap-2 rounded-full border border-[#2ECF94]/40 bg-[#2ECF94]/10 px-3.5 py-1.5 text-xs font-semibold text-[#8EEBC4]">
              <Sparkles className="size-3.5" aria-hidden /> O Sócio: a inteligência artificial que trabalha junto com você
            </span>
            <span className="w-fit rounded-full border border-white/15 bg-white/5 px-3.5 py-1.5 text-xs font-semibold text-zinc-200" data-selo-preco>
              Planos a partir de {(PLANOS[0]!.mensal / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}/mês
            </span>
          </span>
          <h1 className="text-[34px] font-extrabold leading-[1.06] tracking-tight sm:text-[52px] xl:text-[60px]">
            <span className="block">Você não precisa de mais um sistema.</span>
            <span className="block text-[#2ECF94]">Precisa de um sócio.</span>
          </h1>
          <p className="max-w-xl text-lg leading-relaxed text-zinc-300">
            Manda a planilha, a foto da nota ou um áudio. O Sócio cadastra, lança, cobra quem deve e te diz de quem comprar para pagar menos
            imposto. E o sistema completo {fem ? "da sua" : "do seu"}{" "}
            <span key={palavra} className="inline-block animate-[entra_.45s_ease-out] font-semibold text-white">
              {palavra}
            </span>{" "}
            vem junto: caixa, nota fiscal, estoque, financeiro e banco.
          </p>
          <div className="flex flex-wrap gap-3">
            <a href="#/comecar" className={cn("inline-flex items-center justify-center gap-2 rounded-2xl px-7 py-4 text-[15px] font-bold shadow-lg shadow-[#2ECF94]/25 transition", LARANJA)}>
              Testar 3 dias grátis
            </a>
            <a href="#planos" onClick={irPara("planos")} className="rounded-2xl border border-white/20 px-7 py-4 text-[15px] font-semibold text-white transition hover:bg-white/5">
              Assinar agora
            </a>
          </div>
          <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-zinc-400">
            {["3 dias grátis", "Sem fidelidade", "O Sócio arruma tudo com você no primeiro dia"].map((t) => (
              <span key={t} className="flex items-center gap-1.5">
                <Check className="size-4 text-[#2ECF94]" aria-hidden /> {t}
              </span>
            ))}
          </div>
        </div>

        <div className="relative">
          <SocioAoVivo />
          <div className="absolute -bottom-6 -left-3 hidden items-center gap-3 rounded-2xl bg-white px-4 py-3 text-[#111113] shadow-2xl sm:flex">
            <span className="grid size-9 place-items-center rounded-full bg-emerald-500 text-white">
              <CreditCard className="size-4" aria-hidden />
            </span>
            <div>
              <div className="text-xs text-zinc-500">Nota fiscal · Pix · banco</div>
              <div className="text-sm font-bold">Tudo no mesmo sistema.</div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

export const ANIMACAO_HEROI = "@keyframes entra{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:translateY(0)}}";
