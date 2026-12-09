import { useMutation, useQuery } from "@tanstack/react-query";
import { LockKeyhole } from "lucide-react";
import { useState, type FormEvent } from "react";
import { INFO_FUNCAO, type FuncaoComputador } from "@caixai/core";
import { api, ErroApi } from "../api";
import { Botao } from "../ui/base";

/**
 * Computador com função (spec 81 item 13): para sair da tela da função (ou abrir outra), um gerente escolhe o nome e
 * digita o PIN. 5 erros em 5 minutos travam este computador por 5 minutos (a API conta).
 */
export function LiberarFuncao({ funcao, terminal, aoLiberar, aoVoltar }: { funcao: FuncaoComputador; terminal: string | null; aoLiberar: () => void; aoVoltar: () => void }) {
  const q = terminal ? `?terminal=${terminal}` : "";
  const gerentes = useQuery({ queryKey: ["computador-autorizadores", terminal], queryFn: () => api<{ id: string; nome: string }[]>("GET", `/v1/computador/autorizadores${q}`) });
  const [quem, setQuem] = useState("");
  const [pin, setPin] = useState("");
  const liberar = useMutation({
    mutationFn: () => api<{ ok: boolean }>("POST", "/v1/computador/liberar", { usuario_id: quem, pin, ...(terminal ? { terminal_id: terminal } : {}) }),
    onSuccess: () => aoLiberar(),
    onError: () => setPin(""),
  });
  const enviar = (e: FormEvent) => {
    e.preventDefault();
    if (quem && pin.length >= 4) liberar.mutate();
  };
  const lista = gerentes.data ?? [];
  return (
    <div className="flex min-h-dvh items-center justify-center bg-zinc-50 px-4">
      <form onSubmit={enviar} className="w-full max-w-md rounded-3xl border border-zinc-200 bg-white p-8 shadow-sm" aria-label="Liberar com o PIN do gerente">
        <div className="mb-6 flex size-12 items-center justify-center rounded-2xl bg-zinc-100 text-zinc-700">
          <LockKeyhole className="size-6" aria-hidden />
        </div>
        <h1 className="text-2xl font-bold tracking-tight">Este computador é o {INFO_FUNCAO[funcao].nome.toLowerCase()}</h1>
        <p className="mt-2 text-[15px] text-zinc-500">Para abrir outra tela, um gerente confirma com o PIN dele.</p>
        <label className="mt-6 block text-sm font-medium text-zinc-700" htmlFor="liberar-quem">
          Quem libera
        </label>
        <select id="liberar-quem" value={quem} onChange={(e) => setQuem(e.target.value)} className="mt-2 h-12 w-full rounded-xl border border-zinc-200 bg-white px-3 text-[15px] focus:outline-none focus:ring-2 focus:ring-zinc-900/10">
          <option value="">{gerentes.isLoading ? "Carregando…" : lista.length ? "Escolha o nome" : "Nenhum gerente com PIN cadastrado"}</option>
          {lista.map((g) => (
            <option key={g.id} value={g.id}>
              {g.nome}
            </option>
          ))}
        </select>
        <label className="mt-4 block text-sm font-medium text-zinc-700" htmlFor="liberar-pin">
          PIN
        </label>
        <input
          id="liberar-pin"
          type="password"
          inputMode="numeric"
          autoComplete="off"
          maxLength={12}
          value={pin}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
          className="mt-2 h-12 w-full rounded-xl border border-zinc-200 px-3 text-lg tracking-[0.4em] focus:outline-none focus:ring-2 focus:ring-zinc-900/10"
        />
        {liberar.error && (
          <p role="alert" className="mt-3 text-sm text-red-700">
            {liberar.error instanceof ErroApi ? liberar.error.message : "Não deu certo. Tente de novo."}
          </p>
        )}
        <div className="mt-6 flex gap-3">
          <Botao type="button" variante="secundario" onClick={aoVoltar} className="flex-1">
            Voltar
          </Botao>
          <Botao type="submit" carregando={liberar.isPending} disabled={!quem || pin.length < 4} className="flex-1">
            Liberar
          </Botao>
        </div>
      </form>
    </div>
  );
}
