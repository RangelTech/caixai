import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bike, Check, ChefHat, ChevronLeft, Copy, CreditCard, Link2, MapPin, Plus, QrCode, ShoppingBag, Trash2 } from "lucide-react";
import { CartaoDigitado } from "../ui/Cartao";
import { ReceberAgora } from "../ui/ReceberAgora";
import { CancelarIfood, ConfigurarIfood } from "./Ifood";
import { NovoDeliveryTela, RotasDelivery, TaxaPorDistancia } from "./DeliveryOperador";
import { buscarCep } from "../telas/Pessoas";
import { useState } from "react";
import { api, ErroApi } from "../api";
import { Aviso, Botao, Campo, Cartao, Titulo, cn } from "../ui/base";
import { CampoDinheiro, reais } from "../ui/numeros";
import { PainelLateral } from "../ui/painel";
import { Exportar } from "../ui/Exportar";
import QRCode from "qrcode";
import { useEffect } from "react";
import { ListaCardapio, RevisaoSacola } from "./Cardapio";
import { contarItens, haQuanto, itensParaApi, qtdTela, totalSacola, type GrupoCardapio, type Sacola } from "./sacola";

/** Status do pedido no iFood, como aparece no cartão (o iFood conclui sozinho o pedido de entrega imediata). */
const STATUS_IFOOD: Record<string, string> = { CONFIRMED: "Confirmado no iFood", READY_TO_PICKUP: "Pronto no iFood", DISPATCHED: "Saiu (iFood)", CONCLUDED: "Concluído no iFood", CANCELLED: "Cancelado no iFood" };

/** Nome do cliente no cartão: o iFood às vezes manda só asteriscos (dado mascarado). */
function nomeCliente(nome: string | null, via?: string | null) {
  const n = (nome ?? "").trim();
  if (!n || /^[*\s]+$/.test(n)) return via === "ifood" ? "Cliente iFood" : "Cliente";
  return n.replace(/^PEDIDO DE TESTE -\s*/i, "");
}

/** "X-Burger (Bacon, Cheddar)" -> nome "X-Burger" e complementos "Bacon, Cheddar". */
function separarItem(descricao: string) {
  if (!descricao.endsWith(")")) return { nome: descricao, extras: null as string | null };
  // o parêntese que abre o ÚLTIMO grupo (o nome pode ter parênteses: "Pizza (G) (Calabresa, Borda)")
  let nivel = 0;
  for (let i = descricao.length - 1; i >= 0; i--) {
    if (descricao[i] === ")") nivel++;
    else if (descricao[i] === "(" && --nivel === 0) {
      const nome = descricao.slice(0, i).trim();
      return nome ? { nome, extras: descricao.slice(i + 1, -1) } : { nome: descricao, extras: null };
    }
  }
  return { nome: descricao, extras: null };
}

