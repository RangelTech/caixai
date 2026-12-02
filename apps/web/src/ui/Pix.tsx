import { useQuery } from "@tanstack/react-query";
import { Check, Copy, CreditCard, Link2 } from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useRef, useState } from "react";
import { api, ErroApi } from "../api";
import { Aviso, Botao, cn } from "./base";
import { reais } from "./numeros";

export interface Cobranca {
  id: string;
  modo: "mercadopago" | "simulado" | "chave" | "banco" | "connecttef";
  tipo: "pix" | "link" | "point";
  valor: number;
  status: "pendente" | "pago" | "cancelado" | "expirado" | "estornando" | "estornado" | "estorno_falhou";
  qr_code: string | null;
  qr_base64: string | null;
  link: string | null;
  /** Smart POS: o que a maquininha disse ao recusar (ex.: SALDO INSUFICIENTE). */
  motivo?: string | null;
}

export interface PedidoCobranca {
  tipo: "pix" | "link" | "point";
  valor: number;
  descricao: string;
  origem_tipo?: "venda" | "titulo" | "comanda" | "os" | "pedido" | "avulsa";
  origem_id?: string;
  cliente_id?: string;
  /** Point escolhida pelo aparelho (senão o servidor usa a do caixa instalado ou a da loja). */
  point_id?: string;
  /** Canal (spec 72 §5): o totem manda "totem" e lá nunca sai Pix pela chave. */
  canal?: "caixa" | "mesa" | "pedido" | "delivery_entrega" | "receber" | "totem";
  /** Smart POS: a forma já escolhida no caixa vai junto (a maquininha não pergunta de novo). */
  forma_cartao?: "credito" | "debito" | "pix" | "voucher";
  parcelas?: number;
}

/** Forma do caixa → forma da Smart POS. */
export const formaParaMaquininha = (f: string | null | undefined): PedidoCobranca["forma_cartao"] => (f === "cartao_credito" ? "credito" : f === "cartao_debito" ? "debito" : f === "pix" ? "pix" : f === "vale_alimentacao" || f === "vale_refeicao" ? "voucher" : undefined);

export function QrDoTexto({ texto, base64 }: { texto: string | null; base64: string | null }) {
  const [svg, setSvg] = useState("");
  useEffect(() => {
    let vivo = true;
    if (!base64 && texto) {
      void QRCode.toString(texto, {
        type: "svg",
        margin: 1,
        errorCorrectionLevel: "M",
        width: 220,
      }).then((s) => {
        if (vivo) setSvg(s);
      });
    }
    return () => {
      vivo = false;
    };
  }, [texto, base64]);
  if (base64) return <img src={`data:image/png;base64,${base64}`} alt="QR Code do Pix" width={220} height={220} className="rounded-xl" />;
  return <div role="img" aria-label="QR Code do Pix" style={{ width: 220, height: 220 }} dangerouslySetInnerHTML={{ __html: svg }} />;
}

/**
 * Cobra por Pix (QR na tela) ou link. Pergunta a situação a cada 3 s e avisa quando o dinheiro caiu.
 * No modo de teste (sem conta Mercado Pago ligada) aparece o botão para confirmar à mão.
 */
