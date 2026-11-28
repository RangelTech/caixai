import { NOME_FORMA, NOME_STATUS_PEDIDO, calcularVenda, precoNaQuantidade, proximoStatus, uuidv7, type StatusPedido } from "@caixai/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CloudOff, Minus, Plus, Send, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, ErroApi } from "../api";
import { enviarPendentes, guardar, lerFila } from "../pedidos/fila";
import { PinAutorizacao } from "../pdv/modais";
import { Aviso, Botao, Campo, Selo, Titulo, cn } from "../ui/base";
import { BuscaDaLista, CaixaBusca, Interruptor, Linha, Seletor, Vazio, useBusca } from "../ui/busca";
import { CampoDinheiro, qtd, reais, useAtrasado } from "../ui/numeros";
import { PainelLateral } from "../ui/painel";
import { dataBr } from "./Receber";
import { ReceberAgora } from "../ui/ReceberAgora";

export interface ProdutoCat {
  id: string;
  codigo: string;
  descricao: string;
  unidade: string;
  por_peso: boolean;
  preco: number;
  disponivel: number | null;
  preco_atacado?: number | null;
  atacado_min?: number | null;
}
export interface ClienteMini {
  id: string;
  nome: string;
  telefone: string | null;
}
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
  itens: { produto_id: string; descricao: string; unidade: string; quantidade: number; preco_unitario: number; desconto: number; total: number }[];
  cliente: ClienteMini | null;
  historico?: { para: string; momento: number; usuario: string | null }[];
}

export type Linha = { produto: ProdutoCat; quantidade: number };
export type Editor = { tipo: "orcamento" | "pedido"; cliente: ClienteMini | null; linhas: Linha[]; desconto: number | null; entrega: boolean; endereco: string; observacao: string };

const STATUS_ORC = [
  ["aberto", "Abertos"],
  ["aprovado", "Aprovados"],
  ["vencido", "Vencidos"],
  ["recusado", "Recusados"],
] as const;
const STATUS_PED: StatusPedido[] = ["aberto", "em_separacao", "pronto", "faturado", "entregue", "cancelado"];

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

