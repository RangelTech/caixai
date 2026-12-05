import { Bot, Check, ChevronDown, Clock, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { cn } from "../ui/base";
import type { EstadoAgente } from "./fluxo";

/** Cartão do agente no chat: por que ele assumiu, fila, as etapas ao vivo e o tempo. A resposta rápida descartada fica recolhida. */
export function PainelAgente({ agente, rascunho }: { agente?: EstadoAgente | undefined; rascunho?: string | undefined }) {
  const [agora, setAgora] = useState(Date.now());
  const [abrirRascunho, setAbrirRascunho] = useState(false);
  const trabalhando = agente?.estado === "trabalhando";
  useEffect(() => {
    if (!trabalhando) return;
    const t = setInterval(() => setAgora(Date.now()), 1000);
    return () => clearInterval(t);
  }, [trabalhando]);
  if (!agente) return null;
  const seg = agente.segundos ?? Math.max(0, Math.round((agora - agente.inicio) / 1000));
  const tempo = seg >= 60 ? `${Math.floor(seg / 60)} min ${String(seg % 60).padStart(2, "0")} s` : `${seg} s`;
  const passos = agente.passos.slice(-6);
  const escondidos = agente.passos.length - passos.length;

  return (
    <div className="mb-3 overflow-hidden rounded-2xl border border-zinc-200 bg-gradient-to-b from-zinc-50 to-white">
      <div className="flex items-center gap-3 px-4 py-3">
        <div className={cn("flex size-8 shrink-0 items-center justify-center rounded-xl", trabalhando ? "bg-zinc-900 text-white" : "bg-emerald-600 text-white")}>
          {trabalhando ? <Bot className="size-4" aria-hidden /> : <Check className="size-4" aria-hidden />}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-sm font-semibold text-zinc-900">
            {trabalhando ? (agente.fila ? "Agente na fila" : "Agente trabalhando") : "Agente concluiu"}
            {trabalhando && <span className="relative flex size-2"><span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400 opacity-60" /><span className="relative inline-flex size-2 rounded-full bg-emerald-500" /></span>}
          </div>
          <div className="truncate text-xs text-zinc-500">{agente.fila ? `Posição ${agente.fila} na fila. Já já começa.` : (agente.motivo ?? "Continuando a tarefa desta conversa.")}</div>
        </div>
        <div className="flex shrink-0 items-center gap-1 rounded-full bg-white px-2.5 py-1 text-xs tabular-nums text-zinc-500 ring-1 ring-zinc-200">
          <Clock className="size-3" aria-hidden /> {tempo}
        </div>
      </div>
      {(passos.length > 0 || trabalhando) && (
        <ol className="border-t border-zinc-100 px-4 py-2.5">
          {escondidos > 0 && <li className="pb-1 text-xs text-zinc-400">+ {escondidos} etapa{escondidos > 1 ? "s" : ""} antes</li>}
          {passos.map((p, i) => {
            const ultimo = i === passos.length - 1;
            const ativo = trabalhando && ultimo;
            return (
              <li key={`${i}-${p}`} className="flex items-center gap-2.5 py-1 text-[13px]" style={{ animation: "agente-entra 250ms ease-out" }}>
                {ativo ? <Loader2 className="size-3.5 shrink-0 animate-spin text-zinc-500" aria-hidden /> : <Check className="size-3.5 shrink-0 text-emerald-600" aria-hidden />}
                <span className={ativo ? "text-zinc-800" : "text-zinc-500"}>{p}</span>
              </li>
            );
          })}
          {trabalhando && passos.length === 0 && (
            <li className="flex items-center gap-2.5 py-1 text-[13px] text-zinc-500">
              <Loader2 className="size-3.5 animate-spin" aria-hidden /> {agente.fila ? "Aguardando a vez" : "Entendendo o pedido"}
            </li>
          )}
        </ol>
      )}
      {rascunho && (
        <div className="border-t border-zinc-100">
          <button type="button" onClick={() => setAbrirRascunho((v) => !v)} className="flex w-full items-center gap-1.5 px-4 py-2 text-left text-xs text-zinc-400 hover:text-zinc-600">
            <ChevronDown className={cn("size-3.5 transition-transform", abrirRascunho && "rotate-180")} aria-hidden /> Resposta rápida (descartada)
          </button>
          {abrirRascunho && <div className="whitespace-pre-wrap px-4 pb-3 text-xs text-zinc-400 line-through decoration-zinc-300">{rascunho}</div>}
        </div>
      )}
      <style>{"@keyframes agente-entra{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}"}</style>
    </div>
  );
}
