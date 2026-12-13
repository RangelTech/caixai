import { BotaoCamera } from "../ui/LerCodigo";
import {
  NOME_FORMA,
  PRAZOS_COMUNS,
  calcularVenda,
  lerPrazos,
  precoNaQuantidade,
  uuidv7,
} from "@caixai/core";
import { useQuery } from "@tanstack/react-query";
import {
  Barcode,
  Minus,
  Plus,
  Search,
  Trash2,
  Truck,
  UserRound,
  X,
} from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { api, ErroApi, BASE } from "../api";
import { guardar } from "../pedidos/fila";
import { PinAutorizacao } from "../pdv/modais";
import { Aviso, Botao, Campo, cn } from "../ui/base";
import {
  CampoDinheiro,
  lerQuantidade,
  qtd,
  reais,
  useAtrasado,
} from "../ui/numeros";
import { TextoComVoz } from "../ui/Microfone";
import { TelaCheia } from "../ui/painel";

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
  categoria_id?: string | null;
  marca?: string | null;
  referencia?: string | null;
  /** Endereço público da foto (catálogo do pedido e da força de vendas). */
  foto?: string | null;
}
export interface ClienteMini {
  id: string;
  nome: string;
  telefone: string | null;
  documento?: string | null;
  endereco?: {
    logradouro: string;
    numero: string;
    complemento?: string | null;
    bairro: string;
    municipio: string;
    uf: string;
    cep: string;
  } | null;
}
export type Linha = { produto: ProdutoCat; quantidade: number };
export type Transporte = "retira" | "entrega" | "transportadora";
export type Combinado = { forma: string; prazos: string } | null;
export type Editor = {
  tipo: "orcamento" | "pedido";
  cliente: ClienteMini | null;
  linhas: Linha[];
  desconto: number | null;
  entrega: boolean;
  endereco: string;
  observacao: string;
  transporte?: Transporte;
  transportadora?: { id: string; nome: string } | null;
  frete?: number | null;
  volumes?: string;
  previsto?: string;
  pagamento?: Combinado;
};

const FORMAS_COMBINADAS = [
  ["pix", "Pix"],
  ["cartao_credito", "Cartão"],
  ["dinheiro", "Dinheiro"],
  ["boleto", "Boleto"],
  ["crediario", "Crediário"],
] as const;

const enderecoTexto = (e: ClienteMini["endereco"]) =>
  e
    ? `${e.logradouro}, ${e.numero}${e.complemento ? ` ${e.complemento}` : ""} - ${e.bairro}, ${e.municipio}/${e.uf}`
    : "";

function Chip({
  ativo,
  aoClicar,
  children,
  rotulo,
}: {
  ativo: boolean;
  aoClicar: () => void;
  children: React.ReactNode;
  rotulo?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={ativo}
      aria-label={rotulo}
      onClick={aoClicar}
      className={cn(
        "h-11 rounded-xl border px-4 text-[15px] font-medium transition-colors",
        ativo
          ? "border-zinc-900 bg-zinc-900 text-white shadow-sm"
          : "border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300",
      )}
    >
      {children}
    </button>
  );
}

function Bloco({
  titulo,
  children,
  acao,
}: {
  titulo: string;
  children: React.ReactNode;
  acao?: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-3 rounded-2xl border border-zinc-200/80 bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[15px] font-semibold">{titulo}</h3>
        {acao}
      </div>
      {children}
    </section>
  );
}

/**
 * Pedido e orçamento em tela cheia: catálogo à esquerda (categorias, busca, bipe) e o documento à direita
 * (cliente, itens, transporte, pagamento combinado, totais). Serve à loja e à força de vendas (celular).
 */
