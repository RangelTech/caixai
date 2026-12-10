/**
 * "Montar com o Sócio" (spec 94 §6): o básico do negócio montado junto com o Sócio. Checklist do ramo à esquerda (lido dos
 * dados: o que já está feito aparece feito), o Sócio conversando à direita, e para cada item: o Sócio faz, eu faço, ou ver
 * como faz. Também deixa o dono rearrumar os módulos que usa.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, BookOpen, Check, ChevronDown, Sparkles } from "lucide-react";
import { useState } from "react";
import type { ItemMontagem, Modulo, RamoOnboarding, Tutorial, UsoModulo } from "@caixai/core";
import { api } from "../api";
import { Chat } from "../ia/Chat";
import { cn } from "../ui/base";

export interface DadosMontagem {
  ramo: RamoOnboarding;
  modulos: (Modulo & { uso: UsoModulo })[];
  itens: ItemMontagem[];
  feitos: number;
  tutoriais: Tutorial[];
}
export const useMontagem = () => useQuery({ queryKey: ["montagem"], queryFn: () => api<DadosMontagem>("GET", "/v1/montagem"), refetchInterval: 20_000 });

const USOS: [UsoModulo, string][] = [["dia_a_dia", "No dia a dia"], ["experimentar", "Experimentar"], ["nao", "Agora não"]];

export function Montar() {
  const m = useMontagem();
  const [conversa, setConversa] = useState<string | null>(null);
  const [pedido, setPedido] = useState<{ texto: string; enviar: boolean; n: number } | null>(null);
  const [aberto, setAberto] = useState<string | null>(null);
  const [verModulos, setVerModulos] = useState(false);
  if (!m.data) return <p className="p-6 text-zinc-500">Carregando…</p>;
  const { itens, feitos } = m.data;
  const faltam = itens.length - feitos;
  const tut = (id: string) => m.data!.tutoriais.find((t) => t.id === id);
  return (
    <div className="mx-auto grid max-w-7xl gap-6 lg:grid-cols-[minmax(0,1fr)_420px]" data-montar>
      <section className="min-w-0">
        <div className="rounded-3xl bg-[#111113] p-7 text-white">
          <p className="flex items-center gap-2 text-sm font-semibold text-[#8EEBC4]">
            <Sparkles className="size-4" aria-hidden /> Montar com o Sócio
          </p>
          <h1 className="mt-3 text-[28px] font-bold leading-tight tracking-tight sm:text-[34px]" data-faltam={faltam}>
            {faltam === 0 ? "Tudo pronto. Seu negócio está rodando." : `Faltam ${faltam} ${faltam === 1 ? "coisa" : "coisas"} para o seu negócio ficar pronto.`}
          </h1>
          <p className="mt-2 max-w-xl text-[15px] text-zinc-300">Você decide, o Sócio faz. Escolha um item: peça para ele, faça você mesmo ou veja o passo a passo.</p>
          <div className="mt-5 h-2 overflow-hidden rounded-full bg-white/10">
            <div className="h-full rounded-full bg-[#2ECF94] transition-all duration-500" style={{ width: `${itens.length ? Math.round((feitos / itens.length) * 100) : 0}%` }} />
          </div>
          <p className="mt-2 text-sm tabular-nums text-zinc-400">
            {feitos} de {itens.length}
          </p>
        </div>

        <ol className="mt-5 flex flex-col gap-3">
          {itens.map((i) => {
            const t = tut(i.tutorial);
            return (
              <li key={i.id} data-item={i.id} data-feito={i.feito ? "1" : "0"} className={cn("rounded-2xl border bg-white p-5 transition", i.feito ? "border-zinc-100" : "border-zinc-200 shadow-[0_1px_2px_rgba(0,0,0,0.04)]")}>
                <div className="flex items-start gap-4">
                  <span className={cn("mt-0.5 grid size-8 shrink-0 place-items-center rounded-full border-2", i.feito ? "border-[#2ECF94] bg-[#2ECF94] text-[#0A0A0C]" : "border-zinc-300")}>{i.feito && <Check className="size-4" aria-hidden />}</span>
                  <div className="min-w-0 flex-1">
                    <p className={cn("text-[17px] font-semibold", i.feito && "text-zinc-400 line-through")}>{i.titulo}</p>
                    {!i.feito && <p className="mt-0.5 text-sm text-zinc-500">{i.porque}</p>}
                    {!i.feito && (
                      <div className="mt-4 flex flex-wrap gap-2">
                        <button type="button" data-socio-faz onClick={() => setPedido((p) => ({ texto: i.pedido_socio, enviar: false, n: (p?.n ?? 0) + 1 }))} className="inline-flex h-10 items-center gap-2 rounded-xl bg-[#111113] px-4 text-sm font-semibold text-white transition hover:bg-zinc-800">
                          <Sparkles className="size-4 text-[#2ECF94]" aria-hidden /> O Sócio faz
                        </button>
                        <a href={`#${i.caminho}`} className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-zinc-200 px-4 text-sm font-semibold text-zinc-800 transition hover:bg-zinc-50">
                          Eu faço <ArrowRight className="size-4" aria-hidden />
                        </a>
                        {t && (
                          <button type="button" aria-expanded={aberto === i.id} onClick={() => setAberto(aberto === i.id ? null : i.id)} className="inline-flex h-10 items-center gap-1.5 rounded-xl px-3 text-sm font-medium text-zinc-600 transition hover:bg-zinc-100">
                            <BookOpen className="size-4" aria-hidden /> Ver como faz
                          </button>
                        )}
                      </div>
                    )}
                    {t && aberto === i.id && (
                      <ol className="mt-4 list-decimal space-y-1.5 rounded-xl bg-zinc-50 py-3 pl-9 pr-4 text-[15px] text-zinc-700" data-tutorial={t.id}>
                        {t.passos.map((p) => (
                          <li key={p}>{p}</li>
                        ))}
                      </ol>
                    )}
                    {t && aberto === i.id && t.guia && (
                      <a href={`#/ajuda/${t.guia}`} className="mt-2 inline-flex items-center gap-1 text-sm font-semibold text-[#1F8F66]">
                        Guia completo, com prints <ArrowRight className="size-4" aria-hidden />
                      </a>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>

        <div className="mt-6 rounded-2xl border border-zinc-200 bg-white">
          <button type="button" aria-expanded={verModulos} onClick={() => setVerModulos((v) => !v)} className="flex w-full items-center justify-between gap-4 p-5 text-left">
            <span>
              <span className="block font-semibold">O que você usa</span>
              <span className="block text-sm text-zinc-500">Ligue ou guarde módulos. O menu fica do tamanho do seu negócio.</span>
            </span>
            <ChevronDown className={cn("size-5 text-zinc-400 transition", verModulos && "rotate-180")} aria-hidden />
          </button>
          {verModulos && <Modulos dados={m.data} />}
        </div>

        <a href="#/aprender" className="mt-4 flex items-center justify-between gap-4 rounded-2xl border border-zinc-200 bg-white p-5 transition hover:bg-zinc-50">
          <span>
            <span className="block font-semibold">Aprender</span>
            <span className="block text-sm text-zinc-500">Passo a passo de cada tarefa e casos de negócios como o seu.</span>
          </span>
          <ArrowRight className="size-5 text-zinc-400" aria-hidden />
        </a>
      </section>

      <aside className="flex h-[calc(100dvh-140px)] min-h-[520px] flex-col overflow-hidden rounded-3xl border border-zinc-200 bg-white lg:sticky lg:top-6" aria-label="Conversa com o Sócio">
        <header className="flex items-center gap-3 border-b border-zinc-100 px-5 py-4">
          <img src="./icone.svg" alt="" className="size-8" />
          <div>
            <p className="text-[15px] font-semibold">Sócio</p>
            <p className="text-xs text-zinc-500">Peça, mande foto ou planilha. Ele mostra antes de gravar.</p>
          </div>
        </header>
        <Chat compacto conversaId={conversa} aoMudarConversa={setConversa} contexto={{ tela: "montar", titulo: "Montar com o Sócio", sugestoes: ["Cadastre meus produtos pela planilha", "Deixe minha loja online no ar", "Como recebo Pix?"] }} perguntaInicial={pedido} />
      </aside>
    </div>
  );
}

function Modulos({ dados }: { dados: DadosMontagem }) {
  const qc = useQueryClient();
  const [usos, setUsos] = useState<Record<string, UsoModulo>>(Object.fromEntries(dados.modulos.map((m) => [m.id, m.uso])));
  const salvar = useMutation({
    mutationFn: async () => {
      const o = await api<{ ramo: RamoOnboarding; perfil: "pessoa" | "empresa" | null; respostas: Record<string, boolean> }>("GET", "/v1/onboarding");
      await api("PUT", "/v1/onboarding", { ramo: o.ramo ?? dados.ramo, perfil: o.perfil ?? "empresa", respostas: o.respostas ?? {}, modulos: usos, concluir: false });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["montagem"] });
      void qc.invalidateQueries({ queryKey: ["eu"] });
    },
  });
  return (
    <div className="border-t border-zinc-100 p-5" data-editar-modulos>
      <div className="grid gap-3 sm:grid-cols-2">
        {dados.modulos.map((m) => {
          const uso = m.essencial ? "dia_a_dia" : usos[m.id] ?? "experimentar";
          return (
            <div key={m.id} data-modulo={m.id} className="rounded-xl border border-zinc-200 p-4">
              <p className="font-semibold">{m.nome}</p>
              <p className="mt-0.5 text-sm text-zinc-500">{m.resolve}</p>
              {m.essencial ? (
                <p className="mt-3 text-xs font-semibold text-zinc-500">Essencial para o seu ramo</p>
              ) : (
                <div className="mt-3 grid grid-cols-3 gap-1 rounded-lg bg-zinc-100 p-1">
                  {USOS.map(([v, rot]) => (
                    <button key={v} type="button" aria-pressed={uso === v} onClick={() => setUsos((x) => ({ ...x, [m.id]: v }))} className={cn("h-9 rounded-md text-[12px] font-medium transition", uso === v ? "bg-white text-zinc-900 shadow-sm" : "text-zinc-500")}>
                      {rot}
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
      <button type="button" disabled={salvar.isPending} onClick={() => salvar.mutate()} className="mt-4 h-11 rounded-xl bg-[#111113] px-5 text-sm font-semibold text-white disabled:opacity-50">
        {salvar.isPending ? "Salvando…" : salvar.isSuccess ? "Salvo" : "Salvar"}
      </button>
    </div>
  );
}

/** Cartão do Início enquanto falta algo (spec 94 §6.3 item 4). */
export function CartaoMontar() {
  const m = useMontagem();
  if (!m.data || m.data.feitos >= m.data.itens.length) return null;
  const faltam = m.data.itens.length - m.data.feitos;
  return (
    <a href="#/montar" data-cartao-montar className="mb-8 flex items-center gap-5 rounded-3xl bg-[#111113] p-6 text-white transition hover:bg-zinc-900">
      <img src="./icone.svg" alt="" className="size-12 shrink-0" />
      <span className="min-w-0 flex-1">
        <span className="block text-lg font-semibold">
          Faltam {faltam} {faltam === 1 ? "coisa" : "coisas"} para o seu negócio ficar pronto
        </span>
        <span className="block text-sm text-zinc-400">O Sócio monta com você: produtos, Pix, loja online e WhatsApp.</span>
      </span>
      <span className="hidden h-11 items-center gap-2 rounded-xl bg-[#2ECF94] px-5 text-sm font-bold text-[#0A0A0C] sm:inline-flex">
        Montar agora <ArrowRight className="size-4" aria-hidden />
      </span>
    </a>
  );
}
