/**
 * Filtros escondidos (spec 73 §8): a busca continua simples; o botão "Filtros" abre uma gaveta à direita com os filtros
 * daquela lista. O que estiver ativo vira chip embaixo da busca, com "x" para tirar e "Limpar" para zerar.
 */
import { SlidersHorizontal, X } from "lucide-react";
import { useEffect, useState } from "react";
import { cn } from "./base";

export type CampoFiltro =
  | { chave: string; rotulo: string; tipo: "texto"; dica?: string }
  | { chave: string; rotulo: string; tipo: "opcoes"; opcoes: { valor: string; rotulo: string }[] }
  | { chave: string; rotulo: string; tipo: "sim"; texto: string };

export type ValoresFiltro = Record<string, string>;

export const UFS = ["AC", "AL", "AM", "AP", "BA", "CE", "DF", "ES", "GO", "MA", "MG", "MS", "MT", "PA", "PB", "PE", "PI", "PR", "RJ", "RN", "RO", "RR", "RS", "SC", "SE", "SP", "TO"];

/** Parâmetros de URL dos filtros ativos ("" quando nenhum). */
export const paramsFiltro = (v: ValoresFiltro) =>
  Object.entries(v)
    .filter(([, x]) => x)
    .map(([k, x]) => `${encodeURIComponent(k)}=${encodeURIComponent(x)}`)
    .join("&");

function rotuloValor(c: CampoFiltro, v: string) {
  if (c.tipo === "opcoes") return c.opcoes.find((o) => o.valor === v)?.rotulo ?? v;
  if (c.tipo === "sim") return c.texto;
  return v;
}

/** Botão + gaveta + chips. Controlado: quem usa guarda os valores e manda para a API. */
export function Filtros({ campos, valores, aoMudar }: { campos: CampoFiltro[]; valores: ValoresFiltro; aoMudar: (v: ValoresFiltro) => void }) {
  const [aberto, setAberto] = useState(false);
  const [rasc, setRasc] = useState<ValoresFiltro>(valores);
  useEffect(() => {
    if (aberto) setRasc(valores);
  }, [aberto, valores]);
  useEffect(() => {
    if (!aberto) return;
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setAberto(false);
    };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [aberto]);
  const ativos = campos.filter((c) => valores[c.chave]);
  return (
    <>
      <button
        type="button"
        onClick={() => setAberto(true)}
        className={cn("flex h-12 shrink-0 items-center gap-2 rounded-xl border px-4 text-sm font-medium transition", ativos.length ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300")}
      >
        <SlidersHorizontal className="size-4" aria-hidden /> Filtros{ativos.length ? ` (${ativos.length})` : ""}
      </button>
      {aberto && (
        <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label="Filtros">
          <button type="button" aria-label="Fechar filtros" className="absolute inset-0 bg-zinc-900/30" onClick={() => setAberto(false)} />
          <div className="entrar relative flex h-full w-full max-w-sm flex-col bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-zinc-100 px-6 py-5">
              <span className="text-lg font-semibold">Filtros</span>
              <button type="button" aria-label="Fechar" onClick={() => setAberto(false)} className="grid size-9 place-items-center rounded-xl hover:bg-zinc-100">
                <X className="size-5" aria-hidden />
              </button>
            </div>
            <div className="flex flex-1 flex-col gap-6 overflow-y-auto px-6 py-6">
              {campos.map((c) => (
                <div key={c.chave}>
                  {c.tipo !== "sim" && (
                    <label htmlFor={`f-${c.chave}`} className="mb-2 block text-sm font-medium text-zinc-700">
                      {c.rotulo}
                    </label>
                  )}
                  {c.tipo === "texto" && (
                    <>
                      <input id={`f-${c.chave}`} value={rasc[c.chave] ?? ""} onChange={(e) => setRasc({ ...rasc, [c.chave]: e.target.value })} className="h-12 w-full rounded-xl border border-zinc-200 px-4 text-[15px] outline-none focus:border-zinc-400" />
                      {c.dica && <p className="mt-1.5 text-xs text-zinc-500">{c.dica}</p>}
                    </>
                  )}
                  {c.tipo === "opcoes" && (
                    <div id={`f-${c.chave}`} className="flex flex-wrap gap-2">
                      {[{ valor: "", rotulo: "Todos" }, ...c.opcoes].map((o) => (
                        <button
                          key={o.valor || "todos"}
                          type="button"
                          onClick={() => setRasc({ ...rasc, [c.chave]: o.valor })}
                          className={cn("h-9 rounded-full border px-3.5 text-sm transition", (rasc[c.chave] ?? "") === o.valor ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 text-zinc-700 hover:border-zinc-300")}
                        >
                          {o.rotulo}
                        </button>
                      ))}
                    </div>
                  )}
                  {c.tipo === "sim" && (
                    <label className="flex items-center gap-3 text-[15px]">
                      <input type="checkbox" className="size-5 accent-zinc-900" checked={rasc[c.chave] === "1"} onChange={(e) => setRasc({ ...rasc, [c.chave]: e.target.checked ? "1" : "" })} />
                      {c.texto}
                    </label>
                  )}
                </div>
              ))}
            </div>
            <div className="flex gap-3 border-t border-zinc-100 px-6 py-4">
              <button type="button" onClick={() => setRasc({})} className="h-12 flex-1 rounded-xl border border-zinc-200 text-sm font-medium hover:bg-zinc-50">
                Limpar
              </button>
              <button
                type="button"
                onClick={() => {
                  aoMudar(Object.fromEntries(Object.entries(rasc).filter(([, x]) => x.trim())));
                  setAberto(false);
                }}
                className="h-12 flex-1 rounded-xl bg-zinc-900 text-sm font-semibold text-white hover:bg-zinc-800"
              >
                Aplicar
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/** Chips dos filtros ativos, para mostrar logo abaixo da busca. */
export function ChipsFiltro({ campos, valores, aoMudar }: { campos: CampoFiltro[]; valores: ValoresFiltro; aoMudar: (v: ValoresFiltro) => void }) {
  const ativos = campos.filter((c) => valores[c.chave]);
  if (!ativos.length) return null;
  return (
    <div className="mb-5 flex flex-wrap items-center gap-2">
      {ativos.map((c) => (
        <span key={c.chave} className="flex h-8 items-center gap-1.5 rounded-full bg-zinc-100 pl-3 pr-1.5 text-sm text-zinc-700">
          {c.tipo === "sim" ? "" : `${c.rotulo}: `}
          <strong className="font-semibold">{rotuloValor(c, valores[c.chave]!)}</strong>
          <button
            type="button"
            aria-label={`Tirar filtro ${c.rotulo}`}
            onClick={() => {
              const n = { ...valores };
              delete n[c.chave];
              aoMudar(n);
            }}
            className="grid size-5 place-items-center rounded-full hover:bg-zinc-200"
          >
            <X className="size-3.5" aria-hidden />
          </button>
        </span>
      ))}
      <button type="button" onClick={() => aoMudar({})} className="text-sm font-medium text-zinc-500 underline-offset-2 hover:underline">
        Limpar filtros
      </button>
    </div>
  );
}

/** Texto curto dos filtros ativos (subtítulo do PDF exportado). */
export const resumoFiltros = (campos: CampoFiltro[], v: ValoresFiltro) =>
  campos
    .filter((c) => v[c.chave])
    .map((c) => (c.tipo === "sim" ? c.texto : `${c.rotulo}: ${rotuloValor(c, v[c.chave]!)}`))
    .join(" · ");
