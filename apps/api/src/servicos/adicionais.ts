/**
 * Adicionais e escolhas do produto (spec 67 §21.3), no jeito do iFood. Sem grupo: extras opcionais (marca quantos quiser).
 * Com grupo (ex.: "Bebida" do combo, "Molhos"): o grupo tem mínimo e máximo de escolhas. Sem limite configurado o grupo é
 * "escolha exatamente 1" (compatível com o que já existia). Mínimo 0 = opcional; máximo 0 = sem limite.
 */
import { ErroApi } from "../erros.js";

export interface Adicional {
  id: string;
  produto_id: string;
  nome: string;
  preco: number;
  grupo: string | null;
  grupo_min?: number | null;
  grupo_max?: number | null;
}

/** Limites do grupo (o primeiro adicional do grupo que tiver o limite manda). */
export function limitesDoGrupo(doGrupo: Pick<Adicional, "grupo_min" | "grupo_max">[]): { minimo: number; maximo: number } {
  const com = doGrupo.find((x) => x.grupo_min !== null && x.grupo_min !== undefined) ?? doGrupo[0];
  const minimo = com?.grupo_min ?? 1;
  const maximo = com?.grupo_max ?? (com?.grupo_min !== null && com?.grupo_min !== undefined ? 0 : 1);
  return { minimo, maximo };
}

/** Texto da regra para o cliente: "escolha 1", "escolha até 3", "escolha de 1 a 2", "opcional". */
export function textoLimite(l: { minimo: number; maximo: number }): string {
  if (l.minimo === 1 && l.maximo === 1) return "escolha 1";
  if (l.minimo === 0 && l.maximo === 0) return "opcional";
  if (l.minimo === 0) return `até ${l.maximo}`;
  if (l.maximo === 0) return `escolha ${l.minimo} ou mais`;
  if (l.minimo === l.maximo) return `escolha ${l.minimo}`;
  return `escolha de ${l.minimo} a ${l.maximo}`;
}

/** Confere a escolha e devolve o nome final ("Combo + Coca, Batata") e o preço somado. */
export function aplicarAdicionais(produto: { id: string; descricao: string; preco: number }, escolhidos: string[], doProduto: Adicional[]): { descricao: string; preco: number } {
  const ex = escolhidos.map((id) => doProduto.find((x) => x.id === id && x.produto_id === produto.id));
  if (ex.some((x) => !x)) throw new ErroApi(422, "adicional_indisponivel", `Um adicional de ${produto.descricao} não está mais disponível.`);
  const grupos = [...new Set(doProduto.filter((x) => x.produto_id === produto.id && x.grupo).map((x) => x.grupo!))];
  for (const g of grupos) {
    const l = limitesDoGrupo(doProduto.filter((x) => x.produto_id === produto.id && x.grupo === g));
    const n = ex.filter((x) => x!.grupo === g).length;
    if (n < l.minimo) throw new ErroApi(422, "escolha_obrigatoria", `${produto.descricao}: escolha ${l.minimo === 1 ? "uma opção" : `${l.minimo} opções`} de ${g}.`);
    if (l.maximo > 0 && n > l.maximo) throw new ErroApi(422, "escolha_demais", `${produto.descricao}: em ${g} dá para escolher no máximo ${l.maximo}.`);
  }
  if (!ex.length) return { descricao: produto.descricao, preco: produto.preco };
  return { descricao: `${produto.descricao} + ${ex.map((x) => x!.nome).join(", ")}`.slice(0, 120), preco: produto.preco + ex.reduce((t, x) => t + x!.preco, 0) };
}
