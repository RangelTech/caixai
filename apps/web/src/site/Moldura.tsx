import { ImagemSuave } from "./Movimento";
import { MarcaNome, MarcaSimbolo } from "../ui/Marca";
/** Peças comuns do site (home e páginas por ramo): cabeçalho com menu sanduíche, rodapé, chamadas e molduras dos prints. */
import { ChevronDown, CreditCard, Dumbbell, Landmark, Menu, MessageCircle, Receipt, Server, Sparkles, Store, X, type LucideIcon } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { cn } from "../ui/base";
import { RAMOS } from "./ramos";

export const WHATS_DEMO = "https://wa.me/5562999671998?text=" + encodeURIComponent("Olá! Quero uma demonstração do Gesthor para o meu negócio.");
export const WHATS_ORCAMENTO = "https://wa.me/5562999671998?text=" + encodeURIComponent("Olá! Quero um orçamento do Gesthor para o meu negócio.");
export const DESTAQUE = "bg-[#2ECF94] text-[#0A0A0C] hover:bg-[#3BE0A3]";
/** @deprecated use DESTAQUE */
export const LARANJA = "bg-[#2ECF94] text-[#0A0A0C] hover:bg-[#3BE0A3]";

/** Vai para uma âncora da home (de qualquer página do site). */
export function irPara(id: string) {
  return (e: React.MouseEvent) => {
    e.preventDefault();
    // rota (ex.: "/suporte"): navega e volta ao topo
    if (id.startsWith("/")) {
      window.location.hash = id;
      window.scrollTo({ top: 0 });
      return;
    }
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: "smooth" });
    else {
      window.location.hash = "/";
      setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: "smooth" }), 400);
    }
  };
}

export function BotaoDemo({ className }: { className?: string; children?: ReactNode }) {
  return (
    <a href="#/comecar" className={cn("inline-flex items-center justify-center gap-2 rounded-2xl px-7 py-4 text-[15px] font-bold shadow-lg shadow-[#2ECF94]/25 transition", LARANJA, className)}>
      Testar 3 dias grátis
    </a>
  );
}

export function Tela({ src, alt, className }: { src: string; alt: string; className?: string }) {
  return (
    <div className={cn("overflow-hidden rounded-2xl border border-[#111113]/10 bg-white shadow-[0_30px_80px_-20px_rgba(4,22,30,0.45)]", className)}>
      <div className="flex items-center gap-1.5 border-b border-zinc-100 bg-zinc-50 px-3 py-2">
        <span className="size-2.5 rounded-full bg-zinc-300" />
        <span className="size-2.5 rounded-full bg-zinc-300" />
        <span className="size-2.5 rounded-full bg-zinc-300" />
      </div>
      <ImagemSuave src={src} alt={alt} />
    </div>
  );
}

export function Celular({ src, alt, className }: { src: string; alt: string; className?: string }) {
  return (
    <div className={cn("rounded-[34px] bg-[#070708] p-2 shadow-[0_30px_80px_-20px_rgba(4,22,30,0.55)] ring-1 ring-white/10", className)}>
      <div className="overflow-hidden rounded-[26px] bg-white">
        <ImagemSuave src={src} alt={alt} />
      </div>
    </div>
  );
}

/** Recursos (menu do topo): âncoras da home ou páginas. */
const RECURSOS: { href: string; nome: string; texto: string; icone: LucideIcon }[] = [
  { href: "#/recursos?ir=ia", nome: "IA que faz por você", texto: "Relatório, lançamento e atendimento no WhatsApp", icone: Sparkles },
  { href: "#/recursos?ir=maquininhas", nome: "Maquininha integrada", texto: "Stone, Cielo, Rede, Getnet, PagBank e mais", icone: CreditCard },
  { href: "#/recursos?ir=bancos", nome: "Bancos e Pix", texto: "Pix e boleto com baixa automática", icone: Landmark },
  { href: "#/recursos?ir=fiscal", nome: "Nota fiscal", texto: "NFC-e, NF-e e reforma tributária", icone: Receipt },
  { href: "#/solucoes/academia", nome: "App do aluno", texto: "Treino e dieta para os alunos da academia", icone: Dumbbell },
  { href: "#/recursos?ir=exclusivo", nome: "Servidor exclusivo", texto: "O Gesthor só da sua empresa", icone: Server },
];

/** Links simples do topo e do rodapé. */
const NAV: [string, string][] = [
  ["planos", "Preços"],
  ["/suporte", "Suporte"],
  ["/recursos?ir=sobre", "Contato"],
];

/** Âncora (#id) rola na home; rota (#/...) navega. */
function linkRecurso(href: string, depois?: () => void) {
  return (e: React.MouseEvent) => {
    depois?.();
    if (href.startsWith("#/")) return;
    irPara(href.slice(1))(e);
  };
}

