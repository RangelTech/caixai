import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Lightbulb, Plus, Search, Trash2, X } from "lucide-react";
import { useState } from "react";
import { api, ErroApi } from "../api";
import { Aviso, Botao, Campo, Selo, cn } from "../ui/base";
import { CampoDinheiro, lerQuantidade, qtd, reais, useAtrasado } from "../ui/numeros";
import { TelaCheia } from "../ui/painel";
import { EntradaManual } from "./EntradaManual";

type Resumo = { id: string; numero: number; status: "aberto" | "enviado" | "recebido" | "cancelado"; fornecedor: string; total: number; previsto_para: string | null; momento: number };
type Detalhe = Resumo & { fornecedor_id: string; fornecedor_telefone: string | null; observacao: string | null; itens: { produto_id: string; descricao: string; unidade: string; quantidade: number; custo_unitario: number; total: number }[] };
type Sugestao = { produto_id: string; descricao: string; unidade: string; saldo: number; estoque_minimo: number; quantidade: number; custo_unitario: number | null; fornecedor_id: string | null; fornecedor: string | null };
type Linha = { produto: { id: string; descricao: string; unidade: string; por_peso?: boolean; custo: number | null }; quantidade: string; custo: number | null };

const NOME = { aberto: "Aberto", enviado: "Enviado", recebido: "Recebido", cancelado: "Cancelado" } as const;

/** Pedidos de compra ao fornecedor: sugestão pelo estoque mínimo, envio pelo WhatsApp e recebimento (vira a entrada da nota). */
export function Compras({ aoFechar }: { aoFechar: () => void }) {
  const qc = useQueryClient();
  const lista = useQuery({ queryKey: ["compras"], queryFn: () => api<Resumo[]>("GET", "/v1/compras") });
  const [editor, setEditor] = useState<{ fornecedor: { id: string; nome: string } | null; linhas: Linha[] } | null>(null);
  const [aberto, setAberto] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const sugerir = useMutation({
    mutationFn: () => api<Sugestao[]>("GET", "/v1/compras/sugestao"),
    onSuccess: (s) => {
      if (!s.length) return setMsg("Nada abaixo do estoque mínimo agora.");
      // abre o pedido do fornecedor que tem mais itens para repor
      const porForn = new Map<string, Sugestao[]>();
      for (const x of s) porForn.set(x.fornecedor_id ?? "", [...(porForn.get(x.fornecedor_id ?? "") ?? []), x]);
      const [fid, itens] = [...porForn.entries()].sort((a, b) => b[1].length - a[1].length)[0]!;
      setEditor({
        fornecedor: fid ? { id: fid, nome: itens[0]!.fornecedor! } : null,
        linhas: itens.map((x) => ({ produto: { id: x.produto_id, descricao: x.descricao, unidade: x.unidade, custo: x.custo_unitario }, quantidade: qtd(x.quantidade), custo: x.custo_unitario })),
      });
      setMsg(porForn.size > 1 ? `Há itens para repor de ${porForn.size} fornecedores: abri o de ${itens[0]!.fornecedor ?? "sem fornecedor"}. Os outros aparecem na próxima sugestão.` : null);
    },
  });
  return (
    <TelaCheia
      titulo="Pedidos de compra"
      subtitulo="O que pedir ao fornecedor e o que já chegou"
      aoFechar={aoFechar}
      acoes={
        <>
          <Botao variante="secundario" carregando={sugerir.isPending} onClick={() => sugerir.mutate()}>
            <Lightbulb className="size-4" aria-hidden /> Sugerir pelo estoque mínimo
          </Botao>
          <Botao onClick={() => setEditor({ fornecedor: null, linhas: [] })}>
            <Plus className="size-4" aria-hidden /> Novo pedido
          </Botao>
        </>
      }
    >
      <div className="mx-auto flex max-w-5xl flex-col gap-3 px-4 py-6 sm:px-8">
        {msg && <Aviso tipo="info">{msg}</Aviso>}
        {(lista.data ?? []).map((p) => (
          <button key={p.id} type="button" onClick={() => setAberto(p.id)} className="flex items-center justify-between gap-3 rounded-2xl border border-zinc-200 bg-white px-5 py-4 text-left hover:shadow-md">
            <div className="min-w-0">
              <div className="font-medium">
                Compra nº {p.numero} · {p.fornecedor}
              </div>
              <div className="text-sm text-zinc-500">{new Date(p.momento).toLocaleDateString("pt-BR")}{p.previsto_para ? ` · previsto ${p.previsto_para.split("-").reverse().join("/")}` : ""}</div>
            </div>
            <div className="flex shrink-0 items-center gap-3">
              <Selo tom={p.status === "cancelado" ? "alerta" : p.status === "recebido" ? "neutro" : "marca"}>{NOME[p.status]}</Selo>
              <span className="w-28 text-right font-semibold tabular-nums">{reais(p.total)}</span>
            </div>
          </button>
        ))}
        {lista.isSuccess && !lista.data.length && <p className="rounded-2xl border border-dashed border-zinc-300 p-10 text-center text-zinc-500">Nenhum pedido de compra ainda. Use "Sugerir pelo estoque mínimo" para começar pelo que está acabando.</p>}
      </div>
      {editor && <EditorCompra inicial={editor} aoFechar={() => setEditor(null)} aoSalvar={(id) => (setEditor(null), void qc.invalidateQueries({ queryKey: ["compras"] }), setAberto(id))} />}
      {aberto && <DetalheCompra id={aberto} aoFechar={() => setAberto(null)} />}
    </TelaCheia>
  );
}

