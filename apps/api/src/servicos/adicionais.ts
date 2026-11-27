/**
 * Adicionais e escolhas do produto (spec 67 §21.3). Sem grupo: extras opcionais (marca quantos quiser).
 * Com grupo (ex.: "Bebida" do combo): escolha obrigatória de exatamente uma opção por grupo.
 */
import { ErroApi } from "../erros.js";

export interface Adicional {
  id: string;
  produto_id: string;
  nome: string;
  preco: number;
  grupo: string | null;
}

/** Confere a escolha e devolve o nome final ("Combo + Coca, Batata") e o preço somado. */
export function aplicarAdicionais(produto: { id: string; descricao: string; preco: number }, escolhidos: string[], doProduto: Adicional[]): { descricao: string; preco: number } {
  const ex = escolhidos.map((id) => doProduto.find((x) => x.id === id && x.produto_id === produto.id));
  if (ex.some((x) => !x)) throw new ErroApi(422, "adicional_indisponivel", `Um adicional de ${produto.descricao} não está mais disponível.`);
  const grupos = [...new Set(doProduto.filter((x) => x.produto_id === produto.id && x.grupo).map((x) => x.grupo!))];
  for (const g of grupos) {
    const n = ex.filter((x) => x!.grupo === g).length;
    if (n !== 1) throw new ErroApi(422, "escolha_obrigatoria", `${produto.descricao}: escolha ${n > 1 ? "só uma opção" : "uma opção"} de ${g}.`);
  }
  if (!ex.length) return { descricao: produto.descricao, preco: produto.preco };
  return { descricao: `${produto.descricao} + ${ex.map((x) => x!.nome).join(", ")}`.slice(0, 120), preco: produto.preco + ex.reduce((t, x) => t + x!.preco, 0) };
}
