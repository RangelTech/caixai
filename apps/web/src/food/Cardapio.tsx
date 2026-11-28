import { alternarEscolha, faltando, gruposDe, textoLimite } from "./combo";
import { useMutation, useQuery } from "@tanstack/react-query";
import { BellRing, Check, ChevronLeft, Minus, Plus, Receipt, Search, ShoppingBag, UtensilsCrossed } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { api, ErroApi, BASE } from "../api";
import { cn } from "../ui/base";
import { reais } from "../ui/numeros";
import { comAdicionais, contarItens, filtrarCardapio, itensParaApi, obsDe, qtdTela, quantidadeDe, somar, tirarUm, totalSacola, type GrupoCardapio, type ProdutoCardapio, type Sacola } from "./sacola";

interface MesaPublica {
  loja: string;
  mesa: { numero: number; nome: string | null };
  cardapio: GrupoCardapio[];
  comanda: { status: string; itens: { descricao: string; quantidade: number; total: number; status: string; obs: string | null }[]; subtotal: number; taxa_servico: number; total_com_taxa: number } | null;
}

const ROTULO_STATUS: Record<string, string> = { pendente: "Na fila", preparo: "Preparando", pronto: "Pronto", entregue: "Entregue" };

/** Botões de quantidade grandes (toque), usados no cardápio, na sacola e no garçom. */
export function Quantidade({ valor, aoMenos, aoMais, rotulo }: { valor: number; aoMenos: () => void; aoMais: () => void; rotulo: string }) {
  if (!valor)
    return (
      <button type="button" aria-label={`Adicionar ${rotulo}`} onClick={aoMais} className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-zinc-900 text-white shadow-sm transition-transform active:scale-95">
        <Plus className="size-5" aria-hidden />
      </button>
    );
  return (
    <div className="flex shrink-0 items-center gap-1 rounded-2xl bg-zinc-100 p-1">
      <button type="button" aria-label={`Tirar um ${rotulo}`} onClick={aoMenos} className="flex size-11 items-center justify-center rounded-xl bg-white shadow-sm transition-transform active:scale-95">
        <Minus className="size-5" aria-hidden />
      </button>
      <span className="w-8 text-center text-lg font-semibold tabular-nums">{valor}</span>
      <button type="button" aria-label={`Mais um ${rotulo}`} onClick={aoMais} className="flex size-11 items-center justify-center rounded-xl bg-zinc-900 text-white shadow-sm transition-transform active:scale-95">
        <Plus className="size-5" aria-hidden />
      </button>
    </div>
  );
}

