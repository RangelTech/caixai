import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Camera, Check, Copy, MessageCircle, Plus, Trash2, Wrench, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, ErroApi } from "../api";
import { useSessao } from "../app";
import { Aviso, Botao, Campo, Selo, Titulo, cn } from "../ui/base";
import { Exportar } from "../ui/Exportar";
import { Linha, Vazio, BuscaDaLista, useBusca } from "../ui/busca";
import { reais } from "../ui/numeros";
import { PainelLateral } from "../ui/painel";
import { useContextoIa } from "../ia/contexto";
import { ReceberAgora } from "../ui/ReceberAgora";
import { TextoComVoz } from "../ui/Microfone";

type StatusOs = "aberta" | "orcamento" | "aprovada" | "recusada" | "execucao" | "pronta" | "entregue" | "cancelada";
interface OsLista {
  id: string;
  numero: number;
  status: StatusOs;
  cliente_nome: string;
  telefone: string | null;
  equipamento: string;
  marca_modelo: string | null;
  defeito: string;
  previsao: string | null;
  momento: number;
  total: number;
}
interface OsDetalhe extends OsLista {
  token: string;
  tecnico: string | null;
  laudo: string | null;
  observacoes: string | null;
  aprovado_por: string | null;
  recusa_motivo: string | null;
  recebido_por: string | null;
  venda_id: string | null;
  itens: { id: string; tipo: string; descricao: string; quantidade: number; total: number }[];
  fotos: { id: string; imagem: string; legenda: string | null }[];
  servicos: number;
  pecas: number;
}

export const NOME_STATUS: Record<StatusOs, { nome: string; tom: "neutro" | "marca" | "alerta" }> = {
  aberta: { nome: "Aberta", tom: "neutro" },
  orcamento: { nome: "Aguardando o cliente", tom: "alerta" },
  aprovada: { nome: "Aprovada", tom: "marca" },
  recusada: { nome: "Recusada", tom: "alerta" },
  execucao: { nome: "Em execução", tom: "neutro" },
  pronta: { nome: "Pronta para retirar", tom: "marca" },
  entregue: { nome: "Entregue", tom: "neutro" },
  cancelada: { nome: "Cancelada", tom: "alerta" },
};
const FILTROS = [
  ["abertas", "Em andamento"],
  ["orcamento", "Aguardando cliente"],
  ["pronta", "Prontas"],
  ["entregue", "Entregues"],
] as const;

/** Link do orçamento para o cliente aprovar pelo celular. */
export function linkOrcamento(token: string, origem = typeof window !== "undefined" ? window.location.origin + window.location.pathname : ""): string {
  return `${origem.replace(/\/$/, "")}/#/o/${token}`;
}

/** Mensagem de WhatsApp com o link (wa.me aceita só dígitos com DDI). */
export function linkWhatsApp(telefone: string | null, texto: string): string {
  const d = (telefone ?? "").replace(/\D/g, "");
  const numero = d.length === 10 || d.length === 11 ? `55${d}` : d;
  return `https://wa.me/${numero}?text=${encodeURIComponent(texto)}`;
}

/** Reduz a foto no aparelho (lado maior 1280 px, JPEG) antes de enviar. */
export async function reduzirFoto(f: File): Promise<string> {
  const img = await createImageBitmap(f);
  const escala = Math.min(1, 1280 / Math.max(img.width, img.height));
  const cv = document.createElement("canvas");
  cv.width = Math.round(img.width * escala);
  cv.height = Math.round(img.height * escala);
  cv.getContext("2d")!.drawImage(img, 0, 0, cv.width, cv.height);
  return cv.toDataURL("image/jpeg", 0.72);
}

