import { NOME_FORMA } from "@caixai/core";
import { BoletoAcoes, EmitirBoletosLote } from "./BoletoAcoes";
import { RemessaRetorno } from "./Remessa";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Phone } from "lucide-react";
import { useEffect, useState } from "react";
import { api, ErroApi } from "../api";
import { Aviso, Botao, Cartao, Selo, Titulo, cn } from "../ui/base";
import { Exportar } from "../ui/Exportar";
import { Abas } from "../ui/painel";
import { ABAS_RECEBER } from "./Mensalidades";
import { CaixaBusca, Interruptor, Linha, Seletor, Vazio } from "../ui/busca";
import { CampoDinheiro, reais, useAtrasado } from "../ui/numeros";
import { PainelLateral } from "../ui/painel";
import { CobrancaNaTela, formaParaMaquininha } from "../ui/Pix";
import { CartaoDigitado } from "../ui/Cartao";
import { formatarTelefone } from "./Pessoas";
import { CobrarNaPoint } from "../ui/Maquininha";

export interface ClienteDevedor {
  cliente_id: string;
  nome: string;
  telefone: string | null;
  em_aberto: number;
  vencido: number;
  proximo: string | null;
  atraso: number;
}
interface Parcela {
  id: string;
  parcela: number;
  parcelas: number;
  vencimento: string;
  valor: number;
  saldo: number;
  situacao: "aberto" | "vencido" | "pago" | "cancelado";
  atraso: number;
  multa: number;
  juros: number;
  forma?: string | null;
  boleto_status?: string | null;
  boleto_linha?: string | null;
}

export const dataBr = (iso: string) => iso.split("-").reverse().join("/");

type FormaRecebimento = "dinheiro" | "pix" | "cartao_debito" | "cartao_credito";

