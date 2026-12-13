/**
 * Formas de pagamento da frente de caixa (spec 73 §3.2): quais aparecem, em que ordem e como o Pix e o cartão são cobrados.
 * Fica na loja; um computador de caixa pode ter a sua (ex.: só o caixa 1 tem a maquininha Point).
 * Puro: o caixa offline e a nuvem leem igual.
 */
import { FORMAS, type Forma } from "./venda.js";

/** Pix no caixa: "configurado" segue a tela do Pix (banco, Mercado Pago ou chave); "registrar" só anota (QR impresso, outro app). */
export type ModoPixCaixa = "configurado" | "registrar";
/** Cartão no caixa: "maquininha" = maquininha separada, o caixa só registra; "point" = cobra na Point do Mercado Pago integrada. */
export type ModoCartaoCaixa = "maquininha" | "point";

export interface FormasCaixa {
  /** Na ordem dos botões (atalhos 1..9). */
  formas: { forma: Forma; ligada: boolean }[];
  pix: ModoPixCaixa;
  cartao: ModoCartaoCaixa;
}

export const ORDEM_FORMAS_CAIXA: readonly Forma[] = ["dinheiro", "pix", "cartao_debito", "cartao_credito", "crediario", "vale_refeicao", "vale_alimentacao", "cheque", "boleto", "outro"];
const LIGADAS_PADRAO: ReadonlySet<Forma> = new Set(["dinheiro", "pix", "cartao_debito", "cartao_credito", "crediario"]);

export function formasCaixaPadrao(): FormasCaixa {
  return { formas: ORDEM_FORMAS_CAIXA.map((forma) => ({ forma, ligada: LIGADAS_PADRAO.has(forma) })), pix: "configurado", cartao: "point" };
}

/** Lê o que está gravado (ou nada) sem quebrar: forma desconhecida sai, forma nova entra desligada no fim. */
export function lerFormasCaixa(v: unknown): FormasCaixa {
  const p = formasCaixaPadrao();
  let o: unknown = v;
  if (typeof v === "string") {
    try {
      o = JSON.parse(v);
    } catch {
      return p;
    }
  }
  if (!o || typeof o !== "object") return p;
  const r = o as Partial<FormasCaixa>;
  const vistas = new Set<Forma>();
  const formas: FormasCaixa["formas"] = [];
  for (const x of Array.isArray(r.formas) ? r.formas : []) {
    if (!x || !(FORMAS as readonly string[]).includes(x.forma) || vistas.has(x.forma)) continue;
    vistas.add(x.forma);
    formas.push({ forma: x.forma, ligada: x.ligada === true });
  }
  if (!formas.length) return { ...p, pix: r.pix === "registrar" ? "registrar" : "configurado", cartao: r.cartao === "maquininha" ? "maquininha" : "point" };
  for (const f of ORDEM_FORMAS_CAIXA) if (!vistas.has(f)) formas.push({ forma: f, ligada: false });
  return { formas, pix: r.pix === "registrar" ? "registrar" : "configurado", cartao: r.cartao === "maquininha" ? "maquininha" : "point" };
}

/** O que vale num caixa: a do computador, se tiver; senão a da loja. */
export function formasDoCaixa(daLoja: unknown, doTerminal: unknown): FormasCaixa {
  return doTerminal ? lerFormasCaixa(doTerminal) : lerFormasCaixa(daLoja);
}

export const formasLigadas = (f: FormasCaixa): Forma[] => f.formas.filter((x) => x.ligada).map((x) => x.forma);

/**
 * Formas que o caixa aceita de fato: as ligadas pelo dono e o vale-troca (spec 99 §8), que é crédito do próprio cliente
 * na loja e não um meio de pagamento que se liga ou desliga. Fica sempre no fim.
 */
export const formasAceitas = (f: FormasCaixa): Forma[] => [...formasLigadas(f).filter((x) => x !== "vale_troca"), "vale_troca"];

/** Problema da configuração (ou null). */
export function conferirFormasCaixa(f: FormasCaixa): string | null {
  const l = formasLigadas(f);
  if (!l.length) return "Deixe pelo menos uma forma de pagamento ligada.";
  if (l.length > 9) return "No máximo 9 formas ligadas (uma por atalho de 1 a 9).";
  return null;
}
