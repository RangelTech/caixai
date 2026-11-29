import { NOME_STATUS_PEDIDO, lerPrazos, proximoStatus, type StatusPedido } from "@caixai/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CloudOff, Plus, Send } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, ErroApi } from "../api";
import { useSessao } from "../app";
import { enviarPendentes, guardar, lerFila } from "../pedidos/fila";
import { PinAutorizacao } from "../pdv/modais";
import { Aviso, Botao, Campo, Selo, Titulo, cn } from "../ui/base";
import { BuscaDaLista, Interruptor, Linha, Seletor, Vazio, useBusca } from "../ui/busca";
import { qtd, reais } from "../ui/numeros";
import { TelaCheia } from "../ui/painel";
import { dataBr } from "./Receber";
import { baixarArquivo } from "./Notas";
import { ReceberAgora } from "../ui/ReceberAgora";
import { EditorPedido, nomeForma, type ClienteMini, type Editor } from "./PedidoEditor";

export { EditorPedido, type ClienteMini, type Editor, type Linha, type ProdutoCat } from "./PedidoEditor";

interface Resumo {
  id: string;
  numero: number;
  status: string;
  total: number;
  momento: number;
  cliente: string | null;
  vendedor: string | null;
  validade?: string;
  pedido_id?: string | null;
  venda_id?: string | null;
  orcamento_id?: string | null;
  entrega?: boolean;
  previsto_para?: string | null;
}
interface Detalhe extends Omit<Resumo, "cliente"> {
  subtotal: number;
  desconto: number;
  observacao: string | null;
  endereco?: string | null;
  transporte?: "retira" | "entrega" | "transportadora";
  transportadora?: { id: string; nome: string; documento: string | null } | null;
  taxa_entrega?: number;
  volumes?: number | null;
  pagamento?: { forma: string; prazos?: number[] } | null;
  itens: { produto_id: string; descricao: string; unidade: string; quantidade: number; preco_unitario: number; desconto: number; total: number }[];
  cliente: ClienteMini | null;
  historico?: { para: string; momento: number; usuario: string | null }[];
}


const STATUS_ORC = [
  ["aberto", "Abertos"],
  ["aprovado", "Aprovados"],
  ["vencido", "Vencidos"],
  ["recusado", "Recusados"],
] as const;
const STATUS_PED: StatusPedido[] = ["aberto", "em_separacao", "pronto", "em_rota", "faturado", "entregue", "cancelado"];

/** Texto para mandar o orçamento pelo WhatsApp. */
export function textoWhatsApp(d: { numero: number; tipo: "orcamento" | "pedido"; itens: Detalhe["itens"]; total: number; validade?: string; empresa: string }): string {
  const linhas = d.itens.map((i) => `• ${qtd(i.quantidade, i.unidade !== "UN")} ${i.unidade} ${i.descricao} — ${reais(i.total)}`);
  return [`*${d.empresa}*`, `${d.tipo === "orcamento" ? "Orçamento" : "Pedido"} nº ${d.numero}`, "", ...linhas, "", `*Total: ${reais(d.total)}*`, ...(d.validade ? [`Válido até ${dataBr(d.validade)}`] : [])].join("\n");
}

