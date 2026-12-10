import { useQuery } from "@tanstack/react-query";
import { CreditCard } from "lucide-react";
import { useState } from "react";
import { api, ErroApi } from "../api";
import { Aviso, Botao } from "./base";
import { reais } from "./numeros";

/**
 * Teste grátis com cartão (spec 89 §2.1, modelo do LinkedIn): 3 dias grátis e no 4º dia o cartão é cobrado, a menos que
 * cancele antes. Transparência do CDC: valor e data perto do botão e aceite próprio da cobrança automática.
 */
export interface OfertaTesteCartao {
  link: string;
  plano: string;
  valor: number;
  cobra_em: number;
}

/** A oferta com teste do plano (null se ainda não existe ou se a pessoa já pôs o cartão). */
export function useOfertaTesteCartao(plano = "essencial", ativo = true) {
  return useQuery({ queryKey: ["teste-cartao", plano], queryFn: () => api<OfertaTesteCartao>("GET", `/v1/assinatura/teste-cartao?plano=${plano}`), enabled: ativo, retry: false, staleTime: 5 * 60_000 });
}

export const CHAVE_CARTAO_ABERTO = "caixai.cartao_aberto";
export const cartaoAbertoHaPouco = () => Date.now() - Number(localStorage.getItem(CHAVE_CARTAO_ABERTO) ?? 0) < 60 * 60_000;

const dia = (ms: number) => new Date(ms).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });

/** Bloco com o texto, o aceite e o botão que abre o checkout da Cakto (com e-mail e nome preenchidos). */
export function PorCartao({ oferta, aoAbrir, compacto = false }: { oferta: OfertaTesteCartao; aoAbrir?: () => void; compacto?: boolean }) {
  const [aceite, setAceite] = useState(false);
  return (
    <div className="flex flex-col gap-3">
      <p className="text-[15px] leading-relaxed text-zinc-700">
        Grátis por 3 dias. No dia <strong>{dia(oferta.cobra_em)}</strong> o cartão é cobrado em <strong>{reais(oferta.valor)} por mês</strong> (plano {oferta.plano}), a menos que você cancele antes. Cancele quando quiser em Empresa &gt; Assinatura.
      </p>
      <label className="flex items-start gap-3 text-[15px]">
        <input type="checkbox" checked={aceite} onChange={(e) => setAceite(e.target.checked)} className="mt-1 size-4" />
        <span>Autorizo a cobrança automática no cartão depois dos 3 dias grátis.</span>
      </label>
      <Botao
        tamanho={compacto ? "md" : "lg"}
        disabled={!aceite}
        onClick={() => {
          window.open(oferta.link, "_blank", "noopener");
          // a tela de assinatura sabe que o cartão está sendo posto e confere sozinha (por 1 h)
          localStorage.setItem(CHAVE_CARTAO_ABERTO, String(Date.now()));
          aoAbrir?.();
        }}
      >
        <CreditCard className="size-4" aria-hidden /> Pôr o cartão e testar 3 dias
      </Botao>
    </div>
  );
}

/** Erro amigável quando a oferta não está disponível (o resto da tela segue sem o cartão). */
export function erroTesteCartao(e: unknown): string | null {
  if (e instanceof ErroApi && (e.codigo === "teste_cartao_indisponivel" || e.codigo === "ja_tem_cartao" || e.codigo === "ja_assinante")) return null;
  return e ? "Não deu para abrir o pagamento agora. Tente de novo em instantes." : null;
}

export function AvisoErroCartao({ erro }: { erro: unknown }) {
  const t = erroTesteCartao(erro);
  return t ? <Aviso>{t}</Aviso> : null;
}
