import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Monitor } from "lucide-react";
import { FUNCOES_COMPUTADOR, INFO_FUNCAO, type FuncaoComputador } from "@caixai/core";
import { api } from "../api";
import { Botao, Cartao, Selo, Titulo } from "../ui/base";
import { Exportar } from "../ui/Exportar";

interface TerminalApi {
  id: string;
  nome: string;
  sistema: string | null;
  versao_app: string | null;
  visto_em: number | null;
  ativo: boolean;
  servidor_loja: boolean;
  funcao: FuncaoComputador;
  setor: string | null;
}

const SISTEMA: Record<string, string> = { android: "Android", windows: "Windows", macos: "Mac", linux: "Linux" };

export function quandoVisto(ms: number | null, agora = Date.now()): string {
  if (!ms) return "nunca sincronizou";
  const min = Math.round((agora - ms) / 60_000);
  if (min < 2) return "sincronizou agora";
  if (min < 60) return `sincronizou há ${min} min`;
  const h = Math.round(min / 60);
  if (h < 48) return `sincronizou há ${h} h`;
  return `sincronizou há ${Math.round(h / 24)} dias`;
}

export function Terminais() {
  const qc = useQueryClient();
  const lista = useQuery({ queryKey: ["terminais"], queryFn: () => api<TerminalApi[]>("GET", "/v1/terminais") });
  // tablet de mesa (spec 97): a lista de mesas para escolher qual cardápio ele abre
  const mesas = useQuery({ queryKey: ["mesas"], queryFn: () => api<{ id: string; numero: number; nome: string | null; token_qr: string; ativa: boolean }[]>("GET", "/v1/mesas"), enabled: (lista.data ?? []).some((t) => t.funcao === "mesa"), retry: false });
  const alterar = useMutation({
    mutationFn: (p: { id: string; ativo?: boolean; funcao?: FuncaoComputador; setor?: string | null }) => api("PATCH", `/v1/terminais/${p.id}`, { ativo: p.ativo, funcao: p.funcao, setor: p.setor }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["terminais"] }),
  });

  return (
    <>
      <Titulo
        titulo="Computadores"
        descricao="Onde o Gesthor está instalado e a função de cada um (caixa, totem, cozinha...). O app abre direto na tela da função e pede o PIN de um gerente para sair dela."
        acao={
          <Exportar
            dados={() => ({
              nome: "Computadores",
              colunas: ["Nome", "Função", "Sistema", "Versão do app", "Visto", "Ativo", "Servidor da loja"],
              linhas: (lista.data ?? []).map((t) => [t.nome, INFO_FUNCAO[t.funcao]?.nome ?? "Livre", t.sistema ? (SISTEMA[t.sistema] ?? t.sistema) : "", t.versao_app ?? "", quandoVisto(t.visto_em), t.ativo ? "sim" : "não", t.servidor_loja ? "sim" : "não"]),
            })}
          />
        }
      />
      {lista.data?.length === 0 && (
        <Cartao>
          <p className="text-zinc-500">Nenhum computador ativado ainda.</p>
        </Cartao>
      )}
      <div className="flex flex-col gap-3">
        {(lista.data ?? []).map((t) => (
          <div key={t.id} className="flex items-center justify-between gap-4 rounded-2xl border border-zinc-200/80 bg-white px-6 py-4 shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
            <div className="flex min-w-0 items-center gap-4">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-zinc-100 text-zinc-600">
                <Monitor className="size-5" aria-hidden />
              </div>
              <div className="min-w-0">
                <div className="truncate font-medium">{t.nome}</div>
                <div className="truncate text-sm text-zinc-500">
                  {[t.sistema ? SISTEMA[t.sistema] : null, t.versao_app ? `versão ${t.versao_app}` : null, quandoVisto(t.visto_em)].filter(Boolean).join(" · ")}
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-3">
              {t.ativo && (
                <label className="flex items-center gap-2 text-sm text-zinc-600">
                  <span>Função</span>
                  <select
                    aria-label={`Função de ${t.nome}`}
                    value={t.funcao}
                    title={INFO_FUNCAO[t.funcao].descricao}
                    onChange={(ev) => alterar.mutate({ id: t.id, funcao: ev.target.value as FuncaoComputador })}
                    className="h-10 rounded-xl border border-zinc-200 bg-white px-3 text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900/10"
                  >
                    {FUNCOES_COMPUTADOR.map((f) => (
                      <option key={f} value={f}>
                        {INFO_FUNCAO[f].nome}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {t.ativo && t.funcao === "cozinha" && (
                <input
                  aria-label={`Setor da cozinha de ${t.nome}`}
                  defaultValue={t.setor ?? ""}
                  placeholder="Setor (chapa, bar...)"
                  onBlur={(ev) => ev.target.value.trim() !== (t.setor ?? "") && alterar.mutate({ id: t.id, setor: ev.target.value.trim() || null })}
                  className="h-10 w-40 rounded-xl border border-zinc-200 bg-white px-3 text-sm focus:outline-none focus:ring-2 focus:ring-zinc-900/10"
                />
              )}
              {t.ativo && t.funcao === "mesa" && (
                <select
                  aria-label={`Mesa do tablet ${t.nome}`}
                  value={t.setor ?? ""}
                  onChange={(ev) => alterar.mutate({ id: t.id, setor: ev.target.value || null })}
                  className="h-10 rounded-xl border border-zinc-200 bg-white px-3 text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900/10"
                >
                  <option value="">Escolha a mesa</option>
                  {(mesas.data ?? []).filter((m) => m.ativa).map((m) => (
                    <option key={m.id} value={m.token_qr}>
                      Mesa {m.numero}
                      {m.nome ? ` · ${m.nome}` : ""}
                    </option>
                  ))}
                </select>
              )}
              {t.sistema === "android" && t.funcao !== "livre" && INFO_FUNCAO[t.funcao]?.sairComPin && (
                // o Android só prende o app na tela com a "Fixação de app" ligada (achado no teste do tablet, 12/12)
                <span className="basis-full text-sm text-zinc-500">No tablet: ligue em Configurações › Segurança › Fixação de app. Aí o Gesthor fica preso na tela e só sai com o PIN do gerente.</span>
              )}
              {t.servidor_loja && <Selo tom="marca">Servidor da loja</Selo>}
              {!t.ativo && <Selo tom="alerta">Desativado</Selo>}
              {t.ativo ? (
                <Botao variante="perigo" carregando={alterar.isPending && alterar.variables?.id === t.id} onClick={() => confirm(`Desativar "${t.nome}"? Ele para de sincronizar na hora e só volta se for ativado de novo.${t.sistema === "android" ? " No celular/tablet, os dados e o certificado são apagados no próximo contato." : ""}`) && alterar.mutate({ id: t.id, ativo: false })}>
                  Desativar
                </Botao>
              ) : (
                <span className="text-sm text-zinc-500">Para voltar, ative o app de novo nele</span>
              )}
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