export function EditorPedido({ editor, setEditor, aoSalvar }: { editor: Editor; setEditor: (e: Editor | null) => void; aoSalvar: (guardadoOffline: boolean) => void }) {
  const [buscaProd, setBuscaProd] = useState("");
  const [buscaCli, setBuscaCli] = useState("");
  const tp = useAtrasado(buscaProd);
  const tc = useAtrasado(buscaCli);
  const produtos = useQuery({ queryKey: ["catalogo", tp], queryFn: () => api<ProdutoCat[]>("GET", `/v1/pedidos/catalogo?q=${encodeURIComponent(tp)}`), enabled: tp.trim().length > 1 });
  const clientes = useQuery({ queryKey: ["clientes-busca", tc], queryFn: () => api<ClienteMini[]>("GET", `/v1/clientes?limite=8&q=${encodeURIComponent(tc)}`), enabled: tc.trim().length > 1 && !editor.cliente });
  const [erro, setErro] = useState<string | null>(null);
  const [pin, setPin] = useState<{ erro: string | null } | null>(null);
  const [enviando, setEnviando] = useState(false);

  const totais = useMemo(() => {
    if (!editor.linhas.length) return null;
    try {
      return calcularVenda(editor.linhas.map((l) => ({ precoUnitario: precoNaQuantidade(l.produto, l.quantidade), quantidade: l.quantidade })), editor.desconto ?? 0);
    } catch {
      return calcularVenda(editor.linhas.map((l) => ({ precoUnitario: precoNaQuantidade(l.produto, l.quantidade), quantidade: l.quantidade })));
    }
  }, [editor.linhas, editor.desconto]);

  const mudarQtd = (i: number, delta: number) => {
    const l = editor.linhas[i]!;
    const passo = l.produto.por_peso ? 500 : 1000;
    const q = l.quantidade + delta * passo;
    setEditor({ ...editor, linhas: q <= 0 ? editor.linhas.filter((_, n) => n !== i) : editor.linhas.map((x, n) => (n === i ? { ...x, quantidade: q } : x)) });
  };

  async function salvar(autorizacao?: { usuario_id: string; pin: string }) {
    setErro(null);
    if (!editor.linhas.length) return setErro("Adicione pelo menos um produto.");
    if (editor.entrega && !editor.endereco.trim()) return setErro("Informe o endereço da entrega.");
    const id = uuidv7();
    const corpo = {
      id,
      ...(editor.cliente ? { cliente_id: editor.cliente.id } : {}),
      itens: editor.linhas.map((l) => ({ produto_id: l.produto.id, quantidade: l.quantidade })),
      desconto: editor.desconto ?? 0,
      ...(editor.observacao.trim() ? { observacao: editor.observacao.trim() } : {}),
      ...(editor.tipo === "pedido" ? { entrega: editor.entrega, ...(editor.entrega ? { endereco: editor.endereco.trim() } : {}) } : {}),
      ...(autorizacao ? { autorizacao } : {}),
    };
    setEnviando(true);
    try {
      await api("POST", editor.tipo === "pedido" ? "/v1/pedidos" : "/v1/orcamentos", corpo);
      setPin(null);
      aoSalvar(false);
    } catch (e) {
      if (e instanceof ErroApi && e.codigo === "sem_conexao") {
        guardar({ id, tipo: editor.tipo, corpo });
        aoSalvar(true);
      } else if (e instanceof ErroApi && (e.codigo === "autorizacao_necessaria" || e.codigo === "autorizacao_invalida")) {
        setPin({ erro: e.codigo === "autorizacao_invalida" ? e.message : null });
      } else setErro(e instanceof Error ? e.message : "Não foi possível salvar.");
    } finally {
      setEnviando(false);
    }
  }

  return (
    <PainelLateral
      aberto
      titulo={editor.tipo === "pedido" ? "Novo pedido" : "Novo orçamento"}
      aoFechar={() => setEditor(null)}
      rodape={
        <div className="flex w-full items-center justify-between gap-3">
          <div className="text-left">
            <div className="text-xs text-zinc-500">Total</div>
            <div className="text-xl font-bold tabular-nums">{reais(totais?.total ?? 0)}</div>
          </div>
          <Botao tamanho="lg" carregando={enviando} onClick={() => void salvar()}>
            Salvar {editor.tipo === "pedido" ? "pedido" : "orçamento"}
          </Botao>
        </div>
      }
    >
      <div className="flex flex-col gap-6">
        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium text-zinc-800">Cliente</span>
          {editor.cliente ? (
            <div className="flex items-center justify-between rounded-xl bg-zinc-50 px-4 py-3">
              <span className="font-medium">{editor.cliente.nome}</span>
              <button className="text-sm text-zinc-500" onClick={() => setEditor({ ...editor, cliente: null })}>
                trocar
              </button>
            </div>
          ) : (
            <>
              <CaixaBusca valor={buscaCli} aoMudar={setBuscaCli} placeholder="Buscar cliente (opcional)" rotulo="Buscar cliente" />
              {(clientes.data ?? []).map((c) => (
                <button key={c.id} onClick={() => (setEditor({ ...editor, cliente: c }), setBuscaCli(""))} className="rounded-xl px-4 py-2.5 text-left hover:bg-zinc-50">
                  {c.nome}
                </button>
              ))}
            </>
          )}
        </div>

        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium text-zinc-800">Produtos</span>
          <CaixaBusca valor={buscaProd} aoMudar={setBuscaProd} placeholder="Buscar produto" rotulo="Buscar produto" />
          {buscaProd.trim().length > 1 &&
            (produtos.data ?? []).map((p) => (
              <button
                key={p.id}
                onClick={() => {
                  const i = editor.linhas.findIndex((l) => l.produto.id === p.id);
                  const passo = p.por_peso ? 1000 : 1000;
                  setEditor({ ...editor, linhas: i >= 0 ? editor.linhas.map((l, n) => (n === i ? { ...l, quantidade: l.quantidade + passo } : l)) : [...editor.linhas, { produto: p, quantidade: passo }] });
                  setBuscaProd("");
                }}
                className="flex items-center justify-between rounded-xl px-4 py-2.5 text-left hover:bg-zinc-50"
              >
                <span>
                  {p.descricao}
                  {p.disponivel !== null && <span className={cn("ml-2 text-xs", p.disponivel > 0 ? "text-zinc-400" : "text-red-600")}>{p.disponivel > 0 ? `${qtd(p.disponivel, p.por_peso)} disponível` : "sem estoque"}</span>}
                </span>
                <span className="font-semibold tabular-nums">{reais(p.preco)}</span>
              </button>
            ))}
          {editor.linhas.map((l, i) => (
            <div key={l.produto.id} className="flex items-center justify-between gap-3 rounded-2xl border border-zinc-200/80 px-4 py-3">
              <div className="min-w-0">
                <div className="truncate font-medium">{l.produto.descricao}</div>
                <div className="text-sm text-zinc-500 tabular-nums">{reais(precoNaQuantidade(l.produto, l.quantidade))} / {l.produto.unidade}{precoNaQuantidade(l.produto, l.quantidade) < l.produto.preco ? " (atacado)" : ""}</div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button aria-label="Menos" onClick={() => mudarQtd(i, -1)} className="flex size-9 items-center justify-center rounded-xl border border-zinc-200 hover:bg-zinc-50">
                  {l.quantidade <= (l.produto.por_peso ? 500 : 1000) ? <Trash2 className="size-4" /> : <Minus className="size-4" />}
                </button>
                <span className="w-14 text-center font-semibold tabular-nums">{qtd(l.quantidade, l.produto.por_peso)}</span>
                <button aria-label="Mais" onClick={() => mudarQtd(i, 1)} className="flex size-9 items-center justify-center rounded-xl border border-zinc-200 hover:bg-zinc-50">
                  <Plus className="size-4" />
                </button>
              </div>
            </div>
          ))}
        </div>

        <CampoDinheiro rotulo="Desconto" valor={editor.desconto} aoMudar={(v) => setEditor({ ...editor, desconto: v })} ajuda="Acima de 10% pede a autorização de um gerente." />
        {editor.tipo === "pedido" && (
          <>
            <Interruptor rotulo="Entregar" marcado={editor.entrega} aoMudar={(v) => setEditor({ ...editor, entrega: v })} />
            {editor.entrega && <Campo rotulo="Endereço da entrega" value={editor.endereco} onChange={(e) => setEditor({ ...editor, endereco: e.target.value })} />}
          </>
        )}
        <Campo rotulo="Observação" value={editor.observacao} onChange={(e) => setEditor({ ...editor, observacao: e.target.value })} />
        {erro && <Aviso>{erro}</Aviso>}
      </div>
      {pin && <PinAutorizacao motivo="Desconto acima de 10% precisa da autorização de um gerente." erro={pin.erro} aoFechar={() => setPin(null)} aoConfirmar={(a) => void salvar(a)} />}
    </PainelLateral>
  );
}

