import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, BellRing, Bike, Store, Volume2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api, ErroApi } from "../api";
import { Aviso, Botao, Cartao, cn } from "../ui/base";
import { Interruptor } from "../ui/busca";
import { reais } from "../ui/numeros";
import { PainelLateral } from "../ui/painel";
import { liberarSom, somLiberado, tocarCampainha } from "../ui/som";
import { qtdTela } from "./sacola";

/**
 * iFood no Gesthor (spec 88 §4): o aviso de pedido novo (sininho, em qualquer tela), o cancelamento com os motivos do iFood
 * e a configuração da loja (Delivery › Configurar).
 */

export interface PendenteIfood {
  pedido_id: string;
  numero: number;
  numero_ifood: string | null;
  tipo: string;
  entregador: string | null;
  prazo_aceite: number;
  pagamento: string | null;
  codigo_coleta: string | null;
  total: number;
  observacao: string | null;
  endereco: string | null;
  nome: string | null;
  bairro: string | null;
  itens: { descricao: string; quantidade: number; total: number }[];
}

interface ConfigIfood {
  ligado: boolean;
  simulador: boolean;
  vinculo: { merchant_id: string; nome: string | null; ativo: boolean; aceite: "manual" | "automatico"; aceitar_no_limite: boolean; ultimo_polling: number | null; erro: string | null } | null;
  status: { aberta: boolean; mensagem: string | null } | null;
}

const CHAVE_SININHO = "caixai.ifood.sininho";
/** Este computador toca o sininho (configurável por aparelho; padrão: sim). */
export const sininhoLigadoAqui = () => typeof localStorage === "undefined" || localStorage.getItem(CHAVE_SININHO) !== "0";

