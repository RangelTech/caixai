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

/**
 * Filtro por data dos títulos (spec 81 item 34): contas a pagar e a receber. Atalhos ou período livre, e qual data conta
 * (vencimento, pagamento/recebimento ou emissão). Datas em AAAA-MM-DD no fuso da loja.
 */
export const ATALHOS_PERIODO = ["hoje", "amanha", "semana", "mes", "proximo_mes", "vencidos"] as const;
export type AtalhoPeriodo = (typeof ATALHOS_PERIODO)[number];
export const CAMPOS_DATA = ["vencimento", "pagamento", "emissao"] as const;
export type CampoData = (typeof CAMPOS_DATA)[number];

const somaDias = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Período do atalho a partir de hoje (AAAA-MM-DD). "Semana" = de hoje até domingo; "vencidos" = até ontem, sem início. */
export function periodoDoAtalho(atalho: AtalhoPeriodo, hoje: string): { de: string | null; ate: string } {
  const d = new Date(`${hoje}T12:00:00Z`);
  const [ano, mes] = [d.getUTCFullYear(), d.getUTCMonth()];
  const iso = (x: Date) => x.toISOString().slice(0, 10);
  switch (atalho) {
    case "hoje":
      return { de: hoje, ate: hoje };
    case "amanha":
      return { de: somaDias(hoje, 1), ate: somaDias(hoje, 1) };
    case "semana":
      return { de: hoje, ate: somaDias(hoje, (7 - d.getUTCDay()) % 7) };
    case "mes":
      return { de: iso(new Date(Date.UTC(ano, mes, 1, 12))), ate: iso(new Date(Date.UTC(ano, mes + 1, 0, 12))) };
    case "proximo_mes":
      return { de: iso(new Date(Date.UTC(ano, mes + 1, 1, 12))), ate: iso(new Date(Date.UTC(ano, mes + 2, 0, 12))) };
    case "vencidos":
      return { de: null, ate: somaDias(hoje, -1) };
  }
}

export interface FiltroTitulos {
  de: string | null;
  ate: string | null;
  campo: CampoData;
  /** "vencidos" também exige saldo em aberto */
  soVencidos: boolean;
}

/** Lê o filtro de data da query da API (atalho tem prioridade sobre de/até). */
export function filtroTitulos(q: Record<string, string | undefined>, hoje: string): FiltroTitulos {
  const data = (x: string | undefined) => (x && /^\d{4}-\d{2}-\d{2}$/.test(x) ? x : null);
  const campo = (CAMPOS_DATA as readonly string[]).includes(q.campo ?? "") ? (q.campo as CampoData) : "vencimento";
  const at = (ATALHOS_PERIODO as readonly string[]).includes(q.atalho ?? "") ? (q.atalho as AtalhoPeriodo) : null;
  if (at) {
    const p = periodoDoAtalho(at, hoje);
    return { de: p.de, ate: p.ate, campo: at === "vencidos" ? "vencimento" : campo, soVencidos: at === "vencidos" };
  }
  return { de: data(q.de), ate: data(q.ate), campo, soVencidos: false };
}

/** A data escolhida do título está dentro do período? Sem a data (ex.: ainda não pago), fica de fora quando há período. */
export function dentroDoPeriodo(f: FiltroTitulos, datas: { vencimento: string; pagamento: string | null; emissao: string }): boolean {
  if (!f.de && !f.ate) return true;
  const d = datas[f.campo];
  if (!d) return false;
  return (!f.de || d >= f.de) && (!f.ate || d <= f.ate);
}
