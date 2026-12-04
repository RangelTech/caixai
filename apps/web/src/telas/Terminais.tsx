import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Monitor } from "lucide-react";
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
}

const SISTEMA: Record<string, string> = { windows: "Windows", macos: "Mac", linux: "Linux" };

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
  const alterar = useMutation({
    mutationFn: (p: { id: string; ativo: boolean }) => api("PATCH", `/v1/terminais/${p.id}`, { ativo: p.ativo }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["terminais"] }),
  });

  return (
    <>
      <Titulo
        titulo="Computadores"
        descricao="Onde o Caixaí está instalado. Para instalar em outro, baixe o app e entre com a conta do dono ou do gerente."
        acao={
          <Exportar
            dados={() => ({
              nome: "Computadores",
              colunas: ["Nome", "Sistema", "Versão do app", "Visto", "Ativo", "Servidor da loja"],
              linhas: (lista.data ?? []).map((t) => [t.nome, t.sistema ? (SISTEMA[t.sistema] ?? t.sistema) : "", t.versao_app ?? "", quandoVisto(t.visto_em), t.ativo ? "sim" : "não", t.servidor_loja ? "sim" : "não"]),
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
            <div className="flex items-center gap-3">
              {t.servidor_loja && <Selo tom="marca">Servidor da loja</Selo>}
              {!t.ativo && <Selo tom="alerta">Desativado</Selo>}
              {t.ativo ? (
                <Botao variante="perigo" carregando={alterar.isPending && alterar.variables?.id === t.id} onClick={() => confirm(`Desativar "${t.nome}"? Ele para de sincronizar na hora e só volta se for ativado de novo.`) && alterar.mutate({ id: t.id, ativo: false })}>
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
