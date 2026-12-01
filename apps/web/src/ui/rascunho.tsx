/**
 * Rascunho que não se perde (spec 73 §9.4): o cadastro aberto é guardado no navegador a cada alteração (por empresa,
 * usuário e tipo). Se o navegador fechar, travar ou reiniciar, a lista oferece continuar de onde parou. Salvou ou fechou
 * de propósito, o rascunho some.
 */
import { History, X } from "lucide-react";
import { useEffect, useState } from "react";

export interface Guardado<T> {
  dados: T;
  titulo: string;
  em: number;
}

const chave = (escopo: string, tipo: string) => `caixai.rascunho.${escopo}.${tipo}`;
/** Rascunho mais velho que isso não é oferecido (provavelmente foi abandonado). */
const VALIDADE = 7 * 24 * 3_600_000;

export function guardarRascunho<T>(escopo: string, tipo: string, dados: T, titulo: string) {
  try {
    localStorage.setItem(chave(escopo, tipo), JSON.stringify({ dados, titulo, em: Date.now() } satisfies Guardado<T>));
  } catch {
    /* navegador sem espaço ou privado: segue sem rascunho */
  }
}

export function lerRascunho<T>(escopo: string, tipo: string, agora = Date.now()): Guardado<T> | null {
  try {
    const g = JSON.parse(localStorage.getItem(chave(escopo, tipo)) ?? "null") as Guardado<T> | null;
    if (!g || typeof g.em !== "number" || agora - g.em > VALIDADE) return null;
    return g;
  } catch {
    return null;
  }
}

export function apagarRascunho(escopo: string, tipo: string) {
  try {
    localStorage.removeItem(chave(escopo, tipo));
  } catch {
    /* nada a fazer */
  }
}

/** Guarda `dados` enquanto `ativo` (o formulário mudou em relação ao que veio do servidor). */
export function useGuardarRascunho<T>(escopo: string, tipo: string, dados: T, titulo: string, ativo: boolean) {
  useEffect(() => {
    if (!ativo) return;
    const t = setTimeout(() => guardarRascunho(escopo, tipo, dados, titulo), 400);
    return () => clearTimeout(t);
  }, [escopo, tipo, dados, titulo, ativo]);
}

/** Faixa "Você estava cadastrando X. Continuar?" no topo da lista. */
export function OfertaRascunho<T>({ escopo, tipo, rotulo, aoContinuar }: { escopo: string; tipo: string; rotulo: string; aoContinuar: (dados: T) => void }) {
  const [g, setG] = useState(() => lerRascunho<T>(escopo, tipo));
  if (!g) return null;
  const quando = new Date(g.em).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  return (
    <div className="mb-5 flex flex-wrap items-center gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-[15px] text-amber-900">
      <History className="size-5 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1">
        Você estava {rotulo} <strong>{g.titulo || "sem nome"}</strong> ({quando}) e não salvou.
      </span>
      <button
        type="button"
        onClick={() => {
          aoContinuar(g.dados);
          setG(null);
        }}
        className="h-10 rounded-xl bg-amber-900 px-4 text-sm font-semibold text-white hover:bg-amber-800"
      >
        Continuar
      </button>
      <button
        type="button"
        aria-label="Descartar rascunho"
        onClick={() => {
          apagarRascunho(escopo, tipo);
          setG(null);
        }}
        className="grid size-10 place-items-center rounded-xl hover:bg-amber-100"
      >
        <X className="size-4" aria-hidden />
      </button>
    </div>
  );
}
