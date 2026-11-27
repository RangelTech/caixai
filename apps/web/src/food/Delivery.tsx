import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bike, Check, ChefHat, Link2, MapPin, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { api, ErroApi } from "../api";
import { Aviso, Botao, Campo, Cartao, Titulo, cn } from "../ui/base";
import { CampoDinheiro, reais } from "../ui/numeros";
import { PainelLateral } from "../ui/painel";
import { ListaCardapio } from "./Cardapio";
import { contarItens, haQuanto, itensParaApi, qtdTela, totalSacola, type GrupoCardapio, type Sacola } from "./sacola";

interface Entregador {
  id: string;
  nome: string;
  telefone: string | null;
  comissao_tipo: "fixa" | "percentual";
  comissao_valor: number;
  ativo: boolean;
}
interface Card {
  pedido_id: string;
  numero: number;
  nome: string | null;
  telefone: string | null;
  bairro: string | null;
  endereco: string | null;
  observacao: string | null;
  forma_prevista: string | null;
  troco_para: number | null;
  total: number;
  taxa_entrega: number;
  token: string;
  coluna: "novo" | "preparando" | "pronto" | "em_rota" | "entregue" | "cancelado";
  entregador: string | null;
  momento: number;
  itens: { descricao: string; quantidade: number; unidade: string }[];
}
type Forma = "dinheiro" | "pix" | "cartao_debito" | "cartao_credito";

const FORMAS: [Forma | "pago", string][] = [
  ["dinheiro", "Dinheiro"],
  ["pix", "Pix"],
  ["cartao_debito", "Débito"],
  ["cartao_credito", "Crédito"],
  ["pago", "Já pago"],
];
const NOME_FORMA: Record<string, string> = Object.fromEntries(FORMAS);
const COLUNAS: { id: Card["coluna"]; nome: string }[] = [
  { id: "novo", nome: "Novos" },
  { id: "preparando", nome: "Preparando" },
  { id: "pronto", nome: "Prontos" },
  { id: "em_rota", nome: "Em rota" },
];

/** Endereço que o cliente abre para acompanhar o pedido. */
export function urlAcompanhar(token: string, origem = typeof window !== "undefined" ? window.location.origin + window.location.pathname : ""): string {
  return `${origem.replace(/\/$/, "")}/#/e/${token}`;
}

