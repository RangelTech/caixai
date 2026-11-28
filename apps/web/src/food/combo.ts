/**
 * Escolha dos adicionais no jeito do iFood (mesma regra da API em servicos/adicionais.ts): grupo com mínimo e máximo;
 * sem limite configurado = "escolha 1"; mínimo 0 = opcional; máximo 0 = sem limite. Extras sem grupo: livres.
 */
export interface AdicionalEscolha {
  id: string;
  nome: string;
  preco: number;
  grupo?: string | null;
  grupo_min?: number | null;
  grupo_max?: number | null;
}

export interface Limite {
  minimo: number;
  maximo: number;
}

export function limitesDoGrupo(doGrupo: AdicionalEscolha[]): Limite {
  const com = doGrupo.find((x) => x.grupo_min !== null && x.grupo_min !== undefined) ?? doGrupo[0];
  const minimo = com?.grupo_min ?? 1;
  const maximo = com?.grupo_max ?? (com?.grupo_min !== null && com?.grupo_min !== undefined ? 0 : 1);
  return { minimo, maximo };
}

export function textoLimite(l: Limite): string {
  if (l.minimo === 1 && l.maximo === 1) return "escolha 1";
  if (l.minimo === 0 && l.maximo === 0) return "opcional";
  if (l.minimo === 0) return `opcional, até ${l.maximo}`;
  if (l.maximo === 0) return `escolha ${l.minimo} ou mais`;
  if (l.minimo === l.maximo) return `escolha ${l.minimo}`;
  return `escolha de ${l.minimo} a ${l.maximo}`;
}

/** Grupos do produto em ordem, com os limites. */
export function gruposDe(todos: AdicionalEscolha[]): { nome: string; limite: Limite; opcoes: AdicionalEscolha[] }[] {
  const nomes = [...new Set(todos.filter((a) => a.grupo).map((a) => a.grupo!))];
  return nomes.map((nome) => {
    const opcoes = todos.filter((a) => a.grupo === nome);
    return { nome, limite: limitesDoGrupo(opcoes), opcoes };
  });
}

/** Toque numa opção: no grupo de 1 troca; nos outros liga/desliga respeitando o máximo; extras livres. */
export function alternarEscolha(todos: AdicionalEscolha[], sel: string[], id: string): string[] {
  const a = todos.find((x) => x.id === id);
  if (!a) return sel;
  if (sel.includes(id)) return sel.filter((x) => x !== id);
  if (!a.grupo) return [...sel, id];
  const doGrupo = todos.filter((x) => x.grupo === a.grupo);
  const l = limitesDoGrupo(doGrupo);
  const marcados = sel.filter((x) => doGrupo.some((y) => y.id === x));
  if (l.maximo === 1) return [...sel.filter((x) => !marcados.includes(x)), id];
  if (l.maximo > 0 && marcados.length >= l.maximo) return sel;
  return [...sel, id];
}

/** Grupos que ainda pedem escolha (abaixo do mínimo), para travar o botão de confirmar. */
export function faltando(todos: AdicionalEscolha[], sel: string[]): string[] {
  return gruposDe(todos)
    .filter((g) => g.opcoes.filter((o) => sel.includes(o.id)).length < g.limite.minimo)
    .map((g) => g.nome);
}
