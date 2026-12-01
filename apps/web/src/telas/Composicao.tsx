/**
 * Composição do produto (spec 73 §9.3), recolhida no fim do cadastro: receita (o que o produto consome ao ser vendido)
 * e rendimento (o que ele rende quando é desmontado, como a carcaça no açougue). Opcional: quem não usa, nem vê.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Layers, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { api, ErroApi } from "../api";
import { Aviso, Botao, cn } from "../ui/base";
import { reais, useAtrasado } from "../ui/numeros";

interface Comp {
  receita: { insumo_id: string; descricao: string; unidade: string; por_peso: boolean; custo: number | null; quantidade: number; perda_bp: number }[];
  rendimento: { produto_id: string; descricao: string; unidade: string; rendimento_bp: number; fator_bp: number }[];
  custo_receita: number | null;
}
interface Achado {
  id: string;
  descricao: string;
  unidade: string;
  por_peso: boolean;
  custo: number | null;
}

/** "0,150" kg ou "1" un. ⇄ milésimos */
const paraTexto = (m: number) => (m / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 3 });
const lerMil = (t: string) => {
  const n = Number(t.replace(/\./g, "").replace(",", "."));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 1000) : 0;
};
const pct = (bp: number) => (bp / 100).toLocaleString("pt-BR", { maximumFractionDigits: 2 });
const lerBp = (t: string) => {
  const n = Number(t.replace(",", "."));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : 0;
};

