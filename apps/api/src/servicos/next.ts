/**
 * Cliente da API NeXT (spec 72 §3): Pix, boleto e extrato no banco do próprio lojista, com uma integração só.
 * REST: POST https://www.apinext.com.br/ws/v1/{servico}/{Metodo}, cabeçalhos X-CnpjSh (Rangel Tech), X-CnpjCliente
 * (lojista), X-Token (token daquele CNPJ) e X-Ambiente (1 produção, 2 homologação, 3 simulação).
 * Resposta: { sucesso, mensagem, dados }. Nunca loga segredo nem credencial.
 */

export interface OpcoesNext {
  /** CNPJ da software house (Rangel Tech). */
  cnpjSh: string;
  /** Token do CNPJ da própria Rangel Tech: autentica o cadastro dos lojistas (clientes/ClienteIncluir). */
  tokenSh: string;
  ambiente: 1 | 2 | 3;
  url?: string;
  fetch?: typeof fetch;
}

export class ErroNext extends Error {
  constructor(
    mensagem: string,
    public readonly status = 0,
  ) {
    super(mensagem);
  }
}

const so = (s: string) => s.replace(/\D/g, "");

async function chamar<T>(o: OpcoesNext, cliente: { cnpj: string; token: string }, servico: string, metodo: string, corpo: Record<string, unknown>): Promise<T> {
  const f = o.fetch ?? fetch;
  const base = (o.url ?? "https://www.apinext.com.br/ws/v1").replace(/\/$/, "");
  let r: Response;
  try {
    r = await f(`${base}/${servico}/${metodo}`, {
      method: "POST",
      headers: { "content-type": "application/json", "X-CnpjSh": so(o.cnpjSh), "X-CnpjCliente": so(cliente.cnpj), "X-Token": cliente.token, "X-Ambiente": String(o.ambiente) },
      body: JSON.stringify(corpo),
      signal: AbortSignal.timeout(30_000),
    });
  } catch (e) {
    throw new ErroNext(`A API do banco não respondeu (${e instanceof Error ? e.name : "erro"}).`);
  }
  const t = await r.text();
  let j: { sucesso?: boolean; mensagem?: string; dados?: unknown } = {};
  try {
    j = t ? JSON.parse(t) : {};
  } catch {
    throw new ErroNext(`Resposta inesperada da API do banco (HTTP ${r.status}).`, r.status);
  }
  if (!r.ok || j.sucesso === false) throw new ErroNext(j.mensagem || `A API do banco recusou (HTTP ${r.status}).`, r.status);
  return (j.dados ?? {}) as T;
}

/** Cadastra o CNPJ do lojista na conta da Rangel Tech e devolve o token dele (idempotente: repetir devolve o mesmo). */
export async function incluirCliente(o: OpcoesNext, cnpj: string, razao: string): Promise<string> {
  const d = await chamar<{ Token?: string; TokenCliente?: string; ArqIniClientes?: unknown }>(o, { cnpj: o.cnpjSh, token: o.tokenSh }, "clientes", "ClienteIncluir", { CNPJCliente: so(cnpj), RazaoSocial: razao.slice(0, 120) });
  const token = d.Token ?? d.TokenCliente ?? achar(d, /^token/i);
  if (!token || typeof token !== "string") throw new ErroNext("A API não devolveu o token do CNPJ.");
  return token;
}

/** Procura um campo pelo nome em qualquer nível (o formato da resposta varia por método). */
function achar(o: unknown, re: RegExp): unknown {
  if (!o || typeof o !== "object") return undefined;
  for (const [k, v] of Object.entries(o)) {
    if (re.test(k) && (typeof v === "string" || typeof v === "number")) return v;
    const f = achar(v, re);
    if (f !== undefined) return f;
  }
  return undefined;
}

