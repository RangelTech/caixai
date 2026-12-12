import { BotaoCamera } from "../ui/LerCodigo";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ClipboardList, FileCode2, PackagePlus, SlidersHorizontal, Trash2, Scissors, CalendarClock } from "lucide-react";
import { useState } from "react";
import { api, ErroApi } from "../api";
import { Aviso, Botao, Campo, Selo, Titulo } from "../ui/base";
import { Exportar } from "../ui/Exportar";
import { DesmontarPainel } from "./Composicao";
import { EntradaLote, SngpcPainel } from "./Farmacia";
import { CaixaBusca, Linha, Vazio } from "../ui/busca";
import { CampoDinheiro, lerQuantidade, qtd, reais, useAtrasado } from "../ui/numeros";
import { PainelLateral } from "../ui/painel";
import { EntradaXml } from "./EntradaXml";
import { EntradaManual } from "./EntradaManual";
import { Compras } from "./Compras";
import type { ProdutoLista } from "./Produtos";

interface ItemEstoque {
  id: string;
  codigo: string;
  descricao: string;
  unidade: string;
  por_peso: boolean;
  estoque_minimo: number | null;
  custo: number | null;
  saldo: number;
  abaixo_minimo: boolean;
}
interface Movimento {
  id: string;
  tipo: string;
  quantidade: number;
  custo_unitario: number | null;
  motivo: string | null;
  momento: number;
  usuario: string | null;
}

const NOME_TIPO: Record<string, string> = { entrada: "Entrada", venda: "Venda", ajuste: "Ajuste", inventario: "Inventário", cancelamento: "Cancelamento", devolucao: "Devolução" };

type LinhaEntrada = { produto: Pick<ProdutoLista, "id" | "descricao" | "unidade" | "por_peso" | "custo">; quantidade: string; custo: number | null };
type Painel = { tipo: "entrada"; linhas: LinhaEntrada[] } | { tipo: "ajuste"; item: ItemEstoque; quantidade: string; motivo: string; sentido: "tirar" | "somar" } | { tipo: "historico"; item: ItemEstoque } | { tipo: "inventario"; contagem: Record<string, string> };