export function BuscaProduto({ excluir, aoEscolher, placeholder }: { excluir: string[]; aoEscolher: (p: Achado) => void; placeholder: string }) {
  const [q, setQ] = useState("");
  const termo = useAtrasado(q);
  const r = useQuery({ queryKey: ["comp-busca", termo], queryFn: () => api<Achado[]>("GET", `/v1/produtos?limite=8&q=${encodeURIComponent(termo)}`), enabled: termo.trim().length >= 2 });
  const lista = (r.data ?? []).filter((p) => !excluir.includes(p.id));
  return (
    <div className="relative">
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder} className="h-11 w-full rounded-xl border border-zinc-200 px-4 text-[15px] outline-none focus:border-zinc-400" />
      {q.trim().length >= 2 && lista.length > 0 && (
        <div className="absolute inset-x-0 top-full z-20 mt-1 max-h-64 overflow-y-auto rounded-xl border border-zinc-200 bg-white p-1 shadow-xl">
          {lista.map((p) => (
            <button key={p.id} type="button" onClick={() => (aoEscolher(p), setQ(""))} className="flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-sm hover:bg-zinc-50">
              <span className="truncate">{p.descricao}</span>
              <span className="shrink-0 text-xs text-zinc-500">{p.unidade}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function ComposicaoProduto({ produtoId, preco }: { produtoId: string; preco: number }) {
  const qc = useQueryClient();
  const [aberto, setAberto] = useState(false);
  const comp = useQuery({ queryKey: ["composicao", produtoId], queryFn: () => api<Comp>("GET", `/v1/produtos/${produtoId}/composicao`), enabled: aberto });
  const [receita, setReceita] = useState<Comp["receita"] | null>(null);
  const [rend, setRend] = useState<Comp["rendimento"] | null>(null);
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const r = receita ?? comp.data?.receita ?? [];
  const d = rend ?? comp.data?.rendimento ?? [];
  const tem = (comp.data?.receita.length ?? 0) + (comp.data?.rendimento.length ?? 0) > 0;
  const custo = r.every((x) => x.custo !== null) ? Math.round(r.reduce((t, x) => t + ((x.custo ?? 0) * x.quantidade * (1 + x.perda_bp / 10_000)) / 1000, 0)) : null;
  const salvar = useMutation({
    mutationFn: () =>
      api("PUT", `/v1/produtos/${produtoId}/composicao`, {
        receita: r.map((x) => ({ insumo_id: x.insumo_id, quantidade: x.quantidade, perda_bp: x.perda_bp })),
        rendimento: d.map((x) => ({ produto_id: x.produto_id, rendimento_bp: x.rendimento_bp, fator_bp: x.fator_bp })),
      }),
    onSuccess: () => (setReceita(null), setRend(null), setMsg({ tipo: "ok", texto: "Composição salva." }), void qc.invalidateQueries({ queryKey: ["composicao", produtoId] })),
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não foi possível salvar." }),
  });
  const sujo = receita !== null || rend !== null;
  const somaRend = d.reduce((t, x) => t + x.rendimento_bp, 0);
  return (
    <div className="rounded-2xl border border-zinc-200 bg-white">
      <button type="button" onClick={() => setAberto(!aberto)} aria-expanded={aberto} className="flex w-full items-center gap-3 px-6 py-4 text-left">
        <Layers className="size-5 text-zinc-500" aria-hidden />
        <span className="flex-1">
          <span className="block font-semibold">Composição e desmontagem</span>
          <span className="block text-sm text-zinc-500">Opcional. Receita (o hambúrguer baixa pão, carne e queijo) ou rendimento (a carcaça vira cortes, com perda).</span>
        </span>
        <ChevronDown className={cn("size-5 text-zinc-400 transition", aberto && "rotate-180")} aria-hidden />
      </button>
      {aberto && (
        <div className="flex flex-col gap-6 border-t border-zinc-100 px-6 py-5">
          {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
          <section className="flex flex-col gap-3">
            <div className="flex items-baseline justify-between gap-3">
              <h4 className="font-semibold">Receita (ficha técnica)</h4>
              {r.length > 0 && <span className="text-sm text-zinc-600">Custo: <strong>{custo === null ? "falta custo de um insumo" : reais(custo)}</strong>{custo !== null && preco > 0 && <> · margem {reais(preco - custo)} ({Math.round(((preco - custo) / preco) * 100)}%)</>}</span>}
            </div>
            <p className="-mt-1 text-sm text-zinc-500">Quanto de cada insumo vai em 1 unidade deste produto. Ao vender, o estoque baixa os insumos (e não o produto). Perda: quebra no preparo.</p>
            {r.map((x, i) => (
              <div key={x.insumo_id} className="grid grid-cols-[1fr_auto_auto_auto] items-center gap-2">
                <span className="truncate text-[15px]">{x.descricao}</span>
                <label className="flex items-center gap-1 text-sm text-zinc-500">
                  <input aria-label={`Quantidade de ${x.descricao}`} defaultValue={paraTexto(x.quantidade)} onBlur={(e) => setReceita(r.map((y, k) => (k === i ? { ...y, quantidade: lerMil(e.target.value) || y.quantidade } : y)))} className="h-10 w-24 rounded-lg border border-zinc-200 px-2 text-right tabular-nums" />
                  {x.unidade.toLowerCase()}
                </label>
                <label className="flex items-center gap-1 text-sm text-zinc-500">
                  perda
                  <input aria-label={`Perda de ${x.descricao}`} defaultValue={pct(x.perda_bp)} onBlur={(e) => setReceita(r.map((y, k) => (k === i ? { ...y, perda_bp: lerBp(e.target.value) } : y)))} className="h-10 w-16 rounded-lg border border-zinc-200 px-2 text-right tabular-nums" />%
                </label>
                <button type="button" aria-label={`Tirar ${x.descricao}`} onClick={() => setReceita(r.filter((_, k) => k !== i))} className="grid size-10 place-items-center rounded-lg text-zinc-400 hover:bg-zinc-100 hover:text-red-600">
                  <Trash2 className="size-4" aria-hidden />
                </button>
              </div>
            ))}
            <BuscaProduto excluir={[produtoId, ...r.map((x) => x.insumo_id)]} placeholder="Adicionar insumo: digite o nome (pão, carne, queijo...)" aoEscolher={(p) => setReceita([...r, { insumo_id: p.id, descricao: p.descricao, unidade: p.unidade, por_peso: p.por_peso, custo: p.custo, quantidade: p.por_peso ? 100 : 1000, perda_bp: 0 }])} />
          </section>

          <section className="flex flex-col gap-3 border-t border-zinc-100 pt-5">
            <div className="flex items-baseline justify-between gap-3">
              <h4 className="font-semibold">Rendimento na desmontagem</h4>
              {d.length > 0 && <span className={cn("text-sm", somaRend > 10_000 ? "text-red-600" : "text-zinc-600")}>Cortes {pct(somaRend)}% · perda esperada {pct(Math.max(0, 10_000 - somaRend))}%</span>}
            </div>
            <p className="-mt-1 text-sm text-zinc-500">Para açougue e hortifruti: o que 1 unidade deste produto rende quando é desmontado. Valor: quanto o corte vale perto da média (picanha 300%, músculo 70%); serve para dividir o custo da carcaça.</p>
            {d.map((x, i) => (
              <div key={x.produto_id} className="grid grid-cols-[1fr_auto_auto_auto] items-center gap-2">
                <span className="truncate text-[15px]">{x.descricao}</span>
                <label className="flex items-center gap-1 text-sm text-zinc-500">
                  <input aria-label={`Rendimento de ${x.descricao}`} defaultValue={pct(x.rendimento_bp)} onBlur={(e) => setRend(d.map((y, k) => (k === i ? { ...y, rendimento_bp: lerBp(e.target.value) } : y)))} className="h-10 w-20 rounded-lg border border-zinc-200 px-2 text-right tabular-nums" />%
                </label>
                <label className="flex items-center gap-1 text-sm text-zinc-500">
                  valor
                  <input aria-label={`Valor de ${x.descricao}`} defaultValue={pct(x.fator_bp)} onBlur={(e) => setRend(d.map((y, k) => (k === i ? { ...y, fator_bp: lerBp(e.target.value) || 10_000 } : y)))} className="h-10 w-20 rounded-lg border border-zinc-200 px-2 text-right tabular-nums" />%
                </label>
                <button type="button" aria-label={`Tirar ${x.descricao}`} onClick={() => setRend(d.filter((_, k) => k !== i))} className="grid size-10 place-items-center rounded-lg text-zinc-400 hover:bg-zinc-100 hover:text-red-600">
                  <Trash2 className="size-4" aria-hidden />
                </button>
              </div>
            ))}
            <BuscaProduto excluir={[produtoId, ...d.map((x) => x.produto_id)]} placeholder="Adicionar corte: picanha, alcatra, carne moída..." aoEscolher={(p) => setRend([...d, { produto_id: p.id, descricao: p.descricao, unidade: p.unidade, rendimento_bp: 0, fator_bp: 10_000 }])} />
          </section>

          <div className="flex items-center justify-between gap-3">
            <span className="text-sm text-zinc-500">{tem ? "A desmontagem fica em Estoque › Desmontar." : ""}</span>
            <Botao disabled={!sujo} carregando={salvar.isPending} onClick={() => (setMsg(null), salvar.mutate())}>
              <Plus className="size-4" aria-hidden /> Salvar composição
            </Botao>
          </div>
        </div>
      )}
    </div>
  );
}

interface Desmontagem {
  id: string;
  momento: number;
  origem: string;
  quantidade: number;
  custo_total: number | null;
  perda: number;
  perda_bp: number;
  perda_motivo: string | null;
  usuario: string;
  destinos: { descricao: string; quantidade: number; custo_unitario: number | null; rendimento_real_bp: number; rendimento_esperado_bp: number | null }[];
}

/**
 * Desmontar (spec 73 §9.3): escolhe a origem e o peso; os cortes já vêm sugeridos pelo rendimento esperado, a pessoa
 * corrige com o que pesou de verdade; o que sobra é perda. Embaixo, as últimas desmontagens com real x esperado.
 */
export function DesmontarPainel({ aoFechar }: { aoFechar: () => void }) {
  const qc = useQueryClient();
  const [origem, setOrigem] = useState<Achado | null>(null);
  const [qtdTxt, setQtdTxt] = useState("");
  const [destinos, setDestinos] = useState<{ produto_id: string; descricao: string; unidade: string; quantidade: number; esperado_bp: number | null }[]>([]);
  const [motivo, setMotivo] = useState("");
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const historico = useQuery({ queryKey: ["desmontagens"], queryFn: () => api<Desmontagem[]>("GET", "/v1/estoque/transformacoes") });
  const quantidade = lerMil(qtdTxt);
  const soma = destinos.reduce((t, d) => t + d.quantidade, 0);
  const perda = quantidade - soma;
  const escolherOrigem = async (p: Achado) => {
    setOrigem(p);
    setMsg(null);
    const c = await api<Comp>("GET", `/v1/produtos/${p.id}/composicao`).catch(() => null);
    setDestinos((c?.rendimento ?? []).map((x) => ({ produto_id: x.produto_id, descricao: x.descricao, unidade: x.unidade, quantidade: 0, esperado_bp: x.rendimento_bp })));
  };
  const sugerir = () => setDestinos(destinos.map((d) => ({ ...d, quantidade: d.esperado_bp ? Math.round((quantidade * d.esperado_bp) / 10_000) : d.quantidade })));
  const enviar = useMutation({
    mutationFn: () =>
      api<{ perda: number; perda_bp: number }>("POST", "/v1/estoque/transformacoes", {
        origem_id: origem!.id,
        quantidade,
        destinos: destinos.filter((d) => d.quantidade > 0).map((d) => ({ produto_id: d.produto_id, quantidade: d.quantidade })),
        ...(motivo.trim() ? { perda_motivo: motivo.trim() } : {}),
      }),
    onSuccess: (r) => {
      setMsg({ tipo: "ok", texto: `Desmontagem lançada. Perda de ${paraTexto(r.perda)} (${pct(r.perda_bp)}%).` });
      setOrigem(null);
      setQtdTxt("");
      setDestinos([]);
      setMotivo("");
      void qc.invalidateQueries({ queryKey: ["estoque"] });
      void qc.invalidateQueries({ queryKey: ["desmontagens"] });
    },
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não foi possível lançar." }),
  });
  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-zinc-950/50 p-4 sm:p-8" role="dialog" aria-modal="true" aria-label="Desmontar">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 rounded-3xl bg-white p-6 sm:p-8">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold">Desmontar</h2>
            <p className="text-sm text-zinc-500">A peça sai do estoque, os cortes entram com o custo dividido e o que sobrou vira perda (osso, sebo, quebra).</p>
          </div>
          <Botao variante="secundario" onClick={aoFechar}>
            Fechar
          </Botao>
        </div>
        {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
        <div className="grid gap-3 sm:grid-cols-[1fr_180px]">
          {origem ? (
            <div className="flex h-11 items-center justify-between rounded-xl border border-zinc-900 px-4">
              <span className="truncate font-medium">{origem.descricao}</span>
              <button type="button" onClick={() => (setOrigem(null), setDestinos([]))} className="text-sm text-zinc-500 underline">
                trocar
              </button>
            </div>
          ) : (
            <BuscaProduto excluir={[]} placeholder="O que vai desmontar? (quarto traseiro, caixa de tomate...)" aoEscolher={(p) => void escolherOrigem(p)} />
          )}
          <label className="flex items-center gap-2 text-sm text-zinc-500">
            <input aria-label="Quantidade da peça" inputMode="decimal" placeholder="0,000" value={qtdTxt} onChange={(e) => setQtdTxt(e.target.value)} className="h-11 w-full rounded-xl border border-zinc-200 px-3 text-right text-[15px] tabular-nums" />
            {origem?.unidade.toLowerCase() ?? "kg"}
          </label>
        </div>
        {origem && (
          <section className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-3">
              <h3 className="font-semibold">O que saiu</h3>
              {destinos.some((d) => d.esperado_bp) && quantidade > 0 && (
                <button type="button" onClick={sugerir} className="text-sm font-medium text-zinc-700 underline underline-offset-2">
                  Preencher pelo rendimento esperado
                </button>
              )}
            </div>
            {destinos.map((d, i) => (
              <div key={d.produto_id} className="grid grid-cols-[1fr_auto_auto_auto] items-center gap-2">
                <span className="truncate">{d.descricao}</span>
                <span className="text-xs text-zinc-500">{d.esperado_bp ? `esperado ${pct(d.esperado_bp)}%` : ""}</span>
                <label className="flex items-center gap-1 text-sm text-zinc-500">
                  <input
                    key={`${d.produto_id}-${d.quantidade}`}
                    aria-label={`Peso de ${d.descricao}`}
                    defaultValue={d.quantidade ? paraTexto(d.quantidade) : ""}
                    onBlur={(e) => setDestinos(destinos.map((y, k) => (k === i ? { ...y, quantidade: lerMil(e.target.value) } : y)))}
                    className="h-10 w-28 rounded-lg border border-zinc-200 px-2 text-right tabular-nums"
                  />
                  {d.unidade.toLowerCase()}
                </label>
                <button type="button" aria-label={`Tirar ${d.descricao}`} onClick={() => setDestinos(destinos.filter((_, k) => k !== i))} className="grid size-10 place-items-center rounded-lg text-zinc-400 hover:bg-zinc-100 hover:text-red-600">
                  <Trash2 className="size-4" aria-hidden />
                </button>
              </div>
            ))}
            <BuscaProduto excluir={[origem.id, ...destinos.map((d) => d.produto_id)]} placeholder="Adicionar corte ou produto que saiu" aoEscolher={(p) => setDestinos([...destinos, { produto_id: p.id, descricao: p.descricao, unidade: p.unidade, quantidade: 0, esperado_bp: null }])} />
            <div className={cn("flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3", perda < 0 ? "bg-red-50 text-red-800" : "bg-zinc-50")}>
              <span>
                Saiu {paraTexto(soma)} de {paraTexto(quantidade)} · <strong>perda {paraTexto(Math.max(perda, 0))}</strong>
                {quantidade > 0 && perda >= 0 && ` (${pct(Math.round((perda / quantidade) * 10_000))}%)`}
                {perda < 0 && " · os cortes pesam mais que a peça"}
              </span>
              <input value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Motivo da perda (osso e sebo)" className="h-10 min-w-0 flex-1 rounded-lg border border-zinc-200 bg-white px-3 text-sm sm:max-w-xs" />
            </div>
            <Botao disabled={!quantidade || !soma || perda < 0} carregando={enviar.isPending} onClick={() => (setMsg(null), enviar.mutate())}>
              Lançar desmontagem
            </Botao>
          </section>
        )}
        <section className="flex flex-col gap-2 border-t border-zinc-100 pt-5">
          <h3 className="font-semibold">Últimas desmontagens</h3>
          {(historico.data ?? []).slice(0, 15).map((t) => (
            <details key={t.id} className="rounded-2xl border border-zinc-200 px-4 py-3">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3">
                <span>
                  <span className="font-medium">{t.origem}</span>{" "}
                  <span className="text-sm text-zinc-500">
                    · {paraTexto(t.quantidade)} · {new Date(t.momento).toLocaleDateString("pt-BR")} · {t.usuario}
                  </span>
                </span>
                <span className={cn("text-sm font-semibold tabular-nums", t.perda_bp > 3000 ? "text-red-700" : "text-zinc-700")}>perda {pct(t.perda_bp)}%</span>
              </summary>
              <div className="mt-3 flex flex-col gap-1 text-sm">
                {t.destinos.map((d) => (
                  <div key={d.descricao} className="flex justify-between gap-3">
                    <span>{d.descricao}</span>
                    <span className="tabular-nums text-zinc-600">
                      {paraTexto(d.quantidade)} · {pct(d.rendimento_real_bp)}%{d.rendimento_esperado_bp ? ` (esperado ${pct(d.rendimento_esperado_bp)}%)` : ""} · custo {d.custo_unitario === null ? "—" : reais(d.custo_unitario)}
                    </span>
                  </div>
                ))}
                {t.perda_motivo && <div className="text-zinc-500">Perda: {t.perda_motivo}</div>}
              </div>
            </details>
          ))}
          {historico.isSuccess && !historico.data.length && <p className="text-sm text-zinc-500">Nenhuma desmontagem ainda.</p>}
        </section>
      </div>
    </div>
  );
}
