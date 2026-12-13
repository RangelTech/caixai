import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bike, MapPin, Phone, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { api, ErroApi } from "../api";
import { buscarCep } from "../telas/Pessoas";
import { Aviso, Botao, Campo, Cartao, cn } from "../ui/base";
import { CampoDinheiro, reais, useAtrasado } from "../ui/numeros";
import { PainelLateral, TelaCheia } from "../ui/painel";
import { ReceberAgora } from "../ui/ReceberAgora";
import { ListaCardapio } from "./Cardapio";
import { contarItens, itensParaApi, qtdTela, totalSacola, type GrupoCardapio, type Sacola } from "./sacola";

type Forma = "dinheiro" | "pix" | "cartao_debito" | "cartao_credito" | "pago";
const FORMAS: [Forma, string][] = [
  ["dinheiro", "Dinheiro"],
  ["pix", "Pix"],
  ["cartao_debito", "Débito"],
  ["cartao_credito", "Crédito"],
  ["pago", "Já pago"],
];
type Cotacao = { modo: "bairro" | "distancia"; metros: number | null; km: number | null; taxa: number | null; fora_area: boolean; achou: boolean };

function Chip({ ativo, aoClicar, children }: { ativo: boolean; aoClicar: () => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-pressed={ativo} onClick={aoClicar} className={cn("h-11 rounded-xl border px-4 text-[15px] font-medium transition-colors", ativo ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300")}>
      {children}
    </button>
  );
}

/**
 * Lançar delivery na mão (telefone tocou): cardápio à esquerda como o do cliente, dados à direita. O telefone traz
 * o cliente e o último endereço; o CEP completa a rua e calcula a taxa (por distância ou pelo bairro).
 */
export function NovoDeliveryTela({ aoFechar, aoCriar }: { aoFechar: () => void; aoCriar: (r: { numero: number; token: string; taxa_conhecida: boolean }) => void }) {
  const cardapio = useQuery({ queryKey: ["delivery-cardapio"], queryFn: () => api<GrupoCardapio[]>("GET", "/v1/delivery/cardapio") });
  const bairros = useQuery({ queryKey: ["delivery-bairros"], queryFn: () => api<{ bairro: string; taxa: number }[]>("GET", "/v1/delivery/bairros") });
  const config = useQuery({ queryKey: ["delivery-config"], queryFn: () => api<{ modo: "bairro" | "distancia" }>("GET", "/v1/delivery/config") });
  const [sacola, setSacola] = useState<Sacola>([]);
  const [telefone, setTelefone] = useState("");
  const [nome, setNome] = useState("");
  const [clienteId, setClienteId] = useState<string | null>(null);
  const [cep, setCep] = useState("");
  const [endereco, setEndereco] = useState("");
  const [bairro, setBairro] = useState("");
  const [cidade, setCidade] = useState("");
  const [uf, setUf] = useState("");
  const [forma, setForma] = useState<Forma>("dinheiro");
  const [troco, setTroco] = useState<number | null>(null);
  const [obs, setObs] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [achado, setAchado] = useState<string | null>(null);
  const [cot, setCot] = useState<Cotacao | null>(null);
  const [verCardapio, setVerCardapio] = useState(true);
  const tel = useAtrasado(telefone.replace(/\D/g, ""), 400);
  const porDistancia = config.data?.modo === "distancia";

  // telefone com DDD: procura o cliente (cadastro ou última entrega)
  useEffect(() => {
    if (tel.length < 10) return;
    let vivo = true;
    void api<{ cliente_id: string | null; nome: string; endereco: string; bairro: string; cep: string | null; cidade: string | null; uf: string | null } | null>("GET", `/v1/delivery/cliente?telefone=${tel}`).then((c) => {
      if (!vivo || !c) return;
      setClienteId(c.cliente_id);
      setNome((n) => n || c.nome);
      setEndereco((x) => x || c.endereco);
      setBairro((x) => x || c.bairro);
      if (c.cep) setCep((x) => x || c.cep!);
      if (c.cidade) setCidade(c.cidade);
      if (c.uf) setUf(c.uf);
      setAchado(`Cliente conhecido: ${c.nome}. Endereço da última entrega preenchido.`);
    });
    return () => {
      vivo = false;
    };
  }, [tel]);

  // com CEP e rua, cota a taxa (modo distância)
  const cepD = useAtrasado(cep.replace(/\D/g, ""), 400);
  const endD = useAtrasado(endereco, 700);
  useEffect(() => {
    if (!porDistancia || (cepD.length !== 8 && endD.trim().length < 5)) return setCot(null);
    let vivo = true;
    void api<Cotacao>("POST", "/v1/delivery/cotar", { ...(cepD.length === 8 ? { cep: cepD } : {}), ...(endD.trim() ? { endereco: endD.trim() } : {}), ...(cidade ? { cidade } : {}), ...(uf ? { uf } : {}) })
      .then((r) => vivo && setCot(r))
      .catch(() => vivo && setCot(null));
    return () => {
      vivo = false;
    };
  }, [cepD, endD, cidade, uf, porDistancia]);

  const aoCep = async (v: string) => {
    setCep(v);
    if (v.replace(/\D/g, "").length !== 8) return;
    const r = await buscarCep(v);
    if (!r) return;
    if (r.logradouro) setEndereco((x) => (x && !x.startsWith(r.logradouro!) ? x : `${r.logradouro}, `));
    if (r.bairro) setBairro(r.bairro);
    if (r.municipio) setCidade(r.municipio);
    if (r.uf) setUf(r.uf);
  };

  const taxaBairro = bairros.data?.find((b) => b.bairro.toLowerCase() === bairro.trim().toLowerCase())?.taxa ?? null;
  const taxa = porDistancia && cot?.taxa != null ? cot.taxa : taxaBairro;
  const criar = useMutation({
    mutationFn: () =>
      api<{ numero: number; token: string; taxa_conhecida: boolean }>("POST", "/v1/delivery", {
        nome: nome.trim(),
        ...(clienteId ? { cliente_id: clienteId } : {}),
        ...(telefone.trim() ? { telefone: telefone.trim() } : {}),
        endereco: endereco.trim(),
        bairro: bairro.trim(),
        ...(cep.replace(/\D/g, "").length === 8 ? { cep: cep.replace(/\D/g, "") } : {}),
        ...(cidade ? { cidade } : {}),
        ...(uf ? { uf } : {}),
        itens: itensParaApi(sacola).map(({ produto_id, quantidade, adicionais }) => ({ produto_id, quantidade, ...(adicionais ? { adicionais } : {}) })),
        forma_prevista: forma,
        ...(forma === "dinheiro" && troco ? { troco_para: troco } : {}),
        ...(obs.trim() ? { observacao: obs.trim() } : {}),
      }),
    onSuccess: aoCriar,
    onError: (e) => setErro(e instanceof ErroApi ? e.message : "Não foi possível criar."),
  });
  function enviar() {
    setErro(null);
    if (!contarItens(sacola)) return setErro("Escolha os itens do pedido.");
    if (nome.trim().length < 2) return setErro("Diga o nome do cliente.");
    if (endereco.trim().length < 5) return setErro("Informe o endereço da entrega.");
    if (bairro.trim().length < 2) return setErro("Informe o bairro.");
    if (cot?.fora_area) return setErro(`Fica a ${cot.km} km: fora da área de entrega.`);
    criar.mutate();
  }
  const total = totalSacola(sacola) + (taxa ?? 0);

  const dados = (
    <div className="flex min-w-0 flex-col gap-4">
      <Cartao className="flex flex-col gap-4 p-5">
        <div className="relative">
          <Phone className="pointer-events-none absolute left-3.5 top-[42px] size-4 text-zinc-400" aria-hidden />
          <Campo rotulo="Telefone do cliente" autoFocus inputMode="tel" placeholder="(62) 9 9999-0000" className="pl-10" value={telefone} onChange={(e) => (setTelefone(e.target.value), setAchado(null))} />
        </div>
        {achado && <p className="-mt-2 text-sm text-emerald-700">{achado}</p>}
        <Campo rotulo="Nome" value={nome} onChange={(e) => setNome(e.target.value)} />
        <div className="grid grid-cols-[140px_1fr] gap-3">
          <Campo rotulo="CEP" inputMode="numeric" value={cep} onChange={(e) => void aoCep(e.target.value)} />
          <Campo rotulo="Endereço" placeholder="Rua, número, complemento" value={endereco} onChange={(e) => setEndereco(e.target.value)} />
        </div>
        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium text-zinc-800">Bairro</span>
          {!porDistancia && (bairros.data ?? []).length > 0 && (
            <div className="flex flex-wrap gap-2">
              {(bairros.data ?? []).map((b) => (
                <Chip key={b.bairro} ativo={b.bairro.toLowerCase() === bairro.trim().toLowerCase()} aoClicar={() => setBairro(b.bairro)}>
                  {b.bairro} · {reais(b.taxa)}
                </Chip>
              ))}
            </div>
          )}
          <input aria-label="Bairro" value={bairro} onChange={(e) => setBairro(e.target.value)} placeholder="Bairro" className="h-11 rounded-xl border border-zinc-200 bg-white px-3.5 text-[15px] focus:border-zinc-400 focus:outline-none" />
        </div>
        <div className={cn("rounded-xl px-4 py-3 text-sm", cot?.fora_area ? "bg-red-50 text-red-800" : "bg-zinc-50 text-zinc-700")}>
          {porDistancia
            ? cot?.achou
              ? cot.fora_area
                ? `Fica a ${cot.km} km: fora da área de entrega.`
                : `${cot.km} km · taxa ${reais(cot.taxa ?? 0)}`
              : "Digite o CEP (ou a rua) para calcular a taxa pela distância."
            : taxaBairro !== null
              ? `Taxa do bairro: ${reais(taxaBairro)}`
              : bairro.trim()
                ? "Bairro sem taxa cadastrada: sai sem taxa."
                : "Escolha o bairro para ver a taxa."}
        </div>
      </Cartao>
      <Cartao className="flex flex-col gap-3 p-5">
        <span className="text-sm font-medium text-zinc-800">Pagamento na entrega</span>
        <div className="flex flex-wrap gap-2">
          {FORMAS.map(([f, n]) => (
            <Chip key={f} ativo={forma === f} aoClicar={() => setForma(f)}>
              {n}
            </Chip>
          ))}
        </div>
        {forma === "dinheiro" && <CampoDinheiro rotulo="Troco para" valor={troco} aoMudar={setTroco} ajuda="Quanto o cliente vai entregar." />}
        <Campo rotulo="Observação" placeholder="Ex.: sem cebola, portão azul" value={obs} onChange={(e) => setObs(e.target.value)} />
      </Cartao>
      <Cartao className="flex flex-col gap-2 p-5">
        {sacola.map((x, i) => (
          <div key={i} className="flex justify-between gap-3 text-[15px]">
            <span>
              {qtdTela(x.qtd * 1000)} × {x.produto.descricao}
            </span>
            <span className="tabular-nums">{reais(x.produto.preco * x.qtd)}</span>
          </div>
        ))}
        {taxa !== null && taxa > 0 && (
          <div className="flex justify-between text-[15px] text-zinc-600">
            <span>Taxa de entrega</span>
            <span className="tabular-nums">{reais(taxa)}</span>
          </div>
        )}
        <div className="flex justify-between border-t border-zinc-100 pt-2 text-lg font-semibold">
          <span>Total</span>
          <span className="tabular-nums">{reais(total)}</span>
        </div>
      </Cartao>
      {erro && <Aviso>{erro}</Aviso>}
    </div>
  );

  return (
    <TelaCheia
      titulo="Novo delivery"
      subtitulo={nome || "Pedido pelo telefone"}
      aoFechar={() => (contarItens(sacola) && !window.confirm("Sair sem criar o pedido?") ? null : aoFechar())}
      acoes={
        <>
          <span className="hidden text-lg font-bold tabular-nums sm:inline">{reais(total)}</span>
          <Botao carregando={criar.isPending} onClick={enviar}>
            Criar pedido
          </Botao>
        </>
      }
    >
      <div className="mx-auto grid max-w-7xl gap-6 px-4 py-6 sm:px-8 lg:grid-cols-[minmax(0,1fr)_420px]">
        <div className={cn("min-w-0 lg:sticky lg:top-6 lg:max-h-[calc(100dvh-8rem)] lg:self-start lg:overflow-y-auto lg:pr-1", !verCardapio && "hidden lg:block")}>
          <ListaCardapio grupos={cardapio.data ?? []} sacola={sacola} aoMudar={setSacola} />
        </div>
        <div className={cn("min-w-0", verCardapio && "hidden lg:block")}>{dados}</div>
      </div>
      <div className="sticky bottom-[var(--abas,0px)] flex gap-2 border-t border-zinc-200 bg-white p-3 lg:hidden">
        <Botao variante={verCardapio ? "primario" : "secundario"} className="flex-1" onClick={() => setVerCardapio(true)}>
          Cardápio · {contarItens(sacola)}
        </Botao>
        <Botao variante={verCardapio ? "secundario" : "primario"} className="flex-1" onClick={() => setVerCardapio(false)}>
          Dados · {reais(total)}
        </Botao>
      </div>
    </TelaCheia>
  );
}

type CardRota = { pedido_id: string; numero: number; nome: string | null; bairro: string | null; endereco: string | null; total: number; coluna: string; entregador: string | null; forma_prevista: string | null; pago_online?: boolean };
type Entregador = { id: string; nome: string; ativo: boolean };

/**
 * Entregadores e rotas: marque os pedidos prontos (agrupados por bairro), escolha o entregador e mande todos juntos.
 * Ao lado, o que cada entregador está levando, o mapa da rota dele e a baixa na volta.
 */
export function RotasDelivery({ entregadores }: { entregadores: Entregador[] }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["delivery"], queryFn: () => api<CardRota[]>("GET", "/v1/delivery"), refetchInterval: 8000 });
  const [sel, setSel] = useState<string[]>([]);
  const [quem, setQuem] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const [recebendo, setRecebendo] = useState<CardRota | null>(null);
  const ativos = entregadores.filter((e) => e.ativo);
  const prontos = (q.data ?? []).filter((c) => c.coluna === "pronto");
  const emRota = (q.data ?? []).filter((c) => c.coluna === "em_rota");
  const porBairro = [...new Set(prontos.map((p) => p.bairro ?? "Sem bairro"))].map((b) => ({ bairro: b, lista: prontos.filter((p) => (p.bairro ?? "Sem bairro") === b) }));
  const atualizar = () => (void qc.invalidateQueries({ queryKey: ["delivery"] }), void qc.invalidateQueries({ queryKey: ["delivery-rota"] }));
  const sair = useMutation({
    mutationFn: () => api<{ entregador: string; pedidos: number[] }>("POST", "/v1/delivery/saida", { entregador_id: quem, pedidos: sel }),
    onSuccess: (r) => (setSel([]), setMsg({ tipo: "ok", texto: `${r.entregador} saiu com ${r.pedidos.length} pedido(s): ${r.pedidos.map((n) => `#${n}`).join(", ")}.` }), atualizar()),
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não deu certo." }),
  });
  const entregue = useMutation({
    mutationFn: (v: { id: string; forma: string }) => api("POST", `/v1/delivery/${v.id}/entregue`, { forma: v.forma }),
    onSuccess: () => (setRecebendo(null), atualizar()),
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não deu certo." }),
  });
  const grupos = [...new Set(emRota.map((c) => c.entregador ?? "—"))];

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Cartao className="flex flex-col gap-4 p-5">
        <div>
          <p className="font-semibold">Prontos para sair · {prontos.length}</p>
          <p className="text-sm text-zinc-500">Marque os da mesma rota e escolha quem leva.</p>
        </div>
        {porBairro.map((g) => (
          <div key={g.bairro} className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-zinc-700">{g.bairro}</span>
              <button type="button" className="text-sm text-zinc-500 underline-offset-4 hover:underline" onClick={() => setSel([...new Set([...sel, ...g.lista.map((p) => p.pedido_id)])])}>
                marcar o bairro
              </button>
            </div>
            {g.lista.map((p) => {
              const marcado = sel.includes(p.pedido_id);
              return (
                <button key={p.pedido_id} type="button" aria-pressed={marcado} onClick={() => setSel(marcado ? sel.filter((x) => x !== p.pedido_id) : [...sel, p.pedido_id])} className={cn("flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-left", marcado ? "border-zinc-900 bg-zinc-50" : "border-zinc-200 bg-white")}>
                  <span className="min-w-0">
                    <span className="font-semibold">#{p.numero}</span> · {p.nome}
                    <span className="block truncate text-sm text-zinc-500">{p.endereco}</span>
                  </span>
                  <span className="shrink-0 tabular-nums">{reais(p.total)}</span>
                </button>
              );
            })}
          </div>
        ))}
        {!prontos.length && <p className="rounded-xl border border-dashed border-zinc-300 p-6 text-center text-sm text-zinc-500">Nenhum pedido pronto agora.</p>}
        {prontos.length > 0 && (
          <div className="flex flex-col gap-3 border-t border-zinc-100 pt-4">
            <div className="flex flex-wrap gap-2">
              {ativos.map((e) => (
                <Chip key={e.id} ativo={quem === e.id} aoClicar={() => setQuem(e.id)}>
                  <Bike className="mr-1.5 inline size-4" aria-hidden /> {e.nome.split(" ")[0]}
                </Chip>
              ))}
              {!ativos.length && <p className="text-sm text-zinc-500">Cadastre os entregadores em "Entregadores e bairros".</p>}
            </div>
            <Botao tamanho="lg" disabled={!sel.length || !quem} carregando={sair.isPending} onClick={() => (setMsg(null), sair.mutate())}>
              Sair com {sel.length} pedido{sel.length === 1 ? "" : "s"}
            </Botao>
          </div>
        )}
        {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
      </Cartao>
      <div className="flex flex-col gap-4">
        {grupos.map((g) => (
          <RotaEntregador key={g} nome={g} entregadorId={entregadores.find((e) => e.nome === g)?.id ?? null} pedidos={emRota.filter((c) => (c.entregador ?? "—") === g)} aoEntregar={setRecebendo} aoJaPago={(c) => entregue.mutate({ id: c.pedido_id, forma: "pago" })} />
        ))}
        {!grupos.length && <Cartao className="p-6 text-center text-sm text-zinc-500">Ninguém na rua agora.</Cartao>}
      </div>
      {recebendo && (
        <PainelLateral aberto titulo={`Entrega do pedido ${recebendo.numero}`} aoFechar={() => setRecebendo(null)}>
          <ReceberAgora valor={recebendo.total} descricao={`Pedido ${recebendo.numero}`} origem={{ tipo: "pedido", id: recebendo.pedido_id }} ocupado={entregue.isPending} textoBotao="Entregue: recebi" semPoint aoRecebido={(f) => entregue.mutate({ id: recebendo.pedido_id, forma: f })} />
        </PainelLateral>
      )}
    </div>
  );
}

function RotaEntregador({ nome, entregadorId, pedidos, aoEntregar, aoJaPago }: { nome: string; entregadorId: string | null; pedidos: CardRota[]; aoEntregar: (c: CardRota) => void; aoJaPago: (c: CardRota) => void }) {
  const rota = useQuery({ queryKey: ["delivery-rota", entregadorId], queryFn: () => api<{ mapa: string | null }>("GET", `/v1/delivery/rota?entregador_id=${entregadorId}`), enabled: !!entregadorId });
  return (
    <Cartao className="flex flex-col gap-3 p-5">
      <div className="flex items-center justify-between gap-2">
        <p className="flex items-center gap-2 font-semibold">
          <Bike className="size-4" aria-hidden /> {nome} · {pedidos.length} na rua
        </p>
        {rota.data?.mapa && (
          <a href={rota.data.mapa} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 px-3 py-2 text-sm font-medium hover:border-zinc-300">
            <MapPin className="size-4" aria-hidden /> Rota no mapa
          </a>
        )}
      </div>
      {pedidos.map((c) => (
        <div key={c.pedido_id} className="flex items-center justify-between gap-3 rounded-xl bg-zinc-50 px-4 py-3">
          <span className="min-w-0">
            <span className="font-semibold">#{c.numero}</span> · {c.nome}
            <span className="block truncate text-sm text-zinc-500">{c.endereco}</span>
          </span>
          {c.pago_online ? (
            <Botao variante="secundario" onClick={() => aoJaPago(c)}>
              Entregue (pago)
            </Botao>
          ) : (
            <Botao variante="secundario" onClick={() => aoEntregar(c)}>
              Entregue: {reais(c.total)}
            </Botao>
          )}
        </div>
      ))}
    </Cartao>
  );
}

/** Taxa de entrega por distância: faixas em km a partir do endereço da loja (ou por bairro, o jeito antigo). */
export function TaxaPorDistancia() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["delivery-config"], queryFn: () => api<{ modo: "bairro" | "distancia"; faixas: { ate_km: number; taxa: number }[]; loja: { lat: number; lng: number } | null; origem: string | null }>("GET", "/v1/delivery/config") });
  const [modo, setModo] = useState<"bairro" | "distancia" | null>(null);
  const [faixas, setFaixas] = useState<{ ate_km: string; taxa: number | null }[] | null>(null);
  const [orig, setOrig] = useState({ cep: "", endereco: "", cidade: "", uf: "" });
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const m = modo ?? q.data?.modo ?? "bairro";
  const fx = faixas ?? (q.data?.faixas.length ? q.data.faixas.map((f) => ({ ate_km: String(f.ate_km).replace(".", ","), taxa: f.taxa as number | null })) : [{ ate_km: "3", taxa: 500 }, { ate_km: "6", taxa: 800 }]);
  const salvar = useMutation({
    mutationFn: () =>
      api("PUT", "/v1/delivery/config", {
        modo: m,
        faixas: fx.filter((f) => f.ate_km.trim()).map((f) => ({ ate_km: Number(f.ate_km.replace(",", ".")), taxa: f.taxa ?? 0 })),
        ...(orig.cep || orig.endereco ? { origem: { ...(orig.cep ? { cep: orig.cep } : {}), ...(orig.endereco ? { endereco: orig.endereco } : {}), ...(orig.cidade ? { cidade: orig.cidade } : {}), ...(orig.uf ? { uf: orig.uf } : {}) } } : {}),
      }),
    onSuccess: () => (setModo(null), setFaixas(null), setMsg({ tipo: "ok", texto: "Taxa de entrega salva." }), void qc.invalidateQueries({ queryKey: ["delivery-config"] })),
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não deu para salvar." }),
  });
  const aoCep = async (v: string) => {
    setOrig((o) => ({ ...o, cep: v }));
    const r = await buscarCep(v);
    if (r) setOrig((o) => ({ ...o, endereco: o.endereco || (r.logradouro ? `${r.logradouro}, ` : ""), cidade: r.municipio ?? o.cidade, uf: r.uf ?? o.uf }));
  };
  return (
    <Cartao className="flex flex-col gap-4 p-6 lg:col-span-2">
      <div>
        <p className="font-semibold">Como cobrar a entrega</p>
        <p className="text-sm text-zinc-500">Por bairro (a lista ao lado) ou por distância em km a partir da loja. Na distância, o CEP do cliente já calcula a taxa no pedido e no cardápio do celular.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Chip ativo={m === "bairro"} aoClicar={() => setModo("bairro")}>
          Por bairro
        </Chip>
        <Chip ativo={m === "distancia"} aoClicar={() => setModo("distancia")}>
          Por distância (km)
        </Chip>
      </div>
      {m === "distancia" && (
        <>
          <div className="rounded-xl bg-zinc-50 px-4 py-3 text-sm text-zinc-700">{q.data?.loja ? `Loja no mapa: ${q.data.origem ?? "ok"}` : "Informe o endereço da loja para medir a distância."}</div>
          <div className="grid gap-3 sm:grid-cols-[140px_1fr_1fr_80px]">
            <Campo rotulo="CEP da loja" inputMode="numeric" value={orig.cep} onChange={(e) => void aoCep(e.target.value)} />
            <Campo rotulo="Rua e número" value={orig.endereco} onChange={(e) => setOrig({ ...orig, endereco: e.target.value })} />
            <Campo rotulo="Cidade" value={orig.cidade} onChange={(e) => setOrig({ ...orig, cidade: e.target.value })} />
            <Campo rotulo="UF" maxLength={2} value={orig.uf} onChange={(e) => setOrig({ ...orig, uf: e.target.value.toUpperCase() })} />
          </div>
          <div className="flex flex-col gap-2">
            <span className="text-sm font-medium text-zinc-800">Faixas (pelas ruas, a distância é calculada com folga de 30%)</span>
            {fx.map((f, i) => (
              <div key={i} className="grid grid-cols-[1fr_1fr_auto] items-end gap-2">
                <Campo rotulo={i === 0 ? "Até (km)" : ""} aria-label={`Até km ${i + 1}`} inputMode="decimal" value={f.ate_km} onChange={(e) => setFaixas(fx.map((x, n) => (n === i ? { ...x, ate_km: e.target.value } : x)))} />
                <CampoDinheiro rotulo={i === 0 ? "Taxa" : ""} valor={f.taxa} aoMudar={(v) => setFaixas(fx.map((x, n) => (n === i ? { ...x, taxa: v } : x)))} />
                <button type="button" aria-label="Tirar faixa" className="mb-3 text-zinc-400 hover:text-red-600" onClick={() => setFaixas(fx.filter((_, n) => n !== i))}>
                  <Trash2 className="size-5" aria-hidden />
                </button>
              </div>
            ))}
            <Botao variante="secundario" onClick={() => setFaixas([...fx, { ate_km: "", taxa: null }])}>
              <Plus className="size-4" aria-hidden /> Faixa
            </Botao>
            <p className="text-sm text-zinc-500">Além da última faixa, o sistema avisa que está fora da área de entrega.</p>
          </div>
        </>
      )}
      {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
      <Botao carregando={salvar.isPending} onClick={() => (setMsg(null), salvar.mutate())}>
        Salvar
      </Botao>
    </Cartao>
  );
}