/** Quadro de assinatura com o dedo ou a caneta. */
export function Assinatura({ aoMudar }: { aoMudar: (png: string | null) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const desenhando = useRef(false);
  const ponto = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return [((e.clientX - r.left) * e.currentTarget.width) / r.width, ((e.clientY - r.top) * e.currentTarget.height) / r.height] as const;
  };
  const limpar = () => {
    const cv = ref.current!;
    cv.getContext("2d")!.clearRect(0, 0, cv.width, cv.height);
    aoMudar(null);
  };
  return (
    <div className="flex flex-col gap-2">
      <canvas
        ref={ref}
        width={900}
        height={300}
        aria-label="Assinatura do cliente"
        className="h-40 w-full touch-none rounded-2xl border-2 border-dashed border-zinc-300 bg-white"
        onPointerDown={(e) => {
          desenhando.current = true;
          const ctx = e.currentTarget.getContext("2d")!;
          ctx.lineWidth = 4;
          ctx.lineCap = "round";
          ctx.strokeStyle = "#18181b";
          ctx.beginPath();
          ctx.moveTo(...ponto(e));
        }}
        onPointerMove={(e) => {
          if (!desenhando.current) return;
          const ctx = e.currentTarget.getContext("2d")!;
          ctx.lineTo(...ponto(e));
          ctx.stroke();
        }}
        onPointerUp={(e) => {
          desenhando.current = false;
          aoMudar(e.currentTarget.toDataURL("image/png"));
        }}
      />
      <button type="button" onClick={limpar} className="self-end text-sm font-medium text-zinc-500">
        Limpar assinatura
      </button>
    </div>
  );
}

function BuscaItem({ aoEscolher }: { aoEscolher: (p: { id: string; descricao: string; preco: number; tipo: string }) => void }) {
  const [q, setQ] = useState("");
  const r = useQuery({ queryKey: ["os-busca", q], queryFn: () => api<{ id: string; descricao: string; preco: number; tipo: string }[]>("GET", `/v1/os/catalogo?q=${encodeURIComponent(q)}`), enabled: q.trim().length >= 2 });
  return (
    <div className="flex flex-col gap-2">
      <Campo rotulo="Adicionar serviço ou peça" placeholder="Digite o nome (ex.: troca de tela)" value={q} onChange={(e) => setQ(e.target.value)} />
      {(r.data ?? []).map((p) => (
        <button key={p.id} type="button" onClick={() => (aoEscolher(p), setQ(""))} className="flex h-12 items-center justify-between rounded-xl border border-zinc-200 bg-white px-4 text-left text-[15px] active:bg-zinc-50">
          <span className="truncate">
            {p.descricao} <span className="text-xs text-zinc-500">{p.tipo === "servico" ? "serviço" : "peça"}</span>
          </span>
          <span className="flex shrink-0 items-center gap-2 tabular-nums">
            {reais(p.preco)} <Plus className="size-4" aria-hidden />
          </span>
        </button>
      ))}
    </div>
  );
}

