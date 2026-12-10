import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSessao } from "../app";
import { ArrowDown, ArrowUp, ChefHat, Plus, Settings2, Trash2 } from "lucide-react";
import { useState } from "react";
import { api, ErroApi } from "../api";
import { Aviso, Botao, cn } from "../ui/base";
import { PainelLateral } from "../ui/painel";
import { nomeArea, useAreas, type AreaProducao } from "./areas";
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
  // no Gesthor instalado, os pedidos novos saem sozinhos na impressora de cada setor
  const { instalado } = useSessao();
  useQuery({ queryKey: ["producao-imprimir"], queryFn: () => api<{ impressos: number; falhas: string[] }>("POST", "/v1/producao/imprimir", {}), enabled: instalado, refetchInterval: 4000, retry: false });
  // cada tela (tablet da cozinha, TV do bar) lembra a área que mostra
  const [setor, setSetorBruto] = useState<string | null>(() => {
    try {
      return localStorage.getItem("caixai:area-producao") || null;
    } catch {
      return null;
    }
  });
  const setSetor = (v: string | null) => {
    setSetorBruto(v);
    try {
      if (v) localStorage.setItem("caixai:area-producao", v);
      else localStorage.removeItem("caixai:area-producao");
    } catch {
      /* sem armazenamento: só nesta visita */
    }
  };
  const areas = useAreas();
  const [gerir, setGerir] = useState(false);
  const avancar = useMutation({
    mutationFn: (v: { id: string; status: string }) => api("POST", `/v1/producao/${v.id}/status`, { status: v.status }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["producao"] }),
  });
  const todos = itens.data ?? [];
  const setores = [...new Set([...(areas.data ?? []).map((a) => a.chave), ...setoresDe(todos)])];
  const vis = setor ? todos.filter((i) => i.setor === setor) : todos;
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[28px] font-bold tracking-tight">Produção</h1>
          <p className="text-[15px] text-zinc-500">Toque no pedido para avançar. Pronto avisa o garçom na hora.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap gap-1 rounded-2xl bg-zinc-100 p-1" role="tablist" aria-label="Área">
            {[null, ...setores].map((s) => {
              const n = s ? todos.filter((i) => i.setor === s && i.status !== "pronto").length : todos.filter((i) => i.status !== "pronto").length;
              return (
                <button key={s ?? "todos"} type="button" role="tab" aria-selected={setor === s} onClick={() => setSetor(s)} className={cn("h-11 rounded-xl px-5 text-sm font-medium", setor === s ? "bg-white shadow-sm" : "text-zinc-600")}>
                  {s ? nomeArea(areas.data, s) : "Todas"}
                  {n > 0 && <span className="ml-1.5 rounded-full bg-zinc-900 px-1.5 text-xs text-white tabular-nums">{n}</span>}
                </button>
              );
            })}
          </div>
          <Botao variante="secundario" onClick={() => setGerir(true)} aria-label="Áreas de produção">
            <Settings2 className="size-4" aria-hidden /> Áreas
          </Botao>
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
                      <span className="font-semibold text-zinc-900">{i.mesa ? `Mesa ${i.mesa}` : i.canal === "delivery" ? `Delivery nº ${i.comanda_numero}` : `Comanda ${i.comanda_numero}`}</span>
                      <span className={cn(atrasado && "font-semibold text-red-700")}>{haQuanto(i.momento)}</span>
                    </div>
                    <div className="text-xl font-bold leading-snug">
                      {qtdTela(i.quantidade)}× {i.descricao}
                    </div>
                    {i.obs && <div className="rounded-lg bg-amber-100 px-2 py-1 text-[15px] font-semibold text-amber-950">{i.obs}</div>}
                    <div className="text-xs text-zinc-500">
                      {nomeArea(areas.data, i.setor)}
                      {i.canal === "qr" ? " · pedido pelo QR" : ""}
                      {i.cliente_nome ? ` · ${i.cliente_nome}` : ""}
                      {prox ? ` · toque: ${prox === "preparo" ? "começar" : "pronto"}` : i.canal === "delivery" ? " · aguardando o entregador" : " · aguardando o garçom"}
                    </div>
                  </button>
                );
              })}
              {col.length === 0 && <div className="rounded-2xl border border-dashed border-zinc-200 p-6 text-center text-sm text-zinc-400">Nada aqui</div>}
            </section>
          );
        })}
      </div>
      {gerir && <GerirAreas aoFechar={() => setGerir(false)} />}
      {itens.isSuccess && todos.length === 0 && (
        <div className="flex flex-col items-center gap-2 py-10 text-zinc-400">
          <ChefHat className="size-10" aria-hidden /> Sem pedidos na produção.
        </div>
      )}
    </div>
  );
}

