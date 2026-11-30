import { useQuery } from "@tanstack/react-query";
import { ConciliacaoBancaria } from "./Conciliacao";
import { useState } from "react";
import { api } from "../api";
import { Cartao, Titulo, cn } from "../ui/base";
import { Vazio } from "../ui/busca";
import { reais } from "../ui/numeros";
import { dataBr } from "./Receber";
import { useContextoIa } from "../ia/contexto";

interface Dia {
  dia: string;
  entrou: number;
  saiu: number;
  a_receber: number;
  a_pagar: number;
  atrasado_receber: number;
  atrasado_pagar: number;
  saldo_acumulado: number;
}

/** Períodos em AAAA-MM-DD no horário do computador. */
export function periodoFluxo(p: "30" | "mes" | "proximo", hoje = new Date()): { de: string; ate: string } {
  const iso = (d: Date) => d.toLocaleDateString("en-CA");
  if (p === "30") return { de: iso(hoje), ate: iso(new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() + 29)) };
  const base = p === "mes" ? 0 : 1;
  return { de: iso(new Date(hoje.getFullYear(), hoje.getMonth() + base, 1)), ate: iso(new Date(hoje.getFullYear(), hoje.getMonth() + base + 1, 0)) };
}

export function Fluxo() {
  const [p, setP] = useState<"30" | "mes" | "proximo">("30");
  const { de, ate } = periodoFluxo(p);
  const r = useQuery({ queryKey: ["fluxo", de, ate], queryFn: () => api<{ dias: Dia[]; totais: { entrou: number; saiu: number; a_receber: number; a_pagar: number; resultado: number } }>("GET", `/v1/financeiro/fluxo?de=${de}&ate=${ate}`) });
  const t = r.data?.totais;
  useContextoIa({
    tela: "fluxo_caixa",
    titulo: "Fluxo de caixa",
    dados: { periodo: { de, ate }, totais: t ?? null, dias_negativos: (r.data?.dias ?? []).filter((d) => d.saldo_acumulado < 0).map((d) => d.dia).slice(0, 10) },
    sugestoes: ["Vou ficar no vermelho este mês?", "Quais contas pesam mais?", "O que faço para melhorar o caixa?"],
  });
  const cards = [
    ["Entrou", t?.entrou, "text-emerald-700"],
    ["Saiu", t?.saiu, "text-red-700"],
    ["A receber", t?.a_receber, "text-zinc-900"],
    ["A pagar", t?.a_pagar, "text-zinc-900"],
  ] as const;
  return (
    <>
      <Titulo titulo="Fluxo de caixa" descricao="O que entrou, o que saiu e o que está para vencer." />
      <div className="mb-6">
        <ConciliacaoBancaria />
      </div>
      <div className="mb-6 flex gap-1 rounded-xl bg-zinc-100 p-1 sm:w-fit">
        {(
          [
            ["30", "Próximos 30 dias"],
            ["mes", "Este mês"],
            ["proximo", "Mês que vem"],
          ] as const
        ).map(([v, n]) => (
          <button key={v} onClick={() => setP(v)} className={cn("rounded-lg px-4 py-2 text-sm font-medium transition-all", p === v ? "bg-white shadow-sm" : "text-zinc-600")}>
            {n}
          </button>
        ))}
      </div>
      <div className="mb-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map(([n, v, cor]) => (
          <Cartao key={n}>
            <div className="text-sm text-zinc-500">{n}</div>
            <div className={cn("mt-1 text-2xl font-bold tabular-nums", cor)}>{reais(v ?? 0)}</div>
          </Cartao>
        ))}
      </div>
      <Cartao className={cn("mb-8", (t?.resultado ?? 0) < 0 ? "border-red-200 bg-red-50" : "border-emerald-200 bg-emerald-50")}>
        <div className="text-sm text-zinc-600">Resultado do período (realizado + previsto)</div>
        <div className={cn("mt-1 text-[28px] font-bold tabular-nums", (t?.resultado ?? 0) < 0 ? "text-red-700" : "text-emerald-800")}>{reais(t?.resultado ?? 0)}</div>
      </Cartao>
      <div className="flex flex-col gap-2">
        {(r.data?.dias ?? []).map((d) => (
          <div key={d.dia} className="grid grid-cols-[96px_1fr_auto] items-center gap-4 rounded-2xl border border-zinc-200/80 bg-white px-5 py-3 text-sm">
            <span className="font-medium">{dataBr(d.dia).slice(0, 5)}</span>
            <span className="flex flex-wrap gap-x-4 gap-y-1 text-zinc-600">
              {d.entrou > 0 && <span className="text-emerald-700">+{reais(d.entrou)}</span>}
              {d.saiu > 0 && <span className="text-red-700">−{reais(d.saiu)}</span>}
              {d.a_receber > 0 && <span>a receber {reais(d.a_receber)}</span>}
              {d.a_pagar > 0 && <span>a pagar {reais(d.a_pagar)}</span>}
              {d.atrasado_pagar > 0 && <span className="font-medium text-red-700">{reais(d.atrasado_pagar)} atrasado para pagar</span>}
              {d.atrasado_receber > 0 && <span className="font-medium text-amber-700">{reais(d.atrasado_receber)} atrasado para receber</span>}
            </span>
            <span className={cn("font-semibold tabular-nums", d.saldo_acumulado < 0 && "text-red-700")}>{reais(d.saldo_acumulado)}</span>
          </div>
        ))}
        {r.isSuccess && r.data.dias.length === 0 && <Vazio>Nada no período.</Vazio>}
      </div>
    </>
  );
}
