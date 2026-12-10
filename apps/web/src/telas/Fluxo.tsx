/**
 * Fluxo de caixa como extrato (spec 81 itens 35, 36 e 80): escolhe o dia ou o período e vê, como num extrato de banco,
 * cada lançamento (vendas por forma, recebimentos, contas pagas, títulos a vencer, cartão a cair), entrada em verde,
 * saída em vermelho, o saldo depois de cada dia a partir do saldo de partida, o que já aconteceu separado do previsto,
 * e no fim quanto entra, quanto sai e o saldo provável. Só consulta; a conciliação do banco fica no topo.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Settings2 } from "lucide-react";
import { useState } from "react";
import { api, ErroApi } from "../api";
import { useContextoIa } from "../ia/contexto";
import { Aviso, Botao, Campo, Cartao, Titulo, cn } from "../ui/base";
import { Seletor, Vazio } from "../ui/busca";
import { Exportar } from "../ui/Exportar";
import { descreverFiltroDatas, FiltroDatas, queryFiltroDatas, type ValorFiltroDatas } from "../ui/FiltroDatas";
import { CampoDinheiro, reais } from "../ui/numeros";
import { ABAS_FLUXO } from "./ConferirExtrato";
import { Abas, PainelLateral } from "../ui/painel";
import { dataBr } from "./Receber";

interface Lancamento {
  data: string;
  valor: number;
  descricao: string;
  previsto: boolean;
  categoria?: string | null;
  origem?: { tipo: string; id: string } | null;
}
interface Dia {
  dia: string;
  lancamentos: Lancamento[];
  entrou: number;
  saiu: number;
  saldo: number;
}
interface Extrato {
  de: string;
  ate: string;
  sem_partida: boolean;
  saldo_inicial: number;
  dias: Dia[];
  totais: { entra: number; sai: number; entra_previsto: number; sai_previsto: number; saldo_final: number };
  negativos: { dia: string; falta: number }[];
}
interface Config {
  saldo_partida: number | null;
  saldo_partida_em: string | null;
  cartao_credito_dias: number;
  cartao_debito_dias: number;
  saldos_banco?: { conta: string; saldo: number; em: string }[];
}

/** Períodos em AAAA-MM-DD no horário do computador (mantido para os atalhos antigos e testes). */
export function periodoFluxo(p: "30" | "mes" | "proximo", hoje = new Date()): { de: string; ate: string } {
  const iso = (d: Date) => d.toLocaleDateString("en-CA");
  if (p === "30") return { de: iso(hoje), ate: iso(new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() + 29)) };
  const base = p === "mes" ? 0 : 1;
  return { de: iso(new Date(hoje.getFullYear(), hoje.getMonth() + base, 1)), ate: iso(new Date(hoje.getFullYear(), hoje.getMonth() + base + 1, 0)) };
}

/** Para onde leva um lançamento (o título, a conta ou a lista de parcelas). */
function destino(l: Lancamento): string | null {
  if (!l.origem) return null;
  if (l.origem.tipo === "titulo_pagar" || l.origem.tipo === "pagamento") return "#/pagar";
  if (l.origem.tipo === "titulo_receber" || l.origem.tipo === "recebimento") return "#/receber/parcelas";
  return null;
}

const diaSemana = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("pt-BR", { weekday: "short", timeZone: "UTC" }).replace(".", "");

