/**
 * Fechamentos de caixa (spec 73 §3.2): o gerente vê cada caixa aberto e fechado, por operador e computador, o esperado e o
 * contado, as sangrias, e marca como conferido. Reimprime o comprovante.
 */
import { NOME_FORMA, type Forma } from "@caixai/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Printer } from "lucide-react";
import { useState } from "react";
import { api, ErroApi } from "../api";
import { Aviso, Botao, Campo, cn, Titulo } from "../ui/base";
import { Exportar } from "../ui/Exportar";
import { reais } from "../ui/numeros";
import { Modal } from "../pdv/modais";

interface Linha {
  id: string;
  status: string;
  caixa: string;
  operador: string;
  abertura_em: number;
  valor_abertura: number;
  fechamento_em: number | null;
  vendas: number;
  total_vendas: number;
  esperado: Record<string, number> | null;
  declarado: Record<string, number> | null;
  diferenca: number | null;
  conferido_em: number | null;
  conferido_por: string | null;
  conferencia_obs: string | null;
}
interface Detalhe extends Linha {
  vendas_por_forma: Record<string, number>;
  movimentos: { id: string; tipo: string; valor: number; motivo: string | null; usuario: string; autorizado_por: string | null; momento: number }[];
}

const hora = (t: number) => new Date(t).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const PERIODOS = [
  { id: "hoje", nome: "Hoje", dias: 1 },
  { id: "7", nome: "7 dias", dias: 7 },
  { id: "30", nome: "30 dias", dias: 30 },
] as const;

function Diferenca({ v }: { v: number | null }) {
  if (v === null) return <span className="text-zinc-400">aberto</span>;
  if (v === 0) return <span className="font-semibold text-emerald-700">sem diferença</span>;
  return <span className={cn("font-semibold", v < 0 ? "text-red-700" : "text-amber-700")}>{v < 0 ? `falta ${reais(-v)}` : `sobra ${reais(v)}`}</span>;
}