/** Formulário de recebimento: usado na tela de contas a receber e no caixa (F11). */
export function ReceberDoCliente({ cliente, aoReceber }: { cliente: { cliente_id: string; nome: string }; aoReceber: () => void }) {
  const qc = useQueryClient();
  const parcelas = useQuery({ queryKey: ["parcelas", cliente.cliente_id], queryFn: () => api<Parcela[]>("GET", `/v1/receber/titulos?cliente_id=${cliente.cliente_id}`) });
  // link de pagamento só com conta Mercado Pago conectada; sem ela, o recebimento só é registrado
  const pagStatus = useQuery({ queryKey: ["pagamentos-status"], queryFn: () => api<{ modo: string; point: boolean; cartao: { public_key: string } | null }>("GET", "/v1/pagamentos/status"), staleTime: 60_000, retry: false });
  const [noCartao, setNoCartao] = useState<number | null>(null);
  const comConta = pagStatus.data?.modo === "mercadopago";
  const [cobrar, setCobrar] = useState(true);
  const [forma, setForma] = useState<FormaRecebimento>("dinheiro");
  const abertas = (parcelas.data ?? []).filter((p) => p.saldo > 0);
  const devido = abertas.reduce((x, p) => x + p.saldo + (cobrar ? p.multa + p.juros : 0), 0);
  const [valor, setValor] = useState<number | null>(null);
  const [feito, setFeito] = useState<null | { recebido: number; saldo_restante: number; troco: number }>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [link, setLink] = useState<{ tipo: "link" | "pix" | "point"; valor: number } | null>(null);
  const [pagoPorLink, setPagoPorLink] = useState(false);
  useEffect(() => {
    setValor(devido || null);
  }, [devido]);

  const receber = useMutation({
    mutationFn: () => {
      const v = valor ?? 0;
      // em dinheiro o cliente pode entregar mais: o sistema recebe o devido e mostra o troco
      const aReceber = forma === "dinheiro" ? Math.min(v, devido) : v;
      return api<{ recebido: number; saldo_restante: number }>("POST", "/v1/receber/recebimentos", { cliente_id: cliente.cliente_id, valor: aReceber, forma, cobrar_encargos: cobrar }).then((r) => ({ ...r, troco: forma === "dinheiro" ? Math.max(v - devido, 0) : 0 }));
    },
    onSuccess: (r) => {
      setFeito(r);
      void qc.invalidateQueries({ queryKey: ["parcelas"] });
      void qc.invalidateQueries({ queryKey: ["devedores"] });
    },
    onError: (e) => setErro(e instanceof ErroApi ? e.message : "Não foi possível receber."),
  });

  if (feito) {
    return (
      <div className="flex flex-col items-center gap-3 py-6 text-center">
        <CheckCircle2 className="size-12 text-emerald-600" />
        <div className="text-lg font-semibold">Recebido {reais(feito.recebido)}</div>
        {feito.troco > 0 && <div className="text-4xl font-bold text-emerald-700">Troco {reais(feito.troco)}</div>}
        <div className="text-zinc-500">{feito.saldo_restante > 0 ? `Ainda deve ${reais(feito.saldo_restante)}` : "Cliente sem débitos."}</div>
        <Botao tamanho="lg" className="mt-4 w-full" autoFocus onClick={aoReceber}>
          Pronto
        </Botao>
      </div>
    );
  }

  if (noCartao !== null && pagStatus.data?.cartao)
    return (
      <CartaoDigitado
        publicKey={pagStatus.data.cartao.public_key}
        pedido={{ valor: noCartao, descricao: `Parcelas de ${cliente.nome}`.slice(0, 200), origem_tipo: "titulo", cliente_id: cliente.cliente_id }}
        aoVoltar={() => setNoCartao(null)}
        aoPago={() => {
          setNoCartao(null);
          setPagoPorLink(true);
          void qc.invalidateQueries({ queryKey: ["parcelas"] });
          void qc.invalidateQueries({ queryKey: ["devedores"] });
        }}
      />
    );

  if (link !== null && link.tipo === "point")
    return (
      <CobrarNaPoint
        pedido={{ valor: link.valor, descricao: `Parcelas de ${cliente.nome}`.slice(0, 200), origem_tipo: "titulo", cliente_id: cliente.cliente_id, ...(formaParaMaquininha(forma) ? { forma_cartao: formaParaMaquininha(forma)! } : {}) }}
        aoVoltar={() => setLink(null)}
        aoPago={() => {
          setLink(null);
          setPagoPorLink(true);
          void qc.invalidateQueries({ queryKey: ["parcelas"] });
          void qc.invalidateQueries({ queryKey: ["devedores"] });
        }}
      />
    );
  if (link !== null)
    return (
      <CobrancaNaTela
        pedido={{ tipo: link.tipo, valor: link.valor, descricao: `Parcelas de ${cliente.nome}`.slice(0, 200), origem_tipo: "titulo", cliente_id: cliente.cliente_id }}
        aoVoltar={() => setLink(null)}
        aoPago={() => {
          setLink(null);
          setPagoPorLink(true);
          void qc.invalidateQueries({ queryKey: ["parcelas"] });
          void qc.invalidateQueries({ queryKey: ["devedores"] });
        }}
      />
    );

  return (
    <div className="flex flex-col gap-6">
      {pagoPorLink && <Aviso tipo="ok">Pagamento confirmado pelo Mercado Pago. As parcelas já foram baixadas.</Aviso>}
      <div className="flex flex-col gap-2">
        {(parcelas.data ?? []).map((p) => (
          <div key={p.id} className={cn("flex flex-col gap-2 rounded-xl px-4 py-3 text-sm", p.situacao === "vencido" ? "bg-amber-50" : p.saldo === 0 ? "bg-zinc-50 text-zinc-400" : "bg-zinc-50")}>
          <div className="flex items-center justify-between gap-3">
            <span>
              <span className="font-medium">
                Parcela {p.parcela}/{p.parcelas}
              </span>{" "}
              · vence {dataBr(p.vencimento)}
              {p.situacao === "vencido" && <span className="ml-2 font-medium text-amber-800">{p.atraso} dias de atraso</span>}
              {p.situacao === "pago" && <span className="ml-2">paga</span>}
              {p.forma === "boleto" && <span className="ml-2 rounded-full bg-zinc-200 px-2 py-0.5 text-xs font-medium text-zinc-700">{p.boleto_status === "a_emitir" ? "boleto a emitir" : p.boleto_status === "emitido" ? "boleto emitido" : p.boleto_status === "pago" ? "boleto pago" : p.boleto_status === "cancelado" ? "boleto cancelado" : p.boleto_status === "erro" ? "boleto com erro" : "boleto"}</span>}
            </span>
            <span className="text-right tabular-nums">
              {p.saldo > 0 ? reais(p.saldo) : reais(p.valor)}
              {p.saldo > 0 && cobrar && p.multa + p.juros > 0 && <span className="block text-xs text-amber-800">+ {reais(p.multa + p.juros)} de encargos</span>}
            </span>
          </div>
          {(p.forma === "boleto" || p.saldo > 0) && <BoletoAcoes p={p} aoMudar={() => void parcelas.refetch()} />}
          </div>
        ))}
        <EmitirBoletosLote ids={(parcelas.data ?? []).filter((x) => x.forma === "boleto" && (x.boleto_status === "a_emitir" || x.boleto_status === "erro") && x.saldo > 0).map((x) => x.id)} aoMudar={() => void parcelas.refetch()} />
        {parcelas.isSuccess && abertas.length === 0 && <Aviso tipo="ok">Nada em aberto.</Aviso>}
      </div>
      {abertas.length > 0 && (
        <>
          <div className="rounded-2xl bg-zinc-900 p-5 text-white">
            <div className="text-sm text-zinc-400">Total devido hoje</div>
            <div className="text-3xl font-bold tabular-nums">{reais(devido)}</div>
          </div>
          <Interruptor rotulo="Cobrar multa e juros" ajuda="Multa de 2% e juros de 1% ao mês nas parcelas vencidas." marcado={cobrar} aoMudar={setCobrar} />
          <Seletor<FormaRecebimento>
            rotulo="Forma"
            valor={forma}
            opcoes={(["dinheiro", "pix", "cartao_debito", "cartao_credito"] as const).map((f) => ({ valor: f, nome: NOME_FORMA[f] }))}
            aoMudar={setForma}
          />
          <CampoDinheiro rotulo={forma === "dinheiro" ? "Valor entregue pelo cliente" : "Valor recebido"} valor={valor} aoMudar={setValor} ajuda="Pode ser parte do total: a parcela mais antiga é paga primeiro." />
          {forma === "dinheiro" && (valor ?? 0) > devido && <div className="text-right text-lg font-semibold text-emerald-700">Troco {reais((valor ?? 0) - devido)}</div>}
          {erro && <Aviso>{erro}</Aviso>}
          <Botao tamanho="lg" disabled={!valor} carregando={receber.isPending} onClick={() => (setErro(null), receber.mutate())}>
            Receber {valor ? reais(forma === "dinheiro" ? Math.min(valor, devido) : valor) : ""}
          </Botao>
          {pagStatus.data?.cartao && (forma === "cartao_credito" || forma === "cartao_debito") && (
            <Botao variante="secundario" tamanho="lg" disabled={!valor || (valor ?? 0) > devido} onClick={() => setNoCartao(Math.min(valor ?? 0, devido))}>
              Digitar o cartão
            </Botao>
          )}
          {comConta && forma === "pix" && (
            <Botao variante="secundario" tamanho="lg" disabled={!valor || (valor ?? 0) > devido} onClick={() => setLink({ tipo: "pix", valor: Math.min(valor ?? 0, devido) })}>
              Mostrar QR do Pix na tela
            </Botao>
          )}
          {pagStatus.data?.point && (forma === "cartao_credito" || forma === "cartao_debito") && (
            <Botao variante="secundario" tamanho="lg" disabled={!valor || (valor ?? 0) > devido} onClick={() => setLink({ tipo: "point", valor: Math.min(valor ?? 0, devido) })}>
              Cobrar na maquininha
            </Botao>
          )}
          {comConta && (
            <>
              <Botao variante="secundario" tamanho="lg" disabled={!valor || (valor ?? 0) > devido} onClick={() => setLink({ tipo: "link", valor: Math.min(valor ?? 0, devido) })}>
                Mandar link de pagamento
              </Botao>
              <p className="-mt-3 text-center text-xs text-zinc-400">O cliente paga com Pix, cartão ou boleto. Quando cair, as parcelas são baixadas sozinhas.</p>
            </>
          )}
        </>
      )}
    </div>
  );
}

