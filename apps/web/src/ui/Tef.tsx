import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleCheck, CreditCard, Loader2, XCircle } from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useRef, useState } from "react";
import { api, ErroApi } from "../api";
import { Aviso, Botao, cn } from "./base";
import { reais } from "./numeros";

/**
 * Diálogo único do TEF (spec 88 §2.5): o mesmo para o PDV e para a aba Testar, qualquer que seja o TEF por trás.
 * Mostra a mensagem do TEF em letra grande, faz as perguntas (menu, digitar, valor, sim/não, senha), mostra o QR do Pix
 * e tem Cancelar. Termina em aprovada (o PDV confirma depois da venda e da nota), negada ou cancelada.
 */

export interface PerguntaTefTela {
  id: string;
  tipo: "menu" | "texto" | "numero" | "valor" | "data" | "sim_nao" | "senha" | "codigo_barras";
  texto: string;
  opcoes?: { valor: string; texto: string }[];
  inicial?: string | null;
  min?: number | null;
  max?: number | null;
  oculto?: boolean;
  podeVazio?: boolean;
}

export interface TransacaoTef {
  id: string;
  status: "andamento" | "pergunta" | "aprovada" | "confirmada" | "desfeita" | "negada" | "cancelada" | "erro";
  mensagem: string | null;
  pergunta: PerguntaTefTela | null;
  qrcode: string | null;
  valor: number | null;
  forma: string | null;
  nsu: string | null;
  autorizacao: string | null;
  bandeira: string | null;
  comprovantes: { cliente: string | null; loja: string | null; reduzido: string | null };
}

export interface PedidoTefTela {
  operacao?: "venda" | "cancelamento" | "administrativa";
  valor?: number;
  forma?: "credito" | "debito" | "voucher" | "pix" | "qualquer";
  parcelas?: number;
  original?: { nsu: string; data: string; valor: number };
  roteiro_passo?: string;
  venda_id?: string;
}

const FINAIS = ["aprovada", "confirmada", "desfeita", "negada", "cancelada", "erro"];

/** Config do TEF deste caixa (o PDV mostra o botão "Passar no pinpad" quando há uma ativa). */
export function useTefConfig() {
  return useQuery({
    queryKey: ["tef-config"],
    queryFn: () => api<{ config: { provedor: string; ambiente: string; parcelas_max: number | null; ativo: boolean } | null; disponiveis: string[]; instalado: boolean }>("GET", "/v1/tef/config"),
    staleTime: 60_000,
    retry: false,
  });
}