export function Fechamentos() {
  const [periodo, setPeriodo] = useState<(typeof PERIODOS)[number]["id"]>("7");
  const [aberto, setAberto] = useState<string | null>(null);
  const dias = PERIODOS.find((p) => p.id === periodo)!.dias;
  const de = new Date();
  de.setHours(0, 0, 0, 0);
  de.setDate(de.getDate() - (dias - 1));
  const q = useQuery({ queryKey: ["caixa-sessoes", periodo], queryFn: () => api<Linha[]>("GET", `/v1/caixa/sessoes?de=${de.getTime()}`) });
  const l = q.data ?? [];
  const fechados = l.filter((x) => x.status === "fechada");
  const faltas = fechados.filter((x) => (x.diferenca ?? 0) < 0).reduce((t, x) => t + (x.diferenca ?? 0), 0);
  const pendentes = fechados.filter((x) => !x.conferido_em).length;
  return (
    <div className="flex flex-col gap-6">
      <Titulo
        titulo="Fechamentos de caixa"
        descricao="Cada caixa aberto e fechado, por operador: o que vendeu, o esperado na gaveta, o que foi contado e a diferença."
        acao={
          <Exportar
            dados={() => ({
              nome: "Fechamentos de caixa",
              subtitulo: `Desde ${de.toLocaleDateString("pt-BR")}`,
              colunas: ["Caixa", "Operador", "Abertura", "Fechamento", "Situação", "Vendas", "Total vendido (R$)", "Troco inicial (R$)", "Diferença (R$)", "Conferido por", "Observação"],
              linhas: (q.data ?? []).map((l) => [l.caixa, l.operador, new Date(l.abertura_em).toLocaleString("pt-BR"), l.fechamento_em ? new Date(l.fechamento_em).toLocaleString("pt-BR") : "", l.status, l.vendas, l.total_vendas / 100, l.valor_abertura / 100, l.diferenca == null ? null : l.diferenca / 100, l.conferido_por ?? "", l.conferencia_obs ?? ""]),
            })}
          />
        }
      />
      <div className="flex flex-wrap items-center gap-2">
        {PERIODOS.map((p) => (
          <button key={p.id} type="button" onClick={() => setPeriodo(p.id)} className={cn("rounded-full border px-4 py-2 text-sm font-medium", periodo === p.id ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white")}>
            {p.nome}
          </button>
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-4">
        {[
          ["Caixas no período", String(l.length)],
          ["Vendido", reais(l.reduce((t, x) => t + x.total_vendas, 0))],
          ["Faltas somadas", reais(Math.abs(faltas))],
          ["Para conferir", String(pendentes)],
        ].map(([r, v]) => (
          <div key={r} className="rounded-2xl border border-zinc-200 bg-white p-5">
            <div className="text-sm text-zinc-500">{r}</div>
            <div className="mt-1 text-2xl font-bold tabular-nums">{v}</div>
          </div>
        ))}
      </div>
      {q.isSuccess && !l.length && <Aviso tipo="info">Nenhum caixa aberto no período.</Aviso>}
      <div className="flex flex-col gap-2">
        {l.map((x) => (
          <button key={x.id} type="button" onClick={() => setAberto(x.id)} className="flex flex-wrap items-center gap-x-6 gap-y-1 rounded-2xl border border-zinc-200 bg-white px-5 py-4 text-left transition hover:border-zinc-300">
            <div className="min-w-[180px] flex-1">
              <div className="font-semibold">
                {x.operador} <span className="font-normal text-zinc-500">· {x.caixa}</span>
              </div>
              <div className="text-sm text-zinc-500">
                {hora(x.abertura_em)}
                {x.fechamento_em ? ` até ${hora(x.fechamento_em)}` : " · aberto agora"}
              </div>
            </div>
            <div className="text-sm text-zinc-600">{x.vendas} vendas</div>
            <div className="w-28 text-right font-semibold tabular-nums">{reais(x.total_vendas)}</div>
            <div className="w-36 text-right text-sm">
              <Diferenca v={x.diferenca} />
            </div>
            <div className="w-28 text-right text-sm">{x.conferido_em ? <span className="inline-flex items-center gap-1 text-emerald-700"><CheckCircle2 className="size-4" aria-hidden /> conferido</span> : x.status === "fechada" ? <span className="text-zinc-500">a conferir</span> : null}</div>
          </button>
        ))}
      </div>
      {aberto && <DetalheFechamento id={aberto} aoFechar={() => setAberto(null)} />}
    </div>
  );
}

function DetalheFechamento({ id, aoFechar }: { id: string; aoFechar: () => void }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["caixa-sessao", id], queryFn: () => api<Detalhe>("GET", `/v1/caixa/sessoes/${id}`) });
  const [obs, setObs] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const conferir = useMutation({
    mutationFn: () => api("POST", `/v1/caixa/sessoes/${id}/conferir`, { observacao: obs.trim() || undefined }),
    onSuccess: () => (void qc.invalidateQueries({ queryKey: ["caixa-sessoes"] }), void qc.invalidateQueries({ queryKey: ["caixa-sessao", id] }), setMsg("Marcado como conferido.")),
    onError: (e) => setMsg(e instanceof ErroApi ? e.message : "Não foi possível conferir."),
  });
  const imprimir = useMutation({
    mutationFn: () => api("POST", `/v1/impressao/caixa/${id}`),
    onSuccess: () => setMsg("Comprovante impresso."),
    onError: (e) => setMsg(e instanceof ErroApi ? e.message : "Não foi possível imprimir."),
  });
  const d = q.data;
  const nome = (f: string) => NOME_FORMA[f as Forma] ?? f;
  return (
    <Modal titulo="Fechamento do caixa" aoFechar={aoFechar} largura="lg">
      {!d ? null : (
        <div className="flex flex-col gap-5">
          <div className="text-sm text-zinc-600">
            <span className="font-semibold text-zinc-900">{d.operador}</span> · abriu {hora(d.abertura_em)} com {reais(d.valor_abertura)}
            {d.fechamento_em && ` · fechou ${hora(d.fechamento_em)}`}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-2xl bg-zinc-50 p-4">
              <div className="mb-2 text-sm font-semibold">Vendas por forma</div>
              {Object.entries(d.vendas_por_forma).map(([f, v]) => (
                <div key={f} className="flex justify-between text-sm">
                  <span>{nome(f)}</span>
                  <span className="tabular-nums">{reais(v)}</span>
                </div>
              ))}
              {!Object.keys(d.vendas_por_forma).length && <div className="text-sm text-zinc-500">Nenhuma venda.</div>}
            </div>
            <div className="rounded-2xl bg-zinc-50 p-4">
              <div className="mb-2 text-sm font-semibold">Sangrias e suprimentos</div>
              {d.movimentos.map((m) => (
                <div key={m.id} className="flex justify-between gap-2 text-sm">
                  <span className="min-w-0 truncate">
                    {m.tipo === "sangria" ? "Sangria" : "Suprimento"}
                    {m.motivo ? ` · ${m.motivo}` : ""}
                    {m.autorizado_por ? ` · autorizou ${m.autorizado_por}` : ""}
                  </span>
                  <span className={cn("tabular-nums", m.tipo === "sangria" && "text-red-700")}>{`${m.tipo === "sangria" ? "-" : "+"}${reais(m.valor)}`}</span>
                </div>
              ))}
              {!d.movimentos.length && <div className="text-sm text-zinc-500">Nenhum.</div>}
            </div>
          </div>
          {d.esperado && (
            <div className="overflow-hidden rounded-2xl border border-zinc-200">
              <div className="grid grid-cols-4 bg-zinc-50 px-4 py-2 text-xs font-semibold uppercase text-zinc-500">
                <span>Forma</span>
                <span className="text-right">Esperado</span>
                <span className="text-right">Contado</span>
                <span className="text-right">Diferença</span>
              </div>
              {Object.keys(d.esperado).map((f) => {
                const e = d.esperado![f] ?? 0;
                const c = d.declarado?.[f] ?? 0;
                return (
                  <div key={f} className="grid grid-cols-4 border-t border-zinc-100 px-4 py-2 text-sm tabular-nums">
                    <span>{nome(f)}</span>
                    <span className="text-right">{reais(e)}</span>
                    <span className="text-right">{reais(c)}</span>
                    <span className={cn("text-right font-semibold", c - e < 0 ? "text-red-700" : c - e > 0 ? "text-amber-700" : "text-emerald-700")}>{c - e === 0 ? "ok" : reais(c - e)}</span>
                  </div>
                );
              })}
            </div>
          )}
          {d.conferido_em ? (
            <Aviso tipo="ok">
              Conferido por {d.conferido_por} em {hora(d.conferido_em)}
              {d.conferencia_obs ? `: ${d.conferencia_obs}` : "."}
            </Aviso>
          ) : (
            d.status === "fechada" && <Campo rotulo="Observação da conferência (opcional)" value={obs} maxLength={300} onChange={(e) => setObs(e.target.value)} placeholder="Ex.: falta de 1 real, troco errado" />
          )}
          {msg && <Aviso tipo="info">{msg}</Aviso>}
          <div className="flex flex-wrap gap-2">
            {d.status === "fechada" && (
              <Botao variante="secundario" carregando={imprimir.isPending} onClick={() => imprimir.mutate()}>
                <Printer className="size-4" aria-hidden /> Imprimir comprovante
              </Botao>
            )}
            {d.status === "fechada" && !d.conferido_em && (
              <Botao carregando={conferir.isPending} onClick={() => conferir.mutate()}>
                <CheckCircle2 className="size-4" aria-hidden /> Marcar como conferido
              </Botao>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}
