import { MonitorSmartphone, BadgeCheck, Banknote, BookOpenCheck, FileSignature, Stamp, CalendarRange, MessagesSquare, School, BarChart3, Bike, Boxes, Briefcase, Building2, Calculator, CalendarClock, CalendarDays, Car, ChefHat, ClipboardList, Clock, Cloud, CloudOff, Coins, CreditCard, Download, FileCheck2, FileCog, FileHeart, HandCoins, HardHat, Home, IdCard, LayoutGrid, LifeBuoy, ListChecks, LogOut, Megaphone, Menu, MessageCircle, Monitor, Package, Printer, Receipt, RefreshCw, Route, ScanBarcode, ShieldCheck, ShoppingBasket, Sparkles, Stethoscope, Store, Tag, TrendingUp, Truck, Tv, Wifi, UserRound, Users, Wallet, Wrench, Cog, GraduationCap, TabletSmartphone } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { api, BASE, ErroApi, type StatusLocal } from "../api";
import { ir, useCaminho, useSessao } from "../app";
import { abasDoApp, noApp, telaInicialNoApp } from "../modoApp";
import { montarMenu, ocultasDoJeito } from "../menu";
import { Botao, cn } from "../ui/base";
import { Modal } from "../pdv/modais";
import { MeuPin } from "./MeuPin";
import { AvisoPedidosIfood } from "../food/Ifood";
import { PedirExclusao } from "../ui/PedirExclusao";
import { MeusAparelhos } from "../ui/MeusAparelhos";

/** Um ícone por tela do catálogo (spec 81 item 1): tela nova sem ícone falha no teste do Layout. */
export const ICONES: Record<string, typeof Home> = { relatorios: BarChart3, ordens_servico: Wrench, reparador: Cog, consultorio: Stethoscope, campo: HardHat, campo_despacho: Route, ficha_clientes: FileHeart, agenda: CalendarDays, mesas_comandas: LayoutGrid, cozinha: ChefHat, notas: FileCheck2, contas_pagar: Wallet, fluxo_caixa: TrendingUp, pedidos: ClipboardList, vendas: Receipt, contas_receber: HandCoins, empresa_lojas: Building2, perifericos: Printer, pdv: ScanBarcode, usuarios_perfis: Users, terminais: Monitor, produtos: Package, estoque: Boxes, clientes: UserRound, fornecedores: Truck, delivery: Bike, forca_vendas: Briefcase, canais: MessageCircle, config_pagamentos: CreditCard, balcao: ShoppingBasket, totem: TabletSmartphone, caixa_sessao: Coins, autorizacoes_caixa: ShieldCheck, fechamentos_caixa: Calculator, pedidos_equipe: ListChecks, loja_online: Store, agenda_equipe: CalendarClock, veiculos: Car, etiquetas: Tag, equipe: IdCard, ponto: Clock, folha: Banknote, ia: Sparkles, config_fiscal: FileCog, assinatura: BadgeCheck, senhas: Megaphone, senhas_config: Tv, escola: School, escola_horario: CalendarRange, escola_diario: BookOpenCheck, escola_recados: MessagesSquare, contratos: FileSignature, contratos_assinar: Stamp };

