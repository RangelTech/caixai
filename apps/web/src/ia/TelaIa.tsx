import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Brain, KeyRound, MessageSquare, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { api } from "../api";
import { cn } from "../ui/base";
import { Chat } from "./Chat";

interface Conversa {
  id: string;
  titulo: string;
  tela: string | null;
  atualizada_em: number;
}

/** Conversa vinda da gaveta ("abrir em tela cheia") pelo endereço #/ia?c=<id>. */
export function conversaDoEndereco(hash: string): string | null {
  const m = /[?&]c=([0-9a-f-]{36})/i.exec(hash);
  return m ? m[1]! : null;
}

/** Aba IA (spec 67 §22.1): conversas à esquerda, chat em tela cheia à direita. */
export function TelaIa() {
  const qc = useQueryClient();
  const [atual, setAtual] = useState<string | null>(() => conversaDoEndereco(window.location.hash));
  const [chave, setChave] = useState(0);
  const lista = useQuery({ queryKey: ["ia-conversas"], queryFn: () => api<Conversa[]>("GET", "/v1/ia/conversas") });
  const apagar = async (id: string) => {
    await api("DELETE", `/v1/ia/conversas/${id}`);
    if (atual === id) (setAtual(null), setChave((k) => k + 1));
    void qc.invalidateQueries({ queryKey: ["ia-conversas"] });
  };
  return (
    <div className="grid h-[calc(100vh-8rem)] gap-6 md:grid-cols-[260px_1fr]">
      <div className="hidden min-h-0 flex-col gap-2 md:flex">
        <button
          onClick={() => (setAtual(null), setChave((k) => k + 1))}
          className="mb-2 inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-zinc-900 text-sm font-medium text-white shadow-sm transition-all hover:bg-zinc-800"
        >
          <Plus className="size-4" aria-hidden /> Nova conversa
        </button>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {(lista.data ?? []).map((c) => (
            <div key={c.id} className={cn("group flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm transition-colors", atual === c.id ? "bg-zinc-100" : "hover:bg-zinc-50")}>
              <MessageSquare className="size-4 shrink-0 text-zinc-400" aria-hidden />
              <button className="min-w-0 flex-1 truncate text-left" onClick={() => (setAtual(c.id), setChave((k) => k + 1))}>
                {c.titulo}
              </button>
              <button aria-label="Apagar conversa" onClick={() => void apagar(c.id)} className="opacity-0 transition-opacity group-hover:opacity-100">
                <Trash2 className="size-4 text-zinc-400 hover:text-red-600" />
              </button>
            </div>
          ))}
          {lista.isSuccess && lista.data.length === 0 && <p className="px-3 text-sm text-zinc-500">Suas conversas aparecem aqui.</p>}
        </div>
        <a href="#/ia/ensinar" className="flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm text-zinc-600 transition-colors hover:bg-zinc-50 hover:text-zinc-900">
          <Brain className="size-4 text-zinc-400" aria-hidden /> Ensinar a IA
        </a>
        <a href="#/ia/provedores" className="flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm text-zinc-600 transition-colors hover:bg-zinc-50 hover:text-zinc-900">
          <KeyRound className="size-4 text-zinc-400" aria-hidden /> Provedores de IA
        </a>
      </div>
      <div className="flex min-h-0 flex-col">
        <h1 className="mb-2 text-[28px] font-bold tracking-tight">IA do Caixaí</h1>
        <p className="text-[15px] text-zinc-500">Pergunte sobre vendas, estoque, contas, notas, impostos e a reforma tributária. Em qualquer tela, aperte F1.</p>
        <Chat key={chave} conversaId={atual} aoMudarConversa={setAtual} contexto={null} />
      </div>
    </div>
  );
}