export interface CredenciaisBanco {
  chavePix: string;
  clientId?: string | undefined;
  clientSecret?: string | undefined;
  devAppKey?: string | undefined;
  /** base64 */
  certKey?: string | undefined;
  certCer?: string | undefined;
  certPfx?: string | undefined;
  senhaPfx?: string | undefined;
}

/** Configuração geral do Pix do CNPJ (chave, PSP e recebedor) e as credenciais do banco. */
export async function configurarPix(
  o: OpcoesNext,
  cliente: { cnpj: string; token: string },
  banco: { psp: number; metodo: string },
  recebedor: { tipoChave: number; nome: string; cidade: string; uf: string; cep: string },
  c: CredenciaisBanco,
) {
  await chamar(o, cliente, "pix", "Config", { TipoChave: recebedor.tipoChave, PSP: banco.psp, NomeRecebedor: recebedor.nome.slice(0, 25), CidadeRecebedor: recebedor.cidade.slice(0, 15), UFRecebedor: recebedor.uf, CEPRecebedor: so(recebedor.cep) });
  const corpo: Record<string, unknown> = { ChavePix: c.chavePix, Scopes: "" };
  if (c.clientId) corpo.ClientId = c.clientId;
  if (c.clientSecret) corpo.ClientSecret = c.clientSecret;
  if (c.devAppKey) corpo.DeveloperApplicationKey = c.devAppKey;
  if (c.certKey) corpo.ArqKey = c.certKey;
  if (c.certCer) corpo.ArqCer = c.certCer;
  if (c.certPfx) corpo.ArqPFX = c.certPfx;
  if (c.senhaPfx) {
    corpo.SenhaPFX = c.senhaPfx; // Bradesco
    corpo.PwdPFX = c.senhaPfx; // BB
  }
  await chamar(o, cliente, "pix", banco.metodo, corpo);
}

export interface PixBanco {
  status: number;
  copiaECola: string | null;
  qrBase64: string | null;
}

/** Cobrança imediata (Cob). Valor em centavos; txid de 26 a 35 caracteres alfanuméricos. */
export async function criarPixBanco(o: OpcoesNext, cliente: { cnpj: string; token: string }, p: { psp: number; chave: string; txid: string; valor: number; descricao: string; expiracaoSeg: number }): Promise<PixBanco> {
  const d = await chamar<{ CodStatus?: number; PixCopiaeCola?: string; QrCode?: string }>(o, cliente, "pix", "CriarCobrancaImediata", {
    PSP: p.psp,
    ChavePix: p.chave,
    TxId: p.txid,
    SolicitacaoPagador: p.descricao.slice(0, 140),
    ValorOriginal: Number((p.valor / 100).toFixed(2)),
    Expiracao: Math.max(60, Math.round(p.expiracaoSeg)),
    Referencia: p.txid,
  });
  if (!d.PixCopiaeCola) throw new ErroNext("O banco não devolveu o QR do Pix.");
  return { status: d.CodStatus ?? 1, copiaECola: d.PixCopiaeCola, qrBase64: d.QrCode ?? null };
}

/** Situação da cobrança: 1 ativa, 2 concluída (paga), 3/4 removida. */
export async function consultarPixBanco(o: OpcoesNext, cliente: { cnpj: string; token: string }, p: { psp: number; txid: string }) {
  const d = await chamar<{ CodStatus?: number; EndToEndId?: string; ValorPIX?: number; DhPix?: string }>(o, cliente, "pix", "ConsultarCobrancaImediata", { PSP: p.psp, TxId: p.txid, Revisao: 0 });
  return { status: d.CodStatus ?? 0, e2e: d.EndToEndId ?? null, valorPago: d.ValorPIX != null ? Math.round(Number(d.ValorPIX) * 100) : null, quando: d.DhPix ?? null };
}

export async function cancelarPixBanco(o: OpcoesNext, cliente: { cnpj: string; token: string }, p: { psp: number; txid: string }) {
  await chamar(o, cliente, "pix", "CancelarCobrancaImediata", { PSP: p.psp, TxId: p.txid });
}