function Suspenso({ rotulo, aberto, mudar, largura, children }: { rotulo: string; aberto: boolean; mudar: (v: boolean) => void; largura: string; children: ReactNode }) {
  return (
    <div className="relative" onMouseLeave={() => mudar(false)}>
      <button type="button" onClick={() => mudar(!aberto)} onMouseEnter={() => mudar(true)} className={cn("flex items-center gap-1 whitespace-nowrap transition-colors hover:text-white", aberto && "text-white")} aria-expanded={aberto}>
        {rotulo} <ChevronDown className={cn("size-4 transition-transform duration-200", aberto && "rotate-180")} aria-hidden />
      </button>
      {aberto && (
        <div className={cn("absolute left-1/2 top-full -translate-x-1/2 pt-3", largura)}>
          <div className="grid grid-cols-2 gap-1 rounded-2xl border border-white/10 bg-[#111113] p-2 shadow-2xl">{children}</div>
        </div>
      )}
    </div>
  );
}

function ItemSuspenso({ href, icone: Icone, nome, texto, onClick }: { href: string; icone: LucideIcon; nome: string; texto: string; onClick?: (e: React.MouseEvent) => void }) {
  return (
    <a href={href} onClick={onClick} className="flex items-start gap-3 rounded-xl p-3 transition-colors hover:bg-white/5">
      <Icone className="mt-0.5 size-5 shrink-0 text-[#2ECF94]" aria-hidden />
      <span>
        <span className="block font-semibold text-white">{nome}</span>
        <span className="mt-0.5 block text-xs leading-snug text-zinc-400">{texto}</span>
      </span>
    </a>
  );
}

export function Cabecalho() {
  const [aberto, setAberto] = useState(false);
  const [menu, setMenu] = useState<"solucoes" | "recursos" | null>(null);
  useEffect(() => {
    const f = () => (setAberto(false), setMenu(null));
    window.addEventListener("hashchange", f);
    return () => window.removeEventListener("hashchange", f);
  }, []);
  const fecha = () => (setAberto(false), setMenu(null));
  return (
    <header className="sticky top-0 z-40 border-b border-white/5 bg-[#0A0A0C]/95 text-white backdrop-blur">
      <div className="mx-auto flex h-[72px] max-w-7xl items-center justify-between gap-4 px-4 sm:px-6">
        <a href="#/" aria-label="Gesthor, início" className="flex shrink-0 items-center gap-2.5">
          <MarcaSimbolo className="size-8" />
          <MarcaNome tema="escuro" className="h-6" />
        </a>
        <nav className="hidden items-center gap-6 text-sm font-medium text-zinc-300 lg:flex xl:gap-8" aria-label="Principal">
          <Suspenso rotulo="Soluções" aberto={menu === "solucoes"} mudar={(v) => setMenu(v ? "solucoes" : null)} largura="w-[560px]">
            {RAMOS.map((r) => (
              <ItemSuspenso key={r.id} href={`#/solucoes/${r.id}`} icone={r.icone} nome={r.nome} texto={r.destaques.slice(0, 2).join(" · ")} />
            ))}
          </Suspenso>
          <Suspenso rotulo="Recursos" aberto={menu === "recursos"} mudar={(v) => setMenu(v ? "recursos" : null)} largura="w-[540px]">
            {RECURSOS.map((r) => (
              <ItemSuspenso key={r.href} href={r.href} icone={r.icone} nome={r.nome} texto={r.texto} onClick={linkRecurso(r.href, fecha)} />
            ))}
          </Suspenso>
          {NAV.map(([id, nome]) => (
            <a key={id} href={`#${id}`} onClick={irPara(id)} className="whitespace-nowrap transition-colors hover:text-white">
              {nome}
            </a>
          ))}
        </nav>
        <div className="flex shrink-0 items-center gap-2">
          <a href="#/entrar" className="hidden whitespace-nowrap rounded-xl px-3 py-2 text-sm font-medium text-zinc-300 transition-colors hover:text-white sm:block">
            Entrar
          </a>
          <a href="#planos" onClick={irPara("planos")} className="whitespace-nowrap rounded-xl border border-white/15 px-3 py-2 text-sm font-semibold text-white lg:hidden">
            Preços
          </a>
          <a href="#planos" onClick={irPara("planos")} className="hidden whitespace-nowrap rounded-xl border border-white/20 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-white/5 lg:block">
            Assinar
          </a>
          <a href="#/comecar" className={cn("hidden whitespace-nowrap rounded-xl px-4 py-2.5 text-sm font-semibold transition sm:block", LARANJA)}>
            Testar grátis
          </a>
          <button type="button" className="grid size-10 place-items-center rounded-xl border border-white/15 lg:hidden" aria-label={aberto ? "Fechar menu" : "Abrir menu"} aria-expanded={aberto} onClick={() => setAberto(!aberto)}>
            {aberto ? <X className="size-5" aria-hidden /> : <Menu className="size-5" aria-hidden />}
          </button>
        </div>
      </div>
      {aberto && (
        <div className="max-h-[calc(100dvh-72px)] overflow-y-auto border-t border-white/10 bg-[#0A0A0C] px-4 pb-6 lg:hidden">
          <div className="pt-4 text-xs font-bold uppercase tracking-wider text-zinc-500">Soluções</div>
          <div className="mt-2 flex flex-col">
            {RAMOS.map((r) => (
              <a key={r.id} href={`#/solucoes/${r.id}`} className="flex items-center gap-3 rounded-xl px-2 py-3 text-[15px] hover:bg-white/5">
                <r.icone className="size-5 text-[#2ECF94]" aria-hidden /> {r.nome}
              </a>
            ))}
          </div>
          <div className="mt-4 text-xs font-bold uppercase tracking-wider text-zinc-500">Recursos</div>
          <div className="mt-2 flex flex-col">
            {RECURSOS.map((r) => (
              <a key={r.href} href={r.href} onClick={linkRecurso(r.href, fecha)} className="flex items-center gap-3 rounded-xl px-2 py-3 text-[15px] hover:bg-white/5">
                <r.icone className="size-5 text-[#2ECF94]" aria-hidden /> {r.nome}
              </a>
            ))}
          </div>
          <div className="mt-4 text-xs font-bold uppercase tracking-wider text-zinc-500">Gesthor</div>
          <div className="mt-2 flex flex-col">
            {NAV.map(([id, nome]) => (
              <a key={id} href={`#${id}`} onClick={(e) => (fecha(), irPara(id)(e))} className="rounded-xl px-2 py-3 text-[15px] hover:bg-white/5">
                {nome}
              </a>
            ))}
            <a href="#/entrar" className="rounded-xl px-2 py-3 text-[15px] hover:bg-white/5">
              Entrar
            </a>
          </div>
          <a href="#/comecar" className={cn("mt-4 flex w-full items-center justify-center gap-2 rounded-2xl px-7 py-4 text-[15px] font-bold", LARANJA)}>
            Testar 3 dias grátis
          </a>
          <a href="#planos" onClick={(e) => (fecha(), irPara("planos")(e))} className="mt-2 flex w-full items-center justify-center rounded-2xl border border-white/20 px-7 py-4 text-[15px] font-semibold text-white">
            Assinar agora
          </a>
        </div>
      )}
    </header>
  );
}