export function Pedidos({ empresa }: { empresa: string }) {
  const qc = useQueryClient();
  const [aba, setAba] = useState<"pedidos" | "orcamentos">("pedidos");
  const [filtro, setFiltro] = useState<string>("aberto");
  const busca = useBusca();
  const pedidos = useQuery({ queryKey: ["pedidos", busca.q], queryFn: () => api<Resumo[]>("GET", `/v1/pedidos${busca.param ? `?${busca.param}` : ""}`) });
  const orcamentos = useQuery({ queryKey: ["orcamentos", busca.q], queryFn: () => api<Resumo[]>("GET", `/v1/orcamentos${busca.param ? `?${busca.param}` : ""}`) });
  const [aberto, setAberto] = useState<{ tipo: "orcamento" | "pedido"; id: string } | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [pendentes, setPendentes] = useState(() => lerFila().length);

  // sobe o que ficou guardado sem sinal assim que a internet volta
  useEffect(() => {
    const enviar = async () => {
      const r = await enviarPendentes((tipo, corpo) => api("POST", tipo === "pedido" ? "/v1/pedidos" : "/v1/orcamentos", corpo));
      setPendentes(r.restantes);
      if (r.enviados) void qc.invalidateQueries();
    };
    void enviar();
    window.addEventListener("online", enviar);
    return () => window.removeEventListener("online", enviar);
  }, [qc]);

  const lista = aba === "pedidos" ? (pedidos.data ?? []) : (orcamentos.data ?? []);
  const contagem = useMemo(() => {
    const m = new Map<string, number>();
    for (const x of lista) m.set(x.status, (m.get(x.status) ?? 0) + 1);
    return m;
  }, [lista]);
  const visiveis = lista.filter((x) => x.status === filtro);
  const opcoes = aba === "pedidos" ? STATUS_PED.map((s) => [s, NOME_STATUS_PEDIDO[s]] as const) : STATUS_ORC;

  const novo = (tipo: "orcamento" | "pedido") => setEditor({ tipo, cliente: null, linhas: [], desconto: null, entrega: false, endereco: "", observacao: "" });

  return (
    <>
      <Titulo
        titulo="Pedidos"
        descricao="Orçamento vira pedido, pedido vira venda."
        acao={
          <div className="flex flex-wrap gap-2">
            <Botao variante="secundario" onClick={() => novo("orcamento")}>
              <Plus className="size-4" aria-hidden /> Orçamento
            </Botao>
            <Botao onClick={() => novo("pedido")}>
              <Plus className="size-4" aria-hidden /> Pedido
            </Botao>
          </div>
        }
      />
      {pendentes > 0 && (
        <div className="mb-6 flex items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <span className="flex items-center gap-2">
            <CloudOff className="size-4" /> {pendentes} {pendentes === 1 ? "guardado" : "guardados"} sem internet. Sobe sozinho quando o sinal voltar.
          </span>
          <Botao variante="secundario" onClick={async () => setPendentes((await enviarPendentes((t, c) => api("POST", t === "pedido" ? "/v1/pedidos" : "/v1/orcamentos", c))).restantes)}>
            <Send className="size-4" /> Enviar agora
          </Botao>
        </div>
      )}
      <div className="mb-4 flex gap-1 rounded-xl bg-zinc-100 p-1 sm:w-fit">
        {(["pedidos", "orcamentos"] as const).map((a) => (
          <button key={a} onClick={() => (setAba(a), setFiltro("aberto"))} className={cn("flex-1 rounded-lg px-5 py-2 text-sm font-medium transition-all", aba === a ? "bg-white shadow-sm" : "text-zinc-600")}>
            {a === "pedidos" ? "Pedidos" : "Orçamentos"}
          </button>
        ))}
      </div>
      <BuscaDaLista busca={busca} />
      <div className="mb-6 flex gap-2 overflow-x-auto pb-1">
        {opcoes.map(([s, nome]) => (
          <button key={s} onClick={() => setFiltro(s)} className={cn("h-11 shrink-0 rounded-full border px-4 text-sm font-medium transition-all", filtro === s ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white text-zinc-700")}>
            {nome} <span className={cn("ml-1 tabular-nums", filtro === s ? "text-zinc-300" : "text-zinc-400")}>{contagem.get(s) ?? 0}</span>
          </button>
        ))}
      </div>
      <div className="flex flex-col gap-3">
        {visiveis.map((x) => (
          <Linha key={x.id} aoClicar={() => setAberto({ tipo: aba === "pedidos" ? "pedido" : "orcamento", id: x.id })}>
            <div className="min-w-0">
              <div className="truncate font-medium">
                {aba === "pedidos" ? "Pedido" : "Orçamento"} nº {x.numero}
                {x.cliente ? ` · ${x.cliente}` : ""}
              </div>
              <div className="truncate text-sm text-zinc-500">
                {x.vendedor}
                {x.validade ? ` · vale até ${dataBr(x.validade)}` : ""}
                {x.previsto_para ? ` · para ${dataBr(x.previsto_para)}` : ""}
                {x.entrega ? " · entrega" : ""}
              </div>
            </div>
            <span className="shrink-0 font-semibold tabular-nums">{reais(x.total)}</span>
          </Linha>
        ))}
        {visiveis.length === 0 && <Vazio>Nada aqui.</Vazio>}
      </div>

      {editor && <EditorPedido editor={editor} setEditor={setEditor} aoSalvar={(guardado) => (setEditor(null), guardado ? setPendentes(lerFila().length) : void qc.invalidateQueries())} />}
      {aberto && <DetalhePainel alvo={aberto} empresa={empresa} aoFechar={() => setAberto(null)} aoMudar={() => void qc.invalidateQueries()} aoIrPara={setAberto} />}
    </>
  );
}

const NOME_TRANSPORTE = { retira: "Retira no balcão", entrega: "Entrega da loja", transportadora: "Transportadora" } as const;

function DetalhePainel({ alvo, empresa, aoFechar, aoMudar, aoIrPara }: { alvo: { tipo: "orcamento" | "pedido"; id: string }; empresa: string; aoFechar: () => void; aoMudar: () => void; aoIrPara: (a: { tipo: "orcamento" | "pedido"; id: string }) => void }) {
  const { eu } = useSessao();
  // vendedor externo (força de vendas sem "Pedidos da equipe"): acompanha o pedido, mas faturar e andar com ele é do escritório
  const soVendedor = !eu.usuario.dono && eu.telas.includes("forca_vendas") && !eu.telas.includes("pedidos_equipe");
  const caminho = alvo.tipo === "pedido" ? "/v1/pedidos" : "/v1/orcamentos";
  const d = useQuery({ queryKey: [alvo.tipo, alvo.id], queryFn: () => api<Detalhe>("GET", `${caminho}/${alvo.id}`) });
  const venda = useQuery({ queryKey: ["venda", d.data?.venda_id], queryFn: () => api<{ nota: { id: string; modelo: number; status: string; numero?: number } | null }>("GET", `/v1/vendas/${d.data!.venda_id}`), enabled: !!d.data?.venda_id });
  const [acao, setAcao] = useState<null | "aprovar" | "faturar" | "cancelar">(null);
  const [entrega, setEntrega] = useState(false);
  const [endereco, setEndereco] = useState("");
  const [motivo, setMotivo] = useState("");
  const formaFat = useRef<string>("pix");
  const [parcelas, setParcelas] = useState(1);
  const [prazos, setPrazos] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);

  const executar = useMutation({
    mutationFn: async (oque: string): Promise<unknown> => {
      const v = d.data!;
      if (oque === "aprovar") return api<Detalhe>("POST", `/v1/orcamentos/${v.id}/aprovar`, { entrega, ...(entrega ? { endereco } : {}) });
      if (oque === "recusar") return api("POST", `/v1/orcamentos/${v.id}/recusar`, {});
      if (oque === "cancelar") return api("POST", `/v1/pedidos/${v.id}/status`, { para: "cancelado", motivo });
      if (oque === "nfe") return api("POST", `/v1/vendas/${v.venda_id}/nfe`, {});
      if (oque === "faturar") {
        const venc = new Date();
        venc.setDate(venc.getDate() + 30);
        const f = formaFat.current;
        const dias = f === "boleto" ? lerPrazos(prazos ?? (v.pagamento?.prazos?.join("/") || "30")) : null;
        if (f === "boleto" && !dias) throw new ErroApi(422, "prazos", "Prazos do boleto inválidos. Ex.: 30/60/90.");
        return api("POST", `/v1/pedidos/${v.id}/faturar`, {
          pagamentos: [{ forma: f, valor: v.total + (v.transporte === "entrega" ? (v.taxa_entrega ?? 0) : 0) }],
          ...(f === "crediario" ? { crediario: { parcelas, primeiro_vencimento: venc.toISOString().slice(0, 10) } } : {}),
          ...(dias ? { boleto: { prazos: dias } } : {}),
        });
      }
      return api("POST", `/v1/pedidos/${v.id}/status`, { para: oque });
    },
    onSuccess: (r, oque) => {
      setAcao(null);
      aoMudar();
      void d.refetch();
      void venda.refetch();
      if (oque === "aprovar") aoIrPara({ tipo: "pedido", id: (r as Detalhe).id });
      setMsg({ tipo: "ok", texto: oque === "faturar" ? "Pedido faturado: a venda foi gerada. Emita a nota quando quiser." : oque === "nfe" ? "NF-e enviada." : "Feito." });
    },
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não deu certo." }),
  });

  const v = d.data;
  const ehPedido = alvo.tipo === "pedido";
  const prox = v && ehPedido ? proximoStatus(v.status as StatusPedido, v.transporte ? v.transporte !== "retira" : !!v.entrega) : null;
  const zap = v ? `https://wa.me/${v.cliente?.telefone ? `55${v.cliente.telefone}` : ""}?text=${encodeURIComponent(textoWhatsApp({ numero: v.numero, tipo: alvo.tipo, itens: v.itens, total: v.total, ...(v.validade ? { validade: v.validade } : {}), empresa }))}` : "#";
  const taxa = v?.transporte === "entrega" ? (v.taxa_entrega ?? 0) : 0;
  const prazosPadrao = v?.pagamento?.prazos?.join("/") ?? "30";
  const passos: StatusPedido[] = v?.transporte === "retira" || (!v?.transporte && !v?.entrega) ? ["aberto", "em_separacao", "pronto", "faturado", "entregue"] : ["aberto", "em_separacao", "pronto", "faturado", "em_rota", "entregue"];
  const atual = v ? passos.indexOf(v.status as StatusPedido) : -1;

  return (
    <TelaCheia
      titulo={v ? `${ehPedido ? "Pedido" : "Orçamento"} nº ${v.numero}` : "Carregando…"}
      subtitulo={v ? `${v.cliente?.nome ?? "Sem cliente"} · ${reais(v.total + taxa)}` : undefined}
      aoFechar={aoFechar}
      acoes={
        v && (
          <>
            <a href={zap} target="_blank" rel="noreferrer" className="hidden h-11 items-center rounded-xl border border-zinc-200 bg-white px-4 text-sm font-medium hover:bg-zinc-50 sm:inline-flex">
              WhatsApp
            </a>
            <Botao variante="secundario" onClick={() => void baixarArquivo(`/v1/${ehPedido ? "pedidos" : "orcamentos"}/${v.id}?pdf=1`, "", true).catch(() => undefined)}>
              PDF
            </Botao>
            {!ehPedido && v.status === "aberto" && (
              <>
                <Botao variante="secundario" onClick={() => executar.mutate("recusar")}>
                  Recusar
                </Botao>
                <Botao onClick={() => setAcao("aprovar")}>Aprovar → pedido</Botao>
              </>
            )}
            {ehPedido && !soVendedor && ["aberto", "em_separacao", "pronto", "em_rota"].includes(v.status) && !v.venda_id && <Botao onClick={() => setAcao("faturar")}>Faturar</Botao>}
            {ehPedido && v.venda_id && !venda.data?.nota && (
              <Botao variante="secundario" carregando={executar.isPending && executar.variables === "nfe"} onClick={() => executar.mutate("nfe")}>
                Emitir NF-e
              </Botao>
            )}
          </>
        )
      }
    >
      {v && (
        <div className="mx-auto grid max-w-6xl gap-6 px-4 py-6 sm:px-8 lg:grid-cols-[minmax(0,1fr)_380px]">
          <div className="flex min-w-0 flex-col gap-6">
            {ehPedido && v.status !== "cancelado" && (
              <ol className="flex flex-wrap items-center gap-2" aria-label="Andamento">
                {passos.map((p, n) => (
                  <li key={p} className={cn("rounded-full px-3.5 py-1.5 text-sm font-medium", n < atual ? "bg-zinc-200 text-zinc-700" : n === atual ? "bg-zinc-900 text-white" : "bg-white text-zinc-400 ring-1 ring-zinc-200")}>
                    {NOME_STATUS_PEDIDO[p]}
                  </li>
                ))}
              </ol>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <Selo tom={v.status === "cancelado" || v.status === "recusado" ? "alerta" : "marca"}>{NOME_STATUS_PEDIDO[v.status as StatusPedido] ?? v.status}</Selo>
              {v.orcamento_id && (
                <button className="text-sm text-zinc-500 underline-offset-4 hover:underline" onClick={() => aoIrPara({ tipo: "orcamento", id: v.orcamento_id! })}>
                  veio do orçamento
                </button>
              )}
              {v.pedido_id && (
                <button className="text-sm text-zinc-500 underline-offset-4 hover:underline" onClick={() => aoIrPara({ tipo: "pedido", id: v.pedido_id! })}>
                  virou pedido
                </button>
              )}
              {v.venda_id && <span className="text-sm text-emerald-700">venda gerada</span>}
              {venda.data?.nota && (
                <span className="text-sm text-emerald-700">
                  · {venda.data.nota.modelo === 55 ? "NF-e" : venda.data.nota.modelo === 65 ? "NFC-e" : "nota"} {venda.data.nota.status}
                </span>
              )}
            </div>
            <div className="flex flex-col gap-3 rounded-2xl border border-zinc-200/80 bg-white p-5">
              {v.itens.map((i, n) => (
                <div key={n} className="flex justify-between gap-4 border-b border-zinc-100 pb-3 text-[15px] last:border-0 last:pb-0">
                  <span className="min-w-0">
                    {i.descricao}
                    <span className="block text-sm text-zinc-500">
                      {qtd(i.quantidade, i.unidade !== "UN")} {i.unidade} × {reais(i.preco_unitario)}
                      {i.desconto > 0 ? ` · desconto ${reais(i.desconto)}` : ""}
                    </span>
                  </span>
                  <span className="shrink-0 tabular-nums">{reais(i.total)}</span>
                </div>
              ))}
              <div className="flex flex-col gap-1 border-t border-zinc-200 pt-3 text-[15px]">
                {v.desconto > 0 && (
                  <div className="flex justify-between text-zinc-600">
                    <span>Desconto</span>
                    <span className="tabular-nums">- {reais(v.desconto)}</span>
                  </div>
                )}
                {taxa > 0 && (
                  <div className="flex justify-between text-zinc-600">
                    <span>Taxa de entrega</span>
                    <span className="tabular-nums">{reais(taxa)}</span>
                  </div>
                )}
                <div className="flex justify-between text-lg font-semibold">
                  <span>Total</span>
                  <span className="tabular-nums">{reais(v.total + taxa)}</span>
                </div>
              </div>
            </div>
            {v.historico && v.historico.length > 0 && (
              <ol className="flex flex-col gap-1 text-sm text-zinc-500">
                {v.historico.map((h, n) => (
                  <li key={n}>
                    {new Date(h.momento).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })} · {NOME_STATUS_PEDIDO[h.para as StatusPedido] ?? h.para}
                    {h.usuario ? ` · ${h.usuario}` : ""}
                  </li>
                ))}
              </ol>
            )}
          </div>

          <div className="flex min-w-0 flex-col gap-4">
            {msg && <Aviso tipo={msg.tipo === "ok" ? "ok" : "erro"}>{msg.texto}</Aviso>}
            {acao === "faturar" && (
              <div className="flex flex-col gap-4 rounded-2xl border border-zinc-900 bg-white p-5">
                <ReceberAgora
                  valor={v.total + taxa}
                  descricao={`Pedido ${v.numero}`}
                  origem={{ tipo: "pedido", id: v.id }}
                  clienteId={v.cliente?.id ?? null}
                  ocupado={executar.isPending}
                  textoBotao="Faturar"
                  formaInicial={v.pagamento?.forma}
                  outras={[
                    {
                      forma: "boleto",
                      nome: "Boleto",
                      detalhe: (
                        <Campo
                          rotulo="Prazos do boleto (dias)"
                          placeholder="30/60/90"
                          value={prazos ?? prazosPadrao}
                          onChange={(e) => setPrazos(e.target.value)}
                          ajuda={(() => {
                            const ds = lerPrazos(prazos ?? prazosPadrao);
                            return ds ? `${ds.length}x · boletos ficam "a emitir" até ligar o banco` : "Use dias crescentes separados por /";
                          })()}
                        />
                      ),
                    },
                    { forma: "crediario", nome: "Crediário", detalhe: <Seletor<number> rotulo="Parcelas" valor={parcelas} opcoes={[1, 2, 3, 4, 5, 6].map((n) => ({ valor: n, nome: `${n}x` }))} aoMudar={setParcelas} /> },
                  ]}
                  aoRecebido={(f) => ((formaFat.current = f), executar.mutate("faturar"))}
                />
                <Botao variante="fantasma" onClick={() => setAcao(null)}>
                  Voltar
                </Botao>
              </div>
            )}
            {acao === "aprovar" && (
              <div className="flex flex-col gap-4 rounded-2xl border border-zinc-200 bg-white p-5">
                <Interruptor rotulo="Entregar" marcado={entrega} aoMudar={setEntrega} />
                {entrega && <Campo rotulo="Endereço" value={endereco} onChange={(e) => setEndereco(e.target.value)} />}
                <div className="flex justify-end gap-2">
                  <Botao variante="secundario" onClick={() => setAcao(null)}>
                    Voltar
                  </Botao>
                  <Botao carregando={executar.isPending} onClick={() => executar.mutate("aprovar")}>
                    Virar pedido
                  </Botao>
                </div>
              </div>
            )}
            {acao === "cancelar" && (
              <div className="flex flex-col gap-3 rounded-2xl border border-red-200 bg-red-50 p-5">
                <Campo rotulo="Motivo" autoFocus value={motivo} onChange={(e) => setMotivo(e.target.value)} />
                <div className="flex justify-end gap-2">
                  <Botao variante="secundario" onClick={() => setAcao(null)}>
                    Voltar
                  </Botao>
                  <Botao variante="perigo" disabled={motivo.trim().length < 3} carregando={executar.isPending} onClick={() => executar.mutate("cancelar")}>
                    Cancelar pedido
                  </Botao>
                </div>
              </div>
            )}
            {!acao && ehPedido && (
              <div className="flex flex-col gap-2">
                {prox && prox !== "faturado" && !soVendedor && (
                  <Botao tamanho="lg" carregando={executar.isPending && executar.variables === prox} onClick={() => executar.mutate(prox)}>
                    {prox === "em_rota" ? "Saiu para entrega" : `→ ${NOME_STATUS_PEDIDO[prox]}`}
                  </Botao>
                )}
                {["pronto"].includes(v.status) && (v.transporte ?? (v.entrega ? "entrega" : "retira")) !== "retira" && (
                  <Botao variante="secundario" onClick={() => executar.mutate("em_rota")}>
                    Saiu para entrega (fatura na volta)
                  </Botao>
                )}
                {!["faturado", "entregue", "cancelado"].includes(v.status) && (
                  <Botao variante="perigo" onClick={() => setAcao("cancelar")}>
                    Cancelar pedido
                  </Botao>
                )}
              </div>
            )}
            <div className="flex flex-col gap-3 rounded-2xl border border-zinc-200/80 bg-white p-5 text-[15px]">
              <div>
                <div className="text-xs font-medium uppercase tracking-wide text-zinc-400">Cliente</div>
                <div className="font-medium">{v.cliente?.nome ?? "Sem cliente"}</div>
                {v.cliente?.telefone && <div className="text-sm text-zinc-500">{v.cliente.telefone}</div>}
              </div>
              {ehPedido && (
                <div>
                  <div className="text-xs font-medium uppercase tracking-wide text-zinc-400">Entrega</div>
                  <div>{NOME_TRANSPORTE[v.transporte ?? (v.entrega ? "entrega" : "retira")]}</div>
                  {v.transportadora && <div className="text-sm text-zinc-600">{v.transportadora.nome}</div>}
                  {v.endereco && <div className="text-sm text-zinc-500">{v.endereco}</div>}
                  {v.volumes ? <div className="text-sm text-zinc-500">{v.volumes} volume(s)</div> : null}
                  {v.previsto_para && <div className="text-sm text-zinc-500">Previsto para {dataBr(v.previsto_para)}</div>}
                </div>
              )}
              {ehPedido && v.pagamento && (
                <div>
                  <div className="text-xs font-medium uppercase tracking-wide text-zinc-400">Pagamento combinado</div>
                  <div>
                    {nomeForma(v.pagamento.forma)}
                    {v.pagamento.prazos?.length ? ` · ${v.pagamento.prazos.join("/")} dias` : ""}
                  </div>
                </div>
              )}
              {v.observacao && (
                <div>
                  <div className="text-xs font-medium uppercase tracking-wide text-zinc-400">Observação</div>
                  <div className="text-sm text-zinc-600">{v.observacao}</div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </TelaCheia>
  );
}