export function Receber() {
  const [busca, setBusca] = useState("");
  const [vencidos, setVencidos] = useState(false);
  const termo = useAtrasado(busca);
  const r = useQuery({
    queryKey: ["devedores", termo, vencidos],
    queryFn: () => api<{ clientes: ClienteDevedor[]; total: number; vencido: number }>("GET", `/v1/receber/clientes?q=${encodeURIComponent(termo)}${vencidos ? "&situacao=vencido" : ""}`),
    placeholderData: (a) => a,
  });
  const [cliente, setCliente] = useState<ClienteDevedor | null>(null);

  return (
    <>
      <Abas abas={ABAS_RECEBER} atual="/receber" />
      <Titulo
        titulo="Contas a receber"
        descricao="Quem comprou no crediário e quanto falta receber."
        acao={
          <Exportar
            dados={() => ({
              nome: "Contas a receber",
              subtitulo: [vencidos && "só vencidos", termo && `busca "${termo}"`].filter(Boolean).join(" · ") || undefined,
              colunas: ["Cliente", "Telefone", "Em aberto (R$)", "Vencido (R$)", "Próximo vencimento", "Dias de atraso"],
              linhas: (r.data?.clientes ?? []).map((c) => [c.nome, c.telefone ?? "", c.em_aberto / 100, c.vencido / 100, c.proximo ? c.proximo.split("-").reverse().join("/") : "", c.atraso]),
            })}
          />
        }
      />
      <RemessaRetorno />
      <AvisosAutomaticos />
      <div className="mb-8 grid gap-4 sm:grid-cols-2">
        <Cartao>
          <div className="text-sm text-zinc-500">A receber</div>
          <div className="mt-1 text-[28px] font-bold tabular-nums">{reais(r.data?.total ?? 0)}</div>
        </Cartao>
        <Cartao className={(r.data?.vencido ?? 0) > 0 ? "border-amber-200 bg-amber-50" : ""}>
          <div className="text-sm text-zinc-500">Vencido</div>
          <div className={cn("mt-1 text-[28px] font-bold tabular-nums", (r.data?.vencido ?? 0) > 0 && "text-amber-800")}>{reais(r.data?.vencido ?? 0)}</div>
        </Cartao>
      </div>
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <CaixaBusca valor={busca} aoMudar={setBusca} placeholder="Buscar cliente" rotulo="Buscar cliente" />
        <div className="flex gap-1 rounded-xl bg-zinc-100 p-1">
          {[
            [false, "Todos"],
            [true, "Só vencidos"],
          ].map(([v, n]) => (
            <button key={String(v)} onClick={() => setVencidos(v as boolean)} className={cn("rounded-lg px-4 py-2 text-sm font-medium transition-all", vencidos === v ? "bg-white shadow-sm" : "text-zinc-600")}>
              {n as string}
            </button>
          ))}
        </div>
      </div>
      <div className="flex flex-col gap-3">
        {(r.data?.clientes ?? []).map((c) => (
          <Linha key={c.cliente_id} aoClicar={() => setCliente(c)}>
            <div className="min-w-0">
              <div className="truncate font-medium">{c.nome}</div>
              <div className="flex items-center gap-2 truncate text-sm text-zinc-500">
                {c.telefone && (
                  <>
                    <Phone className="size-3.5" aria-hidden /> {formatarTelefone(c.telefone)} ·
                  </>
                )}
                {c.proximo ? `próximo vencimento ${dataBr(c.proximo)}` : "tudo vencido"}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-3">
              {c.vencido > 0 && (
                <Selo tom="alerta">
                  {reais(c.vencido)} vencido · {c.atraso} dias
                </Selo>
              )}
              <span className="w-28 text-right font-semibold tabular-nums">{reais(c.em_aberto)}</span>
            </div>
          </Linha>
        ))}
        {r.isSuccess && r.data.clientes.length === 0 && <Vazio>{vencidos ? "Ninguém com parcela vencida." : "Ninguém devendo. Bom sinal."}</Vazio>}
      </div>
      <PainelLateral aberto={!!cliente} titulo={cliente ? `Receber de ${cliente.nome}` : ""} aoFechar={() => setCliente(null)}>
        {cliente && <ReceberDoCliente key={cliente.cliente_id} cliente={cliente} aoReceber={() => setCliente(null)} />}
      </PainelLateral>
    </>
  );
}

