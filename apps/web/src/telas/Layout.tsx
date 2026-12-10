import { BadgeCheck, Banknote, BarChart3, Bike, Boxes, Briefcase, Building2, Calculator, CalendarClock, CalendarDays, Car, ChefHat, ClipboardList, Clock, Cloud, CloudOff, Coins, CreditCard, Download, FileCheck2, FileCog, FileHeart, HandCoins, HardHat, Home, IdCard, LayoutGrid, LifeBuoy, ListChecks, LogOut, Megaphone, Menu, MessageCircle, Monitor, Package, Printer, Receipt, RefreshCw, Route, ScanBarcode, ShieldCheck, ShoppingBasket, Sparkles, Stethoscope, Store, Tag, TrendingUp, Truck, Tv, UserRound, Users, Wallet, Wrench, Cog } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { api, BASE, ErroApi, type StatusLocal } from "../api";
import { useCaminho, useSessao } from "../app";
import { montarMenu, ocultasDoJeito } from "../menu";
import { cn } from "../ui/base";
import { MeuPin } from "./MeuPin";
import { PorCartao, useOfertaTesteCartao } from "../ui/TesteCartao";
import { AvisoPedidosIfood } from "../food/Ifood";
import { PedirExclusao } from "../ui/PedirExclusao";

/** Um ícone por tela do catálogo (spec 81 item 1): tela nova sem ícone falha no teste do Layout. */
export const ICONES: Record<string, typeof Home> = { relatorios: BarChart3, ordens_servico: Wrench, reparador: Cog, consultorio: Stethoscope, campo: HardHat, campo_despacho: Route, ficha_clientes: FileHeart, agenda: CalendarDays, mesas_comandas: LayoutGrid, cozinha: ChefHat, notas: FileCheck2, contas_pagar: Wallet, fluxo_caixa: TrendingUp, pedidos: ClipboardList, vendas: Receipt, contas_receber: HandCoins, empresa_lojas: Building2, perifericos: Printer, pdv: ScanBarcode, usuarios_perfis: Users, terminais: Monitor, produtos: Package, estoque: Boxes, clientes: UserRound, fornecedores: Truck, delivery: Bike, forca_vendas: Briefcase, canais: MessageCircle, config_pagamentos: CreditCard, balcao: ShoppingBasket, caixa_sessao: Coins, autorizacoes_caixa: ShieldCheck, fechamentos_caixa: Calculator, pedidos_equipe: ListChecks, loja_online: Store, agenda_equipe: CalendarClock, veiculos: Car, etiquetas: Tag, equipe: IdCard, ponto: Clock, folha: Banknote, ia: Sparkles, config_fiscal: FileCog, assinatura: BadgeCheck, senhas: Megaphone, senhas_config: Tv };

/** Indicador fixo de conexão e fila de sincronização (spec §12). */
export function IndicadorSync({ status }: { status: StatusLocal }) {
  const relogio = status.diferencaRelogioMs !== null && Math.abs(status.diferencaRelogioMs) > 120_000;
  const [Icone, texto, cor] =
    status.online === false
      ? [CloudOff, status.pendentes ? `Sem internet · ${status.pendentes} para enviar` : "Sem internet", "bg-amber-50 text-amber-800 border-amber-200"]
      : status.pendentes > 0 || status.rodando
        ? [RefreshCw, status.pendentes ? `Enviando ${status.pendentes}` : "Sincronizando", "bg-zinc-50 text-zinc-700 border-zinc-200"]
        : [Cloud, "Tudo sincronizado", "bg-emerald-50 text-emerald-800 border-emerald-200"];
  return (
    <div className="flex flex-col gap-2">
      <div title={status.ultimoErro ?? undefined} className={cn("flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-medium", cor)}>
        <Icone className={cn("size-3.5", status.rodando && "animate-spin")} aria-hidden />
        {texto}
      </div>
      {relogio && <p className="text-xs text-amber-700">A hora deste computador está errada. Acerte o relógio do sistema.</p>}
    </div>
  );
}

