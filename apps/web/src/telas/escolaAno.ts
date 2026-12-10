/** Ano letivo que abre por padrão: o que contém a data de hoje; senão o último que já começou; senão o mais recente.
 *  (Em dezembro, com o ano seguinte já cadastrado, a tela não pode abrir no ano vazio.) */
export function anoEmCurso<T extends { id: string; inicio?: string | null; fim?: string | null }>(anos: readonly T[] | undefined, hoje = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10)): T | undefined {
  if (!anos?.length) return undefined;
  return anos.find((a) => (a.inicio ?? "") <= hoje && hoje <= (a.fim ?? "9999")) ?? [...anos].filter((a) => (a.inicio ?? "") <= hoje).sort((x, y) => (x.inicio ?? "").localeCompare(y.inicio ?? "")).at(-1) ?? anos.at(-1);
}
