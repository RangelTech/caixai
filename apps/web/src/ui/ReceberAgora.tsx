import { useQuery } from "@tanstack/react-query";
import { Banknote, CreditCard, QrCode } from "lucide-react";
import { useState, type ReactNode } from "react";
import { api } from "../api";
import { Botao, cn } from "./base";
import { CartaoDigitado, type PedidoCartao } from "./Cartao";
import { reais } from "./numeros";
import { CobrarNaPoint } from "./Maquininha";
import { CobrancaNaTela, formaParaMaquininha, type Cobranca } from "./Pix";

export type FormaRecebida = "dinheiro" | "pix" | "cartao_debito" | "cartao_credito";
export type StatusPagamentos = { modo: string; point: boolean; cartao: { public_key: string } | null };

export const useStatusPagamentos = () => useQuery({ queryKey: ["pagamentos-status"], queryFn: () => api<StatusPagamentos>("GET", "/v1/pagamentos/status"), staleTime: 60_000, retry: false });

const NOME: Record<FormaRecebida, string> = { dinheiro: "Dinheiro", pix: "Pix", cartao_debito: "Débito", cartao_credito: "Crédito" };

/**
 * Recebimento em qualquer ponto do sistema (pedido, OS, delivery, garçom, contas a receber...). Com Mercado Pago:
 * Pix com QR na tela, maquininha Point e cartão digitado. Sem Mercado Pago (ou com a maquininha da própria loja):
 * só registra a forma. `outras` acrescenta formas que só registram (ex.: crediário) com um detalhe opcional.
 */
export function ReceberAgora({
  valor,
  descricao,
  origem,
  clienteId,
  ocupado,
  outras = [],
  aoRecebido,
  textoBotao = "Recebi",
  semPoint = false,
  formaInicial,
}: {
  /** Forma já combinada (ex.: o pedido foi fechado no boleto): vem marcada. */
  formaInicial?: string | undefined;
  /** Delivery: a maquininha Point fica na loja, não vai com o entregador. */
  semPoint?: boolean;
  valor: number;
  descricao: string;
  origem: { tipo: NonNullable<PedidoCartao["origem_tipo"]>; id?: string };
  clienteId?: string | null;
  ocupado?: boolean;
  outras?: { forma: string; nome: string; detalhe?: ReactNode }[];
  aoRecebido: (forma: string, cobrancaId?: string) => void;
  textoBotao?: string;
}) {
  const st = useStatusPagamentos();
  const [forma, setForma] = useState<string>(formaInicial ?? "pix");
  const [tela, setTela] = useState<null | "pix" | "point" | "cartao">(null);
  const mp = st.data?.modo === "mercadopago";
  const point = !semPoint && !!st.data?.point;
  const pedido = { valor, descricao, origem_tipo: origem.tipo, ...(origem.id ? { origem_id: origem.id } : {}), ...(clienteId ? { cliente_id: clienteId } : {}) };
  const cartao = forma === "cartao_debito" || forma === "cartao_credito";

  if (tela === "pix") return <CobrancaNaTela pedido={{ ...pedido, tipo: "pix" }} aoVoltar={() => setTela(null)} aoPago={(c: Cobranca) => (setTela(null), aoRecebido(forma, c.id))} />;
  if (tela === "point") return <CobrarNaPoint pedido={{ ...pedido, ...(formaParaMaquininha(forma) ? { forma_cartao: formaParaMaquininha(forma)! } : {}) }} aoVoltar={() => setTela(null)} aoPago={(c: Cobranca) => (setTela(null), aoRecebido(forma, c.id))} />;
  if (tela === "cartao" && st.data?.cartao)
    return <CartaoDigitado publicKey={st.data.cartao.public_key} pedido={pedido} aoVoltar={() => setTela(null)} aoPago={(f, id) => (setTela(null), aoRecebido(f === "cartao_debito" ? "cartao_debito" : "cartao_credito", id))} />;

  const outra = outras.find((o) => o.forma === forma);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-baseline justify-between">
        <span className="text-sm font-medium text-zinc-800">Como o cliente paga</span>
        <span className="text-xl font-bold tabular-nums">{reais(valor)}</span>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="radiogroup" aria-label="Forma de pagamento">
        {[...(["pix", "cartao_credito", "cartao_debito", "dinheiro"] as FormaRecebida[]).map((f) => ({ forma: f as string, nome: NOME[f] })), ...outras].map((o) => (
          <button
            key={o.forma}
            type="button"
            role="radio"
            aria-checked={forma === o.forma}
            onClick={() => setForma(o.forma)}
            className={cn("flex h-12 items-center justify-center gap-2 rounded-xl border px-3 text-[15px] font-medium transition-colors", forma === o.forma ? "border-zinc-900 bg-zinc-900 text-white shadow-sm" : "border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300")}
          >
            {o.forma === "pix" ? <QrCode className="size-4" aria-hidden /> : o.forma.startsWith("cartao") ? <CreditCard className="size-4" aria-hidden /> : o.forma === "dinheiro" ? <Banknote className="size-4" aria-hidden /> : null}
            {o.nome}
          </button>
        ))}
      </div>
      {outra?.detalhe}
      <div className="flex flex-col gap-2">
        {forma === "pix" && mp && (
          <Botao tamanho="lg" disabled={!!ocupado} onClick={() => setTela("pix")}>
            <QrCode className="size-4" aria-hidden /> Mostrar QR do Pix na tela
          </Botao>
        )}
        {cartao && point && (
          <Botao tamanho="lg" disabled={!!ocupado} onClick={() => setTela("point")}>
            <CreditCard className="size-4" aria-hidden /> Cobrar na maquininha
          </Botao>
        )}
        {cartao && st.data?.cartao && (
          <Botao tamanho="lg" variante={point ? "secundario" : "primario"} disabled={!!ocupado} onClick={() => setTela("cartao")}>
            Digitar o cartão
          </Botao>
        )}
        <Botao
          tamanho="lg"
          variante={(forma === "pix" && mp) || (cartao && (point || st.data?.cartao)) ? "secundario" : "primario"}
          carregando={!!ocupado}
          onClick={() => aoRecebido(forma)}
        >
          {forma === "pix" && mp ? "Já recebi o Pix (sem QR)" : cartao && (point || st.data?.cartao) ? "Já passou em outra maquininha" : `${textoBotao} ${reais(valor)}`}
        </Botao>
      </div>
    </div>
  );
}