type FormaFat = "dinheiro" | "pix" | "cartao_debito" | "cartao_credito" | "crediario";

function DetalhePainel({ alvo, empresa, aoFechar, aoMudar, aoIrPara }: { alvo: { tipo: "orcamento" | "pedido"; id: string }; empresa: string; aoFechar: () => void; aoMudar: () => void; aoIrPara: (a: { tipo: "orcamento" | "pedido"; id: string }) => void }) {
  const caminho = alvo.tipo === "pedido" ? "/v1/pedidos" : "/v1/orcamentos";
  const d = useQuery({ queryKey: [alvo.tipo, alvo.id], queryFn: () => api<Detalhe>("GET", `${caminho}/${alvo.id}`) });
  const [acao, setAcao] = useState<null | "aprovar" | "faturar" | "cancelar">(null);
  const [entrega, setEntrega] = useState(false);
  const [endereco, setEndereco] = useState("");
  const [motivo, setMotivo] = useState("");
  const formaFat = useRef<string>("pix");
  const [parcelas, setParcelas] = useState(1);
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);

  const executar = useMutation({
    mutationFn: async (oque: string): Promise<unknown> => {
      const v = d.data!;
      if (oque === "aprovar") return api<Detalhe>("POST", `/v1/orcamentos/${v.id}/aprovar`, { entrega, ...(entrega ? { endereco } : {}) });
      if (oque === "recusar") return api("POST", `/v1/orcamentos/${v.id}/recusar`, {});
      if (oque === "cancelar") return api("POST", `/v1/pedidos/${v.id}/status`, { para: "cancelado", motivo });
      if (oque === "faturar") {
        const venc = new Date();
        venc.setDate(venc.getDate() + 30);
        const f = formaFat.current;
        return api("POST", `/v1/pedidos/${v.id}/faturar`, { pagamentos: [{ forma: f, valor: v.total }], ...(f === "crediario" ? { crediario: { parcelas, primeiro_vencimento: venc.toISOString().slice(0, 10) } } : {}) });
      }
      return api("POST", `/v1/pedidos/${v.id}/status`, { para: oque });
    },
    onSuccess: (r, oque) => {
      setAcao(null);
      aoMudar();
      void d.refetch();
      if (oque === "aprovar") aoIrPara({ tipo: "pedido", id: (r as Detalhe).id });
      setMsg({ tipo: "ok", texto: oque === "faturar" ? "Pedido faturado: a venda foi gerada." : "Feito." });
    },
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não deu certo." }),
  });

  const v = d.data;
  const prox = v && alvo.tipo === "pedido" ? proximoStatus(v.status as StatusPedido, !!v.entrega) : null;
  const zap = v ? `https://wa.me/${v.cliente?.telefone ? `55${v.cliente.telefone}` : ""}?text=${encodeURIComponent(textoWhatsApp({ numero: v.numero, tipo: alvo.tipo, itens: v.itens, total: v.total, ...(v.validade ? { validade: v.validade } : {}), empresa }))}` : "#";

  return (
    <PainelLateral
      aberto
      titulo={v ? `${alvo.tipo === "pedido" ? "Pedido" : "Orçamento"} nº ${v.numero}` : ""}
      aoFechar={aoFechar}
      rodape={
        v && !acao ? (
          <div className="flex w-full flex-wrap justify-end gap-2">
            <a href={zap} target="_blank" rel="noreferrer" className="inline-flex h-10 items-center rounded-xl border border-zinc-200 px-4 text-sm font-medium hover:bg-zinc-50">
              WhatsApp
            </a>
            {alvo.tipo === "orcamento" && v.status === "aberto" && (
              <>
                <Botao variante="secundario" onClick={() => executar.mutate("recusar")}>
                  Recusar
                </Botao>
                <Botao onClick={() => setAcao("aprovar")}>Aprovar → pedido</Botao>
              </>
            )}
            {alvo.tipo === "pedido" && !["faturado", "entregue", "cancelado"].includes(v.status) && (
              <Botao variante="perigo" onClick={() => setAcao("cancelar")}>
                Cancelar
              </Botao>
            )}
            {prox && prox !== "faturado" && (
              <Botao variante="secundario" carregando={executar.isPending} onClick={() => executar.mutate(prox)}>
                → {NOME_STATUS_PEDIDO[prox]}
              </Botao>
            )}
            {alvo.tipo === "pedido" && ["aberto", "em_separacao", "pronto"].includes(v.status) && <Botao onClick={() => setAcao("faturar")}>Faturar</Botao>}
          </div>
        ) : undefined
      }
    >
      {v && (
        <div className="flex flex-col gap-6">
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
          </div>
          {v.cliente && <div className="text-[15px]">{v.cliente.nome}</div>}
          {v.endereco && <div className="text-sm text-zinc-500">Entrega: {v.endereco}</div>}
          <div className="flex flex-col gap-2">
            {v.itens.map((i, n) => (
              <div key={n} className="flex justify-between gap-4 text-[15px]">
                <span>
                  {i.descricao}
                  <span className="block text-sm text-zinc-500">
                    {qtd(i.quantidade, i.unidade !== "UN")} {i.unidade} × {reais(i.preco_unitario)}
                  </span>
                </span>
                <span className="tabular-nums">{reais(i.total)}</span>
              </div>
            ))}
          </div>
          <div className="flex justify-between border-t border-zinc-100 pt-4 text-lg font-semibold">
            <span>Total{v.desconto > 0 ? ` (desconto ${reais(v.desconto)})` : ""}</span>
            <span className="tabular-nums">{reais(v.total)}</span>
          </div>
          {v.historico && (
            <ol className="flex flex-col gap-1 text-sm text-zinc-500">
              {v.historico.map((h, n) => (
                <li key={n}>
                  {new Date(h.momento).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })} · {NOME_STATUS_PEDIDO[h.para as StatusPedido] ?? h.para}
                  {h.usuario ? ` · ${h.usuario}` : ""}
                </li>
              ))}
            </ol>
          )}
          {acao === "aprovar" && (
            <div className="flex flex-col gap-4 rounded-2xl border border-zinc-200 p-4">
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
          {acao === "faturar" && (
            <div className="flex flex-col gap-4 rounded-2xl border border-zinc-200 p-4">
              <ReceberAgora
                valor={v.total}
                descricao={`Pedido ${v.numero}`}
                origem={{ tipo: "pedido", id: v.id }}
                clienteId={v.cliente?.id ?? null}
                ocupado={executar.isPending}
                textoBotao="Faturar"
                outras={[{ forma: "crediario", nome: "Crediário", detalhe: <Seletor<number> rotulo="Parcelas" valor={parcelas} opcoes={[1, 2, 3, 4, 5, 6].map((n) => ({ valor: n, nome: `${n}x` }))} aoMudar={setParcelas} /> }]}
                aoRecebido={(f) => ((formaFat.current = f), executar.mutate("faturar"))}
              />
              <Botao variante="fantasma" onClick={() => setAcao(null)}>
                Voltar
              </Botao>
            </div>
          )}
          {acao === "cancelar" && (
            <div className="flex flex-col gap-3 rounded-2xl border border-red-200 bg-red-50 p-4">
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
          {msg && <Aviso tipo={msg.tipo === "ok" ? "ok" : "erro"}>{msg.texto}</Aviso>}
        </div>
      )}
    </PainelLateral>
  );
}
