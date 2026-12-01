/**
 * Filtros do painel lateral das listagens (spec 73 §8): ficam escondidos atrás do botão "Filtros" e aparecem como chips
 * quando ativos. Aqui a regra de clientes e fornecedores, usada pela API (e pela IA quando exporta uma lista).
 */

export interface PessoaFiltravel {
  nome?: unknown;
  email?: unknown;
  telefone?: unknown;
  ativo?: boolean;
  bloqueado?: boolean;
  endereco?: { bairro?: string | null; municipio?: string | null; uf?: string | null } | null;
}

export interface FiltroPessoa {
  /** algum filtro além da busca de texto */
  ativo: boolean;
  inicial?: string;
  uf?: string;
  cidade?: string;
  bairro?: string;
  situacao?: "ativos" | "inativos" | "bloqueados";
  com_email?: boolean;
  com_telefone?: boolean;
}

/** Tira acento e caixa para comparar ("São Paulo" = "sao paulo"). */
export const semAcento = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();

export function filtrosPessoa(q: Record<string, string | undefined>): FiltroPessoa {
  const f: FiltroPessoa = { ativo: false };
  const t = (k: string) => (q[k] ?? "").trim();
  if (t("inicial")) f.inicial = semAcento(t("inicial")).slice(0, 20);
  if (/^[a-zA-Z]{2}$/.test(t("uf"))) f.uf = t("uf").toUpperCase();
  if (t("cidade")) f.cidade = semAcento(t("cidade")).slice(0, 60);
  if (t("bairro")) f.bairro = semAcento(t("bairro")).slice(0, 60);
  if (["ativos", "inativos", "bloqueados"].includes(t("situacao"))) f.situacao = t("situacao") as NonNullable<FiltroPessoa["situacao"]>;
  if (t("com_email") === "1") f.com_email = true;
  if (t("com_telefone") === "1") f.com_telefone = true;
  f.ativo = Object.keys(f).length > 1;
  return f;
}

export function passaFiltroPessoa(p: PessoaFiltravel, f: FiltroPessoa): boolean {
  if (f.inicial && !semAcento(String(p.nome ?? "")).startsWith(f.inicial)) return false;
  const e = p.endereco ?? null;
  if (f.uf && (e?.uf ?? "").toUpperCase() !== f.uf) return false;
  if (f.cidade && !semAcento(e?.municipio ?? "").includes(f.cidade)) return false;
  if (f.bairro && !semAcento(e?.bairro ?? "").includes(f.bairro)) return false;
  if (f.situacao === "ativos" && !p.ativo) return false;
  if (f.situacao === "inativos" && p.ativo) return false;
  if (f.situacao === "bloqueados" && !p.bloqueado) return false;
  if (f.com_email && !p.email) return false;
  if (f.com_telefone && !p.telefone) return false;
  return true;
}
