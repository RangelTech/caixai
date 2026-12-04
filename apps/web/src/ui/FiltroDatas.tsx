/**
 * Filtro por data das listagens de títulos (spec 81 item 34): atalhos (hoje, amanhã, semana, mês, próximo mês, vencidos),
 * período livre de/até e qual data conta (vencimento, pagamento/recebimento ou emissão). Vira a query da API.
 */
import type { AtalhoPeriodo, CampoData } from "@caixai/core";
import { CalendarDays, X } from "lucide-react";
import { cn } from "./base";

export interface ValorFiltroDatas {
  atalho: AtalhoPeriodo | null;
  de: string;
  ate: string;
  campo: CampoData;
}

export const FILTRO_DATAS_VAZIO: ValorFiltroDatas = { atalho: null, de: "", ate: "", campo: "vencimento" };

const ATALHOS: readonly [AtalhoPeriodo, string][] = [
  ["hoje", "Hoje"],
  ["amanha", "Amanhã"],
  ["semana", "Esta semana"],
  ["mes", "Este mês"],
  ["proximo_mes", "Próximo mês"],
  ["vencidos", "Vencidos"],
];

/** Parâmetros da API (sem "?"); vazio quando não há filtro de data. */
export function queryFiltroDatas(f: ValorFiltroDatas): string {
  const p = new URLSearchParams();
  if (f.atalho) p.set("atalho", f.atalho);
  else {
    if (f.de) p.set("de", f.de);
    if (f.ate) p.set("ate", f.ate);
  }
  if ((f.atalho || f.de || f.ate) && f.campo !== "vencimento") p.set("campo", f.campo);
  return p.toString();
}

/** Texto curto do filtro, para o subtítulo do Exportar. */
export function descreverFiltroDatas(f: ValorFiltroDatas, nomePagamento = "pagamento"): string {
  const campo = f.campo === "pagamento" ? nomePagamento : f.campo === "emissao" ? "emissão" : "vencimento";
  if (f.atalho) return ATALHOS.find(([v]) => v === f.atalho)![1];
  const br = (x: string) => x.split("-").reverse().join("/");
  if (f.de && f.ate) return `${campo} de ${br(f.de)} a ${br(f.ate)}`;
  if (f.de) return `${campo} a partir de ${br(f.de)}`;
  if (f.ate) return `${campo} até ${br(f.ate)}`;
  return "";
}

export function FiltroDatas({ valor, aoMudar, nomePagamento = "Pagamento", semCampo = false, semVencidos = false }: { valor: ValorFiltroDatas; aoMudar: (v: ValorFiltroDatas) => void; nomePagamento?: string; semCampo?: boolean; semVencidos?: boolean }) {
  const ativo = !!(valor.atalho || valor.de || valor.ate);
  const campo = "h-9 rounded-xl border border-zinc-200 bg-white px-3 text-sm";
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Período">
        <CalendarDays className="mr-1 size-4 text-zinc-400" aria-hidden />
        {ATALHOS.filter(([v]) => !(semVencidos && v === "vencidos")).map(([v, n]) => (
          <button
            key={v}
            type="button"
            aria-pressed={valor.atalho === v}
            onClick={() => aoMudar({ ...valor, atalho: valor.atalho === v ? null : v, de: "", ate: "" })}
            className={cn("rounded-full border px-3 py-1.5 text-sm transition-colors", valor.atalho === v ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50")}
          >
            {n}
          </button>
        ))}
        {ativo && (
          <button type="button" onClick={() => aoMudar(FILTRO_DATAS_VAZIO)} className="flex items-center gap-1 rounded-full px-2 py-1.5 text-sm text-zinc-500 hover:text-zinc-900">
            <X className="size-3.5" aria-hidden /> Limpar datas
          </button>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm text-zinc-600">
        {!semCampo && (
        <label className="flex items-center gap-2">
          Data de
          <select className={campo} value={valor.campo} disabled={valor.atalho === "vencidos"} onChange={(e) => aoMudar({ ...valor, campo: e.target.value as CampoData })}>
            <option value="vencimento">Vencimento</option>
            <option value="pagamento">{nomePagamento}</option>
            <option value="emissao">Emissão</option>
          </select>
        </label>
        )}
        <label className="flex items-center gap-2">
          {semCampo ? "De" : "de"}
          <input type="date" className={campo} value={valor.de} onChange={(e) => aoMudar({ ...valor, atalho: null, de: e.target.value })} />
        </label>
        <label className="flex items-center gap-2">
          até
          <input type="date" className={campo} value={valor.ate} onChange={(e) => aoMudar({ ...valor, atalho: null, ate: e.target.value })} />
        </label>
      </div>
    </div>
  );
}
