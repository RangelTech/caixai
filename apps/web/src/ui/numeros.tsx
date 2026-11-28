import { deTexto, formatar, formatarQuantidade } from "@caixai/core";
import { useEffect, useState } from "react";
import { Campo } from "./base";

export const reais = (c: number | null | undefined) => (c === null || c === undefined ? "—" : formatar(c).replace(/ /g, " "));
export const qtd = (m: number, porPeso = false) => formatarQuantidade(m, porPeso);

/** "2,5" → 2500 milésimos; "3" → 3000. Vazio ou inválido → null. */
export function lerQuantidade(t: string): number | null {
  const s = t.trim().replace(/\./g, "").replace(",", ".");
  if (!/^-?\d+(\.\d{1,3})?$/.test(s)) return null;
  return Math.round(Number(s) * 1000);
}

/** Centavos ou null (vazio). Lança só no submit: aqui devolve null para inválido. */
export function lerDinheiro(t: string): number | null {
  if (!t.trim()) return null;
  try {
    return deTexto(t);
  } catch {
    return null;
  }
}

const paraTexto = (c: number | null) => (c === null ? "" : (c / 100).toFixed(2).replace(".", ","));

export function CampoDinheiro({ rotulo, valor, aoMudar, ajuda, erro, autoFocus, explica }: { rotulo: string; valor: number | null; aoMudar: (c: number | null) => void; ajuda?: string | undefined; erro?: string | undefined; autoFocus?: boolean; explica?: { texto: string; pergunta?: string } | undefined }) {
  const [texto, setTexto] = useState(paraTexto(valor));
  useEffect(() => {
    if (lerDinheiro(texto) !== valor) setTexto(paraTexto(valor));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [valor]);
  const invalido = texto.trim() !== "" && lerDinheiro(texto) === null;
  return (
    <Campo
      rotulo={rotulo}
      inputMode="decimal"
      placeholder="0,00"
      autoFocus={autoFocus}
      value={texto}
      onChange={(e) => {
        setTexto(e.target.value);
        aoMudar(lerDinheiro(e.target.value));
      }}
      onBlur={() => setTexto(paraTexto(lerDinheiro(texto)))}
      // digitar substitui o valor sugerido em vez de somar texto a ele
      onFocus={(e) => e.target.select()}
      ajuda={ajuda}
      explica={explica}
      erro={invalido ? "Valor inválido. Exemplo: 12,90" : erro}
    />
  );
}

/** Valor com espera curta (busca enquanto digita sem uma requisição por letra). */
export function useAtrasado<T>(valor: T, ms = 200): T {
  const [v, setV] = useState(valor);
  useEffect(() => {
    const t = setTimeout(() => setV(valor), ms);
    return () => clearTimeout(t);
  }, [valor, ms]);
  return v;
}