/** Lista do cardápio com categorias em faixa rolável e busca; serve ao cliente (QR), ao garçom e ao totem. */
/** Escolha dos adicionais (toque liga e desliga; nada de lista suspensa). */
function EscolherAdicionais({ produto, aoConfirmar, aoFechar }: { produto: ProdutoCardapio; aoConfirmar: (extras: string[]) => void; aoFechar: () => void }) {
  const [sel, setSel] = useState<string[]>([]);
  const final = comAdicionais(produto, sel);
  const todos = produto.adicionais ?? [];
  const grupos = gruposDe(todos);
  const extras = todos.filter((a) => !a.grupo);
  const faltam = faltando(todos, sel);
  const tocar = (id: string) => setSel(alternarEscolha(todos, sel, id));
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-zinc-900/40 sm:items-center" onClick={aoFechar}>
      <div role="dialog" aria-label={`Adicionais de ${produto.descricao}`} className="max-h-[88dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-t-3xl bg-white p-6 shadow-2xl sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
        <div className="text-xl font-semibold">{produto.descricao}</div>
        <div className="mb-4 text-sm text-zinc-500">{grupos.length ? "Escolha as opções do seu pedido." : "Quer acrescentar alguma coisa?"}</div>
        <div className="flex max-h-[55dvh] flex-col gap-2 overflow-y-auto">
          {grupos.map((g) => (
            <div key={g.nome} className="flex flex-col gap-2" role={g.limite.maximo === 1 ? "radiogroup" : "group"} aria-label={g.nome}>
              <div className="mt-1 flex items-center justify-between text-sm font-semibold text-zinc-700">
                <span>
                  {g.nome} <span className="font-normal text-zinc-500">· {textoLimite(g.limite)}</span>
                </span>
                {g.limite.minimo > 0 && <span className="rounded-full bg-zinc-900 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-white">Obrigatório</span>}
              </div>
              {g.opcoes
                .map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    role={g.limite.maximo === 1 ? "radio" : "checkbox"}
                    aria-checked={sel.includes(a.id)}
                    onClick={() => tocar(a.id)}
                    className={cn("flex h-14 items-center justify-between rounded-2xl border-2 px-4 text-[16px] font-medium", sel.includes(a.id) ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white")}
                  >
                    <span>{a.nome}</span>
                    <span className="tabular-nums">{a.preco ? `+ ${reais(a.preco)}` : "incluso"}</span>
                  </button>
                ))}
            </div>
          ))}
          {grupos.length > 0 && extras.length > 0 && <div className="mt-1 text-sm font-semibold text-zinc-700">Extras</div>}
          {extras.map((a) => (
            <button
              key={a.id}
              type="button"
              aria-pressed={sel.includes(a.id)}
              onClick={() => tocar(a.id)}
              className={cn("flex h-14 items-center justify-between rounded-2xl border-2 px-4 text-[16px] font-medium", sel.includes(a.id) ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white")}
            >
              <span>{a.nome}</span>
              <span className="tabular-nums">+ {reais(a.preco)}</span>
            </button>
          ))}
        </div>
        <div className="mt-5 grid grid-cols-2 gap-3">
          <button type="button" onClick={aoFechar} className="h-14 rounded-2xl border border-zinc-200 text-[16px] font-medium">
            Cancelar
          </button>
          <button type="button" disabled={faltam.length > 0} onClick={() => aoConfirmar(sel)} className="h-14 rounded-2xl bg-zinc-900 text-[16px] font-semibold text-white disabled:opacity-40">
            {faltam.length ? `Escolha ${faltam[0]}` : `Adicionar · ${reais(final.preco)}`}
          </button>
        </div>
      </div>
    </div>
  );
}

export function ListaCardapio({ grupos, sacola, aoMudar, grande = false, adicionais = true }: { grupos: GrupoCardapio[]; sacola: Sacola; aoMudar: (s: Sacola) => void; grande?: boolean; adicionais?: boolean }) {
  const [escolhendo, setEscolhendo] = useState<ProdutoCardapio | null>(null);
  const temExtras = (p: ProdutoCardapio) => adicionais && !!p.adicionais?.length;
  const mais = (p: ProdutoCardapio) => (temExtras(p) ? setEscolhendo(p) : aoMudar(somar(sacola, p)));
  const [busca, setBusca] = useState("");
  const refs = useRef<Record<string, HTMLDivElement | null>>({});
  const vis = useMemo(() => filtrarCardapio(grupos, busca), [grupos, busca]);
  return (
    <div className="flex flex-col gap-4">
      <div className="sticky top-0 z-10 -mx-4 flex flex-col gap-3 bg-zinc-50/95 px-4 pb-3 pt-2 backdrop-blur">
        <label className="flex h-12 items-center gap-3 rounded-2xl border border-zinc-200 bg-white px-4 shadow-xs">
          <Search className="size-5 text-zinc-400" aria-hidden />
          <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Procurar no cardápio" aria-label="Procurar no cardápio" className="h-full flex-1 bg-transparent text-[16px] outline-none" />
        </label>
        {!busca && (
          <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none]">
            {grupos.map((g) => (
              <button key={g.id} type="button" onClick={() => refs.current[g.id]?.scrollIntoView({ behavior: "smooth", block: "start" })} className="h-10 shrink-0 rounded-full border border-zinc-200 bg-white px-4 text-sm font-medium text-zinc-700 shadow-xs active:bg-zinc-100">
                {g.nome}
              </button>
            ))}
          </div>
        )}
      </div>
      {vis.map((g) => (
        <div key={g.id} ref={(el) => void (refs.current[g.id] = el)} className="scroll-mt-32">
          <h2 className="mb-2 px-1 text-lg font-semibold tracking-tight">{g.nome}</h2>
          <div className={cn("grid gap-2", grande && "sm:grid-cols-2 lg:grid-cols-3")}>
            {g.produtos.map((p: ProdutoCardapio) => (
              <div key={p.id} className={cn("flex items-center gap-3 rounded-2xl border border-zinc-200 bg-white p-3 shadow-xs", !p.foto && "pl-4")}>
                {p.foto && (
                  <button type="button" onClick={() => mais(p)} className={cn("shrink-0 overflow-hidden rounded-xl bg-zinc-100", grande ? "size-24" : "size-16")} aria-hidden tabIndex={-1}>
                    <img src={`${BASE}${p.foto}`} alt="" loading="lazy" className="size-full object-cover" />
                  </button>
                )}
                <button type="button" onClick={() => mais(p)} className="min-w-0 flex-1 text-left">
                  <div className={cn("font-medium leading-snug", grande ? "text-lg" : "text-[16px]")}>{p.descricao}</div>
                  <div className="mt-0.5 text-[15px] font-semibold tabular-nums text-zinc-700">{reais(p.preco)}</div>
                  {temExtras(p) && <div className="text-xs text-zinc-500">com adicionais</div>}
                </button>
                <Quantidade valor={quantidadeDe(sacola, p.id)} rotulo={p.descricao} aoMais={() => mais(p)} aoMenos={() => aoMudar(tirarUm(sacola, p.id))} />
              </div>
            ))}
          </div>
        </div>
      ))}
      {vis.length === 0 && <p className="py-10 text-center text-zinc-500">Nada com esse nome no cardápio.</p>}
      {escolhendo && <EscolherAdicionais produto={escolhendo} aoFechar={() => setEscolhendo(null)} aoConfirmar={(ex) => (aoMudar(somar(sacola, comAdicionais(escolhendo, ex), 1, "", ex)), setEscolhendo(null))} />}
    </div>
  );
}

