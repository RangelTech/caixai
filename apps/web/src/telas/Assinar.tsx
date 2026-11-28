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
      <div className="flex flex-col gap-3">
        {PLANOS.map((p) => {
          const atual = bloqueio.plano === p.id;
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
                <span className="text-[15px] font-semibold tabular-nums">R$ {p.mensal}/mês</span>
                {atual && <Check className="size-4" aria-label="seu plano" />}
              </span>
            </a>
          );
        })}
      </div>
      {/* letra miúda (regra do Lucas): teste só com cartão, cobrança automática e recorrente */}
      <p className="mt-4 text-xs leading-relaxed text-zinc-500">
        {bloqueio.primeira
          ? "7 dias grátis com o cartão cadastrado. No 7º dia a primeira mensalidade é cobrada automaticamente no cartão e depois todo mês, até você cancelar. Cancele antes do 7º dia e não paga nada. Durante o teste, emissão de nota fiscal e inteligência artificial ficam desligadas. Use no pagamento o mesmo e-mail desta conta."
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
