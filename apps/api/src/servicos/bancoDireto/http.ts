/**
 * Transporte da conexão direta com bancos (spec 95): mTLS com o certificado do lojista, OAuth2 client_credentials com
 * o token em cache até perto de vencer, e o registro de cada chamada (sem corpo, senha nem token) igual ao da NeXT.
 * O `fetch` pode ser injetado (testes contra banco falso).
 */
import { Agent, fetch as fetchUndici } from "undici";

export interface CredenciaisDiretas {
  client_id?: string | undefined;
  client_secret?: string | undefined;
  /** PEM (texto) do certificado e da chave; ou PFX em base64 + senha */
  cert_pem?: string | undefined;
  key_pem?: string | undefined;
  pfx_b64?: string | undefined;
  senha_pfx?: string | undefined;
  api_key?: string | undefined;
  dev_app_key?: string | undefined;
  conta_corrente?: string | undefined;
  agencia?: string | undefined;
  /** Sicoob: contrato de cobrança */
  numero_cliente?: string | undefined;
  /** BB: convênio de cobrança, carteira e variação */
  convenio?: string | undefined;
  carteira?: string | undefined;
  variacao?: string | undefined;
  /** token fixo do portal (sandbox do Sicoob) */
  token_estatico?: string | undefined;
}

export interface ChamadaDireta { banco: string; operacao: string; ok: boolean; http: number; mensagem: string | null; ms: number }
export interface OpcoesHttpDireto {
  /** fetch alternativo (testes); recebe a URL, o init e o certificado usado */
  fetch?: (url: string, init: RequestInit & { tls?: { cert?: string; key?: string; pfx?: Buffer; passphrase?: string } }) => Promise<Response>;
  aoChamar?: (c: ChamadaDireta) => void;
  agora?: () => number;
}

export class ErroBanco extends Error {
  constructor(message: string, readonly http: number, readonly corpo: unknown = null) {
    super(message);
  }
}

/** Mensagem legível do erro do banco (padrão BCB `title`/`detail`, `message`, `errors[]`). */
export function mensagemDoBanco(j: unknown, http: number): string {
  const o = (j ?? {}) as Record<string, unknown>;
  const errs = Array.isArray(o.errors) ? (o.errors as Record<string, unknown>[]) : Array.isArray(o.violacoes) ? (o.violacoes as Record<string, unknown>[]) : [];
  const det = errs.map((e) => e.description ?? e.message ?? e.razao ?? e.detail).filter(Boolean).join("; ");
  return String(o.detail ?? o.message ?? o.title ?? o.error_description ?? o.error ?? (det || `HTTP ${http}`)).slice(0, 300) + (det && (o.detail || o.title) ? ` (${det.slice(0, 200)})` : "");
}

const agentes = new Map<string, Agent>();
function agente(c: CredenciaisDiretas): Agent | undefined {
  if (!c.pfx_b64 && !(c.cert_pem && c.key_pem)) return undefined;
  const k = `${c.client_id ?? ""}|${(c.pfx_b64 ?? c.cert_pem ?? "").slice(-48)}`;
  let ag = agentes.get(k);
  if (!ag) {
    ag = new Agent({ connect: c.pfx_b64 ? { pfx: Buffer.from(c.pfx_b64, "base64"), ...(c.senha_pfx ? { passphrase: c.senha_pfx } : {}) } : { cert: c.cert_pem!, key: c.key_pem! } });
    agentes.set(k, ag);
  }
  return ag;
}

export interface Requisicao {
  metodo: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  url: string;
  operacao: string;
  json?: unknown;
  form?: Record<string, string>;
  cabecalhos?: Record<string, string>;
  mtls?: boolean;
}

/** Cliente de um banco para um lojista: chama com mTLS (se houver certificado) e registra. */
export class ClienteBanco {
  constructor(readonly banco: string, readonly cred: CredenciaisDiretas, readonly o: OpcoesHttpDireto = {}) {}

  async chamar<T = unknown>(r: Requisicao): Promise<{ status: number; json: T; texto: string }> {
    const ini = (this.o.agora ?? Date.now)();
    const headers: Record<string, string> = { accept: "application/json", ...(r.cabecalhos ?? {}) };
    let body: string | undefined;
    if (r.json !== undefined) {
      headers["content-type"] = "application/json";
      body = JSON.stringify(r.json);
    } else if (r.form) {
      headers["content-type"] = "application/x-www-form-urlencoded";
      body = new URLSearchParams(r.form).toString();
    }
    let status = 0;
    let texto = "";
    try {
      if (this.o.fetch) {
        const tls = r.mtls === false ? undefined : this.cred.pfx_b64 ? { pfx: Buffer.from(this.cred.pfx_b64, "base64"), ...(this.cred.senha_pfx ? { passphrase: this.cred.senha_pfx } : {}) } : this.cred.cert_pem ? { cert: this.cred.cert_pem, key: this.cred.key_pem ?? "" } : undefined;
        const resp = await this.o.fetch(r.url, { method: r.metodo, headers, ...(body !== undefined ? { body } : {}), ...(tls ? { tls } : {}) });
        status = resp.status;
        texto = await resp.text();
      } else {
        const dispatcher = r.mtls === false ? undefined : agente(this.cred);
        const resp = await fetchUndici(r.url, { method: r.metodo, headers, ...(body !== undefined ? { body } : {}), ...(dispatcher ? { dispatcher } : {}), signal: AbortSignal.timeout(30_000) });
        status = resp.status;
        texto = await resp.text();
      }
    } catch (err) {
      this.o.aoChamar?.({ banco: this.banco, operacao: r.operacao, ok: false, http: 0, mensagem: (err instanceof Error ? err.message : "falha de rede").slice(0, 200), ms: (this.o.agora ?? Date.now)() - ini });
      throw new ErroBanco(`Não foi possível falar com o banco: ${err instanceof Error ? err.message : "falha de rede"}`, 0);
    }
    let json: unknown = null;
    try {
      json = texto ? JSON.parse(texto) : null;
    } catch {
      json = null;
    }
    const ok = status >= 200 && status < 300;
    this.o.aoChamar?.({ banco: this.banco, operacao: r.operacao, ok, http: status, mensagem: ok ? null : mensagemDoBanco(json, status), ms: (this.o.agora ?? Date.now)() - ini });
    if (!ok) throw new ErroBanco(mensagemDoBanco(json, status), status, json);
    return { status, json: json as T, texto };
  }
}