const mmss = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** Escolher o motivo do iFood e pedir o cancelamento (recusar um pedido novo ou cancelar um já aceito). */
export function CancelarIfood({ pedidoId, numero, aoFechar, aoCancelar }: { pedidoId: string; numero: number | string; aoFechar: () => void; aoCancelar: () => void }) {
  const motivos = useQuery({ queryKey: ["ifood-motivos", pedidoId], queryFn: () => api<{ cancelCodeId: string; description: string }[]>("GET", `/v1/ifood/pedidos/${pedidoId}/motivos`) });
  const [escolha, setEscolha] = useState<string | null>(null);
  const cancelar = useMutation({
    mutationFn: () => {
      const m = motivos.data!.find((x) => x.cancelCodeId === escolha)!;
      return api("POST", `/v1/ifood/pedidos/${pedidoId}/cancelar`, { codigo: m.cancelCodeId, motivo: m.description });
    },
    onSuccess: aoCancelar,
  });
  return (
    <PainelLateral
      aberto
      titulo={`Cancelar pedido ${numero} no iFood`}
      aoFechar={aoFechar}
      rodape={
        <Botao variante="perigo" disabled={!escolha} carregando={cancelar.isPending} onClick={() => cancelar.mutate()}>
          Pedir o cancelamento
        </Botao>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-sm text-zinc-600">O iFood pede o motivo. Cancelar demais gera penalidade para a loja no iFood.</p>
        {motivos.isLoading && <p className="text-sm text-zinc-500">Buscando os motivos no iFood…</p>}
        {motivos.error && <Aviso>{motivos.error instanceof ErroApi ? motivos.error.message : "Não deu para buscar os motivos."}</Aviso>}
        <div role="radiogroup" aria-label="Motivo" className="grid gap-2">
          {(motivos.data ?? []).map((m) => (
            <button key={m.cancelCodeId} type="button" role="radio" aria-checked={escolha === m.cancelCodeId} onClick={() => setEscolha(m.cancelCodeId)} className={cn("rounded-xl border px-4 py-3 text-left text-[15px]", escolha === m.cancelCodeId ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white hover:border-zinc-300")}>
              {m.description}
            </button>
          ))}
        </div>
        {cancelar.error && <Aviso>{cancelar.error instanceof ErroApi ? cancelar.error.message : "O iFood não respondeu. Tente de novo."}</Aviso>}
      </div>
    </PainelLateral>
  );
}

/**
 * Aviso de pedido do iFood esperando aceite: janela por cima de qualquer tela, campainha repetida até alguém aceitar ou
 * recusar, contagem dos 8 min (vermelha nos 2 últimos), título da aba piscando e o sino com o número no canto.
 */
export function AvisoPedidosIfood() {
  const qc = useQueryClient();
  const cfg = useQuery({ queryKey: ["ifood-config"], queryFn: () => api<ConfigIfood>("GET", "/v1/ifood"), staleTime: 60_000, retry: false });
  const ativo = !!cfg.data?.ligado && !!cfg.data.vinculo?.ativo;
  const q = useQuery({ queryKey: ["ifood-pendentes"], queryFn: () => api<{ agora: number; pedidos: PendenteIfood[] }>("GET", "/v1/ifood/pendentes"), enabled: ativo, refetchInterval: 5000, refetchIntervalInBackground: true }); // o sininho toca mesmo com a aba escondida
  const [agora, setAgora] = useState(Date.now());
  const [som, setSom] = useState(somLiberado());
  const [aberto, setAberto] = useState(true);
  const [recusando, setRecusando] = useState<PendenteIfood | null>(null);
  const desvio = useRef(0);
  if (q.data) desvio.current = q.data.agora - Date.now();
  const pedidos = q.data?.pedidos ?? [];
  const atual = pedidos[0] ?? null;
  const resta = atual ? atual.prazo_aceite - (agora + desvio.current) : 0;
  const urgente = !!atual && resta < 2 * 60_000;

  const aceitar = useMutation({
    mutationFn: (id: string) => api("POST", `/v1/ifood/pedidos/${id}/aceitar`),
    onSuccess: () => (void qc.invalidateQueries({ queryKey: ["ifood-pendentes"] }), void qc.invalidateQueries({ queryKey: ["delivery"] })),
  });

  // relógio da contagem
  useEffect(() => {
    if (!atual) return;
    const t = setInterval(() => setAgora(Date.now()), 500);
    return () => clearInterval(t);
  }, [atual]);
  // campainha até alguém agir (mais rápida no fim)
  useEffect(() => {
    if (!atual || !sininhoLigadoAqui()) return;
    tocarCampainha(urgente);
    const t = setInterval(() => tocarCampainha(urgente), urgente ? 2000 : 4000);
    return () => clearInterval(t);
  }, [atual?.pedido_id, urgente, som]);
  // título da aba piscando
  useEffect(() => {
    if (!pedidos.length) return;
    const original = document.title;
    let n = 0;
    const t = setInterval(() => (document.title = n++ % 2 ? original : `(${pedidos.length}) Pedido iFood`), 1000);
    return () => {
      clearInterval(t);
      document.title = original;
    };
  }, [pedidos.length]);
  // chegou pedido novo: a janela volta a abrir
  useEffect(() => {
    if (atual) setAberto(true);
  }, [atual?.pedido_id]);

  if (!ativo || !pedidos.length) return null;
  // no body: dentro de um bloco com animação (transform) o fixed fica preso nele e o topo do pedido some
  return createPortal(
    <>
      <button type="button" aria-label={`${pedidos.length} pedido(s) do iFood esperando`} onClick={() => setAberto(true)} className="fixed right-4 top-4 z-40 flex items-center gap-2 rounded-full bg-[#EA1D2C] px-4 py-2.5 text-sm font-semibold text-white shadow-lg">
        <BellRing className="size-4 animate-[balanca_1s_ease-in-out_infinite]" aria-hidden /> {pedidos.length} iFood
      </button>
      {aberto && atual && (
        <div role="dialog" aria-modal="true" aria-label="Pedido novo do iFood" className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/60 p-4 backdrop-blur-sm">
          <style>{"@keyframes balanca{0%,100%{transform:rotate(0)}25%{transform:rotate(14deg)}75%{transform:rotate(-14deg)}}"}</style>
          <div className={cn("flex max-h-[calc(100dvh-2rem)] w-full max-w-lg flex-col overflow-hidden rounded-3xl bg-white shadow-2xl ring-4 transition-colors", urgente ? "ring-red-500" : "ring-[#EA1D2C]/30")}>
            <div className={cn("flex shrink-0 items-center justify-between gap-3 px-6 py-4 text-white", urgente ? "bg-red-600" : "bg-[#EA1D2C]")}>
              <div className="flex items-center gap-3">
                <Bell className="size-6 animate-[balanca_1s_ease-in-out_infinite]" aria-hidden />
                <div>
                  <p className="text-lg font-bold">Pedido novo do iFood</p>
                  <p className="text-sm text-white/85">
                    #{atual.numero_ifood ?? atual.numero} · {atual.tipo === "TAKEOUT" ? "Retirada" : atual.entregador === "IFOOD" ? "Entregador do iFood" : "Entrega da loja"}
                  </p>
                </div>
              </div>
              <div className="text-right">
                <p className="text-2xl font-bold tabular-nums" aria-label="Tempo para aceitar">
                  {mmss(resta)}
                </p>
                <p className="text-xs text-white/85">para aceitar</p>
              </div>
            </div>
            <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 py-5">
              <div>
                <p className="text-[15px] font-semibold">{atual.nome}</p>
                <p className="text-sm text-zinc-600">
                  {atual.endereco}
                  {atual.bairro && atual.bairro !== "Retirada" ? ` · ${atual.bairro}` : ""}
                </p>
              </div>
              <ul className="grid gap-1.5 text-[15px]">
                {atual.itens.map((i, n) => (
                  <li key={n} className="flex justify-between gap-3">
                    <span>
                      {qtdTela(i.quantidade)} × {i.descricao}
                    </span>
                    <span className="tabular-nums text-zinc-600">{reais(i.total)}</span>
                  </li>
                ))}
              </ul>
              <div className="flex items-center justify-between rounded-2xl bg-zinc-50 px-4 py-3">
                <span className="text-sm text-zinc-600">{atual.pagamento}</span>
                <span className="text-lg font-bold tabular-nums">{reais(atual.total)}</span>
              </div>
              {urgente && <p className="text-sm font-medium text-red-700">Faltam menos de 2 minutos. Se ninguém aceitar, o iFood cancela o pedido.</p>}
              {!som && sininhoLigadoAqui() && (
                <button type="button" onClick={() => void liberarSom().then(setSom)} className="inline-flex items-center gap-2 self-start rounded-xl border border-zinc-200 px-3 py-2 text-sm font-medium">
                  <Volume2 className="size-4" aria-hidden /> Ativar som dos pedidos
                </button>
              )}
              {aceitar.error && <Aviso>{aceitar.error instanceof ErroApi ? aceitar.error.message : "O iFood não respondeu. Tente de novo."}</Aviso>}
            </div>
            <div className="grid shrink-0 grid-cols-[1fr_2fr] gap-3 border-t border-zinc-100 px-6 py-4">
              <Botao tamanho="lg" variante="secundario" onClick={() => setRecusando(atual)}>
                Recusar
              </Botao>
              <Botao tamanho="lg" carregando={aceitar.isPending} onClick={() => void liberarSom().then(setSom).finally(() => aceitar.mutate(atual.pedido_id))}>
                Aceitar pedido
              </Botao>
            </div>
            {pedidos.length > 1 && <p className="pb-4 text-center text-sm text-zinc-500">Mais {pedidos.length - 1} esperando depois deste.</p>}
            <button type="button" onClick={() => setAberto(false)} className="w-full pb-4 text-sm text-zinc-500 hover:text-zinc-800">
              Ver depois (continua tocando)
            </button>
          </div>
        </div>
      )}
      {recusando && <CancelarIfood pedidoId={recusando.pedido_id} numero={recusando.numero_ifood ?? recusando.numero} aoFechar={() => setRecusando(null)} aoCancelar={() => (setRecusando(null), void qc.invalidateQueries({ queryKey: ["ifood-pendentes"] }))} />}
    </>,
    document.body,
  );
}

/** Delivery › Configurar › iFood: ligar a loja, jeito de aceitar e este computador toca ou não o sininho. */
export function ConfigurarIfood() {
  const qc = useQueryClient();
  const cfg = useQuery({ queryKey: ["ifood-config"], queryFn: () => api<ConfigIfood>("GET", "/v1/ifood"), retry: false });
  const lojas = useQuery({ queryKey: ["ifood-lojas"], queryFn: () => api<{ id: string; nome: string; em_uso: boolean }[]>("GET", "/v1/ifood/lojas-autorizadas"), enabled: !!cfg.data?.ligado, retry: false });
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const [sininho, setSininho] = useState(sininhoLigadoAqui());
  const v = cfg.data?.vinculo ?? null;
  const salvar = useMutation({
    mutationFn: (x: Partial<{ merchant_id: string; nome: string; ativo: boolean; aceite: "manual" | "automatico"; aceitar_no_limite: boolean }>) =>
      api("PUT", "/v1/ifood", { merchant_id: x.merchant_id ?? v?.merchant_id, ...(x.nome ?? v?.nome ? { nome: x.nome ?? v?.nome } : {}), ativo: x.ativo ?? v?.ativo ?? true, aceite: x.aceite ?? v?.aceite ?? "manual", aceitar_no_limite: x.aceitar_no_limite ?? v?.aceitar_no_limite ?? true }),
    onSuccess: () => (setMsg({ tipo: "ok", texto: "Salvo." }), void qc.invalidateQueries({ queryKey: ["ifood-config"] })),
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não deu para salvar." }),
  });
  const teste = useMutation({
    mutationFn: (corpo: object) => api<{ numero: string }>("POST", "/v1/ifood/teste/pedido", corpo),
    onSuccess: (r) => setMsg({ tipo: "ok", texto: `Pedido de teste #${r.numero} enviado. Ele chega em até 30 segundos.` }),
    onError: (e) => setMsg({ tipo: "erro", texto: e instanceof ErroApi ? e.message : "Não deu." }),
  });

  if (cfg.isLoading) return null;
  return (
    <Cartao className="flex flex-col gap-5 p-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <span className="grid size-8 place-items-center rounded-lg bg-[#EA1D2C] text-xs font-black text-white">iF</span> iFood
          </h2>
          <p className="text-sm text-zinc-500">Os pedidos do iFood entram aqui no quadro e vão para a cozinha, como os outros.</p>
        </div>
        {v?.ativo && cfg.data?.status && (
          <span className={cn("inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold", cfg.data.status.aberta ? "bg-emerald-50 text-emerald-700" : "bg-zinc-100 text-zinc-600")}>
            <Store className="size-3.5" aria-hidden /> {cfg.data.status.aberta ? "Loja aberta no iFood" : (cfg.data.status.mensagem ?? "Loja fechada no iFood")}
          </span>
        )}
      </div>
      {!cfg.data?.ligado && <Aviso tipo="info">A integração com o iFood ainda não está ligada neste servidor. Fale com o suporte.</Aviso>}
      {cfg.data?.ligado && !v && (
        <div className="flex flex-col gap-3">
          <ol className="list-decimal space-y-1 pl-5 text-[15px] text-zinc-700">
            <li>Entre no Portal do Parceiro do iFood.</li>
            <li>Em Aplicativos, procure "Gesthor" e clique em Autorizar.</li>
            <li>Volte aqui e escolha a sua loja abaixo.</li>
          </ol>
          {lojas.data?.length === 0 && <p className="text-sm text-zinc-500">Nenhuma loja autorizou o Gesthor ainda.</p>}
          <div className="grid gap-2">
            {(lojas.data ?? []).map((l) => (
              <button key={l.id} type="button" disabled={l.em_uso || salvar.isPending} onClick={() => salvar.mutate({ merchant_id: l.id, nome: l.nome })} className="flex items-center justify-between rounded-xl border border-zinc-200 px-4 py-3 text-left text-[15px] hover:border-zinc-300 disabled:opacity-50">
                <span>{l.nome}</span>
                <span className="text-sm font-medium text-zinc-600">{l.em_uso ? "Em uso em outra empresa" : "Ligar esta loja"}</span>
              </button>
            ))}
          </div>
        </div>
      )}
      {v && (
        <div className="flex flex-col gap-4">
          <p className="text-[15px]">
            Ligada à loja <strong>{v.nome ?? v.merchant_id}</strong>
            {v.ultimo_polling ? <span className="text-sm text-zinc-500"> · conferido às {new Date(v.ultimo_polling).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</span> : null}
          </p>
          <div className="flex flex-col gap-2">
            <span className="text-sm font-medium text-zinc-800">Pedidos do iFood</span>
            <div role="radiogroup" aria-label="Pedidos do iFood" className="grid gap-2 sm:grid-cols-2">
              {(
                [
                  ["manual", "Eu aceito", "O sininho toca e o pedido espera alguém aceitar."],
                  ["automatico", "Aceitar sozinho", "Confirma no iFood na hora e manda para a cozinha."],
                ] as const
              ).map(([valor, nome, ajuda]) => (
                <button key={valor} type="button" role="radio" aria-checked={v.aceite === valor} onClick={() => salvar.mutate({ aceite: valor })} className={cn("rounded-2xl border p-4 text-left", v.aceite === valor ? "border-zinc-900 ring-2 ring-zinc-900/10" : "border-zinc-200 hover:border-zinc-300")}>
                  <span className="block text-[15px] font-semibold">{nome}</span>
                  <span className="text-sm text-zinc-500">{ajuda}</span>
                </button>
              ))}
            </div>
          </div>
          {v.aceite === "manual" && <Interruptor rotulo="Aceitar no limite" ajuda="Se ninguém aceitar em 7 min e meio, o Gesthor aceita sozinho para o iFood não cancelar o pedido." marcado={v.aceitar_no_limite} aoMudar={(x) => salvar.mutate({ aceitar_no_limite: x })} />}
          <Interruptor
            rotulo="Este computador toca o sininho"
            ajuda="Desligue nos aparelhos que não atendem pedido (ex.: o computador do escritório)."
            marcado={sininho}
            aoMudar={(x) => (localStorage.setItem(CHAVE_SININHO, x ? "1" : "0"), setSininho(x), x && void liberarSom())}
          />
          <Interruptor rotulo="Receber pedidos do iFood" ajuda="Desligado, o Gesthor para de buscar os pedidos (a loja aparece fechada no iFood)." marcado={v.ativo} aoMudar={(x) => salvar.mutate({ ativo: x })} />
          {v.erro && <Aviso>{v.erro}</Aviso>}
          <CardapioIfood />
          {cfg.data?.simulador && (
            <div className="flex flex-wrap gap-2 rounded-2xl bg-zinc-50 p-4">
              <span className="w-full text-sm font-medium text-zinc-700">Pedido de teste (iFood simulado)</span>
              <Botao variante="secundario" carregando={teste.isPending} onClick={() => teste.mutate({ tipo: "DELIVERY", pago: true })}>
                <Bike className="size-4" aria-hidden /> Entrega, pago no iFood
              </Botao>
              <Botao variante="secundario" carregando={teste.isPending} onClick={() => teste.mutate({ tipo: "DELIVERY", pago: false })}>
                Entrega, dinheiro na entrega
              </Botao>
              <Botao variante="secundario" carregando={teste.isPending} onClick={() => teste.mutate({ tipo: "DELIVERY", pago: true, entregador: "IFOOD" })}>
                Entregador do iFood
              </Botao>
              <Botao variante="secundario" carregando={teste.isPending} onClick={() => teste.mutate({ tipo: "TAKEOUT", pago: true })}>
                Retirada
              </Botao>
            </div>
          )}
        </div>
      )}
      {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
    </Cartao>
  );
}

/** Cardápio no iFood: os produtos marcados "Disponível no iFood" e o botão para enviar (preço, complementos, pausa). */
function CardapioIfood() {
  const qc = useQueryClient();
  const lista = useQuery({ queryKey: ["ifood-cardapio"], queryFn: () => api<{ id: string; codigo: string; descricao: string; preco: number; situacao: "nao_enviado" | "no_ar" | "desatualizado" | "erro"; erro: string | null }[]>("GET", "/v1/ifood/cardapio") });
  const enviar = useMutation({
    mutationFn: () => api<{ enviados: number; pausados: number; erros: { produto: string; erro: string }[] }>("POST", "/v1/ifood/cardapio/enviar", {}),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["ifood-cardapio"] }),
  });
  const itens = lista.data ?? [];
  const pendentes = itens.filter((x) => x.situacao !== "no_ar").length;
  const SELO: Record<string, [string, string]> = { no_ar: ["No iFood", "bg-emerald-50 text-emerald-700"], nao_enviado: ["Falta enviar", "bg-amber-50 text-amber-800"], desatualizado: ["Mudou aqui", "bg-amber-50 text-amber-800"], erro: ["Erro", "bg-red-50 text-red-700"] };
  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-zinc-200 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-[15px] font-semibold">Cardápio no iFood</p>
          <p className="text-sm text-zinc-500">{itens.length ? `${itens.length} produto(s) marcados como "Disponível no iFood"${pendentes ? `, ${pendentes} para enviar` : ", tudo enviado"}.` : 'Marque "Disponível no iFood" no cadastro do produto.'}</p>
        </div>
        <Botao carregando={enviar.isPending} disabled={!itens.length && !enviar.isSuccess} onClick={() => enviar.mutate()}>
          Enviar cardápio ao iFood
        </Botao>
      </div>
      {enviar.data && (
        <Aviso tipo={enviar.data.erros.length ? "erro" : "ok"}>
          {enviar.data.enviados} enviado(s){enviar.data.pausados ? `, ${enviar.data.pausados} pausado(s)` : ""}.{enviar.data.erros.length ? ` ${enviar.data.erros.length} com erro: ${enviar.data.erros.map((x) => x.produto).join(", ")}.` : ""}
        </Aviso>
      )}
      {enviar.error && <Aviso>{enviar.error instanceof ErroApi ? enviar.error.message : "O iFood não respondeu. Tente de novo."}</Aviso>}
      {itens.length > 0 && (
        <ul className="divide-y divide-zinc-100 text-[15px]">
          {itens.map((x) => (
            <li key={x.id} className="flex items-center justify-between gap-3 py-2">
              <span>
                {x.descricao} <span className="text-sm text-zinc-500">· {reais(x.preco)}</span>
                {x.erro && <span className="block text-xs text-red-700">{x.erro}</span>}
              </span>
              <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-semibold", SELO[x.situacao]![1])}>{SELO[x.situacao]![0]}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