function Pergunta({ p, aoResponder }: { p: PerguntaTefTela; aoResponder: (r: string | null) => void }) {
  const [v, setV] = useState(p.inicial ?? "");
  const [sel, setSel] = useState(Number(p.inicial ?? 0) || 0);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, [p.id]);
  if (p.tipo === "menu")
    return (
      <div
        role="listbox"
        aria-label={p.texto}
        tabIndex={0}
        className="grid gap-2 outline-none"
        onKeyDown={(e) => {
          const n = Number(e.key);
          if (Number.isInteger(n) && n >= 1 && n <= (p.opcoes?.length ?? 0)) aoResponder(p.opcoes![n - 1]!.valor);
          if (e.key === "ArrowDown") setSel((x) => Math.min(x + 1, (p.opcoes?.length ?? 1) - 1));
          if (e.key === "ArrowUp") setSel((x) => Math.max(x - 1, 0));
          if (e.key === "Enter") aoResponder(p.opcoes![sel]!.valor);
        }}
      >
        {(p.opcoes ?? []).map((o, i) => (
          <button key={o.valor} type="button" role="option" aria-selected={i === sel} onClick={() => aoResponder(o.valor)} className={cn("flex items-center gap-3 rounded-2xl border px-4 py-3 text-left text-[17px]", i === sel ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 hover:border-zinc-300")}>
            <span className={cn("text-sm", i === sel ? "text-zinc-300" : "text-zinc-400")}>{i + 1}</span> {o.texto}
          </button>
        ))}
      </div>
    );
  if (p.tipo === "sim_nao")
    return (
      <div className="grid grid-cols-2 gap-3">
        <Botao tamanho="lg" variante="secundario" onClick={() => aoResponder("nao")}>
          Não
        </Botao>
        <Botao tamanho="lg" onClick={() => aoResponder("sim")}>
          Sim
        </Botao>
      </div>
    );
  const valor = p.tipo === "valor";
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!p.podeVazio && !v.trim()) return;
        aoResponder(valor ? String(Math.round(Number(v.replace(/\./g, "").replace(",", ".")) * 100)) : v);
      }}
    >
      <input
        ref={ref}
        aria-label={p.texto}
        type={p.oculto ? "password" : "text"}
        inputMode={p.tipo === "numero" || p.tipo === "senha" || valor ? "numeric" : "text"}
        value={v}
        maxLength={p.max ?? undefined}
        onChange={(e) => setV(e.target.value)}
        placeholder={valor ? "0,00" : ""}
        className="h-14 rounded-2xl border border-zinc-200 px-4 text-xl tracking-wider focus:outline-none focus:ring-2 focus:ring-zinc-900/10"
      />
      <Botao tamanho="lg" type="submit">
        Confirmar
      </Botao>
    </form>
  );
}