/** Cadastro das áreas de produção: criar, renomear (leva junto produtos e impressoras), ordenar e apagar. */
function GerirAreas({ aoFechar }: { aoFechar: () => void }) {
  const qc = useQueryClient();
  const areas = useAreas();
  const [nova, setNova] = useState("");
  const [nomes, setNomes] = useState<Record<string, string>>({});
  const [erro, setErro] = useState<string | null>(null);
  const atualizar = () => void qc.invalidateQueries({ queryKey: ["areas-producao"] });
  const falhou = (e: unknown) => setErro(e instanceof ErroApi ? e.message : "Não deu certo.");
  const criar = useMutation({ mutationFn: (nome: string) => api("POST", "/v1/areas-producao", { nome }), onSuccess: () => (setNova(""), atualizar()), onError: falhou });
  const mudar = useMutation({ mutationFn: (v: { id: string; nome?: string; ordem?: number }) => api("PATCH", `/v1/areas-producao/${v.id}`, { ...(v.nome ? { nome: v.nome } : {}), ...(v.ordem !== undefined ? { ordem: v.ordem } : {}) }), onSuccess: atualizar, onError: falhou });
  const apagar = useMutation({ mutationFn: (id: string) => api("DELETE", `/v1/areas-producao/${id}`), onSuccess: atualizar, onError: falhou });
  const lista = (areas.data ?? []).filter((a): a is AreaProducao & { id: string } => !!a.id);
  const soNoUso = (areas.data ?? []).filter((a) => !a.id);
  const trocar = (i: number, j: number) => {
    const x = lista[i];
    const y = lista[j];
    if (!x || !y) return;
    mudar.mutate({ id: x.id, ordem: j + 1 });
    mudar.mutate({ id: y.id, ordem: i + 1 });
  };
  return (
    <PainelLateral aberto titulo="Áreas de produção" aoFechar={aoFechar}>
      <div className="flex flex-col gap-4">
        <p className="text-sm text-zinc-500">Cada produto vai para uma área (na ficha do produto). A tela de produção mostra a área escolhida e a impressora da área (em Periféricos) imprime os pedidos dela.</p>
        <div className="flex gap-2">
          <input value={nova} onChange={(e) => setNova(e.target.value)} onKeyDown={(e) => e.key === "Enter" && nova.trim().length >= 2 && criar.mutate(nova.trim())} placeholder="Nova área (ex.: Cozinha 2)" aria-label="Nova área" className="h-11 min-w-0 flex-1 rounded-xl border border-zinc-200 bg-white px-3.5 text-[15px] focus:border-zinc-400 focus:outline-none" />
          <Botao disabled={nova.trim().length < 2} carregando={criar.isPending} onClick={() => criar.mutate(nova.trim())}>
            <Plus className="size-4" aria-hidden /> Criar
          </Botao>
        </div>
        {erro && <Aviso>{erro}</Aviso>}
        {lista.map((a, i) => (
          <div key={a.id} className="flex items-center gap-1.5 rounded-2xl border border-zinc-200 bg-white p-2">
            <input
              aria-label={`Nome da área ${a.nome}`}
              value={nomes[a.id] ?? a.nome}
              onChange={(e) => setNomes({ ...nomes, [a.id]: e.target.value })}
              onBlur={() => (nomes[a.id] ?? a.nome).trim() !== a.nome && mudar.mutate({ id: a.id, nome: (nomes[a.id] ?? a.nome).trim() })}
              className="h-11 min-w-0 flex-1 rounded-xl px-3 text-[15px] focus:bg-zinc-50 focus:outline-none"
            />
            <button type="button" aria-label={`Subir ${a.nome}`} disabled={i === 0} onClick={() => trocar(i, i - 1)} className="flex size-11 items-center justify-center rounded-xl text-zinc-500 hover:bg-zinc-100 disabled:opacity-30">
              <ArrowUp className="size-4" />
            </button>
            <button type="button" aria-label={`Descer ${a.nome}`} disabled={i === lista.length - 1} onClick={() => trocar(i, i + 1)} className="flex size-11 items-center justify-center rounded-xl text-zinc-500 hover:bg-zinc-100 disabled:opacity-30">
              <ArrowDown className="size-4" />
            </button>
            <button type="button" aria-label={`Apagar ${a.nome}`} onClick={() => window.confirm("Apagar esta área? Os produtos dela passam a sair prontos.") && apagar.mutate(a.id)} className="flex size-11 items-center justify-center rounded-xl text-zinc-400 hover:bg-red-50 hover:text-red-600">
              <Trash2 className="size-4" />
            </button>
          </div>
        ))}
        {soNoUso.length > 0 && (
          <div className="flex flex-col gap-2 rounded-2xl bg-zinc-50 p-3">
            <span className="text-sm text-zinc-600">Em uso nos produtos, ainda sem cadastro:</span>
            <div className="flex flex-wrap gap-2">
              {soNoUso.map((a) => (
                <Botao key={a.chave} variante="secundario" onClick={() => criar.mutate(a.nome)}>
                  <Plus className="size-4" aria-hidden /> {a.nome}
                </Botao>
              ))}
            </div>
          </div>
        )}
      </div>
    </PainelLateral>
  );
}