export function CobrancaNaTela({ pedido, aoPago, aoVoltar, criar }: { pedido: PedidoCobranca; aoPago: (c: Cobranca) => void; aoVoltar: () => void; /** Cria a cobrança por outra rota (ex.: teste do banco). */ criar?: () => Promise<Cobranca> }) {
  const [cob, setCob] = useState<Cobranca | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [copiado, setCopiado] = useState(false);
  const avisou = useRef(false);
  const criou = useRef(false);

  useEffect(() => {
    if (criou.current) return;
    criou.current = true;
    (criar ? criar() : api<Cobranca>("POST", "/v1/cobrancas", pedido))
      .then(setCob)
      .catch((e: unknown) => setErro(e instanceof ErroApi ? e.message : "Não foi possível gerar a cobrança."));
  }, [pedido]);

  const situacao = useQuery({
    queryKey: ["cobranca", cob?.id],
    queryFn: () => api<Cobranca>("GET", `/v1/cobrancas/${cob!.id}`),
    enabled: !!cob && cob.status === "pendente",
    refetchInterval: (q) => (q.state.data?.status && q.state.data.status !== "pendente" ? false : 3000),
  });
  const status = situacao.data?.status ?? cob?.status;

  useEffect(() => {
    if (status === "pago" && cob && !avisou.current) {
      avisou.current = true;
      const t = setTimeout(() => {
        aoPago({ ...cob, status: "pago" });
      }, 900);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [status, cob, aoPago]);

  async function cancelar() {
    if (cob && status === "pendente") await api("POST", `/v1/cobrancas/${cob.id}/cancelar`).catch(() => undefined);
    aoVoltar();
  }
  async function recebiChave() {
    if (!cob) return;
    if (!window.confirm(`Confira no app do banco: caiu o Pix de ${reais(cob.valor)}?

Só confirme se o dinheiro já está na conta.`)) return;
    await api("POST", `/v1/cobrancas/${cob.id}/confirmar-chave`).catch((e: unknown) => setErro(e instanceof ErroApi ? e.message : "Falhou."));
    await situacao.refetch();
  }
  async function simularPago() {
    if (!cob) return;
    await api("POST", `/v1/cobrancas/${cob.id}/simular-pago`).catch((e: unknown) => setErro(e instanceof ErroApi ? e.message : "Falhou."));
    await situacao.refetch();
  }
  async function copiar(t: string) {
    try {
      await navigator.clipboard.writeText(t);
      setCopiado(true);
      setTimeout(() => {
        setCopiado(false);
      }, 2000);
    } catch {
      setErro("Não deu para copiar. Selecione o texto e copie.");
    }
  }

  if (erro && !cob)
    return (
      <div className="flex flex-col gap-4">
        <Aviso>{erro}</Aviso>
        <Botao variante="secundario" tamanho="lg" onClick={aoVoltar}>
          Voltar
        </Botao>
      </div>
    );
  if (!cob) return <p className="py-16 text-center text-zinc-500">Gerando a cobrança…</p>;

  const pago = status === "pago";
  const textoCopia = cob.tipo === "pix" ? cob.qr_code : cob.link;
  return (
    <div className="flex flex-col items-center gap-5 text-center" aria-live="polite">
      <div className="flex items-center gap-2">
        <span className="text-3xl font-semibold tabular-nums">{reais(cob.valor)}</span>
        {cob.modo === "simulado" && <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-medium text-amber-800">Modo teste</span>}
        {cob.modo === "chave" && <span className="rounded-full bg-sky-100 px-3 py-1 text-xs font-medium text-sky-800">Pix pela chave</span>}
        {cob.modo === "banco" && <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-medium text-emerald-800">Pix pelo banco</span>}
        {cob.modo === "connecttef" && <span className="rounded-full bg-zinc-100 px-3 py-1 text-xs font-medium text-zinc-700">Smart POS</span>}
      </div>
      <div className={cn("relative rounded-2xl border border-zinc-200 bg-white p-4 transition-opacity", pago && "opacity-30")}>
        {cob.tipo === "pix" ? <QrDoTexto texto={cob.qr_code} base64={cob.qr_base64} /> : cob.tipo === "point" ? <CreditCard className="m-16 h-20 w-20 text-zinc-400" aria-hidden /> : <Link2 className="m-16 h-20 w-20 text-zinc-300" aria-hidden />}
      </div>
      {status === "cancelado" || status === "expirado" ? (
        <p className="text-lg font-semibold text-red-700">
          {status === "expirado" ? "A maquininha não recebeu a tempo." : situacao.data?.motivo ? `Recusado na maquininha: ${situacao.data.motivo}.` : "Cobrança cancelada na maquininha."} Escolha outra forma.
        </p>
      ) : pago ? (
        <p className="flex items-center gap-2 text-lg font-semibold text-emerald-700">
          <Check className="h-6 w-6" aria-hidden /> Pagamento recebido
        </p>
      ) : (
        <p className="text-zinc-600">
          {cob.tipo === "point"
            ? cob.modo === "simulado"
              ? "Modo teste: aqui o valor iria para a maquininha. Confirme abaixo para simular."
              : "O valor já está na maquininha. Peça para o cliente passar ou aproximar o cartão. A tela avisa sozinha."
            : cob.tipo === "pix" && cob.modo === "chave"
            ? "Peça para o cliente ler o QR. Este Pix vai para a chave da loja: confira no app do banco e toque em \"Recebi o Pix\"."
            : cob.tipo === "pix"
            ? "Peça para o cliente ler o QR no app do banco. A tela avisa sozinha quando cair."
            : cob.link
              ? "Mande o link para o cliente pagar com Pix, cartão ou boleto. As parcelas baixam sozinhas quando cair."
              : "No modo teste não sai link de verdade: ele aparece quando a conta Mercado Pago estiver ligada."}
        </p>
      )}
      {textoCopia && !pago && (
        <div className="flex w-full flex-col gap-2">
          <code className="block max-h-16 w-full overflow-hidden break-all rounded-xl bg-zinc-50 px-4 py-2 text-left text-xs text-zinc-500">{textoCopia}</code>
          <div className="flex gap-2">
            <Botao variante="secundario" className="flex-1" onClick={() => void copiar(textoCopia)}>
              <Copy className="h-4 w-4" aria-hidden /> {copiado ? "Copiado" : cob.tipo === "pix" ? "Copiar Pix copia e cola" : "Copiar link"}
            </Botao>
            {cob.tipo === "link" && (
              <a
                className="flex flex-1 items-center justify-center rounded-xl border border-zinc-200 px-4 text-sm font-medium hover:bg-zinc-50"
                href={`https://wa.me/?text=${encodeURIComponent(`Segue o link para pagamento de ${reais(cob.valor)}: ${textoCopia}`)}`}
                target="_blank"
                rel="noreferrer"
              >
                Mandar no WhatsApp
              </a>
            )}
          </div>
        </div>
      )}
      {erro && <Aviso>{erro}</Aviso>}
      {!pago && (
        <div className="flex w-full flex-col gap-2">
          {cob.modo === "simulado" && (
            <Botao tamanho="lg" onClick={() => void simularPago()}>
              Confirmar pagamento (teste)
            </Botao>
          )}
          {cob.modo === "chave" && pedido.canal !== "totem" && (
            <Botao tamanho="lg" onClick={() => void recebiChave()}>
              <Check className="h-5 w-5" aria-hidden /> Recebi o Pix
            </Botao>
          )}
          <Botao variante="fantasma" onClick={() => void cancelar()}>
            Cancelar e escolher outra forma
          </Botao>
          {cob.modo === "simulado" && <p className="text-xs text-zinc-400">Para receber de verdade, o dono liga a conta Mercado Pago em Configurações → Pagamentos online.</p>}
        </div>
      )}
    </div>
  );
}