/** Revisão da sacola: linhas com quantidade e observação. */
export function RevisaoSacola({ sacola, aoMudar }: { sacola: Sacola; aoMudar: (s: Sacola) => void }) {
  return (
    <div className="flex flex-col gap-3">
      {sacola.map((x, i) => (
        <div key={`${x.produto.id}-${i}`} className="rounded-2xl border border-zinc-200 bg-white p-4">
          <div className="flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <div className="text-[16px] font-medium">{x.produto.descricao}</div>
              <div className="text-sm tabular-nums text-zinc-500">{reais(x.produto.preco * x.qtd)}</div>
            </div>
            <Quantidade valor={x.qtd} rotulo={x.produto.descricao} aoMais={() => aoMudar(somar(sacola, x.produto, 1, x.obs, x.extras ?? []))} aoMenos={() => aoMudar(somar(sacola, x.produto, -1, x.obs, x.extras ?? []))} />
          </div>
          <input value={x.obs} onChange={(e) => aoMudar(obsDe(sacola, i, e.target.value))} placeholder="Observação (ex.: sem cebola)" aria-label={`Observação de ${x.produto.descricao}`} className="mt-3 h-11 w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 text-[15px] outline-none focus:border-zinc-400 focus:bg-white" />
        </div>
      ))}
    </div>
  );
}