interface ConfigRegua {
  ligada: boolean;
  dias_antes: number;
  no_dia: boolean;
  dias_depois: number[];
}

/** Régua de cobrança: o cliente recebe o aviso (e o link para pagar) por e-mail e WhatsApp, sem ninguém lembrar. */
function AvisosAutomaticos() {
  const qc = useQueryClient();
  const [aberto, setAberto] = useState(false);
  const cfg = useQuery({ queryKey: ["regua"], queryFn: () => api<ConfigRegua>("GET", "/v1/regua"), retry: false });
  const salvar = useMutation({
    mutationFn: (c: ConfigRegua) => api("PUT", "/v1/regua", c),
    onMutate: (c) => qc.setQueryData(["regua"], c),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["regua"] }),
  });
  const c = cfg.data;
  if (!c) return null;
  const mudar = (p: Partial<ConfigRegua>) => salvar.mutate({ ...c, ...p });
  const resumo = [c.dias_antes ? `${c.dias_antes} ${c.dias_antes === 1 ? "dia" : "dias"} antes` : null, c.no_dia ? "no dia" : null, ...c.dias_depois.map((d) => `${d} ${d === 1 ? "dia" : "dias"} depois`)].filter(Boolean).join(", ");
  const chip = (ativo: boolean, texto: string, aoClicar: () => void) => (
    <button key={texto} type="button" onClick={aoClicar} aria-pressed={ativo} className={cn("h-11 rounded-xl border px-4 text-sm font-medium transition-colors", ativo ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300")}>
      {texto}
    </button>
  );
  return (
    <Cartao className="mb-6 flex flex-col gap-4">
      <Interruptor
        rotulo="Avisar os clientes sozinho"
        ajuda={c.ligada ? `Lembrete por e-mail e WhatsApp: ${resumo || "nenhum dia escolhido"}. Com conta de pagamento escolhida, vai junto o link para pagar.` : "Desligado: ninguém recebe lembrete de vencimento."}
        marcado={c.ligada}
        aoMudar={(v) => mudar({ ligada: v })}
      />
      {c.ligada && (
        <>
          <button type="button" className="w-fit text-sm text-zinc-500 underline-offset-4 hover:underline" onClick={() => setAberto(!aberto)}>
            {aberto ? "Fechar" : "Escolher os dias"}
          </button>
          {aberto && (
            <div className="flex flex-col gap-4">
              <div>
                <div className="mb-2 text-sm font-medium">Antes do vencimento</div>
                <div className="flex flex-wrap gap-2">{[0, 1, 2, 3, 5, 7].map((d) => chip(c.dias_antes === d, d === 0 ? "Não avisar antes" : `${d} ${d === 1 ? "dia" : "dias"}`, () => mudar({ dias_antes: d })))}</div>
              </div>
              <div className="flex flex-wrap gap-2">{chip(c.no_dia, "No dia do vencimento", () => mudar({ no_dia: !c.no_dia }))}</div>
              <div>
                <div className="mb-2 text-sm font-medium">Depois que venceu</div>
                <div className="flex flex-wrap gap-2">
                  {[1, 3, 7, 15, 30].map((d) => chip(c.dias_depois.includes(d), `${d} ${d === 1 ? "dia" : "dias"}`, () => mudar({ dias_depois: c.dias_depois.includes(d) ? c.dias_depois.filter((x) => x !== d) : [...c.dias_depois, d].sort((x, y) => x - y) })))}
                </div>
              </div>
              <p className="text-xs text-zinc-400">O e-mail só vai para cliente com e-mail no cadastro; o WhatsApp, quando o WhatsApp da loja está conectado. Cada parcela recebe cada aviso uma vez só.</p>
            </div>
          )}
        </>
      )}
    </Cartao>
  );
}