export function OrdensServico() {
  const qc = useQueryClient();
  const [filtro, setFiltro] = useState<(typeof FILTROS)[number][0]>("abertas");
  const busca = useBusca();
  const lista = useQuery({ queryKey: ["os", filtro, busca.q], queryFn: () => api<OsLista[]>("GET", `/v1/os?status=${filtro}${busca.param ? `&${busca.param}` : ""}`) });
  // #/os?abrir=<id>: a agenda manda direto para a OS que acabou de abrir
  const [aberta, setAberta] = useState<string | null>(() => /[?&]abrir=([0-9a-f-]{36})/.exec(location.hash)?.[1] ?? null);
  const [nova, setNova] = useState(false);
  const [f, setF] = useState({ cliente_nome: "", telefone: "", equipamento: "", marca_modelo: "", defeito: "", previsao: "", placa: "", veiculo_ano: "", veiculo_motor: "", km: "" });
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  // oficina: a OS ganha os dados do veículo (spec 90 §3)
  const oficina = useSessao().eu.telas.includes("reparador");
  const criar = useMutation({
    mutationFn: () => api<OsDetalhe>("POST", "/v1/os", Object.fromEntries(Object.entries(f).filter(([, v]) => v.trim()))),
    onSuccess: (r) => (setNova(false), setF({ cliente_nome: "", telefone: "", equipamento: "", marca_modelo: "", defeito: "", previsao: "", placa: "", veiculo_ano: "", veiculo_motor: "", km: "" }), void qc.invalidateQueries({ queryKey: ["os"] }), setAberta(r.id)),
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não foi possível abrir a OS." }),
  });
  useContextoIa({ tela: "ordens_servico", titulo: "Ordens de serviço", dados: { filtro, quantidade: lista.data?.length ?? 0 }, sugestoes: ["Quais OS estão atrasadas?", "Como mando o orçamento pelo WhatsApp?", "A OS sai com NFS-e?"] });
  return (
    <>
      <Titulo titulo="Ordens de serviço" descricao="Do equipamento que chega até a entrega assinada e paga." acao={<div className="flex gap-2"><Exportar dados={() => ({ nome: "Ordens de serviço", subtitulo: `Situação: ${filtro}${busca.q ? ` · busca "${busca.q}"` : ""}`, colunas: ["Número", "Abertura", "Cliente", "Telefone", "Equipamento", "Marca/modelo", "Defeito", "Previsão", "Situação", "Total (R$)"], linhas: (lista.data ?? []).map((o) => [o.numero, new Date(o.momento).toLocaleString("pt-BR"), o.cliente_nome, o.telefone ?? "", o.equipamento, o.marca_modelo ?? "", o.defeito, o.previsao ?? "", o.status, o.total / 100]) })} /><Botao onClick={() => (setMsg(null), setNova(true))}><Plus className="size-4" aria-hidden /> Nova OS</Botao></div>} />
      <BuscaDaLista busca={busca} placeholder="Buscar por cliente, aparelho, defeito, peça ou número" />
      <div className="mb-6 flex flex-wrap gap-2">
        {FILTROS.map(([v, n]) => (
          <button key={v} type="button" onClick={() => setFiltro(v)} className={cn("h-11 rounded-xl border px-4 text-sm font-medium", filtro === v ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white text-zinc-700")}>
            {n}
          </button>
        ))}
      </div>
      <div className="flex flex-col gap-3">
        {(lista.data ?? []).map((x) => (
          <Linha key={x.id} aoClicar={() => setAberta(x.id)}>
            <div className="min-w-0">
              <div className="truncate font-medium">
                OS {x.numero} · {x.equipamento} <span className="text-zinc-400">· {x.cliente_nome}</span>
              </div>
              <div className="truncate text-sm text-zinc-500">{x.defeito}</div>
            </div>
            <div className="flex shrink-0 items-center gap-3">
              <Selo tom={NOME_STATUS[x.status].tom}>{NOME_STATUS[x.status].nome}</Selo>
              <span className="w-24 text-right font-semibold tabular-nums">{reais(x.total)}</span>
            </div>
          </Linha>
        ))}
        {lista.isSuccess && lista.data.length === 0 && <Vazio>Nenhuma OS aqui.</Vazio>}
      </div>
      <PainelLateral
        aberto={nova}
        titulo="Nova ordem de serviço"
        aoFechar={() => setNova(false)}
        rodape={
          <Botao tamanho="lg" carregando={criar.isPending} disabled={f.cliente_nome.trim().length < 2 || f.equipamento.trim().length < 2 || f.defeito.trim().length < 3} onClick={() => (setMsg(null), criar.mutate())}>
            Abrir OS
          </Botao>
        }
      >
        <div className="flex flex-col gap-4">
          {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
          <div className="grid gap-4 sm:grid-cols-2">
            <Campo rotulo="Cliente" value={f.cliente_nome} onChange={(e) => setF({ ...f, cliente_nome: e.target.value })} autoFocus />
            <Campo rotulo="WhatsApp" inputMode="tel" placeholder="(62) 99999-0000" value={f.telefone} onChange={(e) => setF({ ...f, telefone: e.target.value })} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Campo rotulo="Equipamento ou objeto" placeholder="iPhone 11, notebook, geladeira…" value={f.equipamento} onChange={(e) => setF({ ...f, equipamento: e.target.value })} />
            <Campo rotulo="Marca e modelo" value={f.marca_modelo} onChange={(e) => setF({ ...f, marca_modelo: e.target.value })} />
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="defeito" className="text-sm font-medium text-zinc-800">Defeito que o cliente relatou</label>
            <TextoComVoz id="defeito" rows={3} valor={f.defeito} aoMudar={(v) => setF({ ...f, defeito: v })} className="rounded-xl border border-zinc-200 bg-white px-3.5 py-2.5 text-[15px] focus:border-zinc-400 focus:outline-none focus:ring-4 focus:ring-zinc-100" />
          </div>
          {oficina && (
            <div className="grid gap-4 rounded-2xl border border-zinc-200 p-4 sm:grid-cols-4" aria-label="Veículo">
              <Campo rotulo="Placa" value={f.placa} onChange={(e) => setF({ ...f, placa: e.target.value.toUpperCase() })} placeholder="ABC1D23" />
              <Campo rotulo="Ano" inputMode="numeric" value={f.veiculo_ano} onChange={(e) => setF({ ...f, veiculo_ano: e.target.value })} />
              <Campo rotulo="Motor" value={f.veiculo_motor} onChange={(e) => setF({ ...f, veiculo_motor: e.target.value })} placeholder="1.6 MSI" />
              <Campo rotulo="Km" inputMode="numeric" value={f.km} onChange={(e) => setF({ ...f, km: e.target.value })} />
            </div>
          )}
          <Campo rotulo="Previsão de entrega" type="date" value={f.previsao} onChange={(e) => setF({ ...f, previsao: e.target.value })} />
        </div>
      </PainelLateral>
      {aberta && <PainelOs id={aberta} aoFechar={() => (setAberta(null), void qc.invalidateQueries({ queryKey: ["os"] }))} />}
    </>
  );
}

function PainelOs({ id, aoFechar }: { id: string; aoFechar: () => void }) {
  const qc = useQueryClient();
  const d = useQuery({ queryKey: ["os-detalhe", id], queryFn: () => api<OsDetalhe>("GET", `/v1/os/${id}`) });
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const [entregando, setEntregando] = useState(false);
  const [recebido, setRecebido] = useState("");
  const [assinatura, setAssinatura] = useState<string | null>(null);
  const [laudo, setLaudo] = useState("");
  const temReparador = useSessao().eu.telas.includes("reparador");
  const [copiado, setCopiado] = useState(false);
  const fotoRef = useRef<HTMLInputElement>(null);
  const o = d.data;
  useEffect(() => {
    if (o) (setLaudo(o.laudo ?? ""), setRecebido(o.cliente_nome));
  }, [o?.id]);
  const atualizar = (r: OsDetalhe) => (qc.setQueryData(["os-detalhe", id], r), void qc.invalidateQueries({ queryKey: ["os"] }));
  const erro = (e: unknown) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não deu certo." });
  const add = useMutation({ mutationFn: (produto_id: string) => api<OsDetalhe>("POST", `/v1/os/${id}/itens`, { produto_id }), onSuccess: atualizar, onError: erro });
  const tirar = useMutation({ mutationFn: (item: string) => api<OsDetalhe>("DELETE", `/v1/os/${id}/itens/${item}`), onSuccess: atualizar, onError: erro });
  const passo = useMutation({ mutationFn: (status: StatusOs) => api<OsDetalhe>("POST", `/v1/os/${id}/status`, { status }), onSuccess: (r) => (setMsg(null), atualizar(r)), onError: erro });
  const salvarLaudo = useMutation({ mutationFn: () => api<OsDetalhe>("PATCH", `/v1/os/${id}`, { laudo: laudo.trim() || null }), onSuccess: (r) => (setMsg({ tipo: "ok", texto: "Laudo salvo." }), atualizar(r)), onError: erro });
  const foto = useMutation({ mutationFn: async (f: File) => api<OsDetalhe>("POST", `/v1/os/${id}/fotos`, { imagem: await reduzirFoto(f) }), onSuccess: atualizar, onError: erro });
  const entregar = useMutation({
    mutationFn: (forma: string) => api<OsDetalhe>("POST", `/v1/os/${id}/entregar`, { recebido_por: recebido.trim(), assinatura, pagamentos: o!.total ? [{ forma, valor: o!.total }] : [] }),
    onSuccess: (r) => (setEntregando(false), setMsg({ tipo: "ok", texto: "OS entregue. A venda foi registrada; a nota sai em Vendas (NFS-e do serviço e NFC-e das peças)." }), atualizar(r)),
    onError: erro,
  });
  if (!o) return null;
  const link = linkOrcamento(o.token);
  const podeEditar = ["aberta", "orcamento", "aprovada", "recusada", "execucao"].includes(o.status);
  const botoes: [StatusOs, string][] =
    o.status === "aberta" ? [["orcamento", "Mandar orçamento"], ["execucao", "Começar sem orçamento"]]
    : o.status === "orcamento" ? [["aprovada", "Cliente aprovou no balcão"], ["recusada", "Cliente recusou"]]
    : o.status === "aprovada" ? [["execucao", "Começar o serviço"]]
    : o.status === "recusada" ? [["pronta", "Devolver sem conserto"], ["orcamento", "Novo orçamento"]]
    : o.status === "execucao" ? [["pronta", "Serviço pronto"]]
    : [];
  return (
    <PainelLateral aberto titulo={`OS ${o.numero} · ${o.equipamento}`} aoFechar={aoFechar}>
      <div className="flex flex-col gap-5">
        {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
        <div className="flex flex-wrap items-center gap-3">
          <Selo tom={NOME_STATUS[o.status].tom}>{NOME_STATUS[o.status].nome}</Selo>
          <span className="text-sm text-zinc-500">{o.cliente_nome}{o.telefone ? ` · ${o.telefone}` : ""}{o.previsao ? ` · previsão ${o.previsao.split("-").reverse().join("/")}` : ""}</span>
        </div>
        <div className="rounded-2xl bg-zinc-50 p-4 text-[15px]"><span className="font-medium">Defeito relatado:</span> {o.defeito}</div>
        {temReparador && (
          <a href={`#/reparador?os=${id}`} className="inline-flex items-center justify-center gap-2 rounded-2xl border border-violet-200 bg-violet-50 px-4 py-3 text-[15px] font-medium text-violet-800 hover:bg-violet-100">
            <Wrench className="size-4" aria-hidden /> Pedir ajuda ao assistente do reparador
          </a>
        )}
        {o.tecnico && <div className="text-sm text-zinc-500">Técnico: <span className="font-medium text-zinc-800">{o.tecnico}</span> (a venda conta para ele)</div>}

        <div className="flex flex-wrap gap-2">
          {o.fotos.map((p) => <img key={p.id} src={p.imagem} alt={p.legenda ?? "Foto do equipamento"} className="size-20 rounded-xl object-cover" />)}
          {o.fotos.length < 8 && o.status !== "entregue" && (
            <button type="button" onClick={() => fotoRef.current?.click()} className="flex size-20 flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-zinc-300 text-xs text-zinc-500 active:bg-zinc-50">
              <Camera className="size-5" aria-hidden /> Foto
            </button>
          )}
          <input ref={fotoRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => e.target.files?.[0] && foto.mutate(e.target.files[0])} />
        </div>

        <div className="rounded-2xl border border-zinc-200 bg-white">
          {o.itens.map((i) => (
            <div key={i.id} className="flex items-center gap-3 border-b border-zinc-100 px-4 py-3 last:border-0">
              <div className="min-w-0 flex-1">
                <div className="text-[15px]">{i.descricao}</div>
                <div className="text-xs text-zinc-500">{i.tipo === "servico" ? "serviço" : "peça"}</div>
              </div>
              <span className="tabular-nums">{reais(i.total)}</span>
              {podeEditar && <button type="button" aria-label={`Tirar ${i.descricao}`} onClick={() => tirar.mutate(i.id)} className="flex size-10 items-center justify-center rounded-xl text-zinc-400 active:bg-red-50"><Trash2 className="size-4" aria-hidden /></button>}
            </div>
          ))}
          <div className="flex justify-between px-4 py-3 text-sm text-zinc-500"><span>Serviços {reais(o.servicos)} · Peças {reais(o.pecas)}</span><span className="text-lg font-bold text-zinc-900 tabular-nums">{reais(o.total)}</span></div>
        </div>
        {podeEditar && <BuscaItem aoEscolher={(p) => add.mutate(p.id)} />}

        {(o.status === "execucao" || o.status === "pronta" || o.status === "aprovada") && (
          <div className="flex flex-col gap-2">
            <label htmlFor="laudo" className="text-sm font-medium text-zinc-800">Laudo técnico (o que foi feito)</label>
            <TextoComVoz id="laudo" rows={3} valor={laudo} aoMudar={setLaudo} className="rounded-xl border border-zinc-200 bg-white px-3.5 py-2.5 text-[15px] focus:border-zinc-400 focus:outline-none" />
            <Botao variante="secundario" carregando={salvarLaudo.isPending} onClick={() => salvarLaudo.mutate()}>Salvar laudo</Botao>
          </div>
        )}

        {o.status === "orcamento" && (
          <div className="flex flex-col gap-3 rounded-2xl border border-amber-200 bg-amber-50/60 p-4">
            <div className="text-[15px] font-medium">Mande o orçamento: o cliente aprova pelo celular.</div>
            <div className="flex flex-wrap gap-2">
              <a href={linkWhatsApp(o.telefone, `Olá, ${o.cliente_nome}! O orçamento da OS ${o.numero} (${o.equipamento}) ficou em ${reais(o.total)}. Veja e aprove aqui: ${link}`)} target="_blank" rel="noreferrer" className="flex h-12 items-center gap-2 rounded-xl bg-emerald-600 px-4 text-[15px] font-semibold text-white">
                <MessageCircle className="size-5" aria-hidden /> Enviar no WhatsApp
              </a>
              <button type="button" onClick={() => void navigator.clipboard?.writeText(link).then(() => (setCopiado(true), setTimeout(() => setCopiado(false), 2000)))} className="flex h-12 items-center gap-2 rounded-xl border border-zinc-200 bg-white px-4 text-[15px] font-medium">
                <Copy className="size-4" aria-hidden /> {copiado ? "Link copiado" : "Copiar link"}
              </button>
            </div>
          </div>
        )}
        {o.status === "recusada" && o.recusa_motivo && <Aviso>Recusado: {o.recusa_motivo}</Aviso>}
        {o.aprovado_por && o.status !== "recusada" && o.status !== "orcamento" && <div className="text-sm text-zinc-500">Aprovado por {o.aprovado_por}.</div>}

        {!entregando && (
          <div className="grid gap-2 sm:grid-cols-2">
            {botoes.map(([st, nome]) => (
              <button key={st} type="button" disabled={passo.isPending} onClick={() => passo.mutate(st)} className={cn("h-14 rounded-2xl text-[15px] font-semibold active:scale-[.98]", st === "recusada" ? "border border-zinc-200 bg-white" : "bg-zinc-900 text-white")}>
                {nome}
              </button>
            ))}
            {o.status === "pronta" && (
              <button type="button" onClick={() => setEntregando(true)} className="flex h-14 items-center justify-center gap-2 rounded-2xl bg-emerald-600 text-[15px] font-semibold text-white active:scale-[.98] sm:col-span-2">
                <Check className="size-5" aria-hidden /> Entregar ao cliente
              </button>
            )}
            {!["entregue", "cancelada", "pronta"].includes(o.status) && (
              <button type="button" disabled={passo.isPending} onClick={() => passo.mutate("cancelada")} className="flex h-12 items-center justify-center gap-1 rounded-2xl text-sm font-medium text-red-700 active:bg-red-50 sm:col-span-2">
                <X className="size-4" aria-hidden /> Cancelar OS
              </button>
            )}
          </div>
        )}

        {entregando && (
          <div className="flex flex-col gap-4 rounded-2xl border border-emerald-200 bg-emerald-50/40 p-4">
            <Campo rotulo="Quem está retirando" value={recebido} onChange={(e) => setRecebido(e.target.value)} />
            <div className="text-sm font-medium text-zinc-800">Assinatura de quem retira</div>
            <Assinatura aoMudar={setAssinatura} />
            {!assinatura || recebido.trim().length < 2 ? (
              <p className="text-sm text-zinc-500">Preencha quem retira e a assinatura para receber e entregar.</p>
            ) : o.total ? (
              <ReceberAgora valor={o.total} descricao={`OS ${o.numero}`} origem={{ tipo: "os", id: o.id }} ocupado={entregar.isPending} textoBotao="Entregar e receber" aoRecebido={(fm) => (setMsg(null), entregar.mutate(fm))} />
            ) : (
              <Botao tamanho="lg" carregando={entregar.isPending} onClick={() => (setMsg(null), entregar.mutate("pix"))}>
                Entregar (sem valor a cobrar)
              </Botao>
            )}
            <button type="button" onClick={() => setEntregando(false)} className="h-11 text-sm font-medium text-zinc-600">Voltar</button>
          </div>
        )}
        {o.status === "entregue" && <Aviso tipo="ok">Entregue a {o.recebido_por}.{o.venda_id ? " A nota fiscal sai na tela de Vendas." : ""}</Aviso>}
      </div>
    </PainelLateral>
  );
}

/** Página do cliente (sem login): vê o orçamento e aprova ou recusa. */
export function OrcamentoOs({ token }: { token: string }) {
  const d = useQuery({
    queryKey: ["os-publica", token],
    queryFn: () => api<{ loja: string; numero: number; status: StatusOs; cliente: string; equipamento: string; marca_modelo: string | null; defeito: string; laudo: string | null; previsao: string | null; itens: { descricao: string; tipo: string; total: number }[]; total: number }>("GET", `/v1/publico/os/${token}`),
    retry: 1,
  });
  const [nome, setNome] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const responder = useMutation({
    mutationFn: (aprovado: boolean) => api<{ status: string }>("POST", `/v1/publico/os/${token}/resposta`, { aprovado, nome: nome.trim() }),
    onSuccess: (r) => (setMsg(r.status === "aprovada" ? "Obrigado! Orçamento aprovado. Avisamos quando ficar pronto." : "Tudo bem, registramos que você não quer o serviço."), void d.refetch()),
    onError: (e) => setMsg(e instanceof ErroApi ? e.message : "Não foi possível responder agora."),
  });
  if (d.isError) return <div className="flex min-h-dvh items-center justify-center bg-zinc-50 p-6 text-center text-zinc-600">Este link de orçamento não está valendo. Fale com a loja.</div>;
  const o = d.data;
  return (
    <div className="min-h-dvh bg-zinc-50 px-4 py-8 text-zinc-900">
      <div className="mx-auto flex max-w-lg flex-col gap-5">
        <div className="flex items-center gap-3">
          <div className="flex size-12 items-center justify-center rounded-2xl bg-zinc-900 text-white"><Wrench className="size-6" aria-hidden /></div>
          <div>
            <div className="text-xl font-bold">{o?.loja ?? "Orçamento"}</div>
            {o && <div className="text-sm text-zinc-500">OS {o.numero} · {o.equipamento}{o.marca_modelo ? ` (${o.marca_modelo})` : ""}</div>}
          </div>
        </div>
        {o && (
          <>
            <div className="rounded-2xl bg-white p-4 text-[15px] shadow-xs"><span className="font-medium">Defeito:</span> {o.defeito}{o.laudo && <div className="mt-2"><span className="font-medium">Diagnóstico:</span> {o.laudo}</div>}</div>
            <div className="rounded-2xl bg-white shadow-xs">
              {o.itens.map((i, k) => (
                <div key={k} className="flex justify-between gap-3 border-b border-zinc-100 px-4 py-3 last:border-0">
                  <span>{i.descricao} <span className="text-xs text-zinc-500">{i.tipo === "servico" ? "serviço" : "peça"}</span></span>
                  <span className="tabular-nums">{reais(i.total)}</span>
                </div>
              ))}
              <div className="flex justify-between px-4 py-4 text-xl font-bold"><span>Total</span><span className="tabular-nums">{reais(o.total)}</span></div>
            </div>
            {msg && <div role="status" className="rounded-2xl bg-emerald-50 px-4 py-3 text-[15px] font-medium text-emerald-800">{msg}</div>}
            {o.status === "orcamento" ? (
              <div className="flex flex-col gap-3">
                <input value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Seu nome" aria-label="Seu nome" className="h-14 rounded-2xl border border-zinc-200 bg-white px-4 text-[16px] outline-none focus:border-zinc-400" />
                <button type="button" disabled={nome.trim().length < 2 || responder.isPending} onClick={() => responder.mutate(true)} className="h-16 rounded-2xl bg-emerald-600 text-lg font-semibold text-white disabled:opacity-40 active:scale-[.99]">Aprovar o orçamento</button>
                <button type="button" disabled={nome.trim().length < 2 || responder.isPending} onClick={() => responder.mutate(false)} className="h-14 rounded-2xl border border-zinc-200 bg-white text-[16px] font-medium disabled:opacity-40">Não quero o serviço</button>
              </div>
            ) : (
              <div className="rounded-2xl bg-zinc-100 px-4 py-3 text-center text-[15px]">Situação: <span className="font-semibold">{NOME_STATUS[o.status].nome}</span></div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
