import { ReceberAgora } from "../ui/ReceberAgora";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeftRight, BellRing, Check, ChevronLeft, Plus, Receipt, Send, X } from "lucide-react";
import { useState } from "react";
import { api, ErroApi } from "../api";
import { cn } from "../ui/base";
import { reais } from "../ui/numeros";
import { useContextoIa } from "../ia/contexto";
import { ListaCardapio, RevisaoSacola } from "./Cardapio";
import { MesasQr } from "./MesasQr";
import { contarItens, haQuanto, itensParaApi, qtdTela, totalSacola, type GrupoCardapio, type Sacola } from "./sacola";

export interface MesaResumo {
  id: string;
  numero: number;
  nome: string | null;
  area: string | null;
  ativa: boolean;
  token_qr: string;
  situacao: "livre" | "ocupada" | "conta";
  comanda_id: string | null;
  aberta_em: number | null;
  total: number;
  prontos: number;
  chamados: { id: string; tipo: string; momento: number }[];
}
interface ItemComanda {
  id: string;
  descricao: string;
  quantidade: number;
  total: number;
  obs: string | null;
  setor: string | null;
  status: string;
  canal: string;
  momento: number;
}
interface Comanda {
  /** número do cartão físico (comanda de padaria/self-service) */
  cartao?: string | null;
  id: string;
  numero: number;
  status: string;
  cliente_nome: string | null;
  mesa: { numero: number; nome: string | null } | null;
  pessoas: number | null;
  itens: ItemComanda[];
  subtotal: number;
  taxa_servico: number;
  total_com_taxa: number;
}

const COR: Record<MesaResumo["situacao"], string> = {
  livre: "border-zinc-200 bg-white text-zinc-900",
  ocupada: "border-zinc-900 bg-zinc-900 text-white",
  conta: "border-amber-400 bg-amber-50 text-amber-950",
};
const STATUS_ITEM: Record<string, { nome: string; cls: string }> = {
  pendente: { nome: "Na fila", cls: "bg-zinc-100 text-zinc-700" },
  preparo: { nome: "Preparando", cls: "bg-sky-50 text-sky-800" },
  pronto: { nome: "Pronto p/ levar", cls: "bg-emerald-100 text-emerald-800" },
  entregue: { nome: "Entregue", cls: "bg-zinc-50 text-zinc-500" },
  cancelado: { nome: "Cancelado", cls: "bg-red-50 text-red-700 line-through" },
};
const FORMAS_RAPIDAS = [
  ["pix", "Pix"],
  ["cartao_credito", "Crédito"],
  ["cartao_debito", "Débito"],
  ["dinheiro", "Dinheiro"],
] as const;
/** Divide o total em partes iguais; os centavos que sobram vão para as primeiras pessoas. */
export function dividirConta(total: number, pessoas: number): number[] {
  const n = Math.max(1, Math.floor(pessoas));
  const base = Math.floor(total / n);
  const resto = total - base * n;
  return Array.from({ length: n }, (_, i) => base + (i < resto ? 1 : 0));
}

const MOTIVOS = ["Pediu errado", "Cliente desistiu", "Demorou demais", "Lançado em dobro"];

/** Ordena mesas: chamados e pedidos de conta primeiro, depois prontos, depois o número. */
export function ordenarMesas(m: MesaResumo[]): MesaResumo[] {
  const peso = (x: MesaResumo) => (x.chamados.length ? 0 : x.situacao === "conta" ? 1 : x.prontos ? 2 : 3);
  return [...m].filter((x) => x.ativa).sort((a, b) => peso(a) - peso(b) || a.numero - b.numero);
}

