import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MonitorSmartphone } from "lucide-react";
import { useState } from "react";
import { api, ErroApi } from "../api";
import { Modal } from "../pdv/modais";
import { Aviso, Botao } from "./base";

type Sessao = { id: string; aparelho: string; desde: number; ate: number; este: boolean };
const data = (t: number) => new Date(t).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

/**
 * Meus aparelhos (spec 99 §2): onde a conta está aberta agora, encerrar um acesso ou sair de todos de uma vez (celular
 * perdido, senha vista, acesso estranho avisado por e-mail). O computador do caixa não entra aqui: fica em Aparelhos.
 */
export function MeusAparelhos({ botao }: { botao: (abrir: () => void) => React.ReactNode }) {
  const [aberto, setAberto] = useState(false);
  const qc = useQueryClient();
  const lista = useQuery({ queryKey: ["eu-sessoes"], queryFn: () => api<Sessao[]>("GET", "/v1/eu/sessoes"), enabled: aberto });
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const encerrar = useMutation({
    mutationFn: (id: string) => api("DELETE", `/v1/eu/sessoes/${id}`),
    onSuccess: () => (setMsg({ tipo: "ok", texto: "Acesso encerrado. Quem estava naquele aparelho vai precisar entrar de novo." }), void qc.invalidateQueries({ queryKey: ["eu-sessoes"] })),
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não deu certo agora." }),
  });
  const todos = useMutation({
    mutationFn: () => api<{ encerradas: number }>("POST", "/v1/eu/sessoes/sair-de-todos", {}),
    onSuccess: (r) => (setMsg({ tipo: "ok", texto: r.encerradas ? `Pronto: ${r.encerradas === 1 ? "1 aparelho saiu" : `${r.encerradas} aparelhos saíram`}. Só este continua aberto. Se desconfia que viram a sua senha, troque-a.` : "Não havia outro aparelho aberto." }), void qc.invalidateQueries({ queryKey: ["eu-sessoes"] })),
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não deu certo agora." }),
  });
  const outros = (lista.data ?? []).filter((s) => !s.este);
  return (
    <>
      {botao(() => (setMsg(null), setAberto(true)))}
      {aberto && (
        <Modal titulo="Meus aparelhos" aoFechar={() => setAberto(false)}>
          <div className="flex flex-col gap-4 text-sm text-zinc-600">
            <p>Onde a sua conta está aberta agora. Não reconhece algum? Encerre e troque a senha.</p>
            {lista.isLoading && <p>Carregando…</p>}
            <ul className="flex flex-col gap-2">
              {(lista.data ?? []).map((s) => (
                <li key={s.id} className="flex items-center justify-between gap-3 rounded-2xl border border-zinc-200 p-3">
                  <div className="min-w-0">
                    <p className="font-medium text-zinc-900">
                      {s.aparelho} {s.este && <span className="ml-1 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">este aparelho</span>}
                    </p>
                    <p className="text-xs text-zinc-500">Entrou em {data(s.desde)}</p>
                  </div>
                  {!s.este && (
                    <Botao variante="secundario" carregando={encerrar.isPending && encerrar.variables === s.id} onClick={() => (setMsg(null), encerrar.mutate(s.id))}>
                      Encerrar
                    </Botao>
                  )}
                </li>
              ))}
            </ul>
            {msg && <Aviso tipo={msg.tipo === "ok" ? "ok" : "erro"}>{msg.texto}</Aviso>}
            <Botao tamanho="lg" variante="perigo" disabled={!outros.length} carregando={todos.isPending} onClick={() => (setMsg(null), todos.mutate())}>
              Sair de todos os outros aparelhos
            </Botao>
          </div>
        </Modal>
      )}
    </>
  );
}