export function Fluxo() {
  const [datas, setDatas] = useState<ValorFiltroDatas>({ atalho: "mes", de: "", ate: "", campo: "vencimento" });
  const [tipo, setTipo] = useState<"todos" | "realizado" | "previsto">("todos");
  const [config, setConfig] = useState(false);
  const q = queryFiltroDatas(datas) || "atalho=hoje";
  const r = useQuery({ queryKey: ["extrato", q, tipo], queryFn: () => api<Extrato>("GET", `/v1/financeiro/extrato?${q}&tipo=${tipo}`), placeholderData: (a) => a });
  const e = r.data;
  useContextoIa({
    tela: "fluxo_caixa",
    titulo: "Fluxo de caixa",
    dados: e ? { periodo: { de: e.de, ate: e.ate }, saldo_inicial: e.saldo_inicial, totais: e.totais, dias_negativos: e.negativos.slice(0, 10) } : null,
    sugestoes: ["Vou ficar no vermelho este mês?", "Quais contas pesam mais?", "O que faço para melhorar o caixa?"],
  });

  return (
    <>
      <Abas abas={ABAS_FLUXO} atual="/fluxo" />
      <Titulo
        titulo="Fluxo de caixa"
        descricao="Como um extrato: o que entrou, o que saiu e o que está para entrar e sair, com o saldo de cada dia."
        acao={
          <div className="flex gap-2">
            <Botao variante="secundario" onClick={() => setConfig(true)}>
              <Settings2 className="size-4" aria-hidden /> Saldo de partida
            </Botao>
            <Exportar
              dados={() => ({
                nome: "Fluxo de caixa",
                subtitulo: [e ? `${dataBr(e.de)} a ${dataBr(e.ate)}` : descreverFiltroDatas(datas), tipo !== "todos" && `só ${tipo}`, e && `saldo inicial ${reais(e.saldo_inicial)}`].filter(Boolean).join(" · "),
                colunas: ["Data", "Lançamento", "Categoria", "Situação", "Entrada (R$)", "Saída (R$)", "Saldo do dia (R$)"],
                linhas: (e?.dias ?? []).flatMap((d) => d.lancamentos.map((l, i) => [dataBr(d.dia), l.descricao, l.categoria ?? "", l.previsto ? "previsto" : "realizado", l.valor > 0 ? l.valor / 100 : null, l.valor < 0 ? -l.valor / 100 : null, i === d.lancamentos.length - 1 ? d.saldo / 100 : null])),
              })}
            />
          </div>
        }
      />
      <div className="mb-4 flex flex-col gap-3 rounded-2xl border border-zinc-200 bg-white p-4">
        <FiltroDatas valor={datas} aoMudar={setDatas} semCampo semVencidos />
        <Seletor
          rotulo="Mostrar"
          valor={tipo}
          aoMudar={setTipo}
          opcoes={[
            { valor: "todos", nome: "Tudo" },
            { valor: "realizado", nome: "Só o que aconteceu" },
            { valor: "previsto", nome: "Só o previsto" },
          ]}
        />
      </div>
      {e?.sem_partida && (
        <div className="mb-4">
          <Aviso tipo="info">
            O saldo começa do zero porque ainda não foi informado quanto a loja tinha em caixa e nos bancos.{" "}
            <button type="button" onClick={() => setConfig(true)} className="font-medium underline underline-offset-4">
              Informar o saldo de partida
            </button>
          </Aviso>
        </div>
      )}
      <div className="mb-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Cartao>
          <div className="text-sm text-zinc-500">Saldo no início</div>
          <div className="mt-1 text-2xl font-bold tabular-nums">{reais(e?.saldo_inicial ?? 0)}</div>
        </Cartao>
        <Cartao>
          <div className="text-sm text-zinc-500">Entra</div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-emerald-700">{reais((e?.totais.entra ?? 0) + (e?.totais.entra_previsto ?? 0))}</div>
          <div className="text-xs text-zinc-500">{reais(e?.totais.entra_previsto ?? 0)} ainda previsto</div>
        </Cartao>
        <Cartao>
          <div className="text-sm text-zinc-500">Sai</div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-red-700">{reais((e?.totais.sai ?? 0) + (e?.totais.sai_previsto ?? 0))}</div>
          <div className="text-xs text-zinc-500">{reais(e?.totais.sai_previsto ?? 0)} ainda previsto</div>
        </Cartao>
        <Cartao className={(e?.totais.saldo_final ?? 0) < 0 ? "border-red-200 bg-red-50" : "border-emerald-200 bg-emerald-50"}>
          <div className="text-sm text-zinc-600">Saldo provável no fim</div>
          <div className={cn("mt-1 text-2xl font-bold tabular-nums", (e?.totais.saldo_final ?? 0) < 0 ? "text-red-700" : "text-emerald-800")}>{reais(e?.totais.saldo_final ?? 0)}</div>
        </Cartao>
      </div>
      {!!e?.negativos.length && (
        <div className="mb-4 flex items-start gap-2 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            Falta dinheiro em {e.negativos.length} dia(s):{" "}
            {e.negativos
              .slice(0, 4)
              .map((n) => `no dia ${dataBr(n.dia).slice(0, 5)} falta ${reais(n.falta)}`)
              .join("; ")}
            {e.negativos.length > 4 ? "…" : "."}
          </span>
        </div>
      )}
      <div className="flex flex-col gap-3">
        {(e?.dias ?? []).map((d) => (
          <section key={d.dia} className="rounded-2xl border border-zinc-200/80 bg-white">
            <header className="flex items-center justify-between border-b border-zinc-100 px-5 py-2.5 text-sm">
              <span className="font-medium">
                {dataBr(d.dia)} <span className="text-zinc-400">{diaSemana(d.dia)}</span>
              </span>
              <span className={cn("font-semibold tabular-nums", d.saldo < 0 && "text-red-700")}>saldo {reais(d.saldo)}</span>
            </header>
            <ul className="divide-y divide-zinc-50">
              {d.lancamentos.map((l, i) => {
                const href = destino(l);
                const conteudo = (
                  <>
                    <span className="min-w-0">
                      <span className={cn("block truncate", l.previsto && "text-zinc-500")}>{l.descricao}</span>
                      <span className="text-xs text-zinc-400">{[l.previsto ? "previsto" : null, l.categoria].filter(Boolean).join(" · ")}</span>
                    </span>
                    <span className={cn("shrink-0 font-medium tabular-nums", l.valor > 0 ? "text-emerald-700" : "text-red-700", l.previsto && "opacity-60")}>
                      {l.valor > 0 ? "+" : "−"}
                      {reais(Math.abs(l.valor))}
                    </span>
                  </>
                );
                return (
                  <li key={i} className={cn(l.previsto && "border-l-2 border-dashed border-l-zinc-300")}>
                    {href ? (
                      <a href={href} className="flex items-center justify-between gap-4 px-5 py-2.5 text-sm hover:bg-zinc-50">
                        {conteudo}
                      </a>
                    ) : (
                      <div className="flex items-center justify-between gap-4 px-5 py-2.5 text-sm">{conteudo}</div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
        {r.isSuccess && !e?.dias.length && <Vazio>Nada no período.</Vazio>}
      </div>
      {config && <ConfigSaldo aoFechar={() => setConfig(false)} />}
    </>
  );
}

function ConfigSaldo({ aoFechar }: { aoFechar: () => void }) {
  const qc = useQueryClient();
  const c = useQuery({ queryKey: ["extrato-config"], queryFn: () => api<Config>("GET", "/v1/financeiro/extrato/config") });
  const [valor, setValor] = useState<number | null | undefined>(undefined);
  const [data, setData] = useState<string | undefined>(undefined);
  const [credito, setCredito] = useState<string | undefined>(undefined);
  const [debito, setDebito] = useState<string | undefined>(undefined);
  const [erro, setErro] = useState<string | null>(null);
  const v = valor === undefined ? (c.data?.saldo_partida ?? null) : valor;
  const dt = data ?? c.data?.saldo_partida_em ?? new Date().toLocaleDateString("en-CA");
  const cr = credito ?? String(c.data?.cartao_credito_dias ?? 30);
  const db = debito ?? String(c.data?.cartao_debito_dias ?? 1);
  const salvar = useMutation({
    mutationFn: () => api("PUT", "/v1/financeiro/extrato/config", { saldo_partida: v ?? 0, saldo_partida_em: dt, cartao_credito_dias: Number(cr) || 0, cartao_debito_dias: Number(db) || 0 }),
    onSuccess: () => (void qc.invalidateQueries({ queryKey: ["extrato"] }), void qc.invalidateQueries({ queryKey: ["extrato-config"] }), aoFechar()),
    onError: (x) => setErro(x instanceof ErroApi ? x.message : "Não deu certo."),
  });
  return (
    <PainelLateral
      aberto
      titulo="Saldo de partida e cartão"
      aoFechar={aoFechar}
      rodape={
        <Botao carregando={salvar.isPending} onClick={() => (setErro(null), salvar.mutate())}>
          Salvar
        </Botao>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-sm text-zinc-600">Quanto a loja tinha somando o dinheiro do caixa e os bancos num dia. Daí para frente, o Gesthor soma o que entrou e saiu e mostra o saldo de cada dia.</p>
        {!!c.data?.saldos_banco?.length && (
          <div className="flex flex-col gap-2 rounded-2xl bg-zinc-50 p-3 text-sm">
            <span className="font-medium">Saldo que veio do extrato dos bancos</span>
            {c.data.saldos_banco.map((x) => (
              <span key={x.conta} className="flex justify-between gap-3 text-zinc-600">
                <span className="truncate">{x.conta}</span>
                <span className="tabular-nums">
                  {reais(x.saldo)} em {dataBr(x.em)}
                </span>
              </span>
            ))}
            <Botao
              variante="secundario"
              onClick={() => {
                const lista = c.data!.saldos_banco!;
                setValor(lista.reduce((t, x) => t + x.saldo, 0));
                setData(lista.map((x) => x.em).sort()[0]!);
              }}
            >
              Usar o saldo dos bancos
            </Botao>
            <span className="text-xs text-zinc-500">Some o dinheiro do caixa, se houver, antes de salvar.</span>
          </div>
        )}
        <CampoDinheiro rotulo="Saldo (caixa + bancos)" valor={v} aoMudar={setValor} />
        <Campo rotulo="Nesse dia" type="date" value={dt} onChange={(x) => setData(x.target.value)} />
        <p className="pt-2 text-sm text-zinc-600">Em quantos dias o dinheiro do cartão cai na conta (para o extrato mostrar no dia certo):</p>
        <Campo rotulo="Crédito e vale-refeição (dias)" inputMode="numeric" value={cr} onChange={(x) => setCredito(x.target.value.replace(/\D/g, "").slice(0, 2))} />
        <Campo rotulo="Débito (dias)" inputMode="numeric" value={db} onChange={(x) => setDebito(x.target.value.replace(/\D/g, "").slice(0, 2))} />
        {erro && <Aviso>{erro}</Aviso>}
      </div>
    </PainelLateral>
  );
}