/** Cardápio do QR da mesa (spec 67 §21.6): o cliente pede pelo celular e o pedido cai na comanda e na produção. */
export function CardapioMesa({ token }: { token: string }) {
  const dados = useQuery({ queryKey: ["mesa-publica", token], queryFn: () => api<MesaPublica>("GET", `/v1/publico/mesas/${token}`), refetchInterval: 15_000, retry: 1 });
  const [aba, setAba] = useState<"cardapio" | "sacola" | "conta">("cardapio");
  const [sacola, setSacola] = useState<Sacola>([]);
  const [nome, setNome] = useState("");
  const [aviso, setAviso] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const enviar = useMutation({
    mutationFn: () => api("POST", `/v1/publico/mesas/${token}/pedido`, { itens: itensParaApi(sacola), ...(nome.trim() ? { nome: nome.trim() } : {}) }),
    onSuccess: () => {
      setSacola([]);
      setAba("conta");
      setAviso({ tipo: "ok", texto: "Pedido enviado! Já está na fila da cozinha." });
      void dados.refetch();
    },
    onError: (e) => setAviso({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não foi possível enviar. Tente de novo." }),
  });
  const chamar = useMutation({
    mutationFn: (tipo: "garcom" | "conta") => api("POST", `/v1/publico/mesas/${token}/chamar`, { tipo }),
    onSuccess: (_r, tipo) => {
      setAviso({ tipo: "ok", texto: tipo === "conta" ? "Pedimos a sua conta. O garçom já vem." : "Chamamos o garçom. Ele já vem." });
      void dados.refetch();
    },
    onError: (e) => setAviso({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não foi possível chamar." }),
  });

  if (dados.isError)
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-zinc-50 px-6 text-center">
        <UtensilsCrossed className="size-10 text-zinc-300" aria-hidden />
        <h1 className="text-xl font-semibold">Este QR Code não está valendo</h1>
        <p className="text-zinc-500">Peça ajuda ao garçom.</p>
      </div>
    );
  const d = dados.data;
  const qtd = contarItens(sacola);
  return (
    <div className="min-h-dvh bg-zinc-50 pb-36 text-zinc-900">
      <header className="bg-white px-4 pb-4 pt-6 shadow-xs">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="truncate text-xl font-bold tracking-tight">{d?.loja ?? "Cardápio"}</div>
            <div className="text-sm text-zinc-500">Peça por aqui e receba na mesa</div>
          </div>
          {d && <div className="shrink-0 rounded-2xl bg-zinc-900 px-4 py-2 text-center text-white"><div className="text-[11px] uppercase tracking-wider text-zinc-300">Mesa</div><div className="text-2xl font-bold leading-none tabular-nums">{d.mesa.nome ?? d.mesa.numero}</div></div>}
        </div>
      </header>
      <main className="mx-auto max-w-2xl px-4 pt-4">
        {aviso && (
          <div role="status" className={cn("mb-4 flex items-center gap-3 rounded-2xl px-4 py-3 text-[15px] font-medium", aviso.tipo === "ok" ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-800")}>
            {aviso.tipo === "ok" && <Check className="size-5 shrink-0" aria-hidden />}
            {aviso.texto}
          </div>
        )}
        {!d && <div className="py-20 text-center text-zinc-500">Abrindo o cardápio…</div>}
        {d && aba === "cardapio" && <ListaCardapio grupos={d.cardapio} sacola={sacola} aoMudar={setSacola} />}
        {d && aba === "sacola" && (
          <div className="flex flex-col gap-4">
            <button type="button" onClick={() => setAba("cardapio")} className="flex h-11 items-center gap-1 self-start text-[15px] font-medium text-zinc-600">
              <ChevronLeft className="size-5" aria-hidden /> Continuar escolhendo
            </button>
            <h1 className="text-2xl font-bold tracking-tight">Seu pedido</h1>
            {sacola.length ? <RevisaoSacola sacola={sacola} aoMudar={setSacola} /> : <p className="text-zinc-500">A sacola está vazia.</p>}
            <input value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Seu nome (opcional)" aria-label="Seu nome" className="h-12 rounded-2xl border border-zinc-200 bg-white px-4 text-[16px] outline-none focus:border-zinc-400" />
          </div>
        )}
        {d && aba === "conta" && (
          <div className="flex flex-col gap-4">
            <h1 className="text-2xl font-bold tracking-tight">Conta da mesa</h1>
            {!d.comanda || d.comanda.itens.length === 0 ? (
              <p className="text-zinc-500">Nada pedido ainda.</p>
            ) : (
              <div className="rounded-2xl border border-zinc-200 bg-white">
                {d.comanda.itens.map((i, k) => (
                  <div key={k} className="flex items-center justify-between gap-3 border-b border-zinc-100 px-4 py-3 last:border-0">
                    <div className="min-w-0">
                      <div className="text-[15px]">
                        {qtdTela(i.quantidade)}× {i.descricao}
                      </div>
                      <div className={cn("text-xs font-medium", i.status === "pronto" ? "text-emerald-700" : "text-zinc-500")}>{ROTULO_STATUS[i.status] ?? i.status}</div>
                    </div>
                    <span className="shrink-0 tabular-nums">{reais(i.total)}</span>
                  </div>
                ))}
                <div className="flex justify-between px-4 py-3 text-sm text-zinc-500">
                  <span>Serviço (10%, opcional)</span>
                  <span className="tabular-nums">{reais(d.comanda.taxa_servico)}</span>
                </div>
                <div className="flex justify-between border-t border-zinc-200 px-4 py-4 text-lg font-bold">
                  <span>Total</span>
                  <span className="tabular-nums">{reais(d.comanda.total_com_taxa)}</span>
                </div>
              </div>
            )}
            <button type="button" disabled={chamar.isPending || !d.comanda} onClick={() => chamar.mutate("conta")} className="flex h-14 items-center justify-center gap-2 rounded-2xl bg-zinc-900 text-[16px] font-semibold text-white shadow-sm disabled:opacity-40 active:scale-[.99]">
              <Receipt className="size-5" aria-hidden /> {d.comanda?.status === "conta" ? "Conta pedida — o garçom já vem" : "Pedir a conta"}
            </button>
          </div>
        )}
      </main>
      <nav className="fixed inset-x-0 bottom-0 border-t border-zinc-200 bg-white/95 px-4 pb-[max(12px,env(safe-area-inset-bottom))] pt-3 backdrop-blur">
        <div className="mx-auto flex max-w-2xl flex-col gap-2">
          {aba === "sacola" ? (
            <button type="button" disabled={!qtd || enviar.isPending} onClick={() => (setAviso(null), enviar.mutate())} className="flex h-14 items-center justify-between rounded-2xl bg-zinc-900 px-5 text-[16px] font-semibold text-white shadow-sm disabled:opacity-40 active:scale-[.99]">
              <span>{enviar.isPending ? "Enviando…" : "Enviar pedido"}</span>
              <span className="tabular-nums">{reais(totalSacola(sacola))}</span>
            </button>
          ) : qtd > 0 ? (
            <button type="button" onClick={() => (setAviso(null), setAba("sacola"))} className="flex h-14 items-center justify-between rounded-2xl bg-zinc-900 px-5 text-[16px] font-semibold text-white shadow-sm active:scale-[.99]">
              <span className="flex items-center gap-2">
                <ShoppingBag className="size-5" aria-hidden /> Ver pedido · {qtd} {qtd === 1 ? "item" : "itens"}
              </span>
              <span className="tabular-nums">{reais(totalSacola(sacola))}</span>
            </button>
          ) : null}
          <div className="grid grid-cols-3 gap-2">
            <button type="button" onClick={() => setAba("cardapio")} className={cn("flex h-12 flex-col items-center justify-center rounded-xl text-xs font-medium", aba === "cardapio" ? "bg-zinc-100 text-zinc-900" : "text-zinc-500")}>
              <UtensilsCrossed className="size-5" aria-hidden /> Cardápio
            </button>
            <button type="button" onClick={() => setAba("conta")} className={cn("flex h-12 flex-col items-center justify-center rounded-xl text-xs font-medium", aba === "conta" ? "bg-zinc-100 text-zinc-900" : "text-zinc-500")}>
              <Receipt className="size-5" aria-hidden /> Minha conta
            </button>
            <button type="button" disabled={chamar.isPending} onClick={() => chamar.mutate("garcom")} className="flex h-12 flex-col items-center justify-center rounded-xl text-xs font-medium text-zinc-500 active:bg-zinc-100">
              <BellRing className="size-5" aria-hidden /> Chamar garçom
            </button>
          </div>
        </div>
      </nav>
    </div>
  );
}