function Chips<T extends string>({ opcoes, valor, aoEscolher }: { opcoes: [T, string][]; valor: T | null; aoEscolher: (v: T) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {opcoes.map(([v, n]) => (
        <button key={v} type="button" onClick={() => aoEscolher(v)} className={cn("h-12 rounded-xl border px-4 text-[15px] font-medium transition-colors active:scale-[.98]", v === valor ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white hover:border-zinc-300")}>
          {n}
        </button>
      ))}
    </div>
  );
}

function NovoDelivery({ aoFechar, aoCriar }: { aoFechar: () => void; aoCriar: (r: { numero: number; token: string; taxa_conhecida: boolean }) => void }) {
  const cardapio = useQuery({ queryKey: ["delivery-cardapio"], queryFn: () => api<GrupoCardapio[]>("GET", "/v1/delivery/cardapio") });
  const bairros = useQuery({ queryKey: ["delivery-bairros"], queryFn: () => api<{ bairro: string; taxa: number }[]>("GET", "/v1/delivery/bairros") });
  const [sacola, setSacola] = useState<Sacola>([]);
  const [nome, setNome] = useState("");
  const [telefone, setTelefone] = useState("");
  const [endereco, setEndereco] = useState("");
  const [bairro, setBairro] = useState("");
  const [forma, setForma] = useState<Forma | "pago">("dinheiro");
  const [troco, setTroco] = useState<number | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const taxa = bairros.data?.find((b) => b.bairro.toLowerCase() === bairro.trim().toLowerCase())?.taxa ?? null;
  const criar = useMutation({
    mutationFn: () =>
      api<{ numero: number; token: string; taxa_conhecida: boolean }>("POST", "/v1/delivery", {
        nome: nome.trim(),
        ...(telefone.trim() ? { telefone: telefone.trim() } : {}),
        endereco: endereco.trim(),
        bairro: bairro.trim(),
        itens: itensParaApi(sacola).map(({ produto_id, quantidade, adicionais }) => ({ produto_id, quantidade, ...(adicionais ? { adicionais } : {}) })),
        forma_prevista: forma,
        ...(forma === "dinheiro" && troco ? { troco_para: troco } : {}),
      }),
    onSuccess: aoCriar,
    onError: (e) => setErro(e instanceof ErroApi ? e.message : "Não foi possível criar."),
  });
  function enviar() {
    setErro(null);
    if (!contarItens(sacola)) return setErro("Escolha os itens do pedido.");
    if (nome.trim().length < 2) return setErro("Diga o nome do cliente.");
    if (endereco.trim().length < 5) return setErro("Informe o endereço da entrega.");
    if (bairro.trim().length < 2) return setErro("Escolha ou escreva o bairro.");
    criar.mutate();
  }
  return (
    <PainelLateral
      aberto
      titulo="Novo delivery"
      aoFechar={aoFechar}
      rodape={
        <>
          <span className="mr-auto self-center text-lg font-semibold tabular-nums">{reais(totalSacola(sacola) + (taxa ?? 0))}</span>
          <Botao variante="secundario" onClick={aoFechar}>
            Cancelar
          </Botao>
          <Botao carregando={criar.isPending} onClick={enviar}>
            Criar pedido
          </Botao>
        </>
      }
    >
      <div className="flex flex-col gap-6">
        <div className="grid gap-4 sm:grid-cols-2">
          <Campo rotulo="Cliente" autoFocus value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Nome" />
          <Campo rotulo="Telefone" inputMode="tel" value={telefone} onChange={(e) => setTelefone(e.target.value)} placeholder="(62) 9 9999-0000" />
        </div>
        <Campo rotulo="Endereço" value={endereco} onChange={(e) => setEndereco(e.target.value)} placeholder="Rua, número, complemento" />
        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium text-zinc-700">Bairro</span>
          {(bairros.data ?? []).length > 0 && <Chips opcoes={(bairros.data ?? []).map((b) => [b.bairro, `${b.bairro} · ${reais(b.taxa)}`] as [string, string])} valor={bairro} aoEscolher={setBairro} />}
          <input aria-label="Bairro" className="h-12 rounded-xl border border-zinc-200 px-4 text-[15px] outline-none focus:border-zinc-400" placeholder="Outro bairro" value={bairro} onChange={(e) => setBairro(e.target.value)} />
          {bairro.trim().length > 1 && taxa === null && <p className="text-sm text-amber-700">Bairro sem taxa cadastrada: a entrega sai sem taxa.</p>}
        </div>
        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium text-zinc-700">Pagamento na entrega</span>
          <Chips opcoes={FORMAS} valor={forma} aoEscolher={setForma} />
          {forma === "dinheiro" && <CampoDinheiro rotulo="Troco para" valor={troco} aoMudar={setTroco} ajuda="Quanto o cliente vai entregar, para o entregador levar o troco." />}
        </div>
        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium text-zinc-700">Itens · {contarItens(sacola)}</span>
          <ListaCardapio grupos={cardapio.data ?? []} sacola={sacola} aoMudar={setSacola} />
        </div>
        {erro && <Aviso>{erro}</Aviso>}
      </div>
    </PainelLateral>
  );
}

function Quadro({ entregadores }: { entregadores: Entregador[] }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["delivery"], queryFn: () => api<Card[]>("GET", "/v1/delivery"), refetchInterval: 8000 });
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const [cancelando, setCancelando] = useState<Card | null>(null);
  const [motivo, setMotivo] = useState("");
  const acao = useMutation({
    mutationFn: (v: { id: string; caminho: string; corpo?: unknown }) => api("POST", `/v1/delivery/${v.id}/${v.caminho}`, v.corpo ?? {}),
    onSuccess: () => (setCancelando(null), setMotivo(""), void qc.invalidateQueries({ queryKey: ["delivery"] }), void qc.invalidateQueries({ queryKey: ["delivery-rota"] })),
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não foi possível." }),
  });
  const rota = useQuery({ queryKey: ["delivery-rota"], queryFn: () => api<{ grupos: { bairro: string; entregas: unknown[] }[]; mapa: string | null }>("GET", "/v1/delivery/rota"), refetchInterval: 15000 });
  const ativos = (entregadores ?? []).filter((e) => e.ativo);
  const cards = q.data ?? [];
  const entregues = cards.filter((c) => c.coluna === "entregue");

  async function copiar(c: Card) {
    try {
      await navigator.clipboard.writeText(urlAcompanhar(c.token));
      setMsg({ tipo: "ok", texto: `Link do pedido ${c.numero} copiado.` });
    } catch {
      setMsg({ tipo: "erro", texto: urlAcompanhar(c.token) });
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
      <div className="flex flex-wrap items-center gap-3 text-sm text-zinc-500">
        <span>
          {entregues.length} entregue{entregues.length === 1 ? "" : "s"} hoje · {reais(entregues.reduce((x, c) => x + c.total, 0))}
        </span>
        {rota.data?.mapa && (
          <a href={rota.data.mapa} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 py-2 font-medium text-zinc-800 hover:border-zinc-300">
            <MapPin className="size-4" aria-hidden /> Rota dos prontos ({rota.data.grupos.map((g) => g.bairro).join(" → ")})
          </a>
        )}
      </div>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {COLUNAS.map((col) => {
          const lista = cards.filter((c) => c.coluna === col.id);
          return (
            <section key={col.id} aria-label={col.nome} className="flex flex-col gap-3 rounded-2xl bg-zinc-100/70 p-3">
              <h3 className="px-1 text-sm font-semibold text-zinc-600">
                {col.nome} · {lista.length}
              </h3>
              {lista.map((c) => (
                <article key={c.pedido_id} aria-label={`Pedido ${c.numero}`} className="flex flex-col gap-3 rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-lg font-bold">#{c.numero}</p>
                      <p className="text-[15px] font-medium">{c.nome}</p>
                    </div>
                    <div className="text-right">
                      <p className="font-semibold tabular-nums">{reais(c.total)}</p>
                      <p className="text-xs text-zinc-400">{haQuanto(c.momento)}</p>
                    </div>
                  </div>
                  <p className="text-sm text-zinc-600">
                    {c.endereco}
                    {c.bairro ? ` · ${c.bairro}` : ""}
                  </p>
                  <ul className="text-sm text-zinc-700">
                    {c.itens.map((i, n) => (
                      <li key={n}>
                        {qtdTela(i.quantidade)} × {i.descricao}
                      </li>
                    ))}
                  </ul>
                  <p className="text-xs text-zinc-500">
                    {NOME_FORMA[c.forma_prevista ?? ""] ?? "Pagamento a combinar"}
                    {c.observacao ? ` · ${c.observacao}` : ""}
                    {c.entregador ? ` · ${c.entregador}` : ""}
                  </p>
                  {col.id === "novo" && (
                    <Botao tamanho="lg" onClick={() => acao.mutate({ id: c.pedido_id, caminho: "avancar" })}>
                      <ChefHat className="size-4" aria-hidden /> Começar preparo
                    </Botao>
                  )}
                  {col.id === "preparando" && (
                    <Botao tamanho="lg" onClick={() => acao.mutate({ id: c.pedido_id, caminho: "avancar" })}>
                      <Check className="size-4" aria-hidden /> Pronto
                    </Botao>
                  )}
                  {col.id === "pronto" && (
                    <div className="flex flex-col gap-2">
                      <span className="text-xs font-medium text-zinc-500">Saiu com:</span>
                      {ativos.length === 0 && <p className="text-sm text-amber-700">Cadastre um entregador em Configurar.</p>}
                      <div className="flex flex-wrap gap-2">
                        {ativos.map((e) => (
                          <button key={e.id} type="button" onClick={() => acao.mutate({ id: c.pedido_id, caminho: "saiu", corpo: { entregador_id: e.id } })} className="flex h-12 items-center gap-2 rounded-xl bg-zinc-900 px-4 text-[15px] font-medium text-white active:scale-[.98]">
                            <Bike className="size-4" aria-hidden /> {e.nome.split(" ")[0]}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  {col.id === "em_rota" && (
                    <div className="flex flex-col gap-2">
                      <span className="text-xs font-medium text-zinc-500">Entregue e recebido em:</span>
                      <div className="grid grid-cols-2 gap-2">
                        {(["dinheiro", "pix", "cartao_debito", "cartao_credito"] as Forma[]).map((f) => (
                          <button
                            key={f}
                            type="button"
                            onClick={() => acao.mutate({ id: c.pedido_id, caminho: "entregue", corpo: { forma: f } })}
                            className={cn("h-12 rounded-xl text-[15px] font-medium active:scale-[.98]", f === c.forma_prevista ? "bg-zinc-900 text-white" : "border border-zinc-200 bg-white")}
                          >
                            {NOME_FORMA[f]}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 text-sm">
                    <button type="button" className="inline-flex items-center gap-1 text-zinc-500 hover:text-zinc-900" onClick={() => void copiar(c)}>
                      <Link2 className="size-4" aria-hidden /> Link do cliente
                    </button>
                    {c.telefone && (
                      <a
                        className="text-zinc-500 hover:text-zinc-900"
                        target="_blank"
                        rel="noreferrer"
                        href={`https://wa.me/55${c.telefone.replace(/\D/g, "").replace(/^55/, "")}?text=${encodeURIComponent(`Olá ${c.nome ?? ""}! Acompanhe seu pedido ${c.numero}: ${urlAcompanhar(c.token)}`)}`}
                      >
                        WhatsApp
                      </a>
                    )}
                    {col.id !== "em_rota" && (
                      <button type="button" className="text-red-600 hover:text-red-700" onClick={() => setCancelando(c)}>
                        Cancelar
                      </button>
                    )}
                  </div>
                </article>
              ))}
              {lista.length === 0 && <p className="px-1 py-6 text-center text-sm text-zinc-400">Nada aqui.</p>}
            </section>
          );
        })}
      </div>
      {cancelando && (
        <PainelLateral
          aberto
          titulo={`Cancelar pedido ${cancelando.numero}`}
          aoFechar={() => setCancelando(null)}
          rodape={
            <Botao variante="perigo" carregando={acao.isPending} onClick={() => acao.mutate({ id: cancelando.pedido_id, caminho: "cancelar", corpo: { motivo } })}>
              Cancelar pedido
            </Botao>
          }
        >
          <Campo rotulo="Motivo" autoFocus value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Cliente desistiu" />
        </PainelLateral>
      )}
    </div>
  );
}

function Acerto() {
  const r = useQuery({ queryKey: ["delivery-acerto"], queryFn: () => api<{ dia: string; entregadores: { entregador_id: string; nome: string; entregas: number; taxas: number; comissao: number; recebido_dinheiro: number }[] }>("GET", "/v1/delivery/acerto") });
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {(r.data?.entregadores ?? []).map((e) => (
        <Cartao key={e.entregador_id} className="flex flex-col gap-3 p-6">
          <p className="text-lg font-semibold">{e.nome}</p>
          <div className="grid grid-cols-2 gap-3 text-sm">
            <span className="text-zinc-500">Entregas</span>
            <span className="text-right font-medium tabular-nums">{e.entregas}</span>
            <span className="text-zinc-500">Taxas cobradas</span>
            <span className="text-right font-medium tabular-nums">{reais(e.taxas)}</span>
            <span className="text-zinc-500">Dinheiro com ele</span>
            <span className="text-right font-medium tabular-nums">{reais(e.recebido_dinheiro)}</span>
          </div>
          <div className="flex items-baseline justify-between rounded-xl bg-zinc-900 px-4 py-3 text-white">
            <span className="text-sm">Comissão a pagar</span>
            <span className="text-xl font-bold tabular-nums">{reais(e.comissao)}</span>
          </div>
        </Cartao>
      ))}
      {r.isSuccess && r.data.entregadores.length === 0 && <p className="text-sm text-zinc-500">Nenhuma entrega concluída hoje.</p>}
    </div>
  );
}

function Configurar({ entregadores }: { entregadores: Entregador[] }) {
  const qc = useQueryClient();
  const bairros = useQuery({ queryKey: ["delivery-bairros"], queryFn: () => api<{ bairro: string; taxa: number }[]>("GET", "/v1/delivery/bairros") });
  const [lista, setLista] = useState<{ bairro: string; taxa: number | null }[] | null>(null);
  const atual = lista ?? (bairros.data ?? []).map((b) => ({ bairro: b.bairro, taxa: b.taxa as number | null }));
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const salvarBairros = useMutation({
    mutationFn: () => api("PUT", "/v1/delivery/bairros", { bairros: atual.filter((b) => b.bairro.trim()).map((b) => ({ bairro: b.bairro.trim(), taxa: b.taxa ?? 0 })) }),
    onSuccess: () => (setLista(null), setMsg({ tipo: "ok", texto: "Bairros salvos." }), void qc.invalidateQueries({ queryKey: ["delivery-bairros"] })),
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não foi possível salvar." }),
  });
  const [novo, setNovo] = useState<{ nome: string; telefone: string; tipo: "fixa" | "percentual"; valor: number | null; pct: string }>({ nome: "", telefone: "", tipo: "fixa", valor: 500, pct: "50" });
  const criar = useMutation({
    mutationFn: () => api("POST", "/v1/entregadores", { nome: novo.nome.trim(), telefone: novo.telefone.trim() || null, comissao_tipo: novo.tipo, comissao_valor: novo.tipo === "fixa" ? (novo.valor ?? 0) : Math.round(Number(novo.pct.replace(",", ".")) * 100) || 0 }),
    onSuccess: () => (setNovo({ nome: "", telefone: "", tipo: "fixa", valor: 500, pct: "50" }), void qc.invalidateQueries({ queryKey: ["entregadores"] })),
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não foi possível criar." }),
  });
  const alternar = useMutation({
    mutationFn: (e: Entregador) => api("PUT", `/v1/entregadores/${e.id}`, { nome: e.nome, telefone: e.telefone, comissao_tipo: e.comissao_tipo, comissao_valor: e.comissao_valor, ativo: !e.ativo }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["entregadores"] }),
  });
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Cartao className="flex flex-col gap-4 p-6">
        <p className="font-semibold">Entregadores</p>
        {entregadores.map((e) => (
          <div key={e.id} className="flex items-center justify-between gap-3 rounded-xl bg-zinc-50 px-4 py-3">
            <div>
              <p className="font-medium">{e.nome}</p>
              <p className="text-sm text-zinc-500">{e.comissao_tipo === "fixa" ? `${reais(e.comissao_valor)} por entrega` : `${(e.comissao_valor / 100).toLocaleString("pt-BR")}% da taxa`}</p>
            </div>
            <Botao variante={e.ativo ? "secundario" : "primario"} onClick={() => alternar.mutate(e)}>
              {e.ativo ? "Folga hoje" : "Trabalhando"}
            </Botao>
          </div>
        ))}
        <div className="flex flex-col gap-3 border-t border-zinc-100 pt-4">
          <Campo rotulo="Nome do entregador" value={novo.nome} onChange={(e) => setNovo({ ...novo, nome: e.target.value })} />
          <Campo rotulo="Telefone" value={novo.telefone} onChange={(e) => setNovo({ ...novo, telefone: e.target.value })} />
          <Chips
            opcoes={[
              ["fixa", "Valor por entrega"],
              ["percentual", "% da taxa"],
            ]}
            valor={novo.tipo}
            aoEscolher={(v) => setNovo({ ...novo, tipo: v })}
          />
          {novo.tipo === "fixa" ? <CampoDinheiro rotulo="Comissão por entrega" valor={novo.valor} aoMudar={(v) => setNovo({ ...novo, valor: v })} /> : <Campo rotulo="Percentual da taxa" inputMode="decimal" value={novo.pct} onChange={(e) => setNovo({ ...novo, pct: e.target.value })} />}
          <Botao disabled={novo.nome.trim().length < 2} carregando={criar.isPending} onClick={() => criar.mutate()}>
            <Plus className="size-4" aria-hidden /> Adicionar entregador
          </Botao>
        </div>
      </Cartao>
      <Cartao className="flex flex-col gap-4 p-6">
        <p className="font-semibold">Bairros e taxa de entrega</p>
        {atual.map((b, i) => (
          <div key={i} className="grid grid-cols-[1fr_140px_auto] items-end gap-2">
            <Campo rotulo={i === 0 ? "Bairro" : ""} aria-label={`Bairro ${i + 1}`} value={b.bairro} onChange={(e) => setLista(atual.map((x, n) => (n === i ? { ...x, bairro: e.target.value } : x)))} />
            <CampoDinheiro rotulo={i === 0 ? "Taxa" : ""} valor={b.taxa} aoMudar={(v) => setLista(atual.map((x, n) => (n === i ? { ...x, taxa: v } : x)))} />
            <button type="button" aria-label={`Tirar ${b.bairro}`} className="mb-3 text-zinc-400 hover:text-red-600" onClick={() => setLista(atual.filter((_, n) => n !== i))}>
              <Trash2 className="size-5" aria-hidden />
            </button>
          </div>
        ))}
        <Botao variante="secundario" onClick={() => setLista([...atual, { bairro: "", taxa: null }])}>
          <Plus className="size-4" aria-hidden /> Bairro
        </Botao>
        {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
        <Botao carregando={salvarBairros.isPending} onClick={() => (setMsg(null), salvarBairros.mutate())}>
          Salvar bairros
        </Botao>
      </Cartao>
    </div>
  );
}

export function Delivery() {
  const entregadores = useQuery({ queryKey: ["entregadores"], queryFn: () => api<Entregador[]>("GET", "/v1/entregadores") });
  const qc = useQueryClient();
  const [aba, setAba] = useState<"quadro" | "acerto" | "configurar">("quadro");
  const [novo, setNovo] = useState(false);
  const [criado, setCriado] = useState<{ numero: number; token: string; taxa_conhecida: boolean } | null>(null);
  return (
    <>
      <Titulo
        titulo="Delivery"
        descricao="Pedidos para entregar: do preparo até a porta do cliente."
        acao={
          <Botao tamanho="lg" onClick={() => (setCriado(null), setNovo(true))}>
            <Plus className="size-4" aria-hidden /> Novo delivery
          </Botao>
        }
      />
      <div className="mb-6 flex gap-2" role="tablist">
        {(
          [
            ["quadro", "Quadro"],
            ["acerto", "Acerto do dia"],
            ["configurar", "Entregadores e bairros"],
          ] as const
        ).map(([v, n]) => (
          <button key={v} role="tab" aria-selected={aba === v} onClick={() => setAba(v)} className={cn("h-11 rounded-xl px-4 text-[15px] font-medium", aba === v ? "bg-zinc-900 text-white" : "text-zinc-600 hover:bg-zinc-100")}>
            {n}
          </button>
        ))}
      </div>
      {criado && (
        <div className="mb-4">
          <Aviso tipo="ok">
            Pedido {criado.numero} criado.{criado.taxa_conhecida ? "" : " Bairro sem taxa cadastrada: saiu sem taxa."} Link para o cliente: {urlAcompanhar(criado.token)}
          </Aviso>
        </div>
      )}
      {aba === "quadro" && <Quadro entregadores={entregadores.data ?? []} />}
      {aba === "acerto" && <Acerto />}
      {aba === "configurar" && <Configurar entregadores={entregadores.data ?? []} />}
      {novo && (
        <NovoDelivery
          aoFechar={() => setNovo(false)}
          aoCriar={(r) => (setNovo(false), setCriado(r), void qc.invalidateQueries({ queryKey: ["delivery"] }))}
        />
      )}
    </>
  );
}

const PASSOS = [
  ["recebido", "Pedido recebido"],
  ["preparando", "Preparando"],
  ["pronto", "Pronto"],
  ["a_caminho", "Saiu para entrega"],
  ["entregue", "Entregue"],
] as const;

/** Página do cliente (sem login): em que pé está o pedido. */
export function AcompanharEntrega({ token }: { token: string }) {
  const r = useQuery({
    queryKey: ["acompanhar", token],
    queryFn: () => api<{ loja: string; telefone_loja: string | null; numero: number; cliente: string; etapa: string; entregador: string | null; total: number; itens: { descricao: string; quantidade: number }[] }>("GET", `/v1/publico/entregas/${token}`),
    refetchInterval: 15000,
    retry: false,
  });
  if (r.isError) return <div className="mx-auto max-w-md p-6 pt-24 text-center text-zinc-600">Pedido não encontrado. Confira o link que a loja mandou.</div>;
  if (!r.data) return <div className="p-6 pt-24 text-center text-zinc-400">Carregando…</div>;
  const d = r.data;
  const idx = PASSOS.findIndex(([p]) => p === d.etapa);
  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col gap-6 bg-white px-4 py-8">
      <div>
        <p className="text-sm text-zinc-500">{d.loja}</p>
        <h1 className="text-3xl font-bold">Pedido {d.numero}</h1>
        <p className="text-zinc-600">Olá, {d.cliente}!</p>
      </div>
      {d.etapa === "cancelado" ? (
        <Aviso>Este pedido foi cancelado. Fale com a loja{d.telefone_loja ? ` pelo ${d.telefone_loja}` : ""}.</Aviso>
      ) : (
        <ol className="flex flex-col gap-0" aria-label="Andamento do pedido">
          {PASSOS.map(([p, nome], i) => (
            <li key={p} className="flex items-start gap-4">
              <div className="flex flex-col items-center">
                <span className={cn("flex size-9 items-center justify-center rounded-full text-sm font-semibold", i <= idx ? "bg-zinc-900 text-white" : "bg-zinc-100 text-zinc-400")}>{i < idx || d.etapa === "entregue" ? <Check className="size-4" aria-hidden /> : i + 1}</span>
                {i < PASSOS.length - 1 && <span className={cn("h-8 w-0.5", i < idx ? "bg-zinc-900" : "bg-zinc-200")} />}
              </div>
              <div className="pt-1.5">
                <p className={cn("text-[17px]", i === idx ? "font-bold" : i < idx ? "text-zinc-700" : "text-zinc-400")}>{nome}</p>
                {p === "a_caminho" && i === idx && d.entregador && <p className="text-sm text-zinc-500">{d.entregador} está a caminho.</p>}
              </div>
            </li>
          ))}
        </ol>
      )}
      <Cartao className="flex flex-col gap-2 p-5">
        {d.itens.map((i, n) => (
          <p key={n} className="text-[15px]">
            {qtdTela(i.quantidade)} × {i.descricao}
          </p>
        ))}
        <p className="mt-2 flex justify-between border-t border-zinc-100 pt-3 text-lg font-semibold">
          <span>Total</span>
          <span className="tabular-nums">{reais(d.total)}</span>
        </p>
      </Cartao>
      <p className="text-center text-xs text-zinc-400">Esta página se atualiza sozinha.</p>
    </div>
  );
}