/** Partes da observação que o Gesthor monta sozinho para o pedido do iFood (viram etiquetas, não texto). */
const PARTE_AUTOMATICA = /^(já pago|ifood #|entrega da loja|entregador do ifood|retirada|pago no ifood|código de coleta|pagar na entrega|troco)/i;

function obsLivre(c: { observacao?: string | null; via?: string | null }) {
  if (!c.observacao) return null;
  if (c.via !== "ifood") return c.observacao;
  const resto = c.observacao.split(" · ").map((x) => x.trim()).filter((x) => x && !PARTE_AUTOMATICA.test(x));
  return resto.length ? resto.join(" · ") : null;
}

function etiquetas(c: { via?: string | null; forma_prevista?: string | null; ifood_entregador?: string | null; ifood_tipo?: string | null; codigo_coleta?: string | null; entregador: string | null; observacao?: string | null }) {
  const t: string[] = [];
  if (c.via === "ifood") {
    t.push(c.ifood_tipo === "TAKEOUT" ? "Retirada" : c.ifood_entregador === "IFOOD" ? "Entregador do iFood" : "Entrega da loja");
    if (c.codigo_coleta) t.push(`Coleta ${c.codigo_coleta}`);
    const troco = c.observacao?.split(" · ").find((x) => /^troco/i.test(x.trim()));
    if (troco) t.push(troco.trim());
  }
  if (c.entregador) t.push(`Com ${c.entregador.split(" ")[0]}`);
  return t;
}

interface Entregador {
  id: string;
  nome: string;
  telefone: string | null;
  comissao_tipo: "fixa" | "percentual";
  comissao_valor: number;
  ativo: boolean;
}
interface Card {
  pago_online?: boolean;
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
  /** Por onde chegou: "ifood" mostra o selo e cancela pelos motivos do iFood. */
  via?: string | null;
  numero_ifood?: string | null;
  /** Status do pedido no iFood (CONFIRMED, DISPATCHED, CONCLUDED, CANCELLED...). */
  ifood_status?: string | null;
  ifood_entregador?: string | null;
  codigo_coleta?: string | null;
  ifood_tipo?: string | null;
  ifood_erro?: string | null;
}
type Forma = "dinheiro" | "pix" | "cartao_debito" | "cartao_credito" | "online";

const FORMAS: [Forma | "pago", string][] = [
  ["dinheiro", "Dinheiro"],
  ["pix", "Pix"],
  ["cartao_debito", "Débito"],
  ["cartao_credito", "Crédito"],
  ["pago", "Já pago"],
  ["online", "Pagar pelo celular"],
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
  const [recebendo, setRecebendo] = useState<Card | null>(null);
  const acao = useMutation({
    mutationFn: (v: { id: string; caminho: string; corpo?: unknown }) => api("POST", `/v1/delivery/${v.id}/${v.caminho}`, v.corpo ?? {}),
    onSuccess: () => (setRecebendo(null), setCancelando(null), setMotivo(""), void qc.invalidateQueries({ queryKey: ["delivery"] }), void qc.invalidateQueries({ queryKey: ["delivery-rota"] })),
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
                  {/* cabeçalho: número, canal, há quanto tempo e quanto */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-lg font-bold">#{c.numero}</span>
                        {c.via === "ifood" && <span className="rounded-md bg-[#EA1D2C] px-1.5 py-0.5 text-[11px] font-bold text-white">iFood {c.numero_ifood ? `#${c.numero_ifood}` : ""}</span>}
                      </div>
                      <p className="mt-0.5 text-xs text-zinc-400">{haQuanto(c.momento)}</p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="whitespace-nowrap text-lg font-bold tabular-nums">{reais(c.total)}</p>
                      <p className="whitespace-nowrap text-xs text-zinc-500">{c.forma_prevista === "pago" ? (c.via === "ifood" ? "Pago no iFood" : "Já pago") : c.forma_prevista && NOME_FORMA[c.forma_prevista] ? `Receber em ${(NOME_FORMA[c.forma_prevista] ?? "").toLowerCase()}` : "A combinar"}</p>
                    </div>
                  </div>
                  {c.via === "ifood" && c.ifood_status && STATUS_IFOOD[c.ifood_status] && (
                    <span className={`w-fit rounded-full px-2 py-0.5 text-xs font-medium ${c.ifood_status === "CANCELLED" ? "bg-red-50 text-red-700" : c.ifood_status === "CONCLUDED" ? "bg-emerald-50 text-emerald-700" : "bg-zinc-100 text-zinc-600"}`}>
                      {STATUS_IFOOD[c.ifood_status]}
                    </span>
                  )}
                  {/* cliente e endereço */}
                  <div className="min-w-0">
                    <p className="truncate text-[15px] font-semibold">{nomeCliente(c.nome, c.via)}</p>
                    <p className="line-clamp-2 text-sm text-zinc-500">
                      {c.endereco}
                      {c.bairro ? ` · ${c.bairro}` : ""}
                    </p>
                  </div>
                  {/* itens: nome em destaque, complementos menores */}
                  <ul className="flex flex-col gap-1.5 border-t border-zinc-100 pt-3">
                    {c.itens.map((i, n) => {
                      const { nome, extras } = separarItem(i.descricao);
                      return (
                        <li key={n} className="flex gap-2 text-sm">
                          <span className="shrink-0 font-semibold tabular-nums">{qtdTela(i.quantidade)}×</span>
                          <span className="flex min-w-0 flex-col">
                            <span className="font-medium text-zinc-800">{nome}</span>
                            {extras && <span className="line-clamp-2 text-xs text-zinc-500">{extras}</span>}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                  {/* etiquetas curtas: como paga, quem entrega, código, entregador */}
                  <div className="flex flex-wrap gap-1.5">
                    {etiquetas(c).map((t) => (
                      <span key={t} className="rounded-md bg-zinc-100 px-2 py-0.5 text-xs text-zinc-700">
                        {t}
                      </span>
                    ))}
                  </div>
                  {obsLivre(c) && <p className="rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900">Obs.: {obsLivre(c)}</p>}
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
                  {col.id === "pronto" && c.via === "ifood" && (c.ifood_entregador === "IFOOD" || c.ifood_tipo === "TAKEOUT") && (
                    <p className="rounded-xl bg-zinc-50 px-3 py-2 text-sm text-zinc-700">
                      {c.ifood_tipo === "TAKEOUT" ? "Cliente vem retirar" : "Aguardando o entregador do iFood"}
                      {c.codigo_coleta ? ` · código ${c.codigo_coleta}` : ""}
                    </p>
                  )}
                  {col.id === "pronto" && c.via === "ifood" && c.ifood_tipo === "TAKEOUT" && (
                    // retirada: o cliente buscou no balcão e o pedido fecha daqui (antes ficava parado em "pronto")
                    <button
                      type="button"
                      onClick={() => (c.forma_prevista === "pago" || c.pago_online ? acao.mutate({ id: c.pedido_id, caminho: "entregue", corpo: { forma: "pago" } }) : setRecebendo(c))}
                      className="h-12 rounded-xl bg-zinc-900 text-[15px] font-medium text-white active:scale-[.98]"
                    >
                      {c.forma_prevista === "pago" ? "Retirado (pago no iFood)" : c.pago_online ? "Retirado (já pago online)" : `Retirado: receber ${reais(c.total)}`}
                    </button>
                  )}
                  {c.ifood_erro && <p className="text-xs text-red-700">iFood: {c.ifood_erro}</p>}
                  {col.id === "pronto" && !(c.via === "ifood" && (c.ifood_entregador === "IFOOD" || c.ifood_tipo === "TAKEOUT")) && (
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
                      {c.via === "ifood" && c.forma_prevista === "pago" ? (
                        <button type="button" onClick={() => acao.mutate({ id: c.pedido_id, caminho: "entregue", corpo: { forma: "pago" } })} className="h-12 rounded-xl bg-zinc-900 text-[15px] font-medium text-white active:scale-[.98]">
                          Entregue (pago no iFood)
                        </button>
                      ) : c.pago_online ? (
                        <button type="button" onClick={() => acao.mutate({ id: c.pedido_id, caminho: "entregue", corpo: { forma: "pago" } })} className="h-12 rounded-xl bg-zinc-900 text-[15px] font-medium text-white active:scale-[.98]">
                          Entregue (já pago online)
                        </button>
                      ) : (
                        <button type="button" onClick={() => setRecebendo(c)} className="h-12 rounded-xl bg-zinc-900 text-[15px] font-medium text-white active:scale-[.98]">
                          Entregue: receber {reais(c.total)}
                        </button>
                      )}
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
      {cancelando && cancelando.via === "ifood" && (
        <CancelarIfood pedidoId={cancelando.pedido_id} numero={cancelando.numero_ifood ?? cancelando.numero} aoFechar={() => setCancelando(null)} aoCancelar={() => (setCancelando(null), setMsg({ tipo: "ok", texto: "Pedido de cancelamento enviado ao iFood. O pedido sai do quadro quando o iFood confirmar." }))} />
      )}
      {cancelando && cancelando.via !== "ifood" && (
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
      {recebendo && (
        <PainelLateral aberto titulo={`Entrega do pedido ${recebendo.numero}`} aoFechar={() => setRecebendo(null)}>
          <ReceberAgora
            valor={recebendo.total}
            descricao={`Pedido ${recebendo.numero}`}
            origem={{ tipo: "pedido", id: recebendo.pedido_id }}
            ocupado={acao.isPending}
            textoBotao="Entregue: recebi"
            semPoint
            aoRecebido={(f) => acao.mutate({ id: recebendo.pedido_id, caminho: "entregue", corpo: { forma: f } })}
          />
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
      <div className="lg:col-span-2">
        <ConfigurarIfood />
      </div>
      <TaxaPorDistancia />
      <LinkCardapio />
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
  const [aba, setAba] = useState<"quadro" | "rotas" | "acerto" | "configurar">("quadro");
  const [novo, setNovo] = useState(false);
  const [criado, setCriado] = useState<{ numero: number; token: string; taxa_conhecida: boolean } | null>(null);
  return (
    <>
      <Titulo
        titulo="Delivery"
        descricao="Pedidos para entregar: do preparo até a porta do cliente."
        acao={
          <div className="flex flex-wrap gap-2">
            <Exportar
              dados={async () => {
                const lista = await qc.fetchQuery({ queryKey: ["delivery"], queryFn: () => api<Card[]>("GET", "/v1/delivery") });
                return {
                  nome: "Delivery",
                  colunas: ["Pedido", "Hora", "Cliente", "Telefone", "Bairro", "Endereço", "Situação", "Entregador", "Forma", "Taxa (R$)", "Total (R$)"],
                  linhas: lista.map((x) => [x.numero, new Date(x.momento).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }), x.nome ?? "", x.telefone ?? "", x.bairro ?? "", x.endereco ?? "", x.coluna, x.entregador ?? "", x.pago_online ? "pago online" : (x.forma_prevista ?? ""), x.taxa_entrega / 100, x.total / 100]),
                };
              }}
            />
            <Botao tamanho="lg" onClick={() => (setCriado(null), setNovo(true))}>
              <Plus className="size-4" aria-hidden /> Novo delivery
            </Botao>
          </div>
        }
      />
      <div className="mb-6 flex flex-wrap gap-2" role="tablist">
        {(
          [
            ["quadro", "Quadro"],
            ["rotas", "Entregadores e rotas"],
            ["acerto", "Acerto do dia"],
            ["configurar", "Configurar"],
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
      {aba === "rotas" && <RotasDelivery entregadores={entregadores.data ?? []} />}
      {aba === "acerto" && <Acerto />}
      {aba === "configurar" && <Configurar entregadores={entregadores.data ?? []} />}
      {novo && (
        <NovoDeliveryTela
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
      ) : d.etapa === "aguardando_pagamento" ? (
        <Aviso tipo="info">Falta pagar: o pedido vai para a cozinha assim que o pagamento cair. Pague abaixo em até 30 minutos; depois disso ele é cancelado.</Aviso>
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
      {d.etapa !== "cancelado" && d.etapa !== "entregue" && <PagarPedidoOnline token={token} />}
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

/** Endereço do cardápio de delivery (o cliente abre no celular). */
export function urlCardapioDelivery(token: string, origem = typeof window !== "undefined" ? window.location.origin + window.location.pathname : ""): string {
  return `${origem.replace(/\/$/, "")}/#/d/${token}`;
}

function QrSvg({ texto }: { texto: string }) {
  const [svg, setSvg] = useState("");
  useEffect(() => {
    let vivo = true;
    void QRCode.toString(texto, { type: "svg", margin: 1, width: 140 }).then((x) => {
      if (vivo) setSvg(x);
    });
    return () => {
      vivo = false;
    };
  }, [texto]);
  return <div role="img" aria-label="QR do cardápio de delivery" className="size-[140px] shrink-0" dangerouslySetInnerHTML={{ __html: svg }} />;
}

/** Liga o link público: o cliente pede de casa, escolhe o bairro e acompanha a entrega. */
function LinkCardapio() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["delivery-link"], queryFn: () => api<{ token: string | null }>("GET", "/v1/delivery/link") });
  const [copiado, setCopiado] = useState(false);
  const mudar = useMutation({ mutationFn: (ligado: boolean) => api("POST", "/v1/delivery/link", { ligado }), onSuccess: () => void qc.invalidateQueries({ queryKey: ["delivery-link"] }) });
  const url = q.data?.token ? urlCardapioDelivery(q.data.token) : null;
  return (
    <Cartao className="flex flex-col gap-4 p-6 lg:col-span-2">
      <div>
        <p className="font-semibold">Cardápio de delivery</p>
        <p className="text-sm text-zinc-500">Um link para o cliente pedir pelo celular: escolhe os itens, o bairro (só os da lista abaixo) e como vai pagar na entrega. O pedido cai aqui no quadro.</p>
      </div>
      {url ? (
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
          <QrSvg texto={url} />
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <code className="block break-all rounded-xl bg-zinc-50 px-3 py-2 text-sm text-zinc-600">{url}</code>
            <div className="flex flex-wrap gap-2">
              <Botao
                variante="secundario"
                onClick={() =>
                  void navigator.clipboard.writeText(url).then(
                    () => (setCopiado(true), setTimeout(() => setCopiado(false), 2000)),
                    () => undefined,
                  )
                }
              >
                <Copy className="size-4" aria-hidden /> {copiado ? "Copiado" : "Copiar link"}
              </Botao>
              <a className="inline-flex h-10 items-center rounded-xl border border-zinc-200 px-4 text-sm font-medium" target="_blank" rel="noreferrer" href={url}>
                Abrir
              </a>
              <Botao variante="secundario" onClick={() => mudar.mutate(true)}>
                Gerar outro link
              </Botao>
              <Botao variante="perigo" onClick={() => mudar.mutate(false)}>
                Desligar
              </Botao>
            </div>
            <p className="text-xs text-zinc-500">Coloque na bio do Instagram, no WhatsApp e em panfletos. Gerar outro link desliga o anterior.</p>
          </div>
        </div>
      ) : (
        <Botao className="self-start" carregando={mudar.isPending} onClick={() => mudar.mutate(true)}>
          Ligar cardápio de delivery
        </Botao>
      )}
    </Cartao>
  );
}

interface CardapioPublico {
  pagamento_online?: boolean;
  taxa_por?: "bairro" | "distancia";
  loja: string;
  telefone: string | null;
  cardapio: GrupoCardapio[];
  bairros: { bairro: string; taxa: number }[];
}

/** O cliente pede de casa pelo celular (sem login) e depois acompanha a entrega. */
export function CardapioDelivery({ token }: { token: string }) {
  const q = useQuery({ queryKey: ["cardapio-delivery", token], queryFn: () => api<CardapioPublico>("GET", `/v1/publico/delivery/${token}`), retry: false });
  const [sacola, setSacola] = useState<Sacola>([]);
  const [etapa, setEtapa] = useState<"cardapio" | "revisar" | "dados">("cardapio");
  const [nome, setNome] = useState("");
  const [telefone, setTelefone] = useState("");
  const [endereco, setEndereco] = useState("");
  const [bairro, setBairro] = useState<string | null>(null);
  const [forma, setForma] = useState<Forma>("pix");
  const online = q.data?.pagamento_online;
  useEffect(() => {
    if (online) setForma("online");
  }, [online]);
  const [troco, setTroco] = useState<number | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  // taxa por distância: o CEP completa a rua e mede da loja até a casa
  const porDistancia = q.data?.taxa_por === "distancia";
  const [cep, setCep] = useState("");
  const [cidade, setCidade] = useState("");
  const [uf, setUf] = useState("");
  const [cot, setCot] = useState<{ km: number | null; taxa: number | null; fora_area: boolean; achou: boolean } | null>(null);
  const cepD = cep.replace(/\D/g, "");
  useEffect(() => {
    if (!porDistancia || cepD.length !== 8) return setCot(null);
    let vivo = true;
    void api<{ km: number | null; taxa: number | null; fora_area: boolean; achou: boolean }>("POST", `/v1/publico/delivery/${token}/cotar`, { cep: cepD, ...(endereco.trim().length > 5 ? { endereco: endereco.trim() } : {}), ...(cidade ? { cidade } : {}), ...(uf ? { uf } : {}) })
      .then((r) => vivo && setCot(r))
      .catch(() => vivo && setCot(null));
    return () => {
      vivo = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cepD, porDistancia, token]);
  const aoCep = async (v: string) => {
    setCep(v);
    const r = await buscarCep(v);
    if (!r) return;
    if (r.logradouro) setEndereco((x) => x || `${r.logradouro}, `);
    if (r.bairro) setBairro(r.bairro);
    if (r.municipio) setCidade(r.municipio);
    if (r.uf) setUf(r.uf);
  };
  const taxa = porDistancia ? (cot?.taxa ?? 0) : (q.data?.bairros.find((b) => b.bairro === bairro)?.taxa ?? 0);
  const pedir = useMutation({
    mutationFn: () =>
      api<{ acompanhar: string }>("POST", `/v1/publico/delivery/${token}/pedido`, {
        nome: nome.trim(),
        telefone: telefone.trim(),
        endereco: endereco.trim(),
        bairro,
        ...(cepD.length === 8 ? { cep: cepD } : {}),
        ...(cidade ? { cidade } : {}),
        ...(uf ? { uf } : {}),
        itens: itensParaApi(sacola),
        forma_prevista: forma,
        ...(forma === "dinheiro" && troco ? { troco_para: troco } : {}),
      }),
    onSuccess: (r) => {
      window.location.hash = `#/e/${r.acompanhar}`;
    },
    onError: (e) => setErro(e instanceof ErroApi ? e.message : "Não deu para enviar. Tente de novo."),
  });
  if (q.isError) return <div className="mx-auto max-w-md p-6 pt-24 text-center text-zinc-600">Este cardápio não está disponível. Fale com a loja.</div>;
  if (!q.data) return <div className="p-6 pt-24 text-center text-zinc-400">Carregando…</div>;
  const d = q.data;
  const n = contarItens(sacola);
  const sub = totalSacola(sacola);
  function enviar() {
    setErro(null);
    if (nome.trim().length < 2) return setErro("Diga o seu nome.");
    if (telefone.replace(/\D/g, "").length < 10) return setErro("Informe o telefone com DDD.");
    if (endereco.trim().length < 5) return setErro("Informe o endereço da entrega.");
    if (porDistancia && cepD.length !== 8) return setErro("Informe o CEP para calcular a entrega.");
    if (porDistancia && cot?.fora_area) return setErro(`Fica a ${cot.km} km: fora da nossa área de entrega.`);
    if (!bairro?.trim()) return setErro(porDistancia ? "Informe o bairro." : "Escolha o bairro.");
    pedir.mutate();
  }
  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col bg-zinc-50">
      <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-zinc-200 bg-white px-4 py-3">
        {etapa !== "cardapio" && (
          <button type="button" aria-label="Voltar" onClick={() => setEtapa(etapa === "dados" ? "revisar" : "cardapio")} className="flex size-10 items-center justify-center rounded-xl active:bg-zinc-100">
            <ChevronLeft className="size-6" aria-hidden />
          </button>
        )}
        <div>
          <div className="text-lg font-bold leading-tight">{d.loja}</div>
          <div className="text-sm text-zinc-500">{etapa === "cardapio" ? "Delivery" : etapa === "revisar" ? "Seu pedido" : "Entrega e pagamento"}</div>
        </div>
      </header>
      <main className="flex-1 px-4 pb-32 pt-4">
        {etapa === "cardapio" && <ListaCardapio grupos={d.cardapio} sacola={sacola} aoMudar={setSacola} />}
        {etapa === "revisar" && <RevisaoSacola sacola={sacola} aoMudar={setSacola} />}
        {etapa === "dados" && (
          <div className="flex flex-col gap-5">
            <Campo rotulo="Seu nome" value={nome} onChange={(e) => setNome(e.target.value)} autoComplete="name" />
            <Campo rotulo="Telefone (WhatsApp)" inputMode="tel" value={telefone} onChange={(e) => setTelefone(e.target.value)} autoComplete="tel" placeholder="(62) 9 9999-0000" />
            {porDistancia && <Campo rotulo="CEP" inputMode="numeric" autoComplete="postal-code" value={cep} onChange={(e) => void aoCep(e.target.value)} placeholder="00000-000" />}
            <Campo rotulo="Endereço" value={endereco} onChange={(e) => setEndereco(e.target.value)} autoComplete="street-address" placeholder="Rua, número, complemento" />
            {porDistancia ? (
              <>
                <Campo rotulo="Bairro" value={bairro ?? ""} onChange={(e) => setBairro(e.target.value)} />
                {cot?.achou && (
                  <p className={cn("rounded-xl px-4 py-3 text-sm", cot.fora_area ? "bg-red-50 text-red-800" : "bg-white text-zinc-700")}>
                    {cot.fora_area ? `Fica a ${cot.km} km: fora da nossa área de entrega.` : `Entrega: ${cot.km} km · ${reais(cot.taxa ?? 0)}`}
                  </p>
                )}
              </>
            ) : (
              <div className="flex flex-col gap-2">
                <span className="text-sm font-medium text-zinc-700">Bairro</span>
                <Chips opcoes={d.bairros.map((b) => [b.bairro, `${b.bairro} · ${reais(b.taxa)}`] as [string, string])} valor={bairro} aoEscolher={setBairro} />
                {d.bairros.length === 0 && <p className="text-sm text-zinc-500">A loja ainda não cadastrou os bairros atendidos.</p>}
              </div>
            )}
            <div className="flex flex-col gap-2">
              <span className="text-sm font-medium text-zinc-700">Pagamento</span>
              <Chips
                opcoes={[
                  ...(d.pagamento_online ? ([["online", "Pagar agora (Pix ou cartão)"]] as [Forma, string][]) : []),
                  ...(FORMAS.filter(([f]) => f !== "pago" && f !== "online").map(([f, n]) => [f, `${n} na entrega`]) as [Forma, string][]),
                ]}
                valor={forma}
                aoEscolher={setForma}
              />
              {forma === "online" && <p className="text-sm text-zinc-500">Depois de enviar, a próxima tela mostra o Pix (QR e copia e cola) ou o cartão.</p>}
              {forma === "dinheiro" && <CampoDinheiro rotulo="Troco para" valor={troco} aoMudar={setTroco} ajuda="Deixe em branco se não precisar de troco." />}
            </div>
            <div className="rounded-2xl bg-white p-4 text-[15px]">
              <div className="flex justify-between"><span>Itens</span><span className="tabular-nums">{reais(sub)}</span></div>
              <div className="flex justify-between"><span>Entrega</span><span className="tabular-nums">{bairro ? reais(taxa) : "escolha o bairro"}</span></div>
              <div className="mt-2 flex justify-between border-t border-zinc-100 pt-2 text-lg font-bold"><span>Total</span><span className="tabular-nums">{reais(sub + taxa)}</span></div>
            </div>
            {erro && <Aviso>{erro}</Aviso>}
          </div>
        )}
      </main>
      {n > 0 && (
        <footer className="fixed inset-x-0 bottom-0 z-20 mx-auto max-w-md border-t border-zinc-200 bg-white p-4">
          {etapa === "cardapio" && (
            <button type="button" onClick={() => setEtapa("revisar")} className="flex h-14 w-full items-center justify-between rounded-2xl bg-zinc-900 px-5 text-[16px] font-semibold text-white active:scale-[.99]">
              <span className="flex items-center gap-2"><ShoppingBag className="size-5" aria-hidden /> Ver pedido · {n} {n === 1 ? "item" : "itens"}</span>
              <span className="tabular-nums">{reais(sub)}</span>
            </button>
          )}
          {etapa === "revisar" && (
            <button type="button" onClick={() => setEtapa("dados")} className="h-14 w-full rounded-2xl bg-zinc-900 text-[16px] font-semibold text-white active:scale-[.99]">
              Continuar para a entrega
            </button>
          )}
          {etapa === "dados" && (
            <button type="button" disabled={pedir.isPending} onClick={enviar} className="h-14 w-full rounded-2xl bg-emerald-600 text-[16px] font-semibold text-white disabled:opacity-50 active:scale-[.99]">
              {pedir.isPending ? "Enviando…" : `Fazer pedido · ${reais(sub + taxa)}`}
            </button>
          )}
        </footer>
      )}
    </div>
  );
}

/** O cliente paga o pedido pelo celular (Pix com QR/copia e cola ou cartão digitado), sem login. */
function PagarPedidoOnline({ token }: { token: string }) {
  const qc = useQueryClient();
  const st = useQuery({
    queryKey: ["pagar-entrega", token],
    queryFn: () => api<{ pago: boolean; valor: number; online: boolean; public_key: string | null }>("GET", `/v1/publico/entregas/${token}/pagamento`),
    refetchInterval: (q) => (q.state.data?.pago ? false : 4000),
    retry: false,
  });
  const [modo, setModo] = useState<null | "pix" | "cartao">(null);
  const [copiado, setCopiado] = useState(false);
  const pix = useMutation({ mutationFn: () => api<{ id: string; qr_code: string | null; qr_base64: string | null; modo: string }>("POST", `/v1/publico/entregas/${token}/pix`) });
  if (!st.data?.online) return null;
  if (st.data.pago)
    return (
      <div className="flex items-center gap-3 rounded-2xl bg-emerald-50 px-5 py-4 text-emerald-900">
        <Check className="size-6" aria-hidden />
        <div>
          <p className="font-semibold">Pagamento confirmado</p>
          <p className="text-sm">É só receber o pedido. Obrigado!</p>
        </div>
      </div>
    );
  return (
    <Cartao className="flex flex-col gap-4 p-5">
      <div className="flex items-baseline justify-between">
        <p className="text-lg font-semibold">Pagar agora</p>
        <p className="text-xl font-bold tabular-nums">{reais(st.data.valor)}</p>
      </div>
      {modo === null && (
        <div className="grid grid-cols-2 gap-3">
          <button type="button" onClick={() => (setModo("pix"), pix.mutate())} className="flex h-16 items-center justify-center gap-2 rounded-2xl bg-zinc-900 text-[17px] font-semibold text-white active:scale-[.98]">
            <QrCode className="size-5" aria-hidden /> Pix
          </button>
          {st.data.public_key && (
            <button type="button" onClick={() => setModo("cartao")} className="flex h-16 items-center justify-center gap-2 rounded-2xl border-2 border-zinc-900 text-[17px] font-semibold active:scale-[.98]">
              <CreditCard className="size-5" aria-hidden /> Cartão
            </button>
          )}
        </div>
      )}
      {modo === "pix" && (
        <div className="flex flex-col items-center gap-3">
          {pix.isPending && <p className="py-8 text-zinc-500">Gerando o Pix…</p>}
          {pix.isError && <Aviso>{pix.error instanceof ErroApi ? pix.error.message : "Não deu para gerar o Pix. Tente de novo."}</Aviso>}
          {pix.data?.qr_base64 && <img src={`data:image/png;base64,${pix.data.qr_base64}`} alt="QR Code do Pix" width={220} height={220} className="rounded-xl" />}
          {pix.data?.qr_code && (
            <Botao
              variante="secundario"
              className="w-full"
              onClick={() => void navigator.clipboard?.writeText(pix.data!.qr_code!).then(() => setCopiado(true))}
            >
              <Copy className="size-4" aria-hidden /> {copiado ? "Copiado! Cole no app do banco" : "Copiar Pix copia e cola"}
            </Botao>
          )}
          {pix.data && <p className="text-center text-sm text-zinc-500">Pague no app do seu banco. Esta tela confirma sozinha quando cair.</p>}
          <Botao variante="fantasma" onClick={() => setModo(null)}>
            Voltar
          </Botao>
        </div>
      )}
      {modo === "cartao" && st.data.public_key && (
        <CartaoDigitado
          publicKey={st.data.public_key}
          url={`/v1/publico/entregas/${token}/cartao`}
          pedido={{ valor: st.data.valor, descricao: "Pedido" }}
          aoVoltar={() => setModo(null)}
          aoPago={() => (setModo(null), void qc.invalidateQueries({ queryKey: ["pagar-entrega", token] }))}
        />
      )}
      {modo === null && <p className="text-center text-xs text-zinc-400">Ou pague na entrega, como combinado.</p>}
    </Cartao>
  );
}
