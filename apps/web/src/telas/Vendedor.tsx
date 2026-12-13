import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ChevronLeft, MessageCircle, Phone, Plus, RotateCcw, Search, Sparkles, Target } from "lucide-react";
import { useState } from "react";
import { diaBrDe, horaBrDe } from "@caixai/core";
import { useSessao } from "../app";
import { NovoAgendamento, type Agendamento as AgendamentoAg, type Profissional } from "./Agenda";
import { api, ErroApi } from "../api";
import { Aviso, Botao, Cartao, Titulo, cn } from "../ui/base";
import { reais, useAtrasado } from "../ui/numeros";
import { EditorPedido, type Editor, type ProdutoCat } from "./Pedidos";

interface ClienteCarteira {
  id: string;
  nome: string;
  telefone: string | null;
  compras: number;
  total_90d: number;
  ultima_compra: number | null;
  dias_sem_comprar: number | null;
}
interface ResumoCliente {
  cliente: { id: string; nome: string; telefone: string | null; documento: string | null };
  compras: number;
  total_90d: number;
  ticket_medio: number;
  dias_sem_comprar: number | null;
  mais_comprados: { produto_id: string; descricao: string; unidade: string; vezes: number; quantidade: number; dias: number }[];
  parou_de_comprar: { produto_id: string; descricao: string; vezes: number; dias_sem_comprar: number }[];
  ultimo_pedido: { produto_id: string; descricao: string; quantidade: number }[];
  crediario: { em_aberto: number; vencido: number; limite: number };
}
interface MeuMes {
  mes: string;
  vendido: number;
  em_andamento: number;
  pedidos: number;
  clientes_atendidos: number;
  meta: number | null;
  comissao: number | null;
}

const dias = (d: number | null) => (d === null ? "nunca comprou" : d === 0 ? "comprou hoje" : d === 1 ? "há 1 dia" : `há ${d} dias`);
const corDias = (d: number | null) => (d === null ? "bg-zinc-100 text-zinc-500" : d > 60 ? "bg-red-50 text-red-700" : d > 30 ? "bg-amber-50 text-amber-800" : "bg-emerald-50 text-emerald-700");
const soDigitos = (t: string | null) => (t ?? "").replace(/\D/g, "");
const editorVazio = (cliente: Editor["cliente"] = null): Editor => ({ tipo: "pedido", cliente, linhas: [], desconto: null, entrega: false, endereco: "", observacao: "" });

function MeuMesCartoes() {
  const q = useQuery({ queryKey: ["meu-mes"], queryFn: () => api<MeuMes>("GET", "/v1/vendedor/meu-mes"), refetchInterval: 60_000 });
  const m = q.data;
  const pct = m?.meta ? Math.min(100, Math.round((m.vendido / m.meta) * 100)) : null;
  return (
    <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Cartao>
        <div className="text-sm text-zinc-500">Vendido no mês</div>
        <div className="mt-1 text-[26px] font-bold tabular-nums">{reais(m?.vendido ?? 0)}</div>
        <div className="text-xs text-zinc-500">{m?.pedidos ?? 0} {(m?.pedidos ?? 0) === 1 ? "pedido" : "pedidos"} · {m?.clientes_atendidos ?? 0} {(m?.clientes_atendidos ?? 0) === 1 ? "cliente" : "clientes"}</div>
      </Cartao>
      <Cartao>
        <div className="flex items-center gap-1.5 text-sm text-zinc-500"><Target className="size-4" aria-hidden /> Meta</div>
        {m?.meta ? (
          <>
            <div className="mt-1 text-[26px] font-bold tabular-nums">{pct}%</div>
            <div className="mt-1 h-2 overflow-hidden rounded-full bg-zinc-100"><div className="h-full rounded-full bg-zinc-900" style={{ width: `${pct}%` }} /></div>
            <div className="mt-1 text-xs text-zinc-500">de {reais(m.meta)}</div>
          </>
        ) : (
          <div className="mt-2 text-sm text-zinc-500">Sem meta neste mês</div>
        )}
      </Cartao>
      <Cartao>
        <div className="text-sm text-zinc-500">Comissão estimada</div>
        <div className="mt-1 text-[26px] font-bold tabular-nums">{m?.comissao !== null && m?.comissao !== undefined ? reais(m.comissao) : "—"}</div>
      </Cartao>
      <Cartao>
        <div className="text-sm text-zinc-500">Em andamento</div>
        <div className="mt-1 text-[26px] font-bold tabular-nums">{reais(m?.em_andamento ?? 0)}</div>
        <div className="text-xs text-zinc-500">pedidos ainda não faturados</div>
      </Cartao>
    </div>
  );
}