export function Estoque() {
  const [desmontar, setDesmontar] = useState(false);
  const [entradaLote, setEntradaLote] = useState(false);
  const [sngpc, setSngpc] = useState(false);
  const qc = useQueryClient();
  const [busca, setBusca] = useState("");
  const [soAlerta, setSoAlerta] = useState(false);
  const termo = useAtrasado(busca);
  const lista = useQuery({ queryKey: ["estoque", termo, soAlerta], queryFn: () => api<ItemEstoque[]>("GET", `/v1/estoque?q=${encodeURIComponent(termo)}${soAlerta ? "&abaixo_minimo=1" : ""}`), placeholderData: (a) => a });
  const [painel, setPainel] = useState<Painel | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [buscaProduto, setBuscaProduto] = useState("");
  const termoProduto = useAtrasado(buscaProduto);
  const sugestoes = useQuery({
    queryKey: ["produtos-entrada", termoProduto],
    queryFn: () => api<ProdutoLista[]>("GET", `/v1/produtos?limite=8&q=${encodeURIComponent(termoProduto)}`),
    enabled: painel?.tipo === "entrada" && termoProduto.trim().length > 0,
  });
  const historico = useQuery({
    queryKey: ["movimentos", painel?.tipo === "historico" ? painel.item.id : null],
    queryFn: () => api<Movimento[]>("GET", `/v1/estoque/movimentos?produto_id=${painel?.tipo === "historico" ? painel.item.id : ""}`),
    enabled: painel?.tipo === "historico",
  });

  const fechar = () => (setPainel(null), setErro(null), setBuscaProduto(""));
  const atualizar = () => {
    void qc.invalidateQueries({ queryKey: ["estoque"] });
    void qc.invalidateQueries({ queryKey: ["movimentos"] });
    void qc.invalidateQueries({ queryKey: ["produtos"] });
  };

  const enviar = useMutation({
    mutationFn: async (p: Painel) => {
      if (p.tipo === "entrada") {
        if (!p.linhas.length) throw new ErroApi(422, "vazio", "Adicione pelo menos um produto.");
        const itens = p.linhas.map((l) => {
          const q = lerQuantidade(l.quantidade);
          if (!q || q <= 0) throw new ErroApi(422, "qtd", `Quantidade inválida em "${l.produto.descricao}".`);
          return { produto_id: l.produto.id, quantidade: q, custo_unitario: l.custo };
        });
        return api("POST", "/v1/estoque/movimentos", { tipo: "entrada", itens });
      }
      if (p.tipo === "ajuste") {
        const q = lerQuantidade(p.quantidade);
        if (!q || q <= 0) throw new ErroApi(422, "qtd", "Informe a quantidade.");
        return api("POST", "/v1/estoque/movimentos", { tipo: "ajuste", motivo: p.motivo.trim(), itens: [{ produto_id: p.item.id, quantidade: p.sentido === "tirar" ? -q : q }] });
      }
      if (p.tipo === "inventario") {
        const itens = Object.entries(p.contagem)
          .filter(([, v]) => v.trim() !== "")
          .map(([produto_id, v]) => {
            const contado = lerQuantidade(v);
            if (contado === null || contado < 0) throw new ErroApi(422, "qtd", "Há uma contagem inválida.");
            return { produto_id, contado };
          });
        if (!itens.length) throw new ErroApi(422, "vazio", "Preencha a contagem de pelo menos um produto.");
        return api("POST", "/v1/estoque/inventario", { itens });
      }
      return null;
    },
    onSuccess: () => (atualizar(), fechar()),
    onError: (e) => setErro(e instanceof ErroApi ? e.message : "Não foi possível salvar."),
  });

  const itens = lista.data ?? [];
  const [xml, setXml] = useState(false);
  const [manual, setManual] = useState(false);
  const [compras, setCompras] = useState(false);
  const alertas = itens.filter((i) => i.abaixo_minimo).length;

  return (
    <>
      {desmontar && <DesmontarPainel aoFechar={() => setDesmontar(false)} />}
      {entradaLote && <EntradaLote aoFechar={() => setEntradaLote(false)} />}
      {sngpc && <SngpcPainel aoFechar={() => setSngpc(false)} />}
      <Titulo
        titulo="Estoque"
        descricao="Saldo de cada produto. Vendas descontam sozinhas."
        acao={
          <div className="flex flex-wrap gap-3">
            <Exportar
              dados={() => ({
                nome: "Estoque",
                subtitulo: [termo && `Busca: "${termo}"`, soAlerta && "só abaixo do mínimo"].filter(Boolean).join(" · ") || undefined,
                colunas: ["Código", "Descrição", "Unidade", "Saldo", "Mínimo", "Custo (R$)", "Valor em estoque (R$)", "Abaixo do mínimo"],
                linhas: (lista.data ?? []).map((p) => [p.codigo, p.descricao, p.unidade, p.saldo / 1000, p.estoque_minimo == null ? null : p.estoque_minimo / 1000, p.custo == null ? null : p.custo / 100, p.custo == null ? null : Math.round((p.saldo / 1000) * p.custo) / 100, p.abaixo_minimo ? "Sim" : "Não"]),
              })}
            />
            <Botao variante="secundario" onClick={() => setXml(true)}>
              <FileCode2 className="size-4" aria-hidden /> Entrada por XML
            </Botao>
            <Botao variante="secundario" onClick={() => setCompras(true)}>
              <FileCode2 className="size-4" aria-hidden /> Pedidos de compra
            </Botao>
            <Botao variante="secundario" onClick={() => setManual(true)}>
              <FileCode2 className="size-4" aria-hidden /> Nota sem XML
            </Botao>
            <Botao variante="secundario" onClick={() => setEntradaLote(true)}>
              <CalendarClock className="size-4" aria-hidden /> Entrada com lote
            </Botao>
            <Botao variante="secundario" onClick={() => setSngpc(true)}>
              <ClipboardList className="size-4" aria-hidden /> SNGPC
            </Botao>
            <Botao variante="secundario" onClick={() => setDesmontar(true)}>
              <Scissors className="size-4" aria-hidden /> Desmontar
            </Botao>
            <Botao variante="secundario" onClick={() => setPainel({ tipo: "inventario", contagem: {} })}>
              <ClipboardList className="size-4" aria-hidden /> Inventário
            </Botao>
            <Botao onClick={() => setPainel({ tipo: "entrada", linhas: [] })}>
              <PackagePlus className="size-4" aria-hidden /> Entrada de mercadoria
            </Botao>
          </div>
        }
      />
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <CaixaBusca valor={busca} aoMudar={setBusca} placeholder="Buscar produto" rotulo="Buscar no estoque" />
        <button
          onClick={() => setSoAlerta(!soAlerta)}
          className={`inline-flex h-11 items-center gap-2 rounded-xl border px-4 text-sm font-medium transition-all ${soAlerta ? "border-amber-300 bg-amber-50 text-amber-800" : "border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300"}`}
        >
          <AlertTriangle className="size-4" aria-hidden /> Abaixo do mínimo{!soAlerta && alertas > 0 ? ` (${alertas})` : ""}
        </button>
      </div>
      <div className="flex flex-col gap-3">
        {itens.map((i) => (
          <Linha key={i.id} aoClicar={() => setPainel({ tipo: "historico", item: i })}>
            <div className="min-w-0">
              <div className="truncate font-medium">{i.descricao}</div>
              <div className="truncate text-sm text-zinc-500">
                Cód. {i.codigo}
                {i.estoque_minimo !== null ? ` · mínimo ${qtd(i.estoque_minimo, i.por_peso)} ${i.unidade}` : ""}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-3">
              {i.abaixo_minimo && <Selo tom="alerta">Repor</Selo>}
              <span className={`w-32 text-right font-semibold tabular-nums ${i.saldo < 0 ? "text-red-700" : ""}`}>
                {qtd(i.saldo, i.por_peso)} {i.unidade}
              </span>
            </div>
          </Linha>
        ))}
        {lista.isSuccess && itens.length === 0 && <Vazio>{soAlerta ? "Nada abaixo do mínimo." : "Nenhum produto com controle de estoque."}</Vazio>}
      </div>

      {/* ---------- entrada de mercadoria ---------- */}
      <PainelLateral
        aberto={painel?.tipo === "entrada"}
        titulo="Entrada de mercadoria"
        aoFechar={fechar}
        rodape={
          <>
            <Botao variante="secundario" onClick={fechar}>
              Cancelar
            </Botao>
            <Botao carregando={enviar.isPending} onClick={() => painel && (setErro(null), enviar.mutate(painel))}>
              Lançar entrada
            </Botao>
          </>
        }
      >
        {painel?.tipo === "entrada" && (
          <div className="flex flex-col gap-6">
            <div className="relative">
              <div className="flex items-end gap-2">
                <div className="min-w-0 flex-1">
                  <Campo rotulo="Adicionar produto" autoFocus placeholder="Nome ou código de barras" value={buscaProduto} onChange={(e) => setBuscaProduto(e.target.value)} />
                </div>
                <BotaoCamera className="mb-0.5" aoLer={setBuscaProduto} />
              </div>
              {(sugestoes.data?.length ?? 0) > 0 && buscaProduto && (
                <div className="absolute z-10 mt-2 w-full overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-lg">
                  {sugestoes.data!.map((p) => (
                    <button
                      key={p.id}
                      onClick={() => {
                        if (!painel.linhas.some((l) => l.produto.id === p.id)) setPainel({ ...painel, linhas: [...painel.linhas, { produto: p, quantidade: "", custo: p.custo }] });
                        setBuscaProduto("");
                      }}
                      className="flex w-full items-center justify-between px-4 py-3 text-left text-sm hover:bg-zinc-50"
                    >
                      <span>{p.descricao}</span>
                      <span className="text-zinc-500">{reais(p.custo)}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            {painel.linhas.length === 0 && <p className="text-sm text-zinc-500">Busque e adicione os produtos que chegaram.</p>}
            {painel.linhas.map((l, n) => (
              <div key={l.produto.id} className="rounded-2xl border border-zinc-200/80 p-4">
                <div className="mb-3 flex items-center justify-between gap-3">
                  <span className="font-medium">{l.produto.descricao}</span>
                  <button aria-label="Tirar da lista" onClick={() => setPainel({ ...painel, linhas: painel.linhas.filter((_, i) => i !== n) })} className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900">
                    <Trash2 className="size-4" />
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <Campo rotulo={`Quantidade (${l.produto.unidade})`} inputMode="decimal" value={l.quantidade} onChange={(e) => setPainel({ ...painel, linhas: painel.linhas.map((x, i) => (i === n ? { ...x, quantidade: e.target.value } : x)) })} />
                  <CampoDinheiro rotulo="Custo unitário" valor={l.custo} aoMudar={(v) => setPainel({ ...painel, linhas: painel.linhas.map((x, i) => (i === n ? { ...x, custo: v } : x)) })} />
                </div>
              </div>
            ))}
            {erro && <Aviso>{erro}</Aviso>}
          </div>
        )}
      </PainelLateral>

      {/* ---------- histórico e ajuste de um produto ---------- */}
      <PainelLateral
        aberto={painel?.tipo === "historico" || painel?.tipo === "ajuste"}
        titulo={painel && "item" in painel ? painel.item.descricao : ""}
        aoFechar={fechar}
        rodape={
          painel?.tipo === "ajuste" ? (
            <>
              <Botao variante="secundario" onClick={() => setPainel({ tipo: "historico", item: painel.item })}>
                Voltar
              </Botao>
              <Botao carregando={enviar.isPending} disabled={!painel.motivo.trim()} onClick={() => (setErro(null), enviar.mutate(painel))}>
                Ajustar
              </Botao>
            </>
          ) : painel?.tipo === "historico" ? (
            <Botao variante="secundario" onClick={() => setPainel({ tipo: "ajuste", item: painel.item, quantidade: "", motivo: "", sentido: "tirar" })}>
              <SlidersHorizontal className="size-4" aria-hidden /> Ajustar estoque
            </Botao>
          ) : undefined
        }
      >
        {painel?.tipo === "historico" && (
          <div className="flex flex-col gap-4">
            <div className="rounded-2xl bg-zinc-50 p-6">
              <div className="text-sm text-zinc-500">Saldo agora</div>
              <div className="text-[28px] font-bold tabular-nums">
                {qtd(painel.item.saldo, painel.item.por_peso)} {painel.item.unidade}
              </div>
            </div>
            <h3 className="text-sm font-semibold text-zinc-800">Últimos movimentos</h3>
            {(historico.data ?? []).map((m) => (
              <div key={m.id} className="flex items-start justify-between gap-4 border-b border-zinc-100 pb-3 text-sm">
                <div>
                  <div className="font-medium">{NOME_TIPO[m.tipo] ?? m.tipo}</div>
                  <div className="text-zinc-500">{[new Date(m.momento).toLocaleString("pt-BR"), m.usuario, m.motivo].filter(Boolean).join(" · ")}</div>
                </div>
                <span className={`font-semibold tabular-nums ${m.quantidade < 0 ? "text-red-700" : "text-emerald-700"}`}>
                  {m.quantidade > 0 ? "+" : ""}
                  {qtd(m.quantidade, painel.item.por_peso)}
                </span>
              </div>
            ))}
            {historico.isSuccess && historico.data.length === 0 && <p className="text-sm text-zinc-500">Nenhum movimento ainda.</p>}
          </div>
        )}
        {painel?.tipo === "ajuste" && (
          <div className="flex flex-col gap-6">
            <div className="flex gap-1 rounded-xl bg-zinc-100 p-1">
              {(["tirar", "somar"] as const).map((s) => (
                <button key={s} onClick={() => setPainel({ ...painel, sentido: s })} className={`flex-1 rounded-lg px-4 py-2 text-sm font-medium transition-all ${painel.sentido === s ? "bg-white shadow-sm" : "text-zinc-600"}`}>
                  {s === "tirar" ? "Tirar do estoque" : "Somar ao estoque"}
                </button>
              ))}
            </div>
            <Campo rotulo={`Quantidade (${painel.item.unidade})`} autoFocus inputMode="decimal" value={painel.quantidade} onChange={(e) => setPainel({ ...painel, quantidade: e.target.value })} />
            <Campo rotulo="Motivo" placeholder="Quebra, vencido, consumo próprio..." value={painel.motivo} onChange={(e) => setPainel({ ...painel, motivo: e.target.value })} />
            {erro && <Aviso>{erro}</Aviso>}
          </div>
        )}
      </PainelLateral>

      {/* ---------- inventário ---------- */}
      <PainelLateral
        aberto={painel?.tipo === "inventario"}
        titulo="Inventário"
        aoFechar={fechar}
        rodape={
          <>
            <Botao variante="secundario" onClick={fechar}>
              Cancelar
            </Botao>
            <Botao carregando={enviar.isPending} onClick={() => painel && (setErro(null), enviar.mutate(painel))}>
              Lançar contagem
            </Botao>
          </>
        }
      >
        {painel?.tipo === "inventario" && (
          <div className="flex flex-col gap-4">
            <p className="text-sm text-zinc-500">Digite o que contou. Só os produtos preenchidos entram; a diferença vira ajuste de inventário.</p>
            {itens.map((i) => (
              <div key={i.id} className="flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="truncate text-[15px]">{i.descricao}</div>
                  <div className="text-sm text-zinc-500">
                    sistema: {qtd(i.saldo, i.por_peso)} {i.unidade}
                  </div>
                </div>
                <input
                  inputMode="decimal"
                  aria-label={`Contagem de ${i.descricao}`}
                  value={painel.contagem[i.id] ?? ""}
                  onChange={(e) => setPainel({ ...painel, contagem: { ...painel.contagem, [i.id]: e.target.value } })}
                  className="h-10 w-28 rounded-xl border border-zinc-200 bg-white px-3 text-right text-[15px] tabular-nums focus:border-zinc-400 focus:outline-none focus:ring-4 focus:ring-zinc-100"
                />
              </div>
            ))}
            {erro && <Aviso>{erro}</Aviso>}
          </div>
        )}
      </PainelLateral>
      <EntradaXml aberto={xml} aoFechar={() => setXml(false)} />
      {manual && <EntradaManual aoFechar={() => setManual(false)} />}
      {compras && <Compras aoFechar={() => setCompras(false)} />}
    </>
  );
}