/** Conduz uma transação do início ao fim. */
export function DialogoTef({ pedido, aoAprovada, aoFechar }: { pedido: PedidoTefTela; aoAprovada: (t: TransacaoTef) => void; aoFechar: () => void }) {
  const qc = useQueryClient();
  const [id, setId] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const comecou = useRef(false);
  const avisou = useRef(false);
  const iniciar = async () => {
    setErro(null);
    setId(null);
    avisou.current = false;
    try {
      const r = await api<{ id: string }>("POST", "/v1/tef/transacoes", pedido);
      setId(r.id);
    } catch (e) {
      setErro(e instanceof ErroApi ? e.message : "Não deu para falar com o TEF.");
    }
  };
  useEffect(() => {
    if (comecou.current) return;
    comecou.current = true;
    void iniciar();
  }, []);
  const t = useQuery({
    queryKey: ["tef", id],
    queryFn: () => api<TransacaoTef>("GET", `/v1/tef/transacoes/${id}`),
    enabled: !!id,
    refetchInterval: (q) => (q.state.data && FINAIS.includes(q.state.data.status) ? false : 400),
    // pagamento em andamento: segue consultando mesmo com a janela em segundo plano (ex.: a janela do PayGo por cima)
    refetchIntervalInBackground: true,
  });
  const x = t.data;
  useEffect(() => {
    if (x?.qrcode) void QRCode.toDataURL(x.qrcode, { margin: 1, width: 280 }).then(setQr);
    else setQr(null);
  }, [x?.qrcode]);
  useEffect(() => {
    if (x && (x.status === "aprovada" || x.status === "confirmada") && !avisou.current) {
      avisou.current = true;
      void qc.invalidateQueries({ queryKey: ["tef-pendentes"] });
      const tm = setTimeout(() => aoAprovada(x), 900);
      return () => clearTimeout(tm);
    }
  }, [x?.status]);
  const responder = async (r: string | null) => {
    if (!x?.pergunta) return;
    await api("POST", `/v1/tef/transacoes/${x.id}/responder`, { pergunta_id: x.pergunta.id, resposta: r }).catch(() => undefined);
    void t.refetch();
  };
  const cancelar = async () => {
    if (id && x && !FINAIS.includes(x.status)) await api("POST", `/v1/tef/transacoes/${id}/cancelar`).catch(() => undefined);
    else aoFechar();
  };
  const final = !!x && FINAIS.includes(x.status);
  const ok = x?.status === "aprovada" || x?.status === "confirmada";

  return (
    <div role="dialog" aria-modal="true" aria-label="Pagamento no pinpad" className="fixed inset-0 z-[60] grid place-items-center bg-zinc-950/60 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md overflow-hidden rounded-3xl bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-zinc-100 px-6 py-4">
          <p className="flex items-center gap-2 text-[15px] font-semibold">
            <CreditCard className="size-5" aria-hidden /> {pedido.operacao === "administrativa" ? "TEF: administrativo" : pedido.operacao === "cancelamento" ? "Cancelar no cartão" : "Pagamento no pinpad"}
          </p>
          {pedido.valor ? <span className="text-lg font-bold tabular-nums">{reais(pedido.valor)}</span> : null}
        </div>
        <div className="flex min-h-[220px] flex-col gap-5 px-6 py-6">
          {erro && <Aviso>{erro}</Aviso>}
          {!erro && !x && (
            <p className="flex items-center gap-2 text-lg text-zinc-600">
              <Loader2 className="size-5 animate-spin" aria-hidden /> Falando com o TEF…
            </p>
          )}
          {x && !final && (
            <>
              <p aria-live="polite" className="whitespace-pre-line text-center text-2xl font-bold leading-snug tracking-tight">
                {x.pergunta ? x.pergunta.texto : (x.mensagem ?? "Aguarde…")}
              </p>
              {qr && <img src={qr} alt="QR Code do Pix" className="mx-auto size-64 rounded-xl" />}
              {x.pergunta && <Pergunta key={x.pergunta.id} p={x.pergunta} aoResponder={(r) => void responder(r)} />}
              {!x.pergunta && !qr && <Loader2 className="mx-auto size-8 animate-spin text-zinc-400" aria-hidden />}
            </>
          )}
          {x && final && (
            <div className="flex flex-col items-center gap-3 text-center">
              {ok ? <CircleCheck className="size-14 text-emerald-600" aria-hidden /> : <XCircle className="size-14 text-red-600" aria-hidden />}
              <p className="text-2xl font-bold">{ok ? "Aprovada" : x.status === "cancelada" ? "Cancelada" : x.status === "desfeita" ? "Desfeita" : "Não aprovada"}</p>
              <p className="text-[15px] text-zinc-600">
                {x.mensagem}
                {ok && x.bandeira ? ` · ${x.bandeira}` : ""}
                {ok && x.autorizacao ? ` · aut. ${x.autorizacao}` : ""}
              </p>
            </div>
          )}
        </div>
        <div className="flex gap-3 border-t border-zinc-100 px-6 py-4">
          {(!final || !x) && !erro && (
            <Botao tamanho="lg" variante="secundario" className="w-full" onClick={() => void cancelar()}>
              Cancelar
            </Botao>
          )}
          {(erro || (final && !ok)) && (
            <>
              <Botao tamanho="lg" variante="secundario" className="flex-1" onClick={aoFechar}>
                Fechar
              </Botao>
              {pedido.operacao !== "cancelamento" && (
                <Botao tamanho="lg" className="flex-1" onClick={() => void iniciar()}>
                  Tentar de novo
                </Botao>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/** Pagamento no cartão aprovado e não confirmado neste caixa: resolver antes de vender de novo. */
export function TefPendentes() {
  const qc = useQueryClient();
  const cfg = useTefConfig();
  const q = useQuery({ queryKey: ["tef-pendentes"], queryFn: () => api<{ id: string; valor: number | null; forma: string | null; nsu: string | null; bandeira: string | null; momento: number; venda_id: string | null }[]>("GET", "/v1/tef/pendentes"), enabled: !!cfg.data?.config?.ativo, refetchInterval: 30_000 });
  const [ocupado, setOcupado] = useState<string | null>(null);
  const acao = async (id: string, caminho: "confirmar" | "desfazer") => {
    setOcupado(id);
    await api("POST", `/v1/tef/transacoes/${id}/${caminho}`, caminho === "desfazer" ? { motivo: "operador" } : {}).catch(() => undefined);
    setOcupado(null);
    void qc.invalidateQueries({ queryKey: ["tef-pendentes"] });
  };
  if (!q.data?.length) return null;
  return (
    <div className="mb-3 flex flex-col gap-2 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-[15px] text-amber-950">
      <p className="font-semibold">Pagamento no cartão sem conclusão neste caixa</p>
      {q.data.map((p) => (
        <div key={p.id} className="flex flex-wrap items-center justify-between gap-3">
          <span>
            {reais(p.valor ?? 0)} · {p.bandeira ?? p.forma ?? "cartão"} · NSU {p.nsu ?? "?"} · {new Date(p.momento).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}
            <span className="block text-sm text-amber-800">Confira em Vendas: se a venda foi gravada, confirme; se não foi, desfaça (o cliente não paga sem levar).</span>
          </span>
          <span className="flex gap-2">
            <Botao variante="secundario" carregando={ocupado === p.id} onClick={() => void acao(p.id, "desfazer")}>
              Desfazer
            </Botao>
            <Botao carregando={ocupado === p.id} onClick={() => void acao(p.id, "confirmar")}>
              Confirmar
            </Botao>
          </span>
        </div>
      ))}
    </div>
  );
}

/** Tela Vendas: pagamentos no cartão (pinpad) da venda, com o estorno pelo TEF (mesmo terminal, mesmo dia). */
export function EstornoTef({ vendaId }: { vendaId: string }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["tef-venda", vendaId], queryFn: () => api<{ id: string; valor: number | null; forma: string | null; nsu: string | null; bandeira: string | null; momento: number; estornado: boolean }[]>("GET", `/v1/tef/venda/${vendaId}`), retry: false });
  const [estornar, setEstornar] = useState<{ valor: number; nsu: string; momento: number } | null>(null);
  if (!q.data?.length) return null;
  return (
    <div className="flex flex-col gap-2 rounded-2xl border border-zinc-200 p-4 text-[15px]">
      <p className="font-semibold">Pago no pinpad (TEF)</p>
      {q.data.map((t) => (
        <div key={t.id} className="flex flex-wrap items-center justify-between gap-3">
          <span>
            {reais(t.valor ?? 0)} · {t.bandeira ?? t.forma ?? "cartão"} · NSU {t.nsu ?? "?"}
            {t.estornado && <span className="ml-2 rounded-full bg-zinc-100 px-2 py-0.5 text-xs font-semibold text-zinc-600">estornado</span>}
          </span>
          {!t.estornado && t.nsu && (
            <Botao variante="secundario" onClick={() => setEstornar({ valor: t.valor ?? 0, nsu: t.nsu!, momento: t.momento })}>
              Estornar no cartão
            </Botao>
          )}
        </div>
      ))}
      <p className="text-sm text-zinc-500">O estorno no cartão sai no mesmo caixa e no mesmo dia da venda. Cancele a venda também, para o estoque voltar.</p>
      {estornar && (
        <DialogoTef
          pedido={{ operacao: "cancelamento", valor: estornar.valor, original: { nsu: estornar.nsu, data: new Date(estornar.momento).toLocaleDateString("pt-BR").replace(/\D/g, ""), valor: estornar.valor }, venda_id: vendaId }}
          aoFechar={() => (setEstornar(null), void qc.invalidateQueries({ queryKey: ["tef-venda", vendaId] }))}
          aoAprovada={(t) => {
            void (t.status === "aprovada" ? api("POST", `/v1/tef/transacoes/${t.id}/confirmar`, { venda_id: vendaId }) : Promise.resolve()).finally(() => {
              setEstornar(null);
              void qc.invalidateQueries({ queryKey: ["tef-venda", vendaId] });
            });
          }}
        />
      )}
    </div>
  );
}