/** Visão do garçom (spec 67 §21.6): mesas em blocos grandes; toque abre a mesa para lançar, entregar, cobrar ou trocar. */
export function Garcom() {
  const qc = useQueryClient();
  const mesas = useQuery({
    queryKey: ["mesas"],
    queryFn: () => api<MesaResumo[]>("GET", "/v1/mesas"),
    refetchInterval: 5000,
  });
  const [aberta, setAberta] = useState<MesaResumo | null>(null);
  const [cartaoAberto, setCartaoAberto] = useState<string | null>(null);
  const [aba, setAba] = useState<"mesas" | "comandas" | "qr">("mesas");
  const [cartao, setCartao] = useState("");
  const lista = ordenarMesas(mesas.data ?? []);
  const balcao = useQuery({
    queryKey: ["comandas-balcao"],
    queryFn: () => api<Comanda[]>("GET", "/v1/comandas"),
    refetchInterval: 5000,
  });
  const chamando = lista.filter((m) => m.chamados.length);
  useContextoIa({
    tela: "mesas_comandas",
    titulo: "Mesas",
    dados: {
      mesas: lista.map((m) => ({
        mesa: m.numero,
        situacao: m.situacao,
        total: m.total,
        prontos: m.prontos,
        chamados: m.chamados.map((c) => c.tipo),
      })),
    },
    sugestoes: ["Quais mesas estão esperando há mais tempo?", "Quanto tem em aberto nas mesas agora?", "Como junto duas mesas?"],
  });
  if (aberta)
    return (
      <MesaAberta
        mesa={aberta}
        todas={lista}
        {...(cartaoAberto ? { cartao: cartaoAberto } : {})}
        aoVoltar={() => (setAberta(null), setCartaoAberto(null), void qc.invalidateQueries({ queryKey: ["mesas"] }), void qc.invalidateQueries({ queryKey: ["comandas-balcao"] }))}
      />
    );
  /** Abre a comanda de um cartão (a que já existe ou uma nova, criada no primeiro lançamento). */
  const abrirCartao = (n: string) => {
    const num = n.replace(/\D/g, "").replace(/^0+(?=\d)/, "");
    if (!num) return;
    const ja = (balcao.data ?? []).find((c) => c.cartao === num);
    setCartao("");
    setCartaoAberto(num);
    setAberta({ id: "", numero: Number(num), nome: `Cartão ${num}`, area: null, ativa: true, token_qr: "", situacao: ja ? "ocupada" : "livre", comanda_id: ja?.id ?? null, aberta_em: null, total: ja?.subtotal ?? 0, prontos: 0, chamados: [] });
  };
  const cartoes = (balcao.data ?? []).filter((c) => c.cartao);
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[28px] font-bold tracking-tight">Mesas</h1>
          <p className="text-[15px] text-zinc-500">Toque na mesa para lançar, entregar ou fechar a conta.</p>
        </div>
        <div className="flex gap-1 rounded-2xl bg-zinc-100 p-1">
          {(
            [
              ["mesas", "Mesas"],
              ["comandas", "Comandas"],
              ["qr", "QR das mesas"],
            ] as const
          ).map(([v, n]) => (
            <button key={v} type="button" onClick={() => setAba(v)} className={cn("h-11 rounded-xl px-5 text-sm font-medium", aba === v ? "bg-white shadow-sm" : "text-zinc-600")}>
              {n}
            </button>
          ))}
        </div>
      </div>
      {aba === "qr" ? (
        <MesasQr mesas={mesas.data ?? []} aoMudar={() => void qc.invalidateQueries({ queryKey: ["mesas"] })} />
      ) : aba === "comandas" ? (
        <section className="flex flex-col gap-5">
          <form
            className="flex gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              abrirCartao(cartao);
            }}
          >
            <input
              aria-label="Número do cartão"
              autoFocus
              inputMode="numeric"
              placeholder="Bipe ou digite o número do cartão"
              value={cartao}
              onChange={(e) => setCartao(e.target.value.replace(/\D/g, ""))}
              className="h-14 min-w-0 flex-1 rounded-2xl border border-zinc-200 px-5 text-xl font-semibold tabular-nums outline-none focus:border-zinc-400"
            />
            <button type="submit" disabled={!cartao} className="h-14 rounded-2xl bg-zinc-900 px-6 font-semibold text-white disabled:opacity-40">
              Abrir
            </button>
          </form>
          <p className="-mt-2 text-sm text-zinc-500">Padaria, self-service, balada: cada cliente com um cartão numerado. Lance pelo número; o caixa fecha pelo mesmo número.</p>
          <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 lg:grid-cols-6">
            {cartoes.map((cm) => (
              <button key={cm.id} type="button" aria-label={`Cartão ${cm.cartao}`} onClick={() => abrirCartao(cm.cartao!)} className="flex aspect-square flex-col items-center justify-center rounded-3xl border-2 border-zinc-900 bg-zinc-900 p-2 text-white shadow-xs active:scale-95">
                <span className="text-xs font-medium uppercase tracking-wider text-zinc-400">Cartão</span>
                <span className="text-[34px] font-bold leading-none tabular-nums">{cm.cartao}</span>
                <span className="mt-1 text-xs font-medium text-zinc-300">{reais(cm.subtotal)}</span>
              </button>
            ))}
          </div>
          {!cartoes.length && <div className="rounded-3xl border border-dashed border-zinc-300 p-10 text-center text-zinc-500">Nenhuma comanda aberta. Digite o número de um cartão para começar.</div>}
        </section>
      ) : (
        <>
          {chamando.length > 0 && (
            <div role="alert" className="flex flex-wrap items-center gap-2 rounded-2xl bg-amber-100 px-4 py-3 text-[15px] font-medium text-amber-950">
              <BellRing className="size-5" aria-hidden /> Chamando:{" "}
              {chamando.map((m) => `mesa ${m.numero} (${m.chamados.map((c) => (c.tipo === "conta" ? "conta" : "garçom")).join(", ")})`).join(" · ")}
            </div>
          )}
          <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 lg:grid-cols-6">
            {lista.map((m) => (
              <button
                key={m.id}
                type="button"
                aria-label={`Mesa ${m.nome ?? m.numero}`}
                onClick={() => setAberta(m)}
                className={cn("relative flex aspect-square flex-col items-center justify-center rounded-3xl border-2 p-2 shadow-xs transition-transform active:scale-95", COR[m.situacao])}
              >
                {m.chamados.length > 0 && (
                  <span className="absolute right-2 top-2 flex size-6 animate-pulse items-center justify-center rounded-full bg-amber-500 text-white">
                    <BellRing className="size-3.5" aria-hidden />
                  </span>
                )}
                {m.prontos > 0 && <span className="absolute left-2 top-2 rounded-full bg-emerald-500 px-2 text-xs font-bold text-white">{m.prontos}</span>}
                <span className="text-[34px] font-bold leading-none tabular-nums">{m.nome ?? m.numero}</span>
                <span className={cn("mt-1 text-xs font-medium", m.situacao === "ocupada" ? "text-zinc-300" : "text-zinc-500")}>
                  {m.situacao === "livre" ? "Livre" : m.situacao === "conta" ? "Pediu a conta" : reais(m.total)}
                </span>
                {m.aberta_em && <span className={cn("text-[11px]", m.situacao === "ocupada" ? "text-zinc-400" : "text-zinc-500")}>{haQuanto(m.aberta_em)}</span>}
              </button>
            ))}
          </div>
          {(balcao.data ?? []).some((c) => !c.cartao) && (
            <section className="flex flex-col gap-3">
              <h2 className="text-lg font-semibold">Balcão e totem</h2>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                {balcao.data!.filter((c) => !c.cartao).map((cm) => {
                  const prontos = cm.itens.filter((i) => i.status === "pronto").length;
                  return (
                    <button
                      key={cm.id}
                      type="button"
                      aria-label={`Senha ${cm.numero}`}
                      onClick={() =>
                        setAberta({
                          id: "",
                          numero: cm.numero,
                          nome: `Senha ${cm.numero}`,
                          area: null,
                          ativa: true,
                          token_qr: "",
                          situacao: "ocupada",
                          comanda_id: cm.id,
                          aberta_em: null,
                          total: cm.subtotal,
                          prontos,
                          chamados: [],
                        })
                      }
                      className="relative flex flex-col items-start gap-1 rounded-3xl border-2 border-zinc-200 bg-white p-4 text-left shadow-xs active:scale-[.98]"
                    >
                      {prontos > 0 && <span className="absolute right-3 top-3 rounded-full bg-emerald-500 px-2 text-xs font-bold text-white">{prontos} pronto</span>}
                      <span className="text-xs font-medium uppercase tracking-wider text-zinc-500">Senha</span>
                      <span className="text-3xl font-bold leading-none tabular-nums">{cm.numero}</span>
                      <span className="truncate text-sm text-zinc-600">{cm.cliente_nome ?? "Balcão"}</span>
                      <span className="text-sm font-semibold tabular-nums">{reais(cm.subtotal)}</span>
                    </button>
                  );
                })}
              </div>
            </section>
          )}
          {mesas.isSuccess && lista.length === 0 && (
            <div className="rounded-3xl border border-dashed border-zinc-300 p-10 text-center text-zinc-500">
              Nenhuma mesa ainda.{" "}
              <button type="button" onClick={() => setAba("qr")} className="font-medium text-zinc-900 underline underline-offset-4">
                Criar mesas
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function MesaAberta({ mesa, todas, aoVoltar, cartao }: { mesa: MesaResumo; todas: MesaResumo[]; aoVoltar: () => void; cartao?: string }) {
  const qc = useQueryClient();
  const [modo, setModo] = useState<"conta" | "lancar" | "revisar" | "fechar" | "trocar">(mesa.comanda_id ? "conta" : "lancar");
  const [sacola, setSacola] = useState<Sacola>([]);
  const [cancelar, setCancelar] = useState<ItemComanda | null>(null);
  const [taxa, setTaxa] = useState(true);
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const [comandaId, setComandaId] = useState(mesa.comanda_id);
  // a mesa ao vivo (chamados e prontos mudam enquanto a tela está aberta)
  const mesasVivas = useQuery({
    queryKey: ["mesas"],
    queryFn: () => api<MesaResumo[]>("GET", "/v1/mesas"),
    refetchInterval: 5000,
  });
  const viva = mesasVivas.data?.find((m) => m.id === mesa.id) ?? mesa;
  const cardapio = useQuery({
    queryKey: ["cardapio"],
    queryFn: () => api<GrupoCardapio[]>("GET", "/v1/cardapio"),
    staleTime: 60_000,
  });
  const comanda = useQuery({
    queryKey: ["comanda", comandaId],
    queryFn: () => api<Comanda>("GET", `/v1/comandas/${comandaId}`),
    enabled: !!comandaId,
    refetchInterval: 5000,
  });
  const erro = (e: unknown, padrao: string) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : padrao });
  const recarregar = () => {
    void qc.invalidateQueries({ queryKey: ["comanda", comandaId] });
    void qc.invalidateQueries({ queryKey: ["mesas"] });
  };
  const lancar = useMutation({
    mutationFn: () =>
      mesa.id
        ? api<Comanda>("POST", `/v1/mesas/${mesa.id}/itens`, {
            itens: itensParaApi(sacola),
          })
        : cartao && !comandaId
          ? api<Comanda>("POST", `/v1/comandas/cartao/${cartao}/itens`, { itens: itensParaApi(sacola) })
          : api<Comanda>("POST", `/v1/comandas/${comandaId}/itens`, {
            itens: itensParaApi(sacola),
          }),
    onSuccess: (c) => {
      setSacola([]);
      setComandaId(c.id);
      qc.setQueryData(["comanda", c.id], c);
      setModo("conta");
      setMsg({ tipo: "ok", texto: "Enviado para a produção." });
      void qc.invalidateQueries({ queryKey: ["mesas"] });
    },
    onError: (e) => erro(e, "Não foi possível lançar."),
  });
  const entregar = useMutation({
    mutationFn: (item: string) => api("POST", `/v1/comandas/${comandaId}/itens/${item}/entregue`),
    onSuccess: recarregar,
  });
  const cancelarItem = useMutation({
    mutationFn: (motivo: string) =>
      api("POST", `/v1/comandas/${comandaId}/itens/${cancelar!.id}/cancelar`, {
        motivo,
      }),
    onSuccess: () => (setCancelar(null), recarregar()),
    onError: (e) => erro(e, "Não foi possível cancelar."),
  });
  const atender = useMutation({
    mutationFn: (id: string) => api("POST", `/v1/chamados/${id}/atender`),
    onSuccess: recarregar,
  });
  const trocar = useMutation({
    mutationFn: (destino: string) =>
      api<Comanda>("POST", `/v1/comandas/${comandaId}/transferir`, {
        mesa_id: destino,
      }),
    onSuccess: () => (setMsg(null), aoVoltar()),
    onError: (e) => erro(e, "Não foi possível trocar de mesa."),
  });
  // só alguns itens vão para a outra mesa (vazio = a conta inteira)
  const [mover, setMover] = useState<string[]>([]);
  const moverItens = useMutation({
    mutationFn: (destino: string) => api<{ origem: Comanda | null }>("POST", `/v1/comandas/${comandaId}/itens/transferir`, { itens: mover, mesa_id: destino }),
    onSuccess: (r) => (setMover([]), r.origem ? (setMsg(null), setModo("conta"), void qc.invalidateQueries({ queryKey: ["comanda", comandaId] }), void qc.invalidateQueries({ queryKey: ["mesas"] })) : aoVoltar()),
    onError: (e) => erro(e, "Não foi possível passar os itens."),
  });
  const total = comanda.data ? (taxa ? comanda.data.total_com_taxa : comanda.data.subtotal) : 0;
  const [pessoas, setPessoas] = useState(1);
  const [pagos, setPagos] = useState<{ forma: string; valor: number }[]>([]);
  const partes = dividirConta(total, pessoas);
  const proxima = partes[pagos.length] ?? 0;
  const fechar = useMutation({
    mutationFn: (pagamentos: { forma: string; valor: number }[]) =>
      api("POST", `/v1/comandas/${comandaId}/fechar`, {
        pagamentos,
        taxa_servico: taxa,
      }),
    onSuccess: () => (void qc.invalidateQueries({ queryKey: ["comandas-balcao"] }), aoVoltar()),
    onError: (e) => erro(e, "Não foi possível fechar a conta."),
  });
  /** Paga a parte da vez; na última, fecha a conta com todas as formas. */
  function pagarParte(forma: string) {
    setMsg(null);
    const novos = [...pagos, { forma, valor: proxima }];
    if (novos.length >= pessoas) fechar.mutate(novos);
    else setPagos(novos);
  }
  const c = comanda.data;
  const prontos = c?.itens.filter((i) => i.status === "pronto") ?? [];

  return (
    <div className="flex min-h-[calc(100dvh-5rem)] flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <button type="button" onClick={aoVoltar} className="flex h-12 items-center gap-1 rounded-2xl pr-3 text-[16px] font-medium text-zinc-700 active:bg-zinc-100">
          <ChevronLeft className="size-6" aria-hidden /> Mesas
        </button>
        <div className="text-right">
          <div className="text-2xl font-bold tracking-tight">{mesa.id ? `Mesa ${mesa.nome ?? mesa.numero}` : mesa.nome}</div>
          {c && (
            <div className="text-sm text-zinc-500">
              Comanda {c.numero} · {reais(c.subtotal)}
            </div>
          )}
        </div>
      </div>
      {msg && (
        <div role="status" className={cn("rounded-2xl px-4 py-3 text-[15px] font-medium", msg.tipo === "ok" ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-800")}>
          {msg.texto}
        </div>
      )}
      {viva.chamados.map((ch) => (
        <button
          key={ch.id}
          type="button"
          onClick={() => atender.mutate(ch.id)}
          className="flex h-14 items-center justify-between rounded-2xl bg-amber-100 px-4 text-[15px] font-semibold text-amber-950 active:scale-[.99]"
        >
          <span className="flex items-center gap-2">
            <BellRing className="size-5" aria-hidden /> {ch.tipo === "conta" ? "Pediu a conta" : "Chamou o garçom"} {haQuanto(ch.momento)}
          </span>
          <span className="text-sm font-medium">Toque quando atender</span>
        </button>
      ))}

      {modo === "conta" && (
        <>
          {prontos.length > 0 && (
            <div className="rounded-2xl bg-emerald-50 p-3">
              <div className="mb-2 px-1 text-sm font-semibold text-emerald-900">Prontos para levar</div>
              <div className="flex flex-col gap-2">
                {prontos.map((i) => (
                  <button
                    key={i.id}
                    type="button"
                    onClick={() => entregar.mutate(i.id)}
                    className="flex h-14 items-center justify-between rounded-xl bg-white px-4 text-left shadow-xs active:scale-[.99]"
                  >
                    <span className="font-medium">
                      {qtdTela(i.quantidade)}× {i.descricao}
                    </span>
                    <span className="flex items-center gap-1 text-sm font-semibold text-emerald-700">
                      <Check className="size-4" aria-hidden /> Entreguei
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="rounded-2xl border border-zinc-200 bg-white">
            {(c?.itens ?? []).map((i) => {
              const st = STATUS_ITEM[i.status] ?? {
                nome: i.status,
                cls: "bg-zinc-100",
              };
              return (
                <div key={i.id} className="flex items-center gap-3 border-b border-zinc-100 px-4 py-3 last:border-0">
                  <div className="min-w-0 flex-1">
                    <div className={cn("text-[15px] font-medium", i.status === "cancelado" && "text-zinc-400 line-through")}>
                      {qtdTela(i.quantidade)}× {i.descricao}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500">
                      <span className={cn("rounded-full px-2 py-0.5 font-medium", st.cls)}>{st.nome}</span>
                      {i.canal === "qr" && <span>pelo QR</span>}
                      {i.obs && <span>· {i.obs}</span>}
                    </div>
                  </div>
                  <span className="shrink-0 tabular-nums text-[15px]">{reais(i.total)}</span>
                  {i.status !== "cancelado" && i.status !== "entregue" && (
                    <button
                      type="button"
                      aria-label={`Cancelar ${i.descricao}`}
                      onClick={() => setCancelar(i)}
                      className="flex size-10 items-center justify-center rounded-xl text-zinc-400 active:bg-red-50 active:text-red-600"
                    >
                      <X className="size-5" aria-hidden />
                    </button>
                  )}
                </div>
              );
            })}
            {(!c || c.itens.length === 0) && <p className="px-4 py-6 text-center text-zinc-500">Mesa sem pedido.</p>}
          </div>
          {cancelar && (
            <div className="rounded-2xl border border-red-200 bg-red-50/60 p-4">
              <div className="mb-3 text-[15px] font-semibold">Cancelar {cancelar.descricao}? Por quê?</div>
              <div className="grid grid-cols-2 gap-2">
                {MOTIVOS.map((m) => (
                  <button
                    key={m}
                    type="button"
                    disabled={cancelarItem.isPending}
                    onClick={() => cancelarItem.mutate(m)}
                    className="h-12 rounded-xl border border-red-200 bg-white text-sm font-medium text-red-800 active:scale-[.98]"
                  >
                    {m}
                  </button>
                ))}
              </div>
              <button type="button" onClick={() => setCancelar(null)} className="mt-2 h-11 w-full rounded-xl text-sm font-medium text-zinc-600">
                Não cancelar
              </button>
            </div>
          )}
        </>
      )}

      {modo === "lancar" && <ListaCardapio grupos={cardapio.data ?? []} sacola={sacola} aoMudar={setSacola} grande />}
      {modo === "revisar" && <RevisaoSacola sacola={sacola} aoMudar={setSacola} />}

      {modo === "fechar" && c && (
        <div className="flex flex-col gap-3">
          <div className="rounded-2xl border border-zinc-200 bg-white p-4">
            <div className="flex justify-between text-[15px]">
              <span>Consumo</span>
              <span className="tabular-nums">{reais(c.subtotal)}</span>
            </div>
            <button type="button" disabled={pagos.length > 0} onClick={() => setTaxa(!taxa)} className="mt-3 flex h-12 w-full items-center justify-between rounded-xl bg-zinc-50 px-3 text-[15px]">
              <span>Serviço 10%</span>
              <span className={cn("rounded-full px-3 py-1 text-sm font-semibold", taxa ? "bg-zinc-900 text-white" : "bg-zinc-200 text-zinc-600")}>
                {taxa ? `${reais(c.taxa_servico)} · incluído` : "sem serviço"}
              </span>
            </button>
            <div className="mt-3 flex justify-between border-t border-zinc-200 pt-3 text-2xl font-bold">
              <span>Total</span>
              <span className="tabular-nums">{reais(total)}</span>
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <span className="text-sm font-medium text-zinc-600">Dividir a conta</span>
            <div className="grid grid-cols-6 gap-2" role="group" aria-label="Dividir a conta">
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <button
                  key={n}
                  type="button"
                  disabled={pagos.length > 0}
                  aria-label={n === 1 ? "Conta inteira" : `Dividir por ${n}`}
                  onClick={() => setPessoas(n)}
                  className={cn("h-14 rounded-2xl border-2 text-lg font-bold disabled:opacity-40", pessoas === n ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white")}
                >
                  {n === 1 ? "1" : `÷${n}`}
                </button>
              ))}
            </div>
            {pessoas > 1 && (
              <div className="rounded-2xl bg-amber-50 px-4 py-3 text-[15px]">
                <div className="flex justify-between font-semibold">
                  <span>
                    Pessoa {Math.min(pagos.length + 1, pessoas)} de {pessoas}
                  </span>
                  <span className="tabular-nums">{reais(proxima)}</span>
                </div>
                {pagos.length > 0 && <div className="mt-1 text-sm text-zinc-600">Já pagaram: {pagos.map((p) => `${reais(p.valor)} (${FORMAS_RAPIDAS.find(([f]) => f === p.forma)?.[1] ?? p.forma})`).join(", ")}</div>}
              </div>
            )}
          </div>
          <div className="rounded-2xl border border-zinc-200 bg-white p-4">
            <ReceberAgora
              key={pagos.length}
              valor={proxima}
              descricao={pessoas > 1 ? `Mesa ${mesa.numero} · pessoa ${pagos.length + 1}/${pessoas}` : `Mesa ${mesa.numero}`}
              origem={{ tipo: "comanda", ...(comandaId ? { id: comandaId } : {}) }}
              ocupado={fechar.isPending}
              textoBotao={pessoas > 1 && pagos.length + 1 < pessoas ? "Recebi" : "Fechar a conta:"}
              aoRecebido={(f) => pagarParte(f)}
            />
          </div>
        </div>
      )}

      {modo === "trocar" && (
        <div className="flex flex-col gap-3">
          <div className="text-[15px] text-zinc-600">
            {mover.length ? `Toque na mesa que vai receber ${mover.length === 1 ? "o item" : `os ${mover.length} itens`}.` : "Toque na mesa de destino. Se ela estiver ocupada, as contas se juntam. Para levar só alguns itens, escolha abaixo."}
          </div>
          {c && (
            <div className="flex flex-wrap gap-2" role="group" aria-label="Itens para levar">
              {c.itens
                .filter((i) => i.status !== "cancelado")
                .map((i) => (
                  <button
                    key={i.id}
                    type="button"
                    aria-pressed={mover.includes(i.id)}
                    onClick={() => setMover(mover.includes(i.id) ? mover.filter((x) => x !== i.id) : [...mover, i.id])}
                    className={cn("h-12 rounded-xl border-2 px-4 text-[15px] font-medium", mover.includes(i.id) ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white")}
                  >
                    {i.quantidade / 1000}× {i.descricao}
                  </button>
                ))}
            </div>
          )}
          <div className="grid grid-cols-4 gap-3 sm:grid-cols-6">
            {todas
              .filter((m) => m.id !== mesa.id)
              .map((m) => (
                <button
                  key={m.id}
                  type="button"
                  disabled={trocar.isPending || moverItens.isPending}
                  onClick={() => (mover.length ? moverItens.mutate(m.id) : trocar.mutate(m.id))}
                  className={cn("flex aspect-square flex-col items-center justify-center rounded-2xl border-2 text-2xl font-bold active:scale-95", COR[m.situacao])}
                >
                  {m.numero}
                  <span className="text-[11px] font-medium opacity-70">{mover.length ? "levar" : m.situacao === "livre" ? "livre" : "juntar"}</span>
                </button>
              ))}
          </div>
        </div>
      )}

      {/* sticky (e não fixed): o conteúdo anima com transform, que prende o fixed ao container */}
      <div className="sticky bottom-[var(--abas,0px)] z-20 -mx-4 mt-auto border-t border-zinc-200 bg-white/95 px-4 pb-[max(12px,env(safe-area-inset-bottom))] pt-3 backdrop-blur md:-mx-12 md:px-12">
        <div className="mx-auto grid max-w-3xl grid-cols-3 gap-2">
          {modo === "lancar" || modo === "revisar" ? (
            <>
              <button
                type="button"
                onClick={() => (setSacola([]), setModo(comandaId ? "conta" : "lancar"))}
                className="h-14 rounded-2xl border border-zinc-200 text-[15px] font-medium active:bg-zinc-50"
              >
                {comandaId ? "Voltar" : "Limpar"}
              </button>
              {modo === "lancar" ? (
                <button
                  type="button"
                  disabled={!sacola.length}
                  onClick={() => setModo("revisar")}
                  className="col-span-2 flex h-14 items-center justify-between rounded-2xl bg-zinc-900 px-5 text-[15px] font-semibold text-white disabled:opacity-40 active:scale-[.99]"
                >
                  <span>Revisar · {contarItens(sacola)}</span>
                  <span className="tabular-nums">{reais(totalSacola(sacola))}</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!sacola.length || lancar.isPending}
                  onClick={() => (setMsg(null), lancar.mutate())}
                  className="col-span-2 flex h-14 items-center justify-center gap-2 rounded-2xl bg-zinc-900 text-[15px] font-semibold text-white disabled:opacity-40 active:scale-[.99]"
                >
                  <Send className="size-5" aria-hidden /> {lancar.isPending ? "Enviando…" : "Mandar para a produção"}
                </button>
              )}
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => (setMsg(null), setModo("lancar"))}
                className="flex h-14 flex-col items-center justify-center rounded-2xl bg-zinc-900 text-sm font-semibold text-white active:scale-[.98]"
              >
                <Plus className="size-5" aria-hidden /> Lançar
              </button>
              <button
                type="button"
                disabled={!c || modo === "trocar"}
                onClick={() => (setMsg(null), setModo(modo === "fechar" ? "conta" : "fechar"))}
                className="flex h-14 flex-col items-center justify-center rounded-2xl border border-zinc-200 text-sm font-semibold disabled:opacity-40 active:bg-zinc-50"
              >
                <Receipt className="size-5" aria-hidden /> {modo === "fechar" ? "Ver itens" : "Fechar conta"}
              </button>
              <button
                type="button"
                disabled={!c || !mesa.id}
                onClick={() => (setMsg(null), setModo(modo === "trocar" ? "conta" : "trocar"))}
                className="flex h-14 flex-col items-center justify-center rounded-2xl border border-zinc-200 text-sm font-semibold disabled:opacity-40 active:bg-zinc-50"
              >
                <ArrowLeftRight className="size-5" aria-hidden /> {modo === "trocar" ? "Cancelar" : "Trocar mesa"}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
