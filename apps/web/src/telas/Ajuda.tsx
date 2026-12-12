import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, BookOpen, ChevronLeft, ChevronRight, Compass, Download, Expand, Lightbulb, ListChecks, MessageCircle, Presentation, Search, Smartphone, Sparkles, X } from "lucide-react";
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api } from "../api";
import { Sessao } from "../app";
import { useIa } from "../ia/contexto";
import { Cartao, cn } from "../ui/base";

/** Arquivos da Central de Ajuda (catálogo, imagens, slides e PowerPoint). Fora da nuvem (app instalado, exclusivo), lê da nuvem. */
const BASE_AJUDA = /(^|\.)rangeltech\.net$/.test(location.hostname) ? "/ajuda-arquivos/" : "https://gesthor.rangeltech.net/ajuda-arquivos/";
const url = (rel: string) => BASE_AJUDA + rel.split("/").map(encodeURIComponent).join("/");

interface Passo {
  titulo: string;
  onde: string;
  passos: string[];
  dica?: string;
  imagem?: string;
  celular?: boolean;
}
interface Parte {
  titulo: string;
  subtitulo: string;
  quem: string;
  passos: Passo[];
}
interface Artigo {
  id: string;
  tipo: "jornada" | "guia";
  categoria: string;
  ramo?: string;
  titulo: string;
  resumo: string;
  capa: string | null;
  aprender?: string[];
  partes: Parte[];
  dicas: [string, string][];
  checklist: string[];
  faq: [string, string][];
  slides?: number;
  pptx?: string;
}
interface Catalogo {
  whatsapp: string;
  artigos: Artigo[];
}

/** Tipo de negócio → os guias que mais ajudam nele (a jornada do ramo vem primeiro). */
const RAMOS: { id: string; nome: string; guias: string[] }[] = [
  { id: "mercado", nome: "Supermercado e mercearia", guias: ["guia-frente-de-caixa", "guia-estoque-e-compras", "guia-ia-que-faz-de-verdade"] },
  { id: "food", nome: "Restaurante, bar e delivery", guias: ["guia-delivery-e-cardapio", "guia-totem-de-autoatendimento", "guia-senhas-e-chamada"] },
  { id: "distribuidora", nome: "Distribuidora e atacado", guias: ["guia-financeiro-e-bancos", "guia-notas-fiscais", "guia-ia-que-faz-de-verdade"] },
  { id: "oficina", nome: "Oficina e autopeças", guias: ["guia-contratos-e-assinatura", "guia-estoque-e-compras", "guia-notas-fiscais"] },
  { id: "veiculos", nome: "Revenda de veículos", guias: ["guia-loja-online", "guia-financeiro-e-bancos", "guia-ia-que-faz-de-verdade"] },
  { id: "roupas", nome: "Loja de roupas e calçados", guias: ["guia-frente-de-caixa", "guia-estoque-e-compras", "guia-loja-online"] },
  { id: "eletronicos", nome: "Eletrônicos e assistência", guias: ["guia-frente-de-caixa", "guia-estoque-e-compras", "guia-notas-fiscais"] },
  { id: "farmacia", nome: "Farmácia e drogaria", guias: ["guia-frente-de-caixa", "guia-estoque-e-compras", "guia-notas-fiscais"] },
  { id: "academia", nome: "Academia e estúdio", guias: ["guia-financeiro-e-bancos", "guia-equipe-ponto-e-folha", "guia-bancos-pix-boleto-extrato-e-pagar-contas"] },
  { id: "clinica", nome: "Clínica e consultório", guias: ["guia-consultorio-atender-e-prontuario", "guia-agendamento", "guia-senhas-e-chamada"] },
  { id: "salao", nome: "Salão e barbearia", guias: ["guia-salao-barbearia-e-estetica", "guia-agendamento", "guia-financeiro-e-bancos"] },
  { id: "escola", nome: "Escola, faculdade e cursos", guias: ["guia-primeiros-passos-com-o-socio", "guia-contratos-e-assinatura", "guia-financeiro-e-bancos"] },
  { id: "fibra", nome: "Provedor e técnico em campo", guias: ["guia-tecnico-em-campo", "guia-financeiro-e-bancos", "guia-bancos-pix-boleto-extrato-e-pagar-contas"] },
];
const CHAVE_RAMO = "caixai.ajuda.ramo";