/** Indicador fixo de conexão e fila de sincronização (spec §12). */
export function IndicadorSync({ status }: { status: StatusLocal }) {
  const relogio = status.diferencaRelogioMs !== null && Math.abs(status.diferencaRelogioMs) > 120_000;
  const [Icone, texto, cor] = status.atualizarApp
    ? [CloudOff, status.pendentes ? `Atualize o app · ${status.pendentes} guardados` : "Atualize o app para sincronizar", "bg-red-50 text-red-800 border-red-200"]
    : status.online === false && status.viaLoja
      ? [Wifi, status.pendentes ? `Na rede da loja · ${status.pendentes} para a nuvem` : "Na rede da loja", "bg-sky-50 text-sky-800 border-sky-200"]
      : status.online === false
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

/** Avisos do OTA do app (spec 97 §4.7): telas novas valem na próxima abertura; APK novo abre o download. */
function AvisoAtualizacaoApp() {
  const [aviso, setAviso] = useState<{ tipo: "telas" | "apk" | "obrigatoria"; versao: string; url?: string } | null>(null);
  useEffect(() => {
    const f = (e: Event) => setAviso((e as CustomEvent).detail);
    // versão recusada pela nuvem (T18): segue o estado do motor (chega a cada 10 s), não um evento único que
    // podia sair antes desta tela existir; some sozinho quando a sincronização volta
    const m = (e: Event) => {
      const d = (e as CustomEvent<{ atualizarApp?: boolean }>).detail;
      if (d?.atualizarApp) setAviso((a) => (a?.tipo === "apk" ? a : { tipo: "obrigatoria", versao: "" }));
      else if (d?.atualizarApp === false) setAviso((a) => (a?.tipo === "obrigatoria" ? null : a));
    };
    window.addEventListener("gesthor:atualizacao", f);
    window.addEventListener("gesthor:motor", m);
    return () => (window.removeEventListener("gesthor:atualizacao", f), window.removeEventListener("gesthor:motor", m));
  }, []);
  if (!aviso) return null;
  const app = (window as unknown as { __gesthorApp?: { abrirApk?: (u: string) => void } }).__gesthorApp;
  return (
    <div role="status" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-200 bg-white px-4 py-3 text-sm shadow-xs">
      <span className="text-zinc-700">
        {aviso.tipo === "obrigatoria"
          ? "Esta versão do app ficou antiga e parou de sincronizar. O que você lançar continua guardado aqui; atualize para enviar."
          : aviso.tipo === "apk"
            ? `Nova versão do app (${aviso.versao}). Baixe e toque em Atualizar.`
            : `Atualização ${aviso.versao} pronta. Vale na próxima vez que abrir o app.`}
      </span>
      {aviso.tipo === "obrigatoria" ? (
        <span className="text-xs font-medium text-zinc-500">Procurando a atualização…</span>
      ) : aviso.tipo === "apk" && aviso.url ? (
        <button type="button" onClick={() => app?.abrirApk?.(aviso.url!)} className="h-10 rounded-xl bg-zinc-900 px-4 font-semibold text-white active:scale-[.98]">
          Baixar atualização
        </button>
      ) : (
        <button type="button" onClick={() => setAviso(null)} className="h-10 rounded-xl px-3 font-medium text-zinc-600">
          Ok
        </button>
      )}
    </div>
  );
}

/** Indicador de sincronização em pílula, para o cabeçalho do app. */
function SyncCompacto({ status }: { status: StatusLocal }) {
  const [Icone, texto, cor] = status.atualizarApp
    ? [CloudOff, "Atualize o app", "bg-red-50 text-red-800"]
    : status.online === false && status.viaLoja
      ? [Wifi, "Na rede da loja", "bg-sky-50 text-sky-800"]
      : status.online === false
      ? [CloudOff, status.pendentes ? `${status.pendentes} para enviar` : "Sem internet", "bg-amber-50 text-amber-800"]
      : status.pendentes > 0 || status.rodando
        ? [RefreshCw, status.pendentes ? `Enviando ${status.pendentes}` : "Sincronizando", "bg-zinc-100 text-zinc-700"]
        : [Cloud, "Tudo enviado", "bg-emerald-50 text-emerald-800"];
  return (
    <span title={status.ultimoErro ?? undefined} className={cn("flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium", cor)}>
      <Icone className={cn("size-3.5", status.rodando && "animate-spin")} aria-hidden />
      {texto}
    </span>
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
  // app Android (spec 97 §4): cada perfil abre na sua tela, uma vez por sessão
  useEffect(() => {
    // uma vez por sessão E por pessoa: no aparelho compartilhado o 2º a entrar caía no Início (achado no celular, 13/12)
    const chave = `gesthor-app-inicial:${eu.usuario.id}`;
    if (!noApp || sessionStorage.getItem(chave)) return;
    sessionStorage.setItem(chave, "1");
    const destino = telaInicialNoApp(eu.telas, !!eu.usuario.dono);
    if ((caminho === "/" || caminho === "") && destino !== "/") ir(destino);
  }, [caminho, eu.telas, eu.usuario.dono, eu.usuario.id]);
  const abas = noApp ? abasDoApp(eu.telas, !!eu.usuario.dono) : [];
  const [confirmarSair, setConfirmarSair] = useState(false);
  // a barra de abas do app existe: as barras de ação que grudam no rodapé sobem acima dela (estilo.css, --abas)
  useEffect(() => {
    document.documentElement.classList.toggle("app-abas", noApp);
    return () => document.documentElement.classList.remove("app-abas");
  }, []);

  return (
    <div className="flex min-h-full flex-col md:flex-row">
      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-zinc-200 bg-white px-4 py-3 md:hidden">
        <div className="flex min-w-0 items-center gap-3">
          <img src={eu.empresa.logo ? `${BASE}${eu.empresa.logo}` : "./icone-256.png"} alt={eu.empresa.nome || "Gesthor"} className="size-8 shrink-0 rounded-lg object-contain" />
          <span className="truncate text-sm font-semibold">{eu.empresa.nome || "Gesthor"}</span>
        </div>
        {noApp ? (
          status && <SyncCompacto status={status} />
        ) : (
          <button aria-label="Abrir menu" onClick={() => setMenuAberto(true)} className="rounded-lg p-2 text-zinc-700 hover:bg-zinc-100">
            <Menu className="size-5" />
          </button>
        )}
      </header>
      {menuAberto && <div className="fixed inset-0 z-40 bg-zinc-900/30 md:hidden" onClick={() => setMenuAberto(false)} aria-hidden />}
      <aside className={cn("fixed inset-y-0 left-0 z-50 flex h-screen w-[264px] shrink-0 flex-col border-r border-zinc-200 bg-white px-4 py-5 transition-transform duration-200 md:sticky md:top-0 md:z-auto md:w-[248px] md:translate-x-0", menuAberto ? "translate-x-0" : "-translate-x-full")}>
        <div className="mb-8 flex items-center gap-3 px-2">
          <img src={eu.empresa.logo ? `${BASE}${eu.empresa.logo}` : "./icone-256.png"} alt={eu.empresa.nome || "Gesthor"} className="size-8 rounded-lg object-contain" />
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold">{eu.empresa.nome || "Gesthor"}</div>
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
          <a href="#/aprender" className={cn("-mt-3 flex items-center gap-3 rounded-lg px-2 py-2 text-sm font-medium transition-colors", ativo("/aprender") || ativo("/montar") ? "bg-zinc-100 text-zinc-900" : "text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900")}>
            <GraduationCap className="size-4" aria-hidden /> Aprender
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
          <MeusAparelhos
            botao={(abrir) => (
              <button onClick={abrir} className="flex items-center gap-3 rounded-lg px-2 py-2 text-sm font-medium text-zinc-600 transition-colors hover:bg-zinc-50 hover:text-zinc-900">
                <MonitorSmartphone className="size-4" aria-hidden /> Meus aparelhos
              </button>
            )}
          />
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
          {/* no celular o Sair fica onde está a aba de baixo com o menu aberto: confirma antes (sair do aparelho pede
              e-mail e senha de novo; achado no celular, 13/12) */}
          <button onClick={() => (noApp ? setConfirmarSair(true) : void sair())} className="flex items-center gap-3 rounded-lg px-2 py-2 text-sm font-medium text-zinc-600 transition-colors hover:bg-zinc-50 hover:text-zinc-900">
            <LogOut className="size-4" aria-hidden /> Sair
          </button>
          {confirmarSair && (
            <Modal titulo="Sair deste aparelho?" aoFechar={() => setConfirmarSair(false)}>
              <p className="text-[15px] text-zinc-600">Para entrar de novo vai precisar do e-mail e da senha. Para trocar de pessoa, use o PIN.</p>
              <div className="mt-6 flex gap-2">
                <Botao variante="secundario" className="flex-1" onClick={() => setConfirmarSair(false)}>
                  Continuar aqui
                </Botao>
                <Botao className="flex-1" onClick={() => void sair()}>
                  Sair
                </Botao>
              </div>
            </Modal>
          )}
        </div>
      </aside>
      <main className={cn("min-w-0 flex-1 px-4 py-6 md:px-12 md:py-10", noApp && "pb-[calc(6rem+env(safe-area-inset-bottom))] md:pb-10")}>
        <div className="entrar mx-auto max-w-[1040px]">
          <AvisoAssinatura />
          {eu.telas.includes("delivery") && <AvisoPedidosIfood />}
          {status && !noApp && <AvisoAtualizacao />}
          {noApp && <AvisoAtualizacaoApp />}
          {children}
        </div>
      </main>
      {noApp && (
        <nav aria-label="Navegação do app" className="fixed inset-x-0 bottom-0 z-40 border-t border-zinc-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden">
          <div className="mx-auto grid max-w-md" style={{ gridTemplateColumns: `repeat(${abas.length + 1}, minmax(0, 1fr))` }}>
            {abas.map((a) => {
              const Icone = a.tela === "inicio" ? Home : (ICONES[a.tela] ?? Home);
              const marcado = a.caminho === "/" ? caminho === "/" || caminho === "" : ativo(a.caminho);
              return (
                <a key={a.caminho} href={`#${a.caminho}`} aria-current={marcado ? "page" : undefined} className={cn("flex h-16 flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors active:scale-95", marcado ? "text-zinc-900" : "text-zinc-500")}>
                  <span className={cn("flex h-7 w-12 items-center justify-center rounded-full transition-colors", marcado && "bg-zinc-100")}>
                    <Icone className="size-5" aria-hidden />
                  </span>
                  {a.nome}
                </a>
              );
            })}
            <button type="button" onClick={() => setMenuAberto(true)} className="flex h-16 flex-col items-center justify-center gap-1 text-[11px] font-medium text-zinc-500 active:scale-95">
              <span className="flex h-7 w-12 items-center justify-center rounded-full">
                <Menu className="size-5" aria-hidden />
              </span>
              Menu
            </button>
          </div>
        </nav>
      )}
    </div>
  );
}

/** Teste de 7 dias (cartão já cadastrado na Cakto): tudo funciona menos nota fiscal e IA, que liberam na primeira cobrança. */
function AvisoAssinatura() {
  const { eu } = useSessao();
  const a = eu.assinatura;
  if (!a || a.situacao !== "teste") return null;
  const dia = new Date(a.ate).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
  const faltam = a.dias_restantes === 1 ? "falta 1 dia" : `faltam ${a.dias_restantes} dias`;
  if (a.origem === "teste_cancelado")
    return <div className="mb-6 rounded-2xl border border-zinc-200 bg-zinc-50 px-5 py-4 text-[15px] text-zinc-700">Teste cancelado: você usa até {dia} e nada será cobrado. Mudou de ideia? Assine em Empresa &gt; Assinatura.</div>;
  if (a.origem === "teste_cartao")
    return <div className="mb-6 rounded-2xl border border-amber-200 bg-amber-50 px-5 py-4 text-[15px] text-amber-900">Teste grátis com cartão: {faltam}. A cobrança automática começa no fim do teste; cancele quando quiser em Empresa &gt; Assinatura.</div>;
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
            ? "O instalador abriu. Siga os passos: o Gesthor fecha e volta atualizado, com todos os dados."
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