export function Rodape() {
  return (
    <footer className="bg-[#0A0A0C] text-zinc-400">
      <div className="mx-auto grid max-w-7xl gap-10 px-4 py-14 sm:grid-cols-2 sm:px-6 lg:grid-cols-4">
        <div>
          <div className="flex items-center gap-2.5">
            <MarcaSimbolo className="size-8" />
            <MarcaNome tema="escuro" className="h-6" />
          </div>
          <p className="mt-3 text-sm leading-relaxed">
            Um produto da{" "}
            <a href="https://rangeltech.net" target="_blank" rel="noopener" className="font-semibold text-white underline-offset-4 hover:underline">
              Rangel Tech
            </a>
            , software house com 12 anos de mercado.
          </p>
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
          <div className="text-sm font-bold text-white">Gesthor</div>
          <ul className="mt-3 flex flex-col gap-2 text-sm">
            {RECURSOS.map((r) => (
              <li key={r.href}>
                <a href={r.href} onClick={linkRecurso(r.href)} className="hover:text-white">
                  {r.nome}
                </a>
              </li>
            ))}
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
          <div className="text-sm font-bold text-white">Comece hoje</div>
          <p className="mt-3 text-sm leading-relaxed">3 dias grátis, sem fidelidade. O Sócio arruma o sistema com você no primeiro dia.</p>
          <BotaoDemo className="mt-4 px-5 py-3" />
        </div>
      </div>
      <div className="border-t border-white/5">
        <div className="mx-auto flex max-w-7xl flex-col justify-between gap-2 px-4 py-6 text-xs sm:flex-row sm:px-6">
          <span>Gesthor · Rangel Tech</span>
          <a href="#/entrar" className="hover:text-white">
            Já sou cliente: entrar
          </a>
        </div>
      </div>
      {/* celular: chamada fixa no rodapé */}
      <div className="fixed inset-x-0 bottom-0 z-30 flex gap-2 border-t border-white/10 bg-[#0A0A0C]/95 p-3 backdrop-blur sm:hidden">
        <a href="#planos" onClick={irPara("planos")} className="flex-1 rounded-xl border border-white/15 py-3 text-center text-[15px] font-bold text-white">
          Ver preços
        </a>
        <a href={WHATS_DEMO} target="_blank" rel="noreferrer" className={cn("flex-1 rounded-xl py-3 text-center text-[15px] font-bold", LARANJA)}>
          Pedir demonstração
        </a>
      </div>
    </footer>
  );
}