const semAcento = (t: string) => t.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

function textoDoArtigo(a: Artigo) {
  return semAcento([a.titulo, a.resumo, a.categoria, ...(a.aprender ?? []), ...a.partes.flatMap((p) => [p.titulo, p.subtitulo, ...p.passos.flatMap((s) => [s.titulo, s.onde, s.dica ?? "", ...s.passos])]), ...a.faq.flat(), ...a.dicas.flat()].join(" "));
}

/** Onde a Central está aberta: dentro do sistema (#/ajuda, com a empresa) ou no site, pública (#/suporte, sem login). */
const Lugar = createContext<{ rota: string; publico: boolean; empresa: string }>({ rota: "/ajuda", publico: false, empresa: "" });

function linkSuporte(whatsapp: string, empresa: string, assunto?: string) {
  const texto = empresa ? `Olá! Sou da ${empresa} e preciso de ajuda com o Gesthor${assunto ? ` (${assunto})` : ""}.` : `Olá! Tenho uma dúvida sobre o Gesthor${assunto ? ` (${assunto})` : ""}.`;
  return `https://wa.me/${whatsapp}?text=${encodeURIComponent(texto)}`;
}

export function Ajuda({ caminho, publico = false }: { caminho: string; publico?: boolean }) {
  const sessao = useContext(Sessao);
  const empresa = publico ? "" : (sessao?.eu.empresa.nome ?? "");
  const rota = publico ? "/suporte" : "/ajuda";
  const cat = useQuery({
    queryKey: ["ajuda"],
    queryFn: async () => {
      const r = await fetch(url("ajuda.json"));
      if (!r.ok) throw new Error("sem catálogo");
      return (await r.json()) as Catalogo;
    },
    staleTime: 5 * 60_000,
  });
  const id = caminho.replace(/^\/(ajuda|suporte)\/?/, "").split(/[/?#]/)[0] ?? "";
  const whatsapp = cat.data?.whatsapp ?? "5562999671998";
  const artigo = cat.data?.artigos.find((a) => a.id === id) ?? null;
  return (
    <Lugar.Provider value={{ rota, publico, empresa }}>
      {id && artigo ? <VerArtigo a={artigo} whatsapp={whatsapp} empresa={empresa} /> : <Inicio cat={cat.data ?? null} carregando={cat.isLoading} erro={cat.isError} whatsapp={whatsapp} />}
    </Lugar.Provider>
  );
}

function BotaoSuporte({ whatsapp, empresa, assunto, grande = false }: { whatsapp: string; empresa: string; assunto?: string; grande?: boolean }) {
  return (
    <a href={linkSuporte(whatsapp, empresa, assunto)} target="_blank" rel="noreferrer" className={cn("inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 font-medium text-white shadow-sm transition-colors hover:bg-emerald-700", grande ? "h-12 px-6 text-[15px]" : "h-10 px-4 text-sm")}>
      <MessageCircle className="size-4" aria-hidden /> Falar com o suporte
    </a>
  );
}

function Inicio({ cat, carregando, erro, whatsapp }: { cat: Catalogo | null; carregando: boolean; erro: boolean; whatsapp: string }) {
  const { publico, empresa } = useContext(Lugar);
  const ia = useIa();
  const [busca, setBusca] = useState("");
  const [filtro, setFiltro] = useState<string>("Todos");
  const artigos = cat?.artigos ?? [];
  const indice = useMemo(() => new Map(artigos.map((a) => [a.id, textoDoArtigo(a)])), [artigos]);
  const termos = semAcento(busca).split(/\s+/).filter((t) => t.length > 1);
  const achados = termos.length ? artigos.filter((a) => termos.every((t) => indice.get(a.id)!.includes(t))) : artigos;
  const categorias = ["Todos", "Comece por aqui", ...[...new Set(artigos.filter((a) => a.tipo === "guia").map((a) => a.categoria))]];
  const lista = filtro === "Todos" ? achados : achados.filter((a) => a.categoria === filtro);
  // tipo de negócio: o que a pessoa escolheu aqui, senão o que a empresa usa de fato
  const perfil = useQuery({ queryKey: ["ajuda-perfil"], queryFn: () => api<{ ramo: string }>("GET", "/v1/ajuda/perfil"), staleTime: 60 * 60_000, enabled: !publico });
  const [escolhido, setEscolhido] = useState<string | null>(() => localStorage.getItem(CHAVE_RAMO));
  const ramoId = escolhido ?? (perfil.data?.ramo === "supermercado" ? "mercado" : perfil.data?.ramo) ?? "mercado";
  const ramo = RAMOS.find((r) => r.id === ramoId) ?? RAMOS[0]!;
  const recomendados = useMemo(() => {
    const jornada = artigos.find((a) => a.tipo === "jornada" && a.ramo === ramo.id);
    return [jornada, ...ramo.guias.map((g) => artigos.find((a) => a.id === g))].filter(Boolean) as Artigo[];
  }, [artigos, ramo]);

  return (
    <div className="flex flex-col gap-10">
      {/* topo: busca e suporte */}
      <section className="relative overflow-hidden rounded-3xl border border-zinc-200 bg-gradient-to-br from-zinc-900 via-zinc-900 to-zinc-800 px-8 py-10 text-white md:px-12">
        <div className="pointer-events-none absolute -right-16 -top-16 size-72 rounded-full bg-emerald-500/10 blur-3xl" />
        <div className="relative max-w-3xl">
          <div className="flex items-center gap-2 text-sm font-medium text-emerald-300">
            <Compass className="size-4" /> Central de Ajuda
          </div>
          <h1 className="mt-3 text-4xl font-bold tracking-tight">Como podemos ajudar?</h1>
          <p className="mt-2 text-[15px] text-zinc-300">Jornadas por tipo de negócio, guias passo a passo com os slides e o suporte a um toque.</p>
          <label className="mt-6 flex h-14 items-center gap-3 rounded-2xl bg-white px-5 text-zinc-900 shadow-lg ring-1 ring-black/5 focus-within:ring-4 focus-within:ring-emerald-400/40">
            <Search className="size-5 text-zinc-400" aria-hidden />
            <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Busque: nota fiscal, sangria, cardápio, Pix, NCM, senha..." className="h-full flex-1 bg-transparent text-[16px] outline-none placeholder:text-zinc-400" aria-label="Buscar na ajuda" autoFocus />
            {busca && (
              <button type="button" aria-label="Limpar" onClick={() => setBusca("")} className="rounded-lg p-1 text-zinc-400 hover:text-zinc-800">
                <X className="size-4" />
              </button>
            )}
          </label>
          <div className="mt-5 flex flex-wrap gap-3">
            <BotaoSuporte whatsapp={whatsapp} empresa={empresa} />
            {!publico && ia && (
              <button type="button" onClick={() => ia.abrir()} className="inline-flex h-10 items-center gap-2 rounded-xl bg-white/10 px-4 text-sm font-medium text-white ring-1 ring-white/15 transition-colors hover:bg-white/15">
                <Sparkles className="size-4 text-violet-300" /> Perguntar à IA
              </button>
            )}
            {publico && (
              <a href="#/entrar" className="inline-flex h-10 items-center gap-2 rounded-xl bg-white/10 px-4 text-sm font-medium text-white ring-1 ring-white/15 transition-colors hover:bg-white/15">
                Já sou cliente: entrar
              </a>
            )}
          </div>
        </div>
      </section>

      {erro && <Cartao className="text-sm text-zinc-500">Os guias não carregaram agora. O suporte e a IA continuam disponíveis.</Cartao>}
      {carregando && <div className="grid gap-4 md:grid-cols-3">{[0, 1, 2].map((i) => <div key={i} className="h-56 animate-pulse rounded-2xl bg-zinc-100" />)}</div>}

      {!termos.length && recomendados.length > 0 && (
        <section>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold">{publico ? "Comece pelo seu tipo de negócio" : "Indicados para você"}</h2>
            <label className="flex items-center gap-2 text-sm text-zinc-500">
              Seu negócio
              <select
                value={ramo.id}
                onChange={(e) => (localStorage.setItem(CHAVE_RAMO, e.target.value), setEscolhido(e.target.value))}
                className="h-9 rounded-xl border border-zinc-200 bg-white px-3 text-sm font-medium text-zinc-800"
              >
                {RAMOS.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.nome}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            {recomendados.map((a) => (
              <CardArtigo key={a.id} a={a} />
            ))}
          </div>
        </section>
      )}

      {artigos.length > 0 && (
        <section>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold">{termos.length ? `${lista.length} resultado${lista.length === 1 ? "" : "s"} para "${busca}"` : "Todos os conteúdos"}</h2>
            <div className="flex flex-wrap gap-1.5">
              {categorias.map((c) => (
                <button key={c} type="button" onClick={() => setFiltro(c)} className={cn("rounded-full px-3 py-1.5 text-xs font-medium transition-colors", filtro === c ? "bg-zinc-900 text-white" : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200")}>
                  {c}
                </button>
              ))}
            </div>
          </div>
          {termos.length > 0 && <TrechosAchados artigos={lista} termos={termos} />}
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {lista.map((a) => (
              <CardArtigo key={a.id} a={a} />
            ))}
          </div>
          {lista.length === 0 && (
            <Cartao className="flex flex-col items-start gap-3">
              <div className="font-semibold">Não achamos nada com essas palavras</div>
              <p className="text-sm text-zinc-500">Tente outra palavra, pergunte à IA ou fale com o suporte.</p>
              <BotaoSuporte whatsapp={whatsapp} empresa={empresa} assunto={busca} />
            </Cartao>
          )}
        </section>
      )}
    </div>
  );
}

/** Na busca, mostra os passos exatos que falam do assunto (atalho direto para o passo). */
function TrechosAchados({ artigos, termos }: { artigos: Artigo[]; termos: string[] }) {
  const { rota } = useContext(Lugar);
  const trechos = artigos
    .flatMap((a) => a.partes.flatMap((p, pi) => p.passos.map((s, si) => ({ a, s, ancora: `p${pi}-${si}`, texto: semAcento([s.titulo, s.onde, ...s.passos].join(" ")) }))))
    .filter((x) => termos.every((t) => x.texto.includes(t)))
    .slice(0, 6);
  if (!trechos.length) return null;
  return (
    <div className="mb-6 grid gap-2 md:grid-cols-2">
      {trechos.map((x) => (
        <a key={`${x.a.id}-${x.ancora}`} href={`#${rota}/${x.a.id}?passo=${x.ancora}`} className="group flex items-start gap-3 rounded-xl border border-zinc-200 bg-white p-3 transition-colors hover:border-zinc-300 hover:bg-zinc-50">
          <ListChecks className="mt-0.5 size-4 shrink-0 text-emerald-600" />
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium">{x.s.titulo}</span>
            <span className="block truncate text-xs text-zinc-500">
              {x.a.titulo} · {x.s.onde}
            </span>
          </span>
        </a>
      ))}
    </div>
  );
}

function CardArtigo({ a }: { a: Artigo }) {
  const { rota } = useContext(Lugar);
  const passos = a.partes.reduce((n, p) => n + p.passos.length, 0);
  return (
    <a href={`#${rota}/${a.id}`} className="group flex flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white transition-all duration-200 hover:-translate-y-0.5 hover:border-zinc-300 hover:shadow-md">
      <div className="relative aspect-[16/9] overflow-hidden bg-zinc-100">
        {a.capa && <img src={url(a.capa)} alt="" loading="lazy" className="size-full object-cover object-top transition-transform duration-300 group-hover:scale-[1.02]" />}
        <span className={cn("absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold backdrop-blur", a.tipo === "jornada" ? "bg-emerald-600/90 text-white" : "bg-white/90 text-zinc-800")}>
          {a.tipo === "jornada" ? <Compass className="size-3" /> : <BookOpen className="size-3" />} {a.tipo === "jornada" ? "Jornada" : a.categoria}
        </span>
      </div>
      <div className="flex flex-1 flex-col gap-1.5 p-4">
        <div className="font-semibold leading-snug text-zinc-900">{a.titulo}</div>
        <p className="line-clamp-2 text-sm text-zinc-500">{a.resumo}</p>
        <div className="mt-auto flex items-center gap-3 pt-2 text-xs text-zinc-400">
          <span>{passos} passos</span>
          {a.slides ? (
            <span className="inline-flex items-center gap-1">
              <Presentation className="size-3" /> {a.slides} slides
            </span>
          ) : null}
        </div>
      </div>
    </a>
  );
}

function VerArtigo({ a, whatsapp, empresa }: { a: Artigo; whatsapp: string; empresa: string }) {
  const { rota, publico } = useContext(Lugar);
  const [zoom, setZoom] = useState<string | null>(null);
  // atalho da busca: rola até o passo
  useEffect(() => {
    const p = new URLSearchParams(location.hash.split("?")[1] ?? "").get("passo");
    if (p) setTimeout(() => document.getElementById(p)?.scrollIntoView({ behavior: "smooth", block: "start" }), 300);
    else window.scrollTo({ top: 0 });
  }, [a.id]);
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-10">
      <div>
        <a href={`#${rota}`} className="inline-flex items-center gap-1.5 text-sm font-medium text-zinc-500 hover:text-zinc-900">
          <ArrowLeft className="size-4" /> Central de Ajuda
        </a>
        <div className="mt-4 flex items-center gap-2 text-sm font-medium text-emerald-700">
          {a.tipo === "jornada" ? <Compass className="size-4" /> : <BookOpen className="size-4" />} {a.tipo === "jornada" ? "Jornada" : a.categoria}
        </div>
        <h1 className="mt-2 text-4xl font-bold tracking-tight text-zinc-900">{a.titulo}</h1>
        <p className="mt-3 max-w-3xl text-[17px] text-zinc-500">{a.resumo}</p>
      </div>

      {a.slides ? <Slides a={a} /> : null}

      {a.aprender?.length ? (
        <Cartao className="flex flex-col gap-3">
          <div className="font-semibold">O que você vai aprender</div>
          {a.aprender.map((t) => (
            <p key={t.slice(0, 40)} className="text-[15px] leading-relaxed text-zinc-600">
              {t}
            </p>
          ))}
        </Cartao>
      ) : null}

      {/* sumário */}
      <nav className="flex flex-wrap gap-2">
        {a.partes.map((p, i) => (
          <a key={p.titulo} href={`#${rota}/${a.id}?passo=p${i}-0`} onClick={(e) => (e.preventDefault(), document.getElementById(`p${i}-0`)?.scrollIntoView({ behavior: "smooth" }))} className="rounded-full border border-zinc-200 bg-white px-3.5 py-1.5 text-sm text-zinc-600 hover:border-zinc-300 hover:text-zinc-900">
            <span className="mr-1.5 font-semibold text-emerald-700">{String.fromCharCode(65 + i)}</span>
            {p.titulo}
          </a>
        ))}
      </nav>

      {a.partes.map((p, pi) => (
        <section key={p.titulo} className="flex flex-col gap-6">
          <div className="flex items-end gap-4 border-b border-zinc-200 pb-3">
            <span className="flex size-10 items-center justify-center rounded-xl bg-zinc-900 text-lg font-bold text-white">{String.fromCharCode(65 + pi)}</span>
            <div>
              <h2 className="text-2xl font-bold tracking-tight">{p.titulo}</h2>
              <div className="text-sm text-zinc-500">
                {p.subtitulo}
                {p.quem ? ` · Quem faz: ${p.quem}` : ""}
              </div>
            </div>
          </div>
          {p.passos.map((s, si) => (
            <article key={`${s.titulo}-${si}`} id={`p${pi}-${si}`} className="grid scroll-mt-24 gap-6 rounded-2xl border border-zinc-200 bg-white p-6 md:grid-cols-5">
              <div className="flex flex-col gap-3 md:col-span-2">
                <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-zinc-400">
                  Passo {si + 1} {s.celular && <Smartphone className="size-3.5" />}
                </div>
                <h3 className="text-lg font-semibold leading-snug">{s.titulo}</h3>
                {s.onde && <div className="w-fit rounded-lg bg-zinc-100 px-2.5 py-1 text-xs font-medium text-zinc-600">{s.onde}</div>}
                <ol className="flex flex-col gap-2">
                  {s.passos.filter(Boolean).map((t, i) => (
                    <li key={t} className="flex gap-2.5 text-[15px] text-zinc-700">
                      <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-emerald-50 text-[11px] font-semibold text-emerald-700">{i + 1}</span>
                      {t}
                    </li>
                  ))}
                </ol>
                {s.dica && (
                  <div className="flex gap-2 rounded-xl bg-amber-50 px-3 py-2.5 text-sm text-amber-900">
                    <Lightbulb className="mt-0.5 size-4 shrink-0" /> {s.dica}
                  </div>
                )}
              </div>
              {s.imagem && (
                <button type="button" onClick={() => setZoom(s.imagem!)} className={cn("group relative overflow-hidden rounded-xl border border-zinc-200 bg-zinc-50 md:col-span-3", s.celular && "mx-auto w-56")}>
                  <img src={url(s.imagem)} alt={s.titulo} loading="lazy" className="w-full" />
                  <span className="absolute right-2 top-2 rounded-lg bg-white/90 p-1.5 text-zinc-600 opacity-0 shadow-sm transition-opacity group-hover:opacity-100">
                    <Expand className="size-4" />
                  </span>
                </button>
              )}
            </article>
          ))}
        </section>
      ))}

      {a.dicas.length > 0 && (
        <Bloco titulo="Atalhos e dicas">
          <div className="grid gap-3 md:grid-cols-2">
            {a.dicas.map(([t, d]) => (
              <div key={t} className="rounded-xl bg-zinc-50 p-4">
                <div className="font-medium">{t}</div>
                <div className="text-sm text-zinc-500">{d}</div>
              </div>
            ))}
          </div>
        </Bloco>
      )}
      {a.checklist.length > 0 && (
        <Bloco titulo="Antes de começar">
          <ul className="grid gap-2 md:grid-cols-2">
            {a.checklist.map((c) => (
              <li key={c} className="flex items-start gap-2.5 text-[15px] text-zinc-700">
                <span className="mt-1 size-4 shrink-0 rounded border-2 border-zinc-300" /> {c}
              </li>
            ))}
          </ul>
        </Bloco>
      )}
      {a.faq.length > 0 && (
        <Bloco titulo="Dúvidas comuns">
          <div className="divide-y divide-zinc-100">
            {a.faq.map(([q, r]) => (
              <details key={q} className="group py-3">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-medium">
                  {q} <ChevronRight className="size-4 shrink-0 text-zinc-400 transition-transform group-open:rotate-90" />
                </summary>
                <p className="mt-2 text-[15px] text-zinc-600">{r}</p>
              </details>
            ))}
          </div>
        </Bloco>
      )}

      <Cartao className="flex flex-col items-center gap-3 py-10 text-center">
        <div className="text-xl font-semibold">Ainda com dúvida?</div>
        <p className="max-w-md text-[15px] text-zinc-500">{publico ? "Nosso time responde pelo WhatsApp e mostra o Gesthor funcionando no seu tipo de negócio." : "Nosso time responde pelo WhatsApp. Se preferir, o Sócio responde na hora (tecla F1)."}</p>
        <BotaoSuporte whatsapp={whatsapp} empresa={empresa} assunto={a.titulo} grande />
      </Cartao>

      {zoom && (
        <div role="dialog" aria-label="Imagem ampliada" onClick={() => setZoom(null)} className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/80 p-6 backdrop-blur-sm">
          <img src={url(zoom)} alt="" className="max-h-full max-w-full rounded-xl shadow-2xl" />
          <button type="button" aria-label="Fechar" className="absolute right-5 top-5 rounded-full bg-white/10 p-2 text-white hover:bg-white/20">
            <X className="size-5" />
          </button>
        </div>
      )}
    </div>
  );
}

function Bloco({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <Cartao className="flex flex-col gap-4">
      <h2 className="text-lg font-semibold">{titulo}</h2>
      {children}
    </Cartao>
  );
}

/** Slides do guia na tela: setas, teclado, tela cheia e baixar o PowerPoint. */
function Slides({ a }: { a: Artigo }) {
  const total = a.slides ?? 0;
  const [n, setN] = useState(1);
  const [cheia, setCheia] = useState(false);
  const ir = (d: number) => setN((x) => Math.min(total, Math.max(1, x + d)));
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === "INPUT" || (e.target as HTMLElement)?.tagName === "TEXTAREA") return;
      if (e.key === "ArrowRight") ir(1);
      else if (e.key === "ArrowLeft") ir(-1);
      else if (e.key === "Escape") setCheia(false);
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [total]);
  // pré-carrega o próximo
  useEffect(() => {
    if (n < total) new Image().src = url(`slides/${a.id}/${String(n + 1).padStart(2, "0")}.jpg`);
  }, [n, total, a.id]);
  const img = url(`slides/${a.id}/${String(n).padStart(2, "0")}.jpg`);
  const quadro = (
    <div className="relative">
      <img src={img} alt={`Slide ${n} de ${total}`} className="w-full select-none rounded-xl" />
      <button type="button" aria-label="Slide anterior" disabled={n === 1} onClick={() => ir(-1)} className="absolute left-0 top-0 h-full w-1/3 cursor-w-resize disabled:cursor-default" />
      <button type="button" aria-label="Próximo slide" disabled={n === total} onClick={() => ir(1)} className="absolute right-0 top-0 h-full w-2/3 cursor-e-resize disabled:cursor-default" />
    </div>
  );
  return (
    <section className="overflow-hidden rounded-2xl border border-zinc-200 bg-white">
      <div className="bg-zinc-100 p-3 md:p-5">{quadro}</div>
      <div className="flex flex-wrap items-center gap-3 border-t border-zinc-100 px-5 py-3">
        <button type="button" aria-label="Anterior" disabled={n === 1} onClick={() => ir(-1)} className="rounded-lg p-2 text-zinc-600 hover:bg-zinc-100 disabled:opacity-30">
          <ChevronLeft className="size-5" />
        </button>
        <span className="min-w-16 text-center text-sm tabular-nums text-zinc-500">
          {n} / {total}
        </span>
        <button type="button" aria-label="Próximo" disabled={n === total} onClick={() => ir(1)} className="rounded-lg p-2 text-zinc-600 hover:bg-zinc-100 disabled:opacity-30">
          <ChevronRight className="size-5" />
        </button>
        <div className="mx-2 hidden h-1.5 flex-1 overflow-hidden rounded-full bg-zinc-100 md:block">
          <div className="h-full rounded-full bg-emerald-500 transition-all duration-300" style={{ width: `${(n / total) * 100}%` }} />
        </div>
        <button type="button" onClick={() => setCheia(true)} className="ml-auto inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium text-zinc-600 hover:bg-zinc-100">
          <Expand className="size-4" /> Tela cheia
        </button>
        {a.pptx && (
          <a href={url(a.pptx)} download className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 px-3.5 py-2 text-sm font-medium text-zinc-800 hover:bg-zinc-50">
            <Download className="size-4" /> Baixar PowerPoint
          </a>
        )}
      </div>
      {cheia && (
        <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-zinc-950 p-6">
          <div className="w-full max-w-[min(100%,calc((100vh-6rem)*16/9))]">{quadro}</div>
          <div className="mt-4 flex items-center gap-4 text-sm text-zinc-400">
            <span className="tabular-nums">
              {n} / {total}
            </span>
            <span>← → para passar · Esc para sair</span>
          </div>
          <button type="button" aria-label="Fechar" onClick={() => setCheia(false)} className="absolute right-5 top-5 rounded-full bg-white/10 p-2 text-white hover:bg-white/20">
            <X className="size-5" />
          </button>
        </div>
      )}
    </section>
  );
}
