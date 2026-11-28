import { BarChart3, Boxes, Building2, ChefHat, Download, Wrench, LayoutGrid, ClipboardList, FileCheck2, Sparkles, Menu, TrendingUp, Wallet, Cloud, HandCoins, Printer, Receipt, ScanBarcode, CloudOff, Home, LogOut, Monitor, Package, RefreshCw, Truck, UserRound, Users, Bike, MessageCircle, CreditCard, Briefcase } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import type { StatusLocal } from "../api";
import { useCaminho, useSessao } from "../app";
import { montarMenu } from "../menu";
import { cn } from "../ui/base";
import { MeuPin } from "./MeuPin";
import { PLANOS } from "./Landing";

const ICONES: Record<string, typeof Home> = { relatorios: BarChart3, ordens_servico: Wrench, mesas_comandas: LayoutGrid, cozinha: ChefHat, notas: FileCheck2, contas_pagar: Wallet, fluxo_caixa: TrendingUp, pedidos: ClipboardList, vendas: Receipt, contas_receber: HandCoins, empresa_lojas: Building2, perifericos: Printer, pdv: ScanBarcode, usuarios_perfis: Users, terminais: Monitor, produtos: Package, estoque: Boxes, clientes: UserRound, fornecedores: Truck, delivery: Bike, forca_vendas: Briefcase, canais: MessageCircle, config_pagamentos: CreditCard };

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
  const grupos = montarMenu(eu.telas);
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
          <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-zinc-900 text-sm font-bold text-white">C</div>
          <span className="truncate text-sm font-semibold">{eu.empresa.nome || "Caixaí"}</span>
        </div>
        <button aria-label="Abrir menu" onClick={() => setMenuAberto(true)} className="rounded-lg p-2 text-zinc-700 hover:bg-zinc-100">
          <Menu className="size-5" />
        </button>
      </header>
      {menuAberto && <div className="fixed inset-0 z-40 bg-zinc-900/30 md:hidden" onClick={() => setMenuAberto(false)} aria-hidden />}
      <aside className={cn("fixed inset-y-0 left-0 z-50 flex h-screen w-[264px] shrink-0 flex-col border-r border-zinc-200 bg-white px-4 py-5 transition-transform duration-200 md:sticky md:top-0 md:z-auto md:w-[248px] md:translate-x-0", menuAberto ? "translate-x-0" : "-translate-x-full")}>
        <div className="mb-8 flex items-center gap-3 px-2">
          <div className="flex size-8 items-center justify-center rounded-lg bg-zinc-900 text-sm font-bold text-white">C</div>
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
            <Sparkles className="size-4 text-violet-600" aria-hidden /> IA <kbd className="ml-auto rounded border border-zinc-200 px-1.5 text-[10px] text-zinc-400">F1</kbd>
          </a>
          <a href="#/aparelhos" className={cn("-mt-3 flex items-center gap-3 rounded-lg px-2 py-2 text-sm font-medium transition-colors", ativo("/aparelhos") ? "bg-zinc-100 text-zinc-900" : "text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900")}>
            <Download className="size-4" aria-hidden /> Aparelhos e downloads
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
          <button onClick={() => void sair()} className="flex items-center gap-3 rounded-lg px-2 py-2 text-sm font-medium text-zinc-600 transition-colors hover:bg-zinc-50 hover:text-zinc-900">
            <LogOut className="size-4" aria-hidden /> Sair
          </button>
        </div>
      </aside>
      <main className="min-w-0 flex-1 px-4 py-6 md:px-12 md:py-10">
        <div className="entrar mx-auto max-w-[1040px]">
          <AvisoAssinatura />
          {children}
        </div>
      </main>
    </div>
  );
}

/** Teste grátis acabando ou plano vencido: IA e nota fiscal param; o resto segue. O dono vê onde assinar. */
function AvisoAssinatura() {
  const { eu } = useSessao();
  const a = eu.assinatura;
  if (!a || a.situacao === "ativa") return null;
  const vencida = a.situacao === "vencida";
  return (
    <div className={cn("mb-6 flex flex-col gap-3 rounded-2xl border px-5 py-4 sm:flex-row sm:items-center sm:justify-between", vencida ? "border-red-200 bg-red-50 text-red-900" : "border-amber-200 bg-amber-50 text-amber-900")}>
      <div className="text-[15px]">
        {vencida
          ? a.plano === "teste"
            ? "Seu teste grátis acabou. A inteligência artificial e a emissão de nota estão pausadas; o resto do sistema continua funcionando."
            : "Seu plano venceu. A inteligência artificial e a emissão de nota estão pausadas até a renovação."
          : `Teste grátis: ${a.dias_restantes === 1 ? "falta 1 dia" : `faltam ${a.dias_restantes} dias`}. Tudo liberado, inclusive nota fiscal e IA.`}
      </div>
      {eu.usuario.dono && (
        <div className="flex flex-wrap gap-2">
          {PLANOS.map((p) => (
            <a key={p.id} href={p.checkout.mensal} target="_blank" rel="noreferrer" className={cn("inline-flex h-11 items-center rounded-xl px-4 text-sm font-semibold", vencida ? "bg-red-600 text-white" : "bg-zinc-900 text-white")}>
              Assinar {p.nome}
            </a>
          ))}
        </div>
      )}
    </div>
  );
}
