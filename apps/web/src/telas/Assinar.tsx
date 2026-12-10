import { useEffect, useState } from "react";
import { cartaoAbertoHaPouco, PorCartao, useOfertaTesteCartao } from "../ui/TesteCartao";
import { Check, ShieldAlert } from "lucide-react";
import { Botao } from "../ui/base";
import { cn } from "../ui/base";
import { Entrada } from "./Entrada";
import { PLANOS } from "./Landing";

/** O que a nuvem (ou o caixa) devolve quando a empresa não pode usar. */
export interface Bloqueio {
  mensagem: string;
  checkout?: Record<string, string> | null;
  plano?: string | null;
  primeira?: boolean;
  fraude?: boolean;
}

/**
 * Sem assinatura, teste que não virou cobrança ou pagamento recusado: a pessoa nem entra.
 * Mostra o motivo e o checkout da Cakto para cadastrar o cartão de novo (a assinatura é recorrente).
 */
export function TelaAssinatura({ bloqueio, aoTentarDeNovo, aoSair }: { bloqueio: Bloqueio; aoTentarDeNovo: () => void; aoSair?: () => void }) {
  if (bloqueio.fraude) {
    return (
      <Entrada titulo="Computador desativado" descricao={bloqueio.mensagem}>
        <div className="flex items-start gap-3 rounded-2xl border border-red-200 bg-red-50 p-4 text-[15px] text-red-900">
          <ShieldAlert className="mt-0.5 size-5 shrink-0" aria-hidden />
          Para voltar a usar, o dono da empresa ativa este computador de novo em Aparelhos.
        </div>
        <Botao tamanho="lg" className="mt-6 w-full" onClick={aoTentarDeNovo}>
          Ativar de novo
        </Botao>
      </Entrada>
    );
  }
  const checkout = bloqueio.checkout ?? {};
  return (
    <Entrada titulo={bloqueio.primeira ? "Escolha seu plano" : "Assinatura pendente"} descricao={bloqueio.mensagem}>
      {bloqueio.primeira && <TesteComCartao aoTentarDeNovo={aoTentarDeNovo} />}
      <div className="flex flex-col gap-3">
        {PLANOS.map((p) => {
          const atual = bloqueio.plano === p.id || (bloqueio.plano === "negocio" && p.id === "pro");
          return (
            <a
              key={p.id}
              href={checkout[p.id] ?? p.checkout.mensal}
              target="_blank"
              rel="noreferrer"
              className={cn("flex min-h-16 items-center justify-between gap-3 rounded-2xl border px-5 py-3 transition hover:border-zinc-400", atual ? "border-zinc-900 bg-zinc-50" : "border-zinc-200 bg-white")}
            >
              <span>
                <span className="block text-[15px] font-semibold">{p.nome}</span>
                <span className="block text-sm text-zinc-500">{p.para}</span>
              </span>
              <span className="flex items-center gap-2 text-right">
                <span className="text-[15px] font-semibold tabular-nums">{(p.mensal / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}/mês</span>
                {atual && <Check className="size-4" aria-label="seu plano" />}
              </span>
            </a>
          );
        })}
      </div>
      {/* letra miúda: cobrança automática e recorrente (sem teste grátis, regra do Lucas 30/11) */}
      <p className="mt-4 text-xs leading-relaxed text-zinc-500">
        {bloqueio.primeira
          ? "A primeira mensalidade é cobrada no cartão na hora da compra e depois todo mês, até você cancelar. Use no pagamento o mesmo e-mail desta conta; o sistema libera assim que a Cakto confirmar."
          : "A assinatura é mensal e cobrada automaticamente no cartão, até você cancelar. Use no pagamento o mesmo e-mail desta conta; o acesso volta assim que a Cakto confirmar."}
      </p>
      <div className="mt-6 flex flex-col gap-2">
        <Botao tamanho="lg" variante="secundario" onClick={aoTentarDeNovo}>
          Já paguei, entrar de novo
        </Botao>
        {aoSair && (
          <Botao variante="fantasma" onClick={aoSair}>
            Sair
          </Botao>
        )}
      </div>
    </Entrada>
  );
}

/**
 * Teste grátis só com cartão (decisão do Lucas, 09/12): a conta nasce travada e libera quando a Cakto confirma o cartão.
 * Depois de abrir o pagamento, a tela confere sozinha a cada 8 s.
 */
function TesteComCartao({ aoTentarDeNovo }: { aoTentarDeNovo: () => void }) {
  const oferta = useOfertaTesteCartao("essencial");
  const [esperando, setEsperando] = useState(cartaoAbertoHaPouco);
  useEffect(() => {
    if (!esperando) return;
    const t = setInterval(aoTentarDeNovo, 8000);
    return () => clearInterval(t);
  }, [esperando, aoTentarDeNovo]);
  if (!oferta.data) return null;
  return (
    <div className="mb-5 rounded-3xl border-2 border-zinc-900 p-5">
      <p className="mb-1 text-xs font-bold uppercase tracking-wider text-[#FF6B1A]">Comece pelo teste</p>
      <p className="mb-3 text-lg font-bold">Testar 3 dias grátis com cartão</p>
      {esperando ? (
        <div className="flex flex-col gap-3 text-[15px] text-zinc-700">
          <p>Assim que o cartão for confirmado, o sistema libera sozinho. Isso leva poucos segundos depois do pagamento.</p>
          <Botao variante="secundario" onClick={aoTentarDeNovo}>
            Já pus o cartão
          </Botao>
        </div>
      ) : (
        <PorCartao oferta={oferta.data} aoAbrir={() => setEsperando(true)} />
      )}
    </div>
  );
}
