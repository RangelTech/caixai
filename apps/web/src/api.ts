/**
 * Cliente da API. No navegador fala com a nuvem (mesma origem); no app instalado,
 * com o servidor local (mesma API). As telas não sabem a diferença.
 */

export const BASE = (import.meta.env.VITE_CAIXAI_API as string | undefined) ?? "";

export class ErroApi extends Error {
  constructor(
    public readonly status: number,
    public readonly codigo: string,
    mensagem: string,
    public readonly detalhe?: unknown,
    public readonly campos?: { campo: string; mensagem: string }[],
  ) {
    super(mensagem);
    this.name = "ErroApi";
  }
}

const CHAVE_TOKEN = "caixai.token";

export const token = {
  ler(): string | null {
    try {
      return localStorage.getItem(CHAVE_TOKEN);
    } catch {
      return null;
    }
  },
  gravar(t: string | null) {
    try {
      if (t) localStorage.setItem(CHAVE_TOKEN, t);
      else localStorage.removeItem(CHAVE_TOKEN);
    } catch {
      /* navegador sem armazenamento: a sessão vale só nesta aba */
    }
  },
};

let aoExpirar: (() => void) | null = null;
export function quandoSessaoExpirar(fn: () => void) {
  aoExpirar = fn;
}
/** Assinatura travou no meio do uso: a tela troca para o checkout. */
let aoBloquear: ((detalhe: unknown, mensagem: string) => void) | null = null;
export function quandoBloquear(fn: (detalhe: unknown, mensagem: string) => void) {
  aoBloquear = fn;
}

/** GET que devolve um arquivo (ex.: planilha com os dados da empresa). */
export async function baixarGet(caminho: string): Promise<Blob> {
  const t = token.ler();
  const r = await fetch(`${BASE}${caminho}`, { headers: t ? { authorization: `Bearer ${t}` } : {} });
  if (!r.ok) throw new ErroApi(r.status, "arquivo", "Não deu para gerar o arquivo.");
  return r.blob();
}

/** POST que devolve um arquivo (ex.: PDF de tabela, spec 81 item 39). */
export async function baixarDaApi(caminho: string, corpo: unknown): Promise<Blob> {
  const t = token.ler();
  const r = await fetch(`${BASE}${caminho}`, { method: "POST", headers: { "content-type": "application/json", ...(t ? { authorization: `Bearer ${t}` } : {}) }, body: JSON.stringify(corpo) });
  if (!r.ok) throw new ErroApi(r.status, "arquivo", "Não deu para gerar o arquivo.");
  return r.blob();
}

export async function api<T = unknown>(metodo: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", caminho: string, corpo?: unknown): Promise<T> {
  const t = token.ler();
  let r: Response;
  try {
    r = await fetch(`${BASE}${caminho}`, {
      method: metodo,
      headers: { "content-type": "application/json", ...(t ? { authorization: `Bearer ${t}` } : {}) },
      ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}),
    });
  } catch {
    throw new ErroApi(0, "sem_conexao", "Não foi possível falar com o servidor. Confira a conexão.");
  }
  if (r.status === 204) return undefined as T;
  if (r.ok && !(r.headers.get("content-type") ?? "").includes("json")) {
    // ex.: servidor de telas devolvendo o index.html no lugar da API
    throw new ErroApi(r.status, "resposta_invalida", "O servidor respondeu algo inesperado.");
  }
  const json = (await r.json().catch(() => ({}))) as { erro?: string; mensagem?: string; detalhe?: unknown; campos?: { campo: string; mensagem: string }[] };
  if (!r.ok) {
    if (r.status === 401 && t && caminho !== "/v1/sessoes") aoExpirar?.();
    if (r.status === 403 && json.erro === "assinatura_necessaria" && caminho !== "/v1/sessoes") aoBloquear?.(json.detalhe, json.mensagem ?? "");
    throw new ErroApi(r.status, json.erro ?? "erro", json.mensagem ?? "Algo deu errado.", json.detalhe, json.campos);
  }
  return json as T;
}

// ---- formatos devolvidos pela API ----
export interface Eu {
  usuario: { id: string; nome: string; email: string; dono: boolean };
  empresa: { id: string; nome: string; plano: string | null; demonstracao?: boolean; logo?: string | null };
  telas: string[];
  /** Telas que o dono tirou do menu (Empresa › Módulos no menu). */
  ocultas?: string[];
  lojas: string[];
  /** Só a nuvem informa (no caixa instalado vem null). */
  assinatura?: {
    situacao: "ativa" | "teste" | "sem_assinatura" | "vencida" | "pagamento_pendente";
    plano: string | null;
    ate: number;
    dias_restantes: number;
    liberado: boolean;
    completo: boolean;
    bloqueio: import("./telas/Assinar").Bloqueio | null;
    /** Cobrança não identificada (ainda na folga): faixa em todas as telas (spec 67 §27.3). */
    aviso?: { mensagem: string; pagar: string; dias_para_travar: number } | null;
    /** teste_gratis (sem cartão) | teste_cartao | teste_cancelado (spec 89 §2.1) */
    origem?: string | null;
  } | null;  /** Versão nova dos termos que o dono ainda não aceitou (spec 89 §7). */
  termos_pendente?: string | null;
}
export interface PerfilApi {
  id: string;
  nome: string;
  padrao: boolean;
  telas: string[];
}
export interface UsuarioApi {
  id: string;
  nome: string;
  email: string;
  dono: boolean;
  ativo: boolean;
  perfis: string[];
  lojas: string[];
}
export interface LojaApi {
  id: string;
  nome: string;
  cnpj: string | null;
  telefone: string | null;
  ativa: boolean;
  /** Caixa: ao finalizar a venda, emitir cupom fiscal e/ou comprovante sozinho (spec 67 §26). */
  nfce_auto?: boolean;
  comprovante_auto?: boolean;
  aviso_email?: boolean;
  aviso_whatsapp?: boolean;
  os_comissao?: "tecnico" | "quem_cobrou";
  folha_dia?: number | null;
  /** Endereço da loja (rodapé da loja online, retirada). */
  endereco?: EnderecoLoja | null;
}
export interface EnderecoLoja {
  cep: string;
  logradouro: string;
  numero: string;
  complemento?: string | null;
  bairro: string;
  municipio: string;
  uf: string;
  cMun?: string | null;
}
export interface StatusLocal {
  ativado: boolean;
  online: boolean | null;
  rodando: boolean;
  pendentes: number;
  ultimaSync: number | null;
  ultimoErro: string | null;
  diferencaRelogioMs: number | null;
  empresa: string | null;
  /** App Android abaixo da versão mínima: a nuvem recusou sincronizar (spec 97 T18). */
  atualizarApp?: boolean;
  /** Sem internet, sincronizando com os outros aparelhos pelo servidor da loja (spec 97 B3/T6). */
  viaLoja?: boolean;
  /** Caixa travado (assinatura ou computador desconhecido). */
  bloqueio?: { motivo: "assinatura" | "fraude"; mensagem: string; checkout?: Record<string, string> | null; plano?: string | null } | null;
}