function PainelCliente({ id, aoVoltar, aoPedir }: { id: string; aoVoltar: () => void; aoPedir: (e: Editor) => void }) {
  const q = useQuery({ queryKey: ["vendedor-cliente", id], queryFn: () => api<ResumoCliente>("GET", `/v1/vendedor/clientes/${id}`) });
  const [erro, setErro] = useState<string | null>(null);
  const sugestao = useMutation({
    mutationFn: () => api<{ texto: string }>("POST", `/v1/vendedor/clientes/${id}/sugestao`, {}),
    onError: (e) => setErro(e instanceof ErroApi ? e.message : "A IA não respondeu."),
  });
  const montar = useMutation({
    mutationFn: async (itens: { produto_id: string; quantidade: number }[]) => {
      const cat = itens.length ? await api<ProdutoCat[]>("GET", `/v1/pedidos/catalogo?ids=${itens.map((i) => i.produto_id).join(",")}`) : [];
      return itens.flatMap((i) => {
        const p = cat.find((x) => x.id === i.produto_id);
        return p ? [{ produto: p, quantidade: i.quantidade }] : [];
      });
    },
    onSuccess: (linhas) => q.data && aoPedir({ ...editorVazio({ id: q.data.cliente.id, nome: q.data.cliente.nome, telefone: q.data.cliente.telefone }), linhas }),
    onError: () => setErro("Não deu para montar o pedido. Tente de novo."),
  });
  if (!q.data) return <div className="p-6 text-zinc-400">Carregando…</div>;
  const r = q.data;
  const fone = soDigitos(r.cliente.telefone);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <button type="button" aria-label="Voltar para a carteira" onClick={aoVoltar} className="mt-1 rounded-lg p-1 text-zinc-500 hover:bg-zinc-100 lg:hidden">
            <ChevronLeft className="size-5" aria-hidden />
          </button>
          <div>
            <h2 className="text-xl font-semibold">{r.cliente.nome}</h2>
            <div className="text-sm text-zinc-500">{dias(r.dias_sem_comprar)} · {r.compras} compras · ticket {reais(r.ticket_medio)}</div>
          </div>
        </div>
        {fone && (
          <div className="flex gap-2">
            <a href={`tel:${fone}`} aria-label="Ligar" className="flex size-11 items-center justify-center rounded-xl border border-zinc-200 hover:bg-zinc-50"><Phone className="size-5" aria-hidden /></a>
            <a href={`https://wa.me/55${fone.replace(/^55/, "")}`} target="_blank" rel="noreferrer" aria-label="WhatsApp" className="flex size-11 items-center justify-center rounded-xl border border-zinc-200 hover:bg-zinc-50"><MessageCircle className="size-5" aria-hidden /></a>
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <Botao tamanho="lg" onClick={() => aoPedir(editorVazio({ id: r.cliente.id, nome: r.cliente.nome, telefone: r.cliente.telefone }))}>
          <Plus className="size-4" aria-hidden /> Novo pedido
        </Botao>
        <Botao tamanho="lg" variante="secundario" disabled={!r.ultimo_pedido.length} carregando={montar.isPending} onClick={() => montar.mutate(r.ultimo_pedido.map((i) => ({ produto_id: i.produto_id, quantidade: i.quantidade })))}>
          <RotateCcw className="size-4" aria-hidden /> Pedir de novo
        </Botao>
        <Botao tamanho="lg" variante="secundario" className="col-span-2 sm:col-span-1" carregando={sugestao.isPending} onClick={() => (setErro(null), sugestao.mutate())}>
          <Sparkles className="size-4 text-violet-600" aria-hidden /> O que oferecer?
        </Botao>
      </div>
      {erro && <Aviso>{erro}</Aviso>}
      {sugestao.data && (
        <div className="whitespace-pre-line rounded-2xl border border-violet-200 bg-violet-50 p-4 text-[15px] leading-relaxed text-zinc-800">{sugestao.data.texto}</div>
      )}

      {r.crediario.vencido > 0 && (
        <Aviso>
          <span className="flex items-center gap-2"><AlertTriangle className="size-4" aria-hidden /> Crediário vencido: {reais(r.crediario.vencido)} (em aberto {reais(r.crediario.em_aberto)}).</span>
        </Aviso>
      )}

      {r.parou_de_comprar.length > 0 && (
        <Cartao className="p-5">
          <div className="mb-3 font-semibold">Parou de comprar</div>
          <div className="flex flex-col gap-2">
            {r.parou_de_comprar.map((x) => (
              <div key={x.produto_id} className="flex items-center justify-between gap-3 rounded-xl bg-amber-50 px-4 py-3">
                <div>
                  <div className="font-medium">{x.descricao}</div>
                  <div className="text-sm text-amber-800">comprava {x.vezes}x · há {x.dias_sem_comprar} dias sem comprar</div>
                </div>
                <Botao variante="secundario" onClick={() => montar.mutate([{ produto_id: x.produto_id, quantidade: 1000 }])}>
                  Oferecer
                </Botao>
              </div>
            ))}
          </div>
        </Cartao>
      )}

      <Cartao className="p-5">
        <div className="mb-3 font-semibold">O que ele mais compra</div>
        {r.mais_comprados.length === 0 && <p className="text-sm text-zinc-500">Ainda sem compras registradas.</p>}
        <div className="flex flex-col divide-y divide-zinc-100">
          {r.mais_comprados.map((x) => (
            <div key={x.produto_id} className="flex items-center justify-between gap-3 py-2.5">
              <div className="min-w-0">
                <div className="truncate font-medium">{x.descricao}</div>
                <div className="text-sm text-zinc-500">{x.vezes} compras · última há {x.dias} dias</div>
              </div>
              <button type="button" aria-label={`Pedir ${x.descricao}`} onClick={() => montar.mutate([{ produto_id: x.produto_id, quantidade: 1000 }])} className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-zinc-900 text-white active:scale-95">
                <Plus className="size-5" aria-hidden />
              </button>
            </div>
          ))}
        </div>
      </Cartao>
    </div>
  );
}

/** Força de vendas: carteira à esquerda, cliente à direita (no celular, uma coisa de cada vez). */
/** Visitas de hoje (agenda do vendedor, spec 67 §25): marcar visita e, da visita, fazer o pedido do cliente. */
function VisitasDoDia({ aoPedir }: { aoPedir: (c: Editor["cliente"]) => void }) {
  const { eu } = useSessao();
  const qc = useQueryClient();
  const tem = eu.telas.includes("agenda");
  const hoje = diaBrDe(Date.now());
  const [dia, setDia] = useState(hoje);
  const ag = useQuery({ queryKey: ["agenda", dia, dia], queryFn: () => api<{ profissionais: Profissional[]; agendamentos: AgendamentoAg[]; config: { rotulo: string } }>("GET", `/v1/agenda?de=${dia}&ate=${dia}`), enabled: tem });
  const eu1 = useMutation({ mutationFn: () => api<Profissional>("POST", "/v1/agenda/eu", {}), onSuccess: () => void qc.invalidateQueries({ queryKey: ["agenda"] }) });
  const [marcar, setMarcar] = useState(false);
  const meu = ag.data?.profissionais.find((p) => p.usuario_id === eu.usuario.id) ?? null;
  const visitas = (ag.data?.agendamentos ?? []).filter((g) => g.status !== "cancelado" && (!meu || g.profissional_id === meu.id));
  if (!tem) return null;
  return (
    <section className="mb-6 rounded-2xl border border-zinc-200 bg-white p-5">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-semibold">Visitas</h2>
        <div className="flex rounded-xl bg-zinc-100 p-1">
          {[hoje, diaBrDe(Date.now() + 86_400_000)].map((d, i) => (
            <button key={d} type="button" onClick={() => setDia(d)} className={cn("rounded-lg px-3 py-1.5 text-sm font-medium", dia === d ? "bg-white shadow-sm" : "text-zinc-600")}>
              {i === 0 ? "Hoje" : "Amanhã"}
            </button>
          ))}
        </div>
        <Botao className="ml-auto" variante="secundario" carregando={eu1.isPending} onClick={() => (meu ? setMarcar(true) : eu1.mutate(undefined, { onSuccess: () => setMarcar(true) }))}>
          <Plus className="size-4" aria-hidden /> Marcar visita
        </Botao>
      </div>
      {visitas.length === 0 && <p className="text-sm text-zinc-500">Nenhuma visita marcada.</p>}
      <div className="flex flex-col gap-2">
        {visitas.map((g) => (
          <div key={g.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-zinc-200 p-3">
            <span className="w-12 text-lg font-bold tabular-nums">{horaBrDe(g.inicio)}</span>
            {/* no celular o nome ocupa a linha e os botões descem (antes o nome sumia em "M...") */}
            <div className="min-w-[12rem] flex-1">
              <div className="truncate font-medium">{g.cliente_nome ?? g.titulo}</div>
              {g.endereco && <div className="truncate text-sm text-zinc-500">{g.endereco}</div>}
            </div>
            <div className="ml-auto flex gap-2">
              {g.endereco && (
                <a className="inline-flex h-10 items-center rounded-xl border border-zinc-200 px-3 text-sm font-medium" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(g.endereco)}`} target="_blank" rel="noreferrer">
                  Mapa
                </a>
              )}
              {g.cliente_id && (
                <Botao onClick={() => aoPedir({ id: g.cliente_id!, nome: g.cliente_nome ?? "", telefone: g.telefone, documento: null })}>
                  Fazer pedido
                </Botao>
              )}
            </div>
          </div>
        ))}
      </div>
      {marcar && (meu || ag.data?.profissionais[0]) && (
        <NovoAgendamento
          inicial={{ tipo: "visita", dia, profissional_id: (meu ?? ag.data!.profissionais[0]!).id }}
          profs={meu ? [meu] : (ag.data?.profissionais ?? [])}
          rotulo={ag.data?.config.rotulo ?? "Vendedor"}
          souVendedor
          aoFechar={() => setMarcar(false)}
          aoSalvar={() => (setMarcar(false), void qc.invalidateQueries({ queryKey: ["agenda"] }))}
        />
      )}
    </section>
  );
}

export function Vendedor() {
  const qc = useQueryClient();
  const [todos, setTodos] = useState(false);
  const [busca, setBusca] = useState("");
  const termo = useAtrasado(busca);
  const carteira = useQuery({ queryKey: ["carteira", todos, termo], queryFn: () => api<ClienteCarteira[]>("GET", `/v1/vendedor/carteira?${todos ? "todos=1&" : ""}q=${encodeURIComponent(termo)}`), placeholderData: (x) => x });
  const [aberto, setAberto] = useState<string | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <>
      <Titulo
        titulo="Força de vendas"
        descricao="Sua carteira, o que cada cliente compra e a IA sugerindo o que oferecer."
        acao={
          <Botao tamanho="lg" onClick={() => setEditor(editorVazio())}>
            <Plus className="size-4" aria-hidden /> Novo pedido
          </Botao>
        }
      />
      <MeuMesCartoes />
      <VisitasDoDia aoPedir={(c) => setEditor(editorVazio(c))} />
      {msg && (
        <div className="mb-4">
          <Aviso tipo="ok">{msg}</Aviso>
        </div>
      )}
      <div className="grid gap-6 lg:grid-cols-[380px_1fr]">
        <div className={cn("flex flex-col gap-3", aberto && "hidden lg:flex")}>
          <div className="flex rounded-xl bg-zinc-100 p-1" role="group" aria-label="Carteira">
            {[false, true].map((t) => (
              <button key={String(t)} type="button" onClick={() => setTodos(t)} className={cn("h-10 flex-1 rounded-lg text-sm font-medium", todos === t ? "bg-white shadow-sm" : "text-zinc-600")}>
                {t ? "Todos os clientes" : "Meus clientes"}
              </button>
            ))}
          </div>
          <label className="flex h-12 items-center gap-3 rounded-xl border border-zinc-200 bg-white px-4">
            <Search className="size-5 text-zinc-400" aria-hidden />
            <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar cliente" aria-label="Buscar cliente" className="h-full flex-1 bg-transparent text-[15px] outline-none" />
          </label>
          <div className="flex flex-col gap-2">
            {(carteira.data ?? []).map((c) => (
              <button key={c.id} type="button" onClick={() => setAberto(c.id)} className={cn("flex items-center justify-between gap-3 rounded-2xl border bg-white p-4 text-left transition-colors", aberto === c.id ? "border-zinc-900" : "border-zinc-200 hover:border-zinc-300")}>
                <div className="min-w-0">
                  <div className="truncate font-medium">{c.nome}</div>
                  <div className="text-sm text-zinc-500">{c.compras} compras · {reais(c.total_90d)} em 90 dias</div>
                </div>
                <span className={cn("shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold", corDias(c.dias_sem_comprar))}>{dias(c.dias_sem_comprar)}</span>
              </button>
            ))}
            {carteira.isSuccess && carteira.data.length === 0 && (
              <p className="rounded-2xl border border-dashed border-zinc-200 p-6 text-center text-sm text-zinc-500">{todos ? "Nenhum cliente encontrado." : "Você ainda não tem pedidos. Veja \"Todos os clientes\" para começar."}</p>
            )}
          </div>
        </div>
        <div className={cn(!aberto && "hidden lg:block")}>
          {aberto ? <PainelCliente key={aberto} id={aberto} aoVoltar={() => setAberto(null)} aoPedir={setEditor} /> : <div className="rounded-2xl border border-dashed border-zinc-200 p-10 text-center text-zinc-500">Escolha um cliente da carteira.</div>}
        </div>
      </div>
      {editor && (
        <EditorPedido
          editor={editor}
          setEditor={setEditor}
          aoSalvar={(guardado) => {
            setEditor(null);
            setMsg(guardado ? "Sem internet: o pedido ficou guardado no aparelho e sobe sozinho quando a conexão voltar." : "Pedido enviado.");
            void qc.invalidateQueries();
          }}
        />
      )}
    </>
  );
}
