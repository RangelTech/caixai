import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSessao } from "../app";
import { ChefHat } from "lucide-react";
import { useState } from "react";
import { api } from "../api";
import { cn } from "../ui/base";
import { haQuanto, qtdTela } from "./sacola";

export interface ItemProducao {
  id: string;
  descricao: string;
  quantidade: number;
  obs: string | null;
  setor: string;
  status: "pendente" | "preparo" | "pronto";
  canal: string;
  momento: number;
  comanda_numero: number;
  mesa: number | null;
  cliente_nome: string | null;
}

/** Setores que aparecem nos itens (cozinha, bar...), em ordem alfabética. */
export function setoresDe(itens: ItemProducao[]): string[] {
  return [...new Set(itens.map((i) => i.setor))].sort();
}

/** Próximo passo ao tocar no cartão: na fila → preparando → pronto. */
export function proximoStatus(s: ItemProducao["status"]): "preparo" | "pronto" | null {
  return s === "pendente" ? "preparo" : s === "preparo" ? "pronto" : null;
}

const COLUNAS = [
  ["pendente", "Na fila", "border-zinc-200 bg-white"],
  ["preparo", "Preparando", "border-sky-300 bg-sky-50"],
  ["pronto", "Pronto", "border-emerald-300 bg-emerald-50"],
] as const;

/** Tela da produção (KDS): toque no pedido para avançar; atraso acima de 15 min fica em destaque. */
export function Cozinha() {
  const qc = useQueryClient();
  const itens = useQuery({ queryKey: ["producao"], queryFn: () => api<ItemProducao[]>("GET", "/v1/producao"), refetchInterval: 4000 });
  // no Caixaí instalado, os pedidos novos saem sozinhos na impressora de cada setor
  const { instalado } = useSessao();
  useQuery({ queryKey: ["producao-imprimir"], queryFn: () => api<{ impressos: number; falhas: string[] }>("POST", "/v1/producao/imprimir", {}), enabled: instalado, refetchInterval: 4000, retry: false });
  const [setor, setSetor] = useState<string | null>(null);
  const avancar = useMutation({
    mutationFn: (v: { id: string; status: string }) => api("POST", `/v1/producao/${v.id}/status`, { status: v.status }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["producao"] }),
  });
  const todos = itens.data ?? [];
  const setores = setoresDe(todos);
  const vis = setor ? todos.filter((i) => i.setor === setor) : todos;
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[28px] font-bold tracking-tight">Produção</h1>
          <p className="text-[15px] text-zinc-500">Toque no pedido para avançar. Pronto avisa o garçom na hora.</p>
        </div>
        <div className="flex gap-1 rounded-2xl bg-zinc-100 p-1">
          {[null, ...setores].map((s) => (
            <button key={s ?? "todos"} type="button" onClick={() => setSetor(s)} className={cn("h-11 rounded-xl px-5 text-sm font-medium capitalize", setor === s ? "bg-white shadow-sm" : "text-zinc-600")}>
              {s ?? "Todos"}
            </button>
          ))}
        </div>
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        {COLUNAS.map(([st, nome, cor]) => {
          const col = vis.filter((i) => i.status === st);
          return (
            <section key={st} className="flex flex-col gap-3">
              <h2 className="flex items-center justify-between px-1 text-lg font-semibold">
                {nome} <span className="rounded-full bg-zinc-100 px-3 text-sm tabular-nums">{col.length}</span>
              </h2>
              {col.map((i) => {
                const atrasado = st !== "pronto" && Date.now() - i.momento > 15 * 60_000;
                const prox = proximoStatus(i.status);
                return (
                  <button
                    key={i.id}
                    type="button"
                    disabled={!prox || avancar.isPending}
                    onClick={() => prox && avancar.mutate({ id: i.id, status: prox })}
                    className={cn("flex flex-col gap-1 rounded-2xl border-2 p-4 text-left shadow-xs transition-transform active:scale-[.98] disabled:active:scale-100", cor, atrasado && "border-red-400 bg-red-50")}
                  >
                    <div className="flex items-center justify-between gap-2 text-sm text-zinc-600">
                      <span className="font-semibold text-zinc-900">{i.mesa ? `Mesa ${i.mesa}` : `Comanda ${i.comanda_numero}`}</span>
                      <span className={cn(atrasado && "font-semibold text-red-700")}>{haQuanto(i.momento)}</span>
                    </div>
                    <div className="text-xl font-bold leading-snug">
                      {qtdTela(i.quantidade)}× {i.descricao}
                    </div>
                    {i.obs && <div className="rounded-lg bg-amber-100 px-2 py-1 text-[15px] font-semibold text-amber-950">{i.obs}</div>}
                    <div className="text-xs text-zinc-500">
                      {i.setor}
                      {i.canal === "qr" ? " · pedido pelo QR" : ""}
                      {i.cliente_nome ? ` · ${i.cliente_nome}` : ""}
                      {prox ? ` · toque: ${prox === "preparo" ? "começar" : "pronto"}` : " · aguardando o garçom"}
                    </div>
                  </button>
                );
              })}
              {col.length === 0 && <div className="rounded-2xl border border-dashed border-zinc-200 p-6 text-center text-sm text-zinc-400">Nada aqui</div>}
            </section>
          );
        })}
      </div>
      {itens.isSuccess && todos.length === 0 && (
        <div className="flex flex-col items-center gap-2 py-10 text-zinc-400">
          <ChefHat className="size-10" aria-hidden /> Sem pedidos na produção.
        </div>
      )}
    </div>
  );
}