export function Layout({ children, status }: { children: ReactNode; status: StatusLocal | null }) {
  const { eu, sair } = useSessao();
  const caminho = useCaminho();
  // jeito de atender (spec 82): clínica, salão ou oficina mostram telas diferentes
  const jeito = useQuery({ queryKey: ["agenda-config"], queryFn: () => api<{ ficha_modelo: "saude" | "beleza" | null }>("GET", "/v1/agenda/config"), enabled: eu.telas.includes("agenda"), retry: false, staleTime: 300_000 });
  const grupos = montarMenu(eu.telas, undefined, [...(eu.ocultas ?? []), ...ocultasDoJeito(jeito.data ? jeito.data.ficha_modelo : undefined)]);
  const ativo = (c: string) => caminho === c || caminho.startsWith(`${c}/`);
  const [menuAberto, setMenuAberto] = useState(false);
  // no celular o menu é uma gaveta: fecha ao trocar de tela
  useEffect(() => {
    setMenuAberto(false);
  }, [caminho]);

  return (
    <div className="flex min-h-full flex-col md:flex-row">
      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-zinc-200 bg-white px-4 py-3 md:hidden">
        <div className="flex min-w-0 items-center gap-3">
          <img src={eu.empresa.logo ? `${BASE}${eu.empresa.logo}` : "./icone-256.png"} alt={eu.empresa.nome || "Caixaí"} className="size-8 shrink-0 rounded-lg object-contain" />
          <span className="truncate text-sm font-semibold">{eu.empresa.nome || "Caixaí"}</span>
        </div>
        <button aria-label="Abrir menu" onClick={() => setMenuAberto(true)} className="rounded-lg p-2 text-zinc-700 hover:bg-zinc-100">
          <Menu className="size-5" />
        </button>
      </header>
      {menuAberto && <div className="fixed inset-0 z-40 bg-zinc-900/30 md:hidden" onClick={() => setMenuAberto(false)} aria-hidden />}
      <aside className={cn("fixed inset-y-0 left-0 z-50 flex h-screen w-[264px] shrink-0 flex-col border-r border-zinc-200 bg-white px-4 py-5 transition-transform duration-200 md:sticky md:top-0 md:z-auto md:w-[248px] md:translate-x-0", menuAberto ? "translate-x-0" : "-translate-x-full")}>
        <div className="mb-8 flex items-center gap-3 px-2">
          <img src={eu.empresa.logo ? `${BASE}${eu.empresa.logo}` : "./icone-256.png"} alt={eu.empresa.nome || "Caixaí"} className="size-8 rounded-lg object-contain" />
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold">{eu.empresa.nome || "Caixaí"}</div>
            <div className="truncate text-xs text-zinc-500">{eu.usuario.nome}</div>
          </div>
        </div>
        <nav className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto" aria-label="Menu">
          <a href="#/" className={cn("flex items-center gap-3 rounded-lg px-2 py-2 text-sm font-medium transition-colors", caminho === "/" ? "bg-zinc-100 text-zinc-900" : "text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900")}>
            <Home className="size-4" aria-hidden /> Início
          </a>
          <a href="#/ia" className={cn("-mt-3 flex items-center gap-3 rounded-lg px-2 py-2 text-sm font-medium transition-colors", ativo("/ia") ? "bg-zinc-100 text-zinc-900" : "text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900")}>
            <Sparkles className="size-4 text-violet-600" aria-hidden /> Sócio <kbd className="ml-auto rounded border border-zinc-200 px-1.5 text-[10px] text-zinc-400">F1</kbd>
          </a>
          <a href="#/aparelhos" className={cn("-mt-3 flex items-center gap-3 rounded-lg px-2 py-2 text-sm font-medium transition-colors", ativo("/aparelhos") ? "bg-zinc-100 text-zinc-900" : "text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900")}>
            <Download className="size-4" aria-hidden /> Aparelhos e downloads
          </a>
          <a href="#/ajuda" className={cn("-mt-3 flex items-center gap-3 rounded-lg px-2 py-2 text-sm font-medium transition-colors", ativo("/ajuda") ? "bg-zinc-100 text-zinc-900" : "text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900")}>
            <LifeBuoy className="size-4" aria-hidden /> Ajuda e suporte
          </a>
          {grupos.map((g) => (
            <div key={g.grupo}>
              <div className="mb-2 px-2 text-xs font-medium uppercase tracking-wide text-zinc-400">{g.nome}</div>
              <div className="flex flex-col gap-1">
                {g.itens.map((i) => {
                  const Icone = ICONES[i.tela] ?? Home;
                  return (
                    <a
                      key={i.tela}
                      href={`#${i.caminho}`}
                      aria-current={ativo(i.caminho) ? "page" : undefined}
                      className={cn("flex items-center gap-3 rounded-lg px-2 py-1.5 text-sm font-medium transition-colors", ativo(i.caminho) ? "bg-zinc-100 text-zinc-900" : "text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900")}
                    >
                      <Icone className="size-4" aria-hidden /> {i.nome}
                    </a>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>
        <div className="flex flex-col gap-3 pt-4">
          {status && <IndicadorSync status={status} />}
          <MeuPin />
          {!eu.usuario.dono && (
            <PedirExclusao
              dono={false}
              botao={(abrir) => (
                <button onClick={abrir} className="flex items-center gap-3 rounded-lg px-2 py-2 text-sm font-medium text-zinc-600 transition-colors hover:bg-zinc-50 hover:text-zinc-900">
                  <ShieldCheck className="size-4" aria-hidden /> Meus dados
                </button>
              )}
            />
          )}
          <button onClick={() => void sair()} className="flex items-center gap-3 rounded-lg px-2 py-2 text-sm font-medium text-zinc-600 transition-colors hover:bg-zinc-50 hover:text-zinc-900">
            <LogOut className="size-4" aria-hidden /> Sair
          </button>
        </div>
      </aside>
      <main className="min-w-0 flex-1 px-4 py-6 md:px-12 md:py-10">
        <div className="entrar mx-auto max-w-[1040px]">
          <AvisoAssinatura />
          {eu.telas.includes("delivery") && <AvisoPedidosIfood />}
          {status && <AvisoAtualizacao />}
          {children}
        </div>
      </main>
    </div>
  );
}

/** Teste de 7 dias (cartão já cadastrado na Cakto): tudo funciona menos nota fiscal e IA, que liberam na primeira cobrança. */
function AvisoAssinatura() {
  const { eu } = useSessao();
  const a = eu.assinatura;
  const semCartao = a?.situacao === "teste" && a.origem === "teste_gratis";
  const oferta = useOfertaTesteCartao("essencial", semCartao && eu.usuario.dono);
  const [aberto, setAberto] = useState(false);
  if (!a || a.situacao !== "teste") return null;
  const dia = new Date(a.ate).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
  const faltam = a.dias_restantes === 1 ? "falta 1 dia" : `faltam ${a.dias_restantes} dias`;
  if (a.origem === "teste_cancelado")
    return <div className="mb-6 rounded-2xl border border-zinc-200 bg-zinc-50 px-5 py-4 text-[15px] text-zinc-700">Teste cancelado: você usa até {dia} e nada será cobrado. Mudou de ideia? Assine em Empresa &gt; Assinatura.</div>;
  if (a.origem === "teste_cartao")
    return <div className="mb-6 rounded-2xl border border-amber-200 bg-amber-50 px-5 py-4 text-[15px] text-amber-900">Teste grátis com cartão: {faltam}. A cobrança automática começa no fim do teste; cancele quando quiser em Empresa &gt; Assinatura.</div>;
  if (semCartao)
    return (
      <div className="mb-6 flex flex-col gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-5 py-4 text-[15px] text-amber-950">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span>
            Teste grátis: {faltam} (até {dia}). Ponha o cartão e não perca nada no 4º dia.
          </span>
          <span className="flex gap-2">
            {oferta.data && !aberto && (
              <button type="button" onClick={() => setAberto(true)} className="rounded-xl bg-amber-900 px-4 py-2 text-sm font-semibold text-white">
                Pôr o cartão
              </button>
            )}
            <a href="#/empresa/plano" className="rounded-xl border border-amber-300 px-4 py-2 text-sm font-semibold">
              Assinar agora
            </a>
          </span>
        </div>
        {aberto && oferta.data && <PorCartao oferta={oferta.data} compacto aoAbrir={() => setAberto(false)} />}
      </div>
    );
  return (
    <div className="mb-6 rounded-2xl border border-amber-200 bg-amber-50 px-5 py-4 text-[15px] text-amber-900">
      Período de teste: {faltam}. Nota fiscal e inteligência artificial liberam depois da primeira cobrança no cartão, em {dia}.
    </div>
  );
}

/**
 * Caixa instalado (spec 67 §27.2 + spec 81 item 15): há versão nova, aparece o aviso. No Windows ela já vem baixada e
 * conferida e instala SOZINHA quando o caixa deste computador estiver fechado e ninguém mexer por 10 minutos; o botão
 * "Atualizar sistema" continua para quem quiser na hora. Com o caixa aberto, nada é instalado.
 */
function AvisoAtualizacao() {
  const n = useQuery({ queryKey: ["local-atualizacao"], queryFn: () => api<{ atual: string; nova: string | null; disponivel: boolean; automatica?: { estado: string; mensagem: string | null } }>("GET", "/local/atualizacao"), refetchInterval: 30 * 60_000, retry: false });
  const atualizar = useMutation({ mutationFn: () => api<{ versao: string }>("POST", "/local/atualizar") });
  if (!n.data?.disponivel) return null;
  return (
    <div className="mb-6 flex flex-wrap items-center gap-3 rounded-2xl border border-sky-200 bg-sky-50 px-5 py-4 text-[15px] text-sky-950">
      <Download className="size-5 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="font-semibold">Nova versão {n.data.nova} disponível</p>
        <p className="text-sm">
          {atualizar.isSuccess
            ? "O instalador abriu. Siga os passos: o Caixaí fecha e volta atualizado, com todos os dados."
            : atualizar.error
              ? atualizar.error instanceof ErroApi
                ? atualizar.error.message
                : "Não deu certo agora. Tente de novo."
              : n.data.automatica?.estado === "pronta" || n.data.automatica?.estado === "baixando"
                ? `Você está na ${n.data.atual}. ${n.data.automatica.estado === "baixando" ? "Baixando a versão nova em segundo plano." : "Já está baixada."} Ela instala sozinha quando o caixa estiver fechado e ninguém estiver usando. Se preferir, atualize agora.`
                : `Você está na ${n.data.atual}. Atualize quando o caixa estiver fechado.`}
        </p>
      </div>
      {!atualizar.isSuccess && (
        <button type="button" onClick={() => atualizar.mutate()} disabled={atualizar.isPending} className="inline-flex h-11 items-center gap-2 rounded-xl bg-sky-700 px-5 text-sm font-semibold text-white hover:bg-sky-800 disabled:opacity-60">
          {atualizar.isPending ? "Baixando…" : "Atualizar sistema"}
        </button>
      )}
    </div>
  );
}