function EditorCompra({ inicial, aoFechar, aoSalvar }: { inicial: { fornecedor: { id: string; nome: string } | null; linhas: Linha[] }; aoFechar: () => void; aoSalvar: (id: string) => void }) {
  const [forn, setForn] = useState(inicial.fornecedor);
  const [linhas, setLinhas] = useState<Linha[]>(inicial.linhas);
  const [previsto, setPrevisto] = useState("");
  const [busca, setBusca] = useState("");
  const [buscaF, setBuscaF] = useState("");
  const t = useAtrasado(busca);
  const tf = useAtrasado(buscaF);
  const [erro, setErro] = useState<string | null>(null);
  const produtos = useQuery({ queryKey: ["compra-prod", t], queryFn: () => api<Linha["produto"][]>("GET", `/v1/produtos?limite=10&q=${encodeURIComponent(t)}`), enabled: t.trim().length >= 2 });
  const fornecedores = useQuery({ queryKey: ["fornecedores", tf], queryFn: () => api<{ id: string; nome: string }[]>("GET", `/v1/fornecedores?limite=8&q=${encodeURIComponent(tf)}`), enabled: tf.trim().length >= 2 });
  const total = linhas.reduce((s, l) => s + Math.round(((lerQuantidade(l.quantidade) ?? 0) * (l.custo ?? 0)) / 1000), 0);
  const salvar = useMutation({
    mutationFn: () => api<{ id: string }>("POST", "/v1/compras", { fornecedor_id: forn!.id, itens: linhas.map((l) => ({ produto_id: l.produto.id, quantidade: lerQuantidade(l.quantidade) ?? 0, custo_unitario: l.custo ?? 0 })), ...(previsto ? { previsto_para: previsto } : {}) }),
    onSuccess: (r) => aoSalvar(r.id),
    onError: (e) => setErro(e instanceof ErroApi ? e.message : "Não foi possível salvar."),
  });
  return (
    <TelaCheia
      titulo="Novo pedido de compra"
      subtitulo={forn?.nome ?? "Escolha o fornecedor"}
      aoFechar={aoFechar}
      acoes={
        <>
          <span className="hidden text-lg font-bold tabular-nums sm:inline">{reais(total)}</span>
          <Botao carregando={salvar.isPending} onClick={() => (setErro(null), !forn ? setErro("Escolha o fornecedor.") : !linhas.length ? setErro("Adicione os itens.") : salvar.mutate())}>
            Salvar pedido
          </Botao>
        </>
      }
    >
      <div className="mx-auto grid max-w-5xl gap-6 px-4 py-6 sm:px-8 lg:grid-cols-[minmax(0,1fr)_320px]">
        <section className="flex flex-col gap-3 rounded-2xl border border-zinc-200 bg-white p-5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-zinc-400" aria-hidden />
            <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Adicionar produto" aria-label="Buscar produto" className="h-11 w-full rounded-xl border border-zinc-200 bg-white pl-10 pr-3 text-[15px] focus:border-zinc-400 focus:outline-none" />
          </div>
          {busca.trim().length >= 2 &&
            (produtos.data ?? []).map((p) => (
              <button key={p.id} type="button" onClick={() => (setLinhas([...linhas, { produto: p, quantidade: "1", custo: p.custo }]), setBusca(""))} className="flex justify-between rounded-xl px-3 py-2 text-left hover:bg-zinc-50">
                <span>{p.descricao}</span>
                <span className="text-sm text-zinc-500">custo {reais(p.custo)}</span>
              </button>
            ))}
          {linhas.map((l, n) => (
            <div key={n} className="grid grid-cols-[1fr_100px_130px_auto] items-end gap-2 border-t border-zinc-100 pt-3">
              <div className="min-w-0 pb-2 font-medium">
                <div className="truncate">{l.produto.descricao}</div>
              </div>
              <Campo rotulo={n === 0 ? `Qtd` : ""} aria-label={`Quantidade de ${l.produto.descricao}`} inputMode="decimal" value={l.quantidade} onChange={(e) => setLinhas(linhas.map((x, k) => (k === n ? { ...x, quantidade: e.target.value } : x)))} />
              <CampoDinheiro rotulo={n === 0 ? "Custo unit." : ""} valor={l.custo} aoMudar={(v) => setLinhas(linhas.map((x, k) => (k === n ? { ...x, custo: v } : x)))} />
              <button type="button" aria-label={`Tirar ${l.produto.descricao}`} className="mb-2 flex size-10 items-center justify-center rounded-xl text-zinc-400 hover:bg-red-50 hover:text-red-600" onClick={() => setLinhas(linhas.filter((_, k) => k !== n))}>
                <Trash2 className="size-4" />
              </button>
            </div>
          ))}
          {!linhas.length && <p className="text-sm text-zinc-500">Adicione os produtos que vai pedir.</p>}
        </section>
        <section className="flex flex-col gap-3 rounded-2xl border border-zinc-200 bg-white p-5">
          <h3 className="font-semibold">Fornecedor</h3>
          {forn ? (
            <div className="flex items-center justify-between rounded-xl bg-zinc-50 px-4 py-3">
              <span className="font-medium">{forn.nome}</span>
              <button type="button" aria-label="Trocar fornecedor" className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-200" onClick={() => setForn(null)}>
                <X className="size-4" />
              </button>
            </div>
          ) : (
            <>
              <input value={buscaF} onChange={(e) => setBuscaF(e.target.value)} placeholder="Nome ou CNPJ" aria-label="Buscar fornecedor" className="h-11 rounded-xl border border-zinc-200 bg-white px-3.5 text-[15px] focus:border-zinc-400 focus:outline-none" />
              {(fornecedores.data ?? []).map((f) => (
                <button key={f.id} type="button" onClick={() => (setForn(f), setBuscaF(""))} className="rounded-xl px-3 py-2 text-left hover:bg-zinc-50">
                  {f.nome}
                </button>
              ))}
            </>
          )}
          <Campo rotulo="Previsão de chegada" type="date" value={previsto} onChange={(e) => setPrevisto(e.target.value)} />
          <div className="flex justify-between border-t border-zinc-100 pt-3 text-lg font-semibold">
            <span>Total</span>
            <span className="tabular-nums">{reais(total)}</span>
          </div>
          {erro && <Aviso>{erro}</Aviso>}
        </section>
      </div>
    </TelaCheia>
  );
}

