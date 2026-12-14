import { useMutation } from "@tanstack/react-query";
import { FileText } from "lucide-react";
import { useState } from "react";
import { api, ErroApi } from "../api";
import { Botao } from "./base";

/**
 * Termos atualizados (spec 89 §7): o dono que aceitou uma versão anterior lê o aviso e aceita a nova antes de continuar.
 * Os links abrem a página completa em outra aba.
 */
export function TermosNovos({ versao, aoAceitar, aoSair }: { versao: string; aoAceitar: () => void; aoSair: () => void }) {
  const [marcado, setMarcado] = useState(false);
  const aceitar = useMutation({ mutationFn: () => api("POST", "/v1/termos/aceite", {}), onSuccess: aoAceitar });
  const data = new Date(`${versao}T12:00:00`).toLocaleDateString("pt-BR");
  return (
    <div className="grid min-h-dvh place-items-center bg-zinc-50 p-6">
      <div className="w-full max-w-md rounded-3xl border border-zinc-200 bg-white p-8 shadow-sm">
        <div className="mb-6 grid size-12 place-items-center rounded-2xl bg-zinc-100">
          <FileText className="size-6 text-zinc-700" aria-hidden />
        </div>
        <h1 className="text-2xl font-bold tracking-tight">Atualizamos os termos</h1>
        <p className="mt-3 text-[15px] leading-relaxed text-zinc-600">
          Os termos de uso e a política de privacidade mudaram em {data}. A novidade: como cuidamos dos dados dos seus clientes (quem nos ajuda a prestar o serviço e o que fazemos em caso de incidente).
        </p>
        <div className="mt-5 grid gap-2 text-[15px]">
          <a href="#/termos" target="_blank" rel="noreferrer" className="font-medium text-zinc-900 underline underline-offset-4">
            Ler os termos de uso
          </a>
          <a href="#/privacidade" target="_blank" rel="noreferrer" className="font-medium text-zinc-900 underline underline-offset-4">
            Ler a política de privacidade
          </a>
        </div>
        <label className="mt-6 flex items-start gap-3 text-[15px]">
          <input type="checkbox" checked={marcado} onChange={(e) => setMarcado(e.target.checked)} className="mt-1 size-4" />
          <span>Li e aceito os termos de uso e a política de privacidade.</span>
        </label>
        {aceitar.error && <p className="mt-4 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{aceitar.error instanceof ErroApi ? aceitar.error.message : "Não deu certo agora. Tente de novo."}</p>}
        <Botao tamanho="lg" className="mt-6 w-full" disabled={!marcado} carregando={aceitar.isPending} onClick={() => aceitar.mutate()}>
          Aceitar e continuar
        </Botao>
        <button type="button" onClick={aoSair} className="mt-3 w-full py-2 text-sm text-zinc-500 hover:text-zinc-800">
          Sair
        </button>
      </div>
    </div>
  );
}
