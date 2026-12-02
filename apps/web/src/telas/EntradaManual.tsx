import { lerPrazos, parcelasPorPrazos } from "@caixai/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Search, Trash2, X } from "lucide-react";
import { useState } from "react";
import { api, ErroApi } from "../api";
import { Aviso, Botao, Campo, cn } from "../ui/base";
import { CampoDinheiro, lerQuantidade, qtd, reais, useAtrasado } from "../ui/numeros";
import { TelaCheia } from "../ui/painel";

export type Item = { produto: { id: string; descricao: string; unidade: string; por_peso: boolean; custo: number | null }; quantidade: string; custo: number | null; lote?: string; validade?: string };
const hoje = () => new Date(Date.now() - 3 * 3_600_000).toISOString().slice(0, 10);

/**
 * Entrada de nota sem XML (nota de papel ou de fornecedor pequeno): fornecedor, número, itens com custo e como vai
 * pagar. Entra no estoque, atualiza o custo, gera as contas a pagar e fica registrada para o fiscal.
 */
export function EntradaManual({ aoFechar, inicial, compraId }: { aoFechar: () => void; inicial?: { fornecedor: { id: string; nome: string }; itens: Item[] }; compraId?: string }) {
  const qc = useQueryClient();
  const [busca, setBusca] = useState("");
  const [buscaF, setBuscaF] = useState("");
  const t = useAtrasado(busca);
  const tf = useAtrasado(buscaF);
  const produtos = useQuery({ queryKey: ["entrada-manual-prod", t], queryFn: () => api<Item["produto"][]>("GET", `/v1/produtos?limite=10&q=${encodeURIComponent(t)}`), enabled: t.trim().length >= 2 });
  const fornecedores = useQuery({ queryKey: ["fornecedores", tf], queryFn: () => api<{ id: string; nome: string; documento: string | null }[]>("GET", `/v1/fornecedores?limite=8&q=${encodeURIComponent(tf)}`), enabled: tf.trim().length >= 2 });
  const [forn, setForn] = useState<{ id: string; nome: string } | null>(inicial?.fornecedor ?? null);
  const [numero, setNumero] = useState("");
  const [serie, setSerie] = useState("1");
  const [emissao, setEmissao] = useState(hoje());
  const [chave, setChave] = useState("");
  const [itens, setItens] = useState<Item[]>(inicial?.itens ?? []);
  const [acrescimos, setAcrescimos] = useState<number | null>(null);
  const [pagamento, setPagamento] = useState<"paga" | "prazos">("prazos");
  const [prazos, setPrazos] = useState("30");
  const [erro, setErro] = useState<string | null>(null);

  const totalItens = itens.reduce((s, i) => s + Math.round(((lerQuantidade(i.quantidade) ?? 0) * (i.custo ?? 0)) / 1000), 0);
  const total = totalItens + (acrescimos ?? 0);
  const dias = lerPrazos(prazos);
  const parcelas = pagamento === "prazos" && dias && total > 0 ? parcelasPorPrazos(total, dias, emissao) : [];

  const lancar = useMutation({
    mutationFn: () =>
      api<{ total: number; contas_a_pagar: number }>("POST", compraId ? `/v1/compras/${compraId}/receber` : "/v1/entradas/manual", {
        ...(compraId ? {} : { fornecedor_id: forn!.id }),
        numero: Number(numero),
        serie: Number(serie) || 1,
        emissao,
        ...(chave.replace(/\D/g, "").length === 44 ? { chave: chave.replace(/\D/g, "") } : {}),
        itens: itens.map((i) => ({ produto_id: i.produto.id, quantidade: lerQuantidade(i.quantidade) ?? 0, custo_unitario: i.custo ?? 0, ...(i.lote?.trim() ? { lote: i.lote.trim(), validade: i.validade } : {}) })),
        acrescimos: acrescimos ?? 0,
        parcelas: parcelas.map((p) => ({ vencimento: p.vencimento, valor: p.valor })),
      }),
    onSuccess: () => (void qc.invalidateQueries({ queryKey: ["estoque"] }), void qc.invalidateQueries({ queryKey: ["compras"] }), aoFechar()),
    onError: (e) => setErro(e instanceof ErroApi ? e.message : "Não foi possível lançar."),
  });
  function enviar() {
    setErro(null);
    if (!forn) return setErro("Escolha o fornecedor.");
    if (!Number(numero)) return setErro("Informe o número da nota.");
    if (!itens.length) return setErro("Adicione os itens da nota.");
    if (itens.some((i) => !lerQuantidade(i.quantidade) || i.custo === null)) return setErro("Preencha quantidade e custo de todos os itens.");
    if (pagamento === "prazos" && !dias) return setErro("Prazos inválidos. Ex.: 30/60/90.");
    lancar.mutate();
  }

  return (
    <TelaCheia
      titulo={compraId ? "Receber pedido de compra" : "Entrada de nota (sem XML)"}
      subtitulo={forn ? `${forn.nome}${numero ? ` · nota ${numero}` : ""}` : "Nota de papel ou sem o arquivo"}
      aoFechar={() => (itens.length && !window.confirm("Sair sem lançar?") ? null : aoFechar())}
      acoes={
        <>
          <span className="hidden text-lg font-bold tabular-nums sm:inline">{reais(total)}</span>
          <Botao carregando={lancar.isPending} onClick={enviar}>
            Lançar entrada
          </Botao>
        </>
      }
    >
      <div className="mx-auto grid max-w-6xl gap-6 px-4 py-6 sm:px-8 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="flex min-w-0 flex-col gap-4">
          <section className="flex flex-col gap-3 rounded-2xl border border-zinc-200 bg-white p-5">
            <h3 className="font-semibold">Itens da nota</h3>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-zinc-400" aria-hidden />
              <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar produto: nome, código ou bipe" aria-label="Buscar produto" className="h-11 w-full rounded-xl border border-zinc-200 bg-white pl-10 pr-3 text-[15px] focus:border-zinc-400 focus:outline-none" />
            </div>
            {busca.trim().length >= 2 &&
              (produtos.data ?? []).map((p) => (
                <button key={p.id} type="button" onClick={() => (setItens([...itens, { produto: p, quantidade: "1", custo: p.custo }]), setBusca(""))} className="flex justify-between rounded-xl px-3 py-2 text-left hover:bg-zinc-50">
                  <span>{p.descricao}</span>
                  <span className="text-sm text-zinc-500">custo atual {reais(p.custo)}</span>
                </button>
              ))}
            {itens.map((i, n) => (
              <div key={n} className="grid grid-cols-[1fr_100px_130px_auto] items-end gap-2 border-t border-zinc-100 pt-3">
                <div className="min-w-0 pb-2">
                  <div className="truncate font-medium">{i.produto.descricao}</div>
                  <div className="text-xs text-zinc-500">total {reais(Math.round(((lerQuantidade(i.quantidade) ?? 0) * (i.custo ?? 0)) / 1000))}</div>
                </div>
                <Campo rotulo={n === 0 ? `Qtd (${i.produto.unidade})` : ""} aria-label={`Quantidade de ${i.produto.descricao}`} inputMode="decimal" value={i.quantidade} onChange={(e) => setItens(itens.map((x, k) => (k === n ? { ...x, quantidade: e.target.value } : x)))} />
                <CampoDinheiro rotulo={n === 0 ? "Custo unit." : ""} valor={i.custo} aoMudar={(v) => setItens(itens.map((x, k) => (k === n ? { ...x, custo: v } : x)))} />
                <button type="button" aria-label={`Tirar ${i.produto.descricao}`} className="mb-2 flex size-10 items-center justify-center rounded-xl text-zinc-400 hover:bg-red-50 hover:text-red-600" onClick={() => setItens(itens.filter((_, k) => k !== n))}>
                  <Trash2 className="size-4" />
                </button>
                <div className="col-span-4 grid grid-cols-2 gap-2">
                  <Campo rotulo="Lote (medicamento, alimento)" aria-label={`Lote de ${i.produto.descricao}`} value={i.lote ?? ""} onChange={(e) => setItens(itens.map((x, k) => (k === n ? { ...x, lote: e.target.value.toUpperCase() } : x)))} />
                  <Campo rotulo="Validade do lote" aria-label={`Validade de ${i.produto.descricao}`} type="date" value={i.validade ?? ""} onChange={(e) => setItens(itens.map((x, k) => (k === n ? { ...x, validade: e.target.value } : x)))} />
                </div>
              </div>
            ))}
            {!itens.length && <p className="text-sm text-zinc-500">Busque e adicione cada produto da nota com a quantidade e o custo.</p>}
            <CampoDinheiro rotulo="Outros valores da nota (frete, IPI, ST)" valor={acrescimos} aoMudar={setAcrescimos} ajuda="Somam no total a pagar." />
          </section>
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <section className="flex flex-col gap-3 rounded-2xl border border-zinc-200 bg-white p-5">
            <h3 className="font-semibold">Nota</h3>
            {forn ? (
              <div className="flex items-center justify-between rounded-xl bg-zinc-50 px-4 py-3">
                <span className="font-medium">{forn.nome}</span>
                <button type="button" aria-label="Trocar fornecedor" className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-200" onClick={() => setForn(null)}>
                  <X className="size-4" />
                </button>
              </div>
            ) : (
              <>
                <input value={buscaF} onChange={(e) => setBuscaF(e.target.value)} placeholder="Fornecedor: nome ou CNPJ" aria-label="Buscar fornecedor" className="h-11 rounded-xl border border-zinc-200 bg-white px-3.5 text-[15px] focus:border-zinc-400 focus:outline-none" />
                {(fornecedores.data ?? []).map((f) => (
                  <button key={f.id} type="button" onClick={() => (setForn(f), setBuscaF(""))} className="rounded-xl px-3 py-2 text-left hover:bg-zinc-50">
                    {f.nome}
                  </button>
                ))}
                {fornecedores.isSuccess && !fornecedores.data.length && <p className="text-sm text-zinc-500">Não achei. Cadastre em Fornecedores.</p>}
              </>
            )}
            <div className="grid grid-cols-[1fr_80px] gap-3">
              <Campo rotulo="Número" inputMode="numeric" value={numero} onChange={(e) => setNumero(e.target.value.replace(/\D/g, ""))} />
              <Campo rotulo="Série" inputMode="numeric" value={serie} onChange={(e) => setSerie(e.target.value.replace(/\D/g, ""))} />
            </div>
            <Campo rotulo="Emissão" type="date" value={emissao} onChange={(e) => setEmissao(e.target.value)} />
            <Campo rotulo="Chave de acesso (se tiver)" inputMode="numeric" placeholder="44 números" value={chave} onChange={(e) => setChave(e.target.value)} />
          </section>
          <section className="flex flex-col gap-3 rounded-2xl border border-zinc-200 bg-white p-5">
            <h3 className="font-semibold">Pagamento ao fornecedor</h3>
            <div className="flex flex-wrap gap-2">
              {(
                [
                  ["prazos", "A prazo"],
                  ["paga", "Já está paga"],
                ] as const
              ).map(([v, n]) => (
                <button key={v} type="button" aria-pressed={pagamento === v} onClick={() => setPagamento(v)} className={cn("h-11 rounded-xl border px-4 text-sm font-medium", pagamento === v ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white")}>
                  {n}
                </button>
              ))}
            </div>
            {pagamento === "prazos" && (
              <>
                <Campo rotulo="Prazos (dias depois da emissão)" placeholder="30/60/90" value={prazos} onChange={(e) => setPrazos(e.target.value)} erro={dias ? undefined : "Use dias crescentes separados por /"} />
                {parcelas.map((p) => (
                  <div key={p.numero} className="flex justify-between text-sm">
                    <span>
                      {p.numero}ª · {p.vencimento.split("-").reverse().join("/")}
                    </span>
                    <span className="tabular-nums">{reais(p.valor)}</span>
                  </div>
                ))}
              </>
            )}
            <div className="flex justify-between border-t border-zinc-100 pt-3 text-lg font-semibold">
              <span>Total da nota</span>
              <span className="tabular-nums">{reais(total)}</span>
            </div>
          </section>
          {erro && <Aviso>{erro}</Aviso>}
          <p className="text-xs text-zinc-500">Itens que controlam estoque entram no saldo; o custo de cada produto é atualizado ({itens.length ? itens.map((i) => `${i.produto.descricao}: ${reais(i.custo)}`).slice(0, 2).join(", ") : "nenhum ainda"}{itens.length > 2 ? "…" : ""}).</p>
        </div>
      </div>
    </TelaCheia>
  );
}

export const _qtdEntrada = qtd;