function DetalheCompra({ id, aoFechar }: { id: string; aoFechar: () => void }) {
  const qc = useQueryClient();
  const d = useQuery({ queryKey: ["compra", id], queryFn: () => api<Detalhe>("GET", `/v1/compras/${id}`) });
  const [receber, setReceber] = useState(false);
  const status = useMutation({
    mutationFn: (para: "enviado" | "cancelado") => api("POST", `/v1/compras/${id}/status`, { para }),
    onSuccess: () => (void d.refetch(), void qc.invalidateQueries({ queryKey: ["compras"] })),
  });
  const p = d.data;
  const texto = p ? [`Pedido de compra nº ${p.numero}`, "", ...p.itens.map((i) => `• ${qtd(i.quantidade)} ${i.unidade} ${i.descricao}`), "", "Obrigado!"].join("\n") : "";
  const zap = p ? `https://wa.me/${p.fornecedor_telefone ? `55${p.fornecedor_telefone}` : ""}?text=${encodeURIComponent(texto)}` : "#";
  return (
    <TelaCheia
      titulo={p ? `Compra nº ${p.numero} · ${p.fornecedor}` : "Carregando…"}
      subtitulo={p ? `${NOME[p.status]} · ${reais(p.total)}` : undefined}
      aoFechar={aoFechar}
      acoes={
        p &&
        !["recebido", "cancelado"].includes(p.status) && (
          <>
            <a href={zap} target="_blank" rel="noreferrer" onClick={() => p.status === "aberto" && status.mutate("enviado")} className="inline-flex h-11 items-center rounded-xl border border-zinc-200 bg-white px-4 text-sm font-medium hover:bg-zinc-50">
              Enviar no WhatsApp
            </a>
            <Botao variante="perigo" onClick={() => window.confirm("Cancelar este pedido de compra?") && status.mutate("cancelado")}>
              Cancelar
            </Botao>
            <Botao onClick={() => setReceber(true)}>Chegou: receber</Botao>
          </>
        )
      }
    >
      {p && (
        <div className="mx-auto flex max-w-4xl flex-col gap-3 px-4 py-6 sm:px-8">
          {p.itens.map((i, n) => (
            <div key={n} className={cn("flex items-center justify-between gap-3 rounded-2xl border border-zinc-200 bg-white px-5 py-3")}>
              <span>
                {i.descricao}
                <span className="block text-sm text-zinc-500">
                  {qtd(i.quantidade)} {i.unidade} × {reais(i.custo_unitario)}
                </span>
              </span>
              <span className="font-semibold tabular-nums">{reais(i.total)}</span>
            </div>
          ))}
          {p.status === "recebido" && <Aviso tipo="ok">Recebido: a entrada da nota foi lançada (estoque, custo e contas a pagar).</Aviso>}
        </div>
      )}
      {receber && p && (
        <EntradaManual
          compraId={p.id}
          inicial={{ fornecedor: { id: p.fornecedor_id, nome: p.fornecedor }, itens: p.itens.map((i) => ({ produto: { id: i.produto_id, descricao: i.descricao, unidade: i.unidade, por_peso: false, custo: i.custo_unitario }, quantidade: qtd(i.quantidade), custo: i.custo_unitario })) }}
          aoFechar={() => (setReceber(false), void d.refetch())}
        />
      )}
    </TelaCheia>
  );
}