/** Baixa um PDF público do banco (sem mandar credencial). Só https e só do domínio dado; devolve base64 ou null. */
export async function baixarPdf(cli: ClienteBanco, url: string | null | undefined, dominio: string): Promise<string | null> {
  try {
    const u = new URL(url ?? "");
    if (u.protocol !== "https:" || !(u.hostname === dominio || u.hostname.endsWith(`.${dominio}`))) return null;
    const r = cli.o.fetch ? await cli.o.fetch(u.href, { method: "GET", headers: { accept: "application/pdf" } }) : await fetchUndici(u.href, { headers: { accept: "application/pdf" }, signal: AbortSignal.timeout(20_000) });
    if (!r.ok) return null;
    const b = Buffer.from(await r.arrayBuffer());
    return b.length < 5_000_000 && b.subarray(0, 4).toString("latin1") === "%PDF" ? b.toString("base64") : null;
  } catch {
    return null;
  }
}

/** Token OAuth2 client_credentials com cache (renova 60 s antes de vencer). */
export interface ConfigToken {
  url: string;
  /** form: id+segredo no corpo; basic: Authorization Basic; basic_json: Basic + corpo JSON; sem_segredo: só client_id; estatico: token fixo */
  modo: "form" | "basic" | "basic_json" | "sem_segredo" | "estatico";
  escopo?: string | undefined;
  mtls?: boolean;
  cabecalhos?: Record<string, string>;
}
const tokens = new Map<string, { token: string; expira: number }>();
export function limparTokens() {
  tokens.clear();
}

export async function tokenOAuth(cli: ClienteBanco, cfg: ConfigToken): Promise<string> {
  const c = cli.cred;
  if (cfg.modo === "estatico") return c.token_estatico ?? "";
  const k = `${cli.banco}|${cfg.url}|${c.client_id}|${cfg.escopo ?? ""}`;
  const agora = (cli.o.agora ?? Date.now)();
  const ja = tokens.get(k);
  if (ja && ja.expira - 60_000 > agora) return ja.token;
  const basic = `Basic ${Buffer.from(`${c.client_id ?? ""}:${c.client_secret ?? ""}`).toString("base64")}`;
  const r =
    cfg.modo === "basic_json"
      ? await cli.chamar<{ access_token: string; expires_in?: number }>({ metodo: "POST", url: cfg.url, operacao: "token", json: { grant_type: "client_credentials" }, cabecalhos: { authorization: basic, ...(cfg.cabecalhos ?? {}) }, mtls: cfg.mtls ?? true })
      : await cli.chamar<{ access_token: string; expires_in?: number }>({
          metodo: "POST",
          url: cfg.url,
          operacao: "token",
          form: { grant_type: "client_credentials", ...(cfg.escopo ? { scope: cfg.escopo } : {}), ...(cfg.modo === "form" || cfg.modo === "sem_segredo" ? { client_id: c.client_id ?? "" } : {}), ...(cfg.modo === "form" ? { client_secret: c.client_secret ?? "" } : {}) },
          cabecalhos: { ...(cfg.modo === "basic" ? { authorization: basic } : {}), ...(cfg.cabecalhos ?? {}) },
          mtls: cfg.mtls ?? true,
        });
  if (!r.json?.access_token) throw new ErroBanco("O banco não devolveu o token de acesso.", r.status);
  tokens.set(k, { token: r.json.access_token, expira: agora + (Number(r.json.expires_in) || 300) * 1000 });
  return r.json.access_token;
}

/** Identificador do lançamento quando o banco não manda um: dois lançamentos iguais no mesmo dia viram "…#2", "…#3" (não somem na conciliação). */
export function contadorDeIguais() {
  const n = new Map<string, number>();
  return (chave: string) => {
    const k = (n.get(chave) ?? 0) + 1;
    n.set(chave, k);
    return (k === 1 ? chave : `${chave.slice(0, 190)}#${k}`).slice(0, 200);
  };
}

export const reais = (centavos: number) => (centavos / 100).toFixed(2);
export const centavos = (v: unknown) => Math.round(Number(String(v ?? "0").replace(",", ".")) * 100);
