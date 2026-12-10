import { CheckCircle2, CreditCard, ShieldCheck } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, ErroApi } from "../api";
import { Aviso, Botao } from "./base";
import { reais } from "./numeros";

type Forma = "cartao_credito" | "cartao_debito" | "pix" | "outro";

/** Formulário seguro do Mercado Pago (Card Payment Brick): número, validade e código ficam no iframe deles. */
declare global {
  interface Window {
    MercadoPago?: new (chave: string, o: { locale: string }) => { bricks: () => { create: (tipo: string, alvo: string, cfg: unknown) => Promise<{ unmount: () => void }> } };
  }
}

let sdk: Promise<void> | null = null;
function carregarSdk(): Promise<void> {
  if (window.MercadoPago) return Promise.resolve();
  sdk ??= new Promise((ok, falha) => {
    const s = document.createElement("script");
    s.src = "https://sdk.mercadopago.com/js/v2";
    s.onload = () => ok();
    s.onerror = () => ((sdk = null), falha(new Error("sdk")));
    document.head.appendChild(s);
  });
  return sdk;
}

export interface PedidoCartao {
  valor: number;
  descricao: string;
  origem_tipo?: "venda" | "titulo" | "comanda" | "os" | "pedido" | "avulsa";
  origem_id?: string;
  cliente_id?: string;
}

interface DadosBrick {
  token: string;
  payment_method_id: string;
  issuer_id?: string;
  installments: number;
  payer: { email: string; identification?: { type: string; number: string } };
}

/**
 * Cartão digitado no caixa ou nas contas a receber. O cliente (ou o atendente) digita os dados no formulário do
 * Mercado Pago; o Gesthor recebe só o token e cobra na conta escolhida. Aprovado: aoPago com a forma (crédito/débito).
 */
export function CartaoDigitado({ publicKey, pedido, aoPago, aoVoltar, url = "/v1/cobrancas/cartao" }: { publicKey: string; pedido: PedidoCartao; url?: string; aoPago: (forma: Forma, cobrancaId: string) => void; aoVoltar: () => void }) {
  const [estado, setEstado] = useState<"carregando" | "pronto" | "pago" | "erro">("carregando");
  const [msg, setMsg] = useState<string | null>(null);
  const id = useRef(`cartao-${Math.random().toString(36).slice(2)}`);

  useEffect(() => {
    let controle: { unmount: () => void } | null = null;
    let vivo = true;
    carregarSdk()
      .then(async () => {
        if (!vivo || !window.MercadoPago) return;
        const mp = new window.MercadoPago(publicKey, { locale: "pt-BR" });
        controle = await mp.bricks().create("cardPayment", id.current, {
          initialization: { amount: pedido.valor / 100 },
          customization: { paymentMethods: { maxInstallments: 12 }, visual: { style: { theme: "default", customVariables: { baseColor: "#18181b", borderRadiusLarge: "16px" } } } },
          callbacks: {
            onReady: () => vivo && setEstado("pronto"),
            onError: () => vivo && setMsg("Confira os dados do cartão."),
            onSubmit: async (d: DadosBrick) => {
              setMsg(null);
              try {
                const r = await api<{ id: string; status: "pago" | "recusado" | "em_analise"; forma: Forma; motivo: string | null }>("POST", url, {
                  ...pedido,
                  cartao: {
                    token: d.token,
                    payment_method_id: d.payment_method_id,
                    issuer_id: d.issuer_id ?? null,
                    installments: d.installments,
                    email: d.payer.email,
                    documento: d.payer.identification?.number ? { tipo: d.payer.identification.type, numero: d.payer.identification.number } : null,
                  },
                });
                if (r.status === "pago") {
                  setEstado("pago");
                  setTimeout(() => aoPago(r.forma, r.id), 900);
                } else setMsg(r.motivo ?? "O cartão foi recusado.");
              } catch (e) {
                setMsg(e instanceof ErroApi ? e.message : "Não foi possível cobrar agora. Tente de novo.");
              }
            },
          },
        });
        if (!vivo) controle.unmount();
      })
      .catch(() => vivo && (setEstado("erro"), setMsg("Não deu para abrir o formulário do cartão. Confira a internet.")));
    return () => {
      vivo = false;
      controle?.unmount();
    };
    // o formulário nasce uma vez por cobrança
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [publicKey, pedido.valor]);

  if (estado === "pago")
    return (
      <div className="flex flex-col items-center gap-3 py-8 text-center">
        <CheckCircle2 className="size-12 text-emerald-600" aria-hidden />
        <div className="text-xl font-semibold">Cartão aprovado</div>
        <div className="text-zinc-500">{reais(pedido.valor)}</div>
      </div>
    );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-2 text-[15px] font-semibold">
          <CreditCard className="size-5" aria-hidden /> Cartão digitado
        </span>
        <span className="text-xl font-bold tabular-nums">{reais(pedido.valor)}</span>
      </div>
      {estado === "carregando" && <div className="py-10 text-center text-sm text-zinc-500">Abrindo o formulário seguro do Mercado Pago…</div>}
      <div id={id.current} />
      {msg && <Aviso>{msg}</Aviso>}
      <p className="flex items-center gap-2 text-xs text-zinc-400">
        <ShieldCheck className="size-4" aria-hidden /> Os dados do cartão vão direto para o Mercado Pago. O Gesthor não vê nem guarda o número.
      </p>
      <Botao variante="fantasma" onClick={aoVoltar}>
        Voltar e escolher outra forma
      </Botao>
    </div>
  );
}