export function EditorPedido({
  editor,
  setEditor,
  aoSalvar,
}: {
  editor: Editor;
  setEditor: (e: Editor | null) => void;
  aoSalvar: (guardadoOffline: boolean) => void;
}) {
  const ed = {
    transporte: editor.entrega ? "entrega" : "retira",
    transportadora: null,
    frete: null,
    volumes: "",
    previsto: "",
    pagamento: null,
    ...editor,
  } as Required<Editor>;
  const mudar = (p: Partial<Editor>) => setEditor({ ...editor, ...p });
  const [busca, setBusca] = useState("");
  const [categoria, setCategoria] = useState<string | null>(null);
  const [buscaCli, setBuscaCli] = useState("");
  const [buscaTr, setBuscaTr] = useState("");
  const [verCatalogo, setVerCatalogo] = useState(true);
  const tp = useAtrasado(busca);
  const tc = useAtrasado(buscaCli);
  const tt = useAtrasado(buscaTr);
  const categorias = useQuery({
    queryKey: ["categorias"],
    queryFn: () =>
      api<{ id: string; nome: string }[]>("GET", "/v1/categorias").catch(
        () => [],
      ),
    staleTime: 300_000,
  });
  const produtos = useQuery({
    queryKey: ["catalogo", tp, categoria],
    queryFn: () =>
      api<ProdutoCat[]>(
        "GET",
        `/v1/pedidos/catalogo?q=${encodeURIComponent(tp)}${categoria ? `&categoria=${categoria}` : ""}`,
      ),
    placeholderData: (x) => x,
  });
  const clientes = useQuery({
    queryKey: ["clientes-busca", tc],
    queryFn: () =>
      api<ClienteMini[]>(
        "GET",
        `/v1/clientes?limite=8&q=${encodeURIComponent(tc)}`,
      ),
    enabled: tc.trim().length > 1 && !editor.cliente,
  });
  const transportadoras = useQuery({
    queryKey: ["transportadoras", tt],
    queryFn: () =>
      api<{ id: string; nome: string; documento: string | null }[]>(
        "GET",
        `/v1/transportadoras?q=${encodeURIComponent(tt)}`,
      ),
    enabled: ed.transporte === "transportadora" && !ed.transportadora,
  });
  const [erro, setErro] = useState<string | null>(null);
  const [pin, setPin] = useState<{ erro: string | null } | null>(null);
  const [enviando, setEnviando] = useState(false);
  const buscaRef = useRef<HTMLInputElement>(null);
  const pedido = editor.tipo === "pedido";

  const totais = useMemo(() => {
    if (!editor.linhas.length) return null;
    const itens = editor.linhas.map((l) => ({
      precoUnitario: precoNaQuantidade(l.produto, l.quantidade),
      quantidade: l.quantidade,
    }));
    try {
      return calcularVenda(itens, editor.desconto ?? 0);
    } catch {
      return calcularVenda(itens);
    }
  }, [editor.linhas, editor.desconto]);
  const frete = pedido && ed.transporte !== "retira" ? (ed.frete ?? 0) : 0;
  const totalGeral =
    (totais?.total ?? 0) + (ed.transporte === "entrega" ? frete : 0);

  const adicionar = (p: ProdutoCat, q = 1000) => {
    const i = editor.linhas.findIndex((l) => l.produto.id === p.id);
    mudar({
      linhas:
        i >= 0
          ? editor.linhas.map((l, n) =>
              n === i ? { ...l, quantidade: l.quantidade + q } : l,
            )
          : [...editor.linhas, { produto: p, quantidade: q }],
    });
  };
  const porId = new Map(editor.linhas.map((l) => [l.produto.id, l.quantidade]));
  const prazosLidos =
    ed.pagamento?.forma === "boleto"
      ? lerPrazos(ed.pagamento.prazos || "30")
      : null;

  async function salvar(autorizacao?: { usuario_id: string; pin: string }) {
    setErro(null);
    if (!editor.linhas.length)
      return setErro("Adicione pelo menos um produto.");
    if (pedido && ed.transporte === "entrega" && !editor.endereco.trim())
      return setErro("Informe o endereço da entrega.");
    if (pedido && ed.transporte === "transportadora" && !ed.transportadora)
      return setErro("Escolha a transportadora.");
    if (ed.pagamento?.forma === "boleto" && !editor.cliente)
      return setErro("Boleto precisa de cliente (com CPF ou CNPJ).");
    if (ed.pagamento?.forma === "boleto" && !prazosLidos)
      return setErro("Prazos do boleto inválidos. Ex.: 30/60/90.");
    const id = uuidv7();
    const corpo = {
      id,
      ...(editor.cliente ? { cliente_id: editor.cliente.id } : {}),
      itens: editor.linhas.map((l) => ({
        produto_id: l.produto.id,
        quantidade: l.quantidade,
      })),
      desconto: editor.desconto ?? 0,
      ...(editor.observacao.trim()
        ? { observacao: editor.observacao.trim() }
        : {}),
      ...(pedido
        ? {
            transporte: ed.transporte,
            entrega: ed.transporte === "entrega",
            ...(ed.transporte !== "retira" && editor.endereco.trim()
              ? { endereco: editor.endereco.trim() }
              : {}),
            ...(ed.transporte === "transportadora" && ed.transportadora
              ? { transportadora_id: ed.transportadora.id }
              : {}),
            frete,
            ...(ed.volumes.trim()
              ? { volumes: Number(ed.volumes) || null }
              : {}),
            ...(ed.previsto ? { previsto_para: ed.previsto } : {}),
            ...(ed.pagamento
              ? {
                  pagamento: {
                    forma: ed.pagamento.forma,
                    ...(prazosLidos ? { prazos: prazosLidos } : {}),
                  },
                }
              : {}),
          }
        : {}),
      ...(autorizacao ? { autorizacao } : {}),
    };
    setEnviando(true);
    try {
      await api("POST", pedido ? "/v1/pedidos" : "/v1/orcamentos", corpo);
      setPin(null);
      aoSalvar(false);
    } catch (e) {
      if (e instanceof ErroApi && e.codigo === "sem_conexao") {
        guardar({ id, tipo: editor.tipo, corpo });
        aoSalvar(true);
      } else if (
        e instanceof ErroApi &&
        (e.codigo === "autorizacao_necessaria" ||
          e.codigo === "autorizacao_invalida")
      ) {
        setPin({
          erro: e.codigo === "autorizacao_invalida" ? e.message : null,
        });
      } else
        setErro(e instanceof Error ? e.message : "Não foi possível salvar.");
    } finally {
      setEnviando(false);
    }
  }

  const catalogo = (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="relative">
        <Search
          className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-zinc-400"
          aria-hidden
        />
        <input
          ref={buscaRef}
          autoFocus
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          onKeyDown={(e) => {
            // leitor de código de barras: Enter com o código exato adiciona direto
            if (e.key !== "Enter") return;
            const lista = produtos.data ?? [];
            const exato =
              lista.find((p) => p.codigo === busca.trim()) ??
              (lista.length === 1 ? lista[0] : undefined);
            if (exato) (e.preventDefault(), adicionar(exato), setBusca(""));
          }}
          placeholder="Buscar produto: nome, código, marca, referência ou bipe"
          aria-label="Buscar produto"
          className="h-12 w-full rounded-2xl border border-zinc-200 bg-white pl-12 pr-14 text-[15px] shadow-xs focus:border-zinc-400 focus:outline-none focus:ring-4 focus:ring-zinc-100"
        />
        <BotaoCamera
          className="absolute right-0.5 top-1/2 -translate-y-1/2"
          aoLer={(c) => {
            const p = (produtos.data ?? []).find((x) => x.codigo === c);
            if (p) adicionar(p);
            else setBusca(c);
          }}
        />
      </div>
      {(categorias.data?.length ?? 0) > 0 && (
        <div className="flex gap-2 overflow-x-auto pb-1">
          {[
            { id: null as string | null, nome: "Todos" },
            ...(categorias.data ?? []),
          ].map((c) => (
            <button
              key={c.id ?? "todos"}
              type="button"
              onClick={() => setCategoria(c.id)}
              className={cn(
                "h-10 shrink-0 rounded-full border px-4 text-sm font-medium",
                categoria === c.id
                  ? "border-zinc-900 bg-zinc-900 text-white"
                  : "border-zinc-200 bg-white text-zinc-700",
              )}
            >
              {c.nome}
            </button>
          ))}
        </div>
      )}
      <div className="grid gap-2 sm:grid-cols-2 2xl:grid-cols-3">
        {(produtos.data ?? []).map((p) => {
          const naLista = porId.get(p.id);
          const semEstoque = p.disponivel !== null && p.disponivel <= 0;
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => adicionar(p)}
              className={cn(
                "flex min-h-[76px] items-center justify-between gap-3 rounded-2xl border bg-white px-4 py-3 text-left transition-colors hover:border-zinc-300 active:scale-[.99]",
                naLista ? "border-zinc-900" : "border-zinc-200",
              )}
            >
              {p.foto && (
                <span className="size-14 shrink-0 overflow-hidden rounded-xl bg-zinc-100">
                  <img
                    src={`${BASE}${p.foto}`}
                    alt=""
                    loading="lazy"
                    className="size-full object-cover"
                  />
                </span>
              )}
              <div className="min-w-0 flex-1">
                <div className="line-clamp-2 text-[15px] font-medium leading-snug">
                  {p.descricao}
                </div>
                <div className="truncate text-xs text-zinc-500">
                  {p.codigo}
                  {p.marca ? ` · ${p.marca}` : ""}
                  {p.referencia ? ` · ref. ${p.referencia}` : ""}
                  {p.disponivel !== null && (
                    <span
                      className={semEstoque ? "text-red-600" : ""}
                    >{` · ${semEstoque ? "sem estoque" : `${qtd(p.disponivel, p.por_peso)} disp.`}`}</span>
                  )}
                </div>
              </div>
              <div className="shrink-0 text-right">
                <div className="font-semibold tabular-nums">
                  {reais(p.preco)}
                </div>
                {p.preco_atacado != null && (
                  <div className="text-xs text-zinc-500">
                    atacado {reais(p.preco_atacado)}
                  </div>
                )}
                {naLista && (
                  <div className="text-xs font-semibold text-zinc-900">
                    {qtd(naLista, p.por_peso)} no pedido
                  </div>
                )}
              </div>
            </button>
          );
        })}
        {produtos.isSuccess && !produtos.data?.length && (
          <p className="col-span-full rounded-2xl border border-dashed border-zinc-300 px-6 py-8 text-center text-sm text-zinc-500">
            Nenhum produto com esse nome.
          </p>
        )}
      </div>
    </div>
  );

  const documento = (
    <div className="flex min-w-0 flex-col gap-4">
      <Bloco titulo="Cliente">
        {editor.cliente ? (
          <div className="flex items-start justify-between gap-3 rounded-xl bg-zinc-50 px-4 py-3">
            <div className="min-w-0">
              <div className="font-medium">{editor.cliente.nome}</div>
              <div className="truncate text-sm text-zinc-500">
                {[editor.cliente.documento, editor.cliente.telefone]
                  .filter(Boolean)
                  .join(" · ") || "sem documento"}
                {editor.cliente.endereco
                  ? ` · ${editor.cliente.endereco.municipio}/${editor.cliente.endereco.uf}`
                  : ""}
              </div>
            </div>
            <button
              type="button"
              className="shrink-0 rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-200 hover:text-zinc-900"
              aria-label="Trocar cliente"
              onClick={() => mudar({ cliente: null })}
            >
              <X className="size-4" />
            </button>
          </div>
        ) : (
          <>
            <div className="relative">
              <UserRound
                className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-zinc-400"
                aria-hidden
              />
              <input
                value={buscaCli}
                onChange={(e) => setBuscaCli(e.target.value)}
                placeholder="Nome, CPF/CNPJ ou telefone (opcional)"
                aria-label="Buscar cliente"
                className="h-11 w-full rounded-xl border border-zinc-200 bg-white pl-10 pr-3 text-[15px] focus:border-zinc-400 focus:outline-none focus:ring-4 focus:ring-zinc-100"
              />
            </div>
            {(clientes.data ?? []).map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => (
                  mudar({
                    cliente: c,
                    ...(c.endereco && !editor.endereco
                      ? { endereco: enderecoTexto(c.endereco) }
                      : {}),
                  }),
                  setBuscaCli("")
                )}
                className="flex flex-col rounded-xl px-3 py-2 text-left hover:bg-zinc-50"
              >
                <span className="font-medium">{c.nome}</span>
                <span className="text-xs text-zinc-500">
                  {[c.documento, c.telefone].filter(Boolean).join(" · ")}
                </span>
              </button>
            ))}
          </>
        )}
      </Bloco>

      <Bloco titulo={`Itens (${editor.linhas.length})`}>
        {editor.linhas.length === 0 && (
          <p className="text-sm text-zinc-500">
            Toque nos produtos para adicionar, ou bipe o código.
          </p>
        )}
        {editor.linhas.map((l, i) => {
          const unit = precoNaQuantidade(l.produto, l.quantidade);
          return (
            <div
              key={l.produto.id}
              className="flex flex-col gap-2 border-b border-zinc-100 pb-3 last:border-0 last:pb-0"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 text-[15px] font-medium leading-snug">
                  {l.produto.descricao}
                </div>
                <div className="shrink-0 font-semibold tabular-nums">
                  {reais(Math.round((unit * l.quantidade) / 1000))}
                </div>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-sm text-zinc-500 tabular-nums">
                  {reais(unit)} / {l.produto.unidade.toLowerCase()}
                  {unit < l.produto.preco ? " (atacado)" : ""}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    aria-label={`Menos ${l.produto.descricao}`}
                    onClick={() => {
                      const q = l.quantidade - 1000;
                      mudar({
                        linhas:
                          q <= 0
                            ? editor.linhas.filter((_, n) => n !== i)
                            : editor.linhas.map((x, n) =>
                                n === i ? { ...x, quantidade: q } : x,
                              ),
                      });
                    }}
                    className="flex size-10 items-center justify-center rounded-xl border border-zinc-200 hover:bg-zinc-50"
                  >
                    {l.quantidade <= 1000 ? (
                      <Trash2 className="size-4" />
                    ) : (
                      <Minus className="size-4" />
                    )}
                  </button>
                  <input
                    aria-label={`Quantidade de ${l.produto.descricao}`}
                    inputMode="decimal"
                    defaultValue={qtd(l.quantidade, l.produto.por_peso)}
                    key={l.quantidade}
                    onBlur={(e) => {
                      const q = lerQuantidade(e.target.value);
                      if (q && q > 0)
                        mudar({
                          linhas: editor.linhas.map((x, n) =>
                            n === i ? { ...x, quantidade: q } : x,
                          ),
                        });
                    }}
                    onKeyDown={(e) =>
                      e.key === "Enter" &&
                      (e.currentTarget as HTMLInputElement).blur()
                    }
                    className="h-10 w-20 rounded-xl border border-zinc-200 text-center font-semibold tabular-nums focus:border-zinc-400 focus:outline-none"
                  />
                  <button
                    type="button"
                    aria-label={`Mais ${l.produto.descricao}`}
                    onClick={() =>
                      mudar({
                        linhas: editor.linhas.map((x, n) =>
                          n === i
                            ? { ...x, quantidade: x.quantidade + 1000 }
                            : x,
                        ),
                      })
                    }
                    className="flex size-10 items-center justify-center rounded-xl border border-zinc-200 hover:bg-zinc-50"
                  >
                    <Plus className="size-4" />
                  </button>
                </div>
              </div>
            </div>
          );
        })}
        {editor.linhas.length > 0 && (
          <CampoDinheiro
            rotulo="Desconto no total"
            valor={editor.desconto}
            aoMudar={(v) => mudar({ desconto: v })}
            ajuda="Acima de 10% pede a autorização de um gerente."
          />
        )}
      </Bloco>

      {pedido && (
        <Bloco titulo="Entrega">
          <div className="flex flex-wrap gap-2">
            <Chip
              ativo={ed.transporte === "retira"}
              aoClicar={() => mudar({ transporte: "retira", entrega: false })}
            >
              Retira no balcão
            </Chip>
            <Chip
              ativo={ed.transporte === "entrega"}
              aoClicar={() =>
                mudar({
                  transporte: "entrega",
                  entrega: true,
                  endereco:
                    editor.endereco ||
                    enderecoTexto(editor.cliente?.endereco ?? null),
                })
              }
            >
              Entrega da loja
            </Chip>
            <Chip
              ativo={ed.transporte === "transportadora"}
              aoClicar={() =>
                mudar({
                  transporte: "transportadora",
                  entrega: false,
                  endereco:
                    editor.endereco ||
                    enderecoTexto(editor.cliente?.endereco ?? null),
                })
              }
            >
              <Truck className="mr-1.5 inline size-4" aria-hidden />{" "}
              Transportadora
            </Chip>
          </div>
          {ed.transporte === "transportadora" &&
            (ed.transportadora ? (
              <div className="flex items-center justify-between rounded-xl bg-zinc-50 px-4 py-3">
                <span className="font-medium">{ed.transportadora.nome}</span>
                <button
                  type="button"
                  aria-label="Trocar transportadora"
                  className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-200"
                  onClick={() => mudar({ transportadora: null })}
                >
                  <X className="size-4" />
                </button>
              </div>
            ) : (
              <>
                <input
                  value={buscaTr}
                  onChange={(e) => setBuscaTr(e.target.value)}
                  placeholder="Buscar transportadora"
                  aria-label="Buscar transportadora"
                  className="h-11 w-full rounded-xl border border-zinc-200 bg-white px-3.5 text-[15px] focus:border-zinc-400 focus:outline-none"
                />
                <div className="flex flex-wrap gap-2">
                  {(transportadoras.data ?? []).map((t) => (
                    <Chip
                      key={t.id}
                      ativo={false}
                      aoClicar={() =>
                        mudar({ transportadora: { id: t.id, nome: t.nome } })
                      }
                    >
                      {t.nome}
                    </Chip>
                  ))}
                </div>
                {transportadoras.isSuccess && !transportadoras.data.length && (
                  <p className="text-sm text-zinc-500">
                    Nenhuma transportadora. Cadastre em Cadastros &gt;
                    Transportadoras.
                  </p>
                )}
              </>
            ))}
          {ed.transporte !== "retira" && (
            <>
              <Campo
                rotulo="Endereço de entrega"
                value={editor.endereco}
                onChange={(e) => mudar({ endereco: e.target.value })}
              />
              <div className="grid grid-cols-2 gap-3">
                <CampoDinheiro
                  rotulo={
                    ed.transporte === "entrega" ? "Taxa de entrega" : "Frete"
                  }
                  valor={ed.frete}
                  aoMudar={(v) => mudar({ frete: v })}
                  ajuda={
                    ed.transporte === "transportadora"
                      ? "Vai na nota; não soma no pedido."
                      : undefined
                  }
                />
                <Campo
                  rotulo="Volumes"
                  inputMode="numeric"
                  placeholder="Ex.: 3"
                  value={ed.volumes}
                  onChange={(e) =>
                    mudar({ volumes: e.target.value.replace(/\D/g, "") })
                  }
                />
              </div>
            </>
          )}
          <Campo
            rotulo="Previsão"
            type="date"
            value={ed.previsto}
            onChange={(e) => mudar({ previsto: e.target.value })}
          />
        </Bloco>
      )}

      {pedido && (
        <Bloco titulo="Pagamento combinado">
          <div className="flex flex-wrap gap-2">
            {FORMAS_COMBINADAS.map(([f, n]) => (
              <Chip
                key={f}
                ativo={ed.pagamento?.forma === f}
                aoClicar={() =>
                  mudar({
                    pagamento:
                      ed.pagamento?.forma === f
                        ? null
                        : { forma: f, prazos: f === "boleto" ? "30" : "" },
                  })
                }
              >
                {n}
              </Chip>
            ))}
          </div>
          {ed.pagamento?.forma === "boleto" && (
            <div className="flex flex-col gap-2">
              <span className="text-sm font-medium text-zinc-800">
                Prazos (dias)
              </span>
              <div className="flex flex-wrap gap-2">
                {PRAZOS_COMUNS.map((p) => (
                  <Chip
                    key={p.nome}
                    ativo={ed.pagamento?.prazos === p.dias.join("/")}
                    aoClicar={() =>
                      mudar({
                        pagamento: {
                          forma: "boleto",
                          prazos: p.dias.join("/"),
                        },
                      })
                    }
                  >
                    {p.nome}
                  </Chip>
                ))}
              </div>
              <Campo
                rotulo="Ou digite os prazos"
                placeholder="Ex.: 10/20/35"
                value={ed.pagamento.prazos}
                onChange={(e) =>
                  mudar({
                    pagamento: { forma: "boleto", prazos: e.target.value },
                  })
                }
                erro={
                  prazosLidos
                    ? undefined
                    : "Use dias crescentes separados por /"
                }
              />
              {prazosLidos && totalGeral > 0 && (
                <p className="text-sm text-zinc-500">
                  {prazosLidos.length}x de{" "}
                  {reais(Math.floor(totalGeral / prazosLidos.length))} · o
                  boleto é emitido ao faturar.
                </p>
              )}
            </div>
          )}
          {!ed.pagamento && (
            <p className="text-sm text-zinc-500">
              Opcional: quem faturar já encontra a forma escolhida.
            </p>
          )}
        </Bloco>
      )}

      <label className="flex flex-col gap-1.5">
        <span className="text-sm font-medium text-zinc-800">Observação</span>
        <TextoComVoz
          rows={2}
          valor={editor.observacao}
          aoMudar={(v) => mudar({ observacao: v })}
          className="rounded-xl border border-zinc-200 bg-white px-3.5 py-2.5 text-[15px] focus:border-zinc-400 focus:outline-none focus:ring-4 focus:ring-zinc-100"
        />
      </label>
      {erro && <Aviso>{erro}</Aviso>}
    </div>
  );

  return (
    <TelaCheia
      titulo={pedido ? "Novo pedido" : "Novo orçamento"}
      subtitulo={editor.cliente?.nome ?? "Sem cliente"}
      aoFechar={() =>
        editor.linhas.length && !window.confirm("Sair sem salvar?")
          ? null
          : setEditor(null)
      }
      acoes={
        <>
          <div className="hidden text-right sm:block">
            <div className="text-xs text-zinc-500">Total</div>
            <div className="text-lg font-bold tabular-nums">
              {reais(totalGeral)}
            </div>
          </div>
          <Botao carregando={enviando} onClick={() => void salvar()}>
            Salvar {pedido ? "pedido" : "orçamento"}
          </Botao>
        </>
      }
    >
      {/* altura toda: no celular a barra Produtos/Pedido fica no rodapé mesmo com pouca coisa na lista */}
      <div className="flex min-h-full flex-col">
        <div className="mx-auto grid w-full max-w-7xl flex-1 content-start gap-6 px-4 py-6 sm:px-8 lg:grid-cols-[minmax(0,1fr)_440px]">
          {/* o catálogo fica parado enquanto o pedido rola */}
          <div
            className={cn(
              "min-w-0 lg:sticky lg:top-6 lg:max-h-[calc(100dvh-8rem)] lg:self-start lg:overflow-y-auto lg:overscroll-contain lg:pr-1",
              !verCatalogo && "hidden lg:block",
            )}
          >
            {catalogo}
          </div>
          <div className={cn("min-w-0", verCatalogo && "hidden lg:block")}>
            {documento}
          </div>
        </div>
        {/* celular: alterna catálogo e pedido */}
        <div className="sticky bottom-0 flex gap-2 border-t border-zinc-200 bg-white p-3 lg:hidden">
          <Botao
            variante={verCatalogo ? "primario" : "secundario"}
            className="flex-1"
            onClick={() => setVerCatalogo(true)}
          >
            <Barcode className="size-4" aria-hidden /> Produtos
          </Botao>
          <Botao
            variante={verCatalogo ? "secundario" : "primario"}
            className="flex-1"
            onClick={() => setVerCatalogo(false)}
          >
            Pedido · {reais(totalGeral)}
          </Botao>
        </div>
      </div>
      {pin && (
        <PinAutorizacao
          motivo="Desconto acima de 10% precisa da autorização de um gerente."
          erro={pin.erro}
          aoFechar={() => setPin(null)}
          aoConfirmar={(a) => void salvar(a)}
        />
      )}
    </TelaCheia>
  );
}

export const nomeForma = (f: string) =>
  (NOME_FORMA as Record<string, string>)[f] ?? f;
