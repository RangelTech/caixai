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
  /** Registro de cada chamada (spec 81 item 74): sem corpo, senha ou token; só o que ajuda a ajustar o banco. */
  aoChamar?: (r: ChamadaNext) => void;
}

export interface ChamadaNext {
  cnpj: string;
  servico: string;
  metodo: string;
  ok: boolean;
  http: number;
  mensagem: string;
  ms: number;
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
  const inicio = Date.now();
  const anotar = (ok: boolean, http: number, mensagem: string) => {
    try {
      o.aoChamar?.({ cnpj: so(cliente.cnpj), servico, metodo, ok, http, mensagem: mensagem.slice(0, 300), ms: Date.now() - inicio });
    } catch {
      /* o registro nunca derruba a chamada */
    }
  };
  try {
    const d = await chamarSemRegistro<T>(o, cliente, servico, metodo, corpo);
    anotar(true, 200, "");
    return d;
  } catch (e) {
    anotar(false, e instanceof ErroNext ? e.status : 0, e instanceof Error ? e.message : "erro");
    throw e;
  }
}

async function chamarSemRegistro<T>(o: OpcoesNext, cliente: { cnpj: string; token: string }, servico: string, metodo: string, corpo: Record<string, unknown>): Promise<T> {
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
  /** certificado raiz da cadeia (Ailos) */
  certRoot?: string | undefined;
  /** chave de API (Asaas) */
  apiKey?: string | undefined;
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
  // Santander chama de Consumer Key/Secret (documentação da NeXT, ConfigPSPSantander)
  const santander = banco.metodo === "ConfigPSPSantander";
  if (c.clientId) corpo[santander ? "ConsumerKey" : "ClientId"] = c.clientId;
  if (c.clientSecret) corpo[santander ? "ConsumerSecret" : "ClientSecret"] = c.clientSecret;
  if (c.certRoot) corpo.ArqRoot = c.certRoot;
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

// ---------------- boleto (spec 72 §6) ----------------

/** Config do boleto da conta: banco/carteira, credenciais da API de cobrança, Pix do híbrido e o beneficiário (INI). */
export async function configurarBoleto(
  o: OpcoesNext,
  cliente: { cnpj: string; token: string },
  b: { tipoCobranca: number; numeroBanco: number; chavePix: string | null; tipoChavePix: number; cedenteIni: string; instrucoes?: string },
  c: Omit<CredenciaisBanco, "chavePix">,
) {
  const corpo: Record<string, unknown> = {
    TipoCobranca: b.tipoCobranca,
    NumeroBanco: b.numeroBanco,
    IndicadorPix: !!b.chavePix,
    TipoChavePix: b.chavePix ? b.tipoChavePix : 0,
    ChavePix: b.chavePix ?? "",
    OrientacaoBanco: b.instrucoes ?? "",
    CedenteIni: b.cedenteIni,
    AmbienteBanco: 1,
    Scopes: "",
  };
  if (c.clientId) corpo.ClientId = c.clientId;
  if (c.clientSecret) corpo.ClientSecret = c.clientSecret;
  if (c.devAppKey) corpo.KeyUser = c.devAppKey;
  // Asaas: "autenticação pela chave de API do Asaas" (vai como KeyUser)
  if (c.apiKey) corpo.KeyUser = c.apiKey;
  if (c.certKey) corpo.ArqKey = c.certKey;
  if (c.certCer) corpo.ArqCer = c.certCer;
  await chamar(o, cliente, "boleto", "Config", corpo);
}

export interface BoletoRegistrado {
  nossoNumero: string;
  linhaDigitavel: string;
  codBarras: string;
  url: string | null;
  pdfBase64: string | null;
  rejeicoes: string[];
}

/** Registra (0), altera (1) ou baixa/cancela (2) os títulos do INI no banco. */
export async function enviarBoleto(o: OpcoesNext, cliente: { cnpj: string; token: string }, operacao: 0 | 1 | 2, ini: string): Promise<BoletoRegistrado> {
  const d = await chamar<{ CodBarras?: string; LinhaDigitavel?: string; NossoNumero?: string; URL?: string; PDF?: string; Retorno?: unknown; MsgRetorno?: string }>(o, cliente, "boleto", "EnviarBoleto", { OperacaoCobranca: operacao, ArquivoIni: ini });
  const rejeicoes = rejeicoesDoRetorno(d.Retorno);
  if (operacao === 0 && !d.LinhaDigitavel) throw new ErroNext(rejeicoes.join("; ") || d.MsgRetorno || "O banco não registrou o boleto.");
  return { nossoNumero: d.NossoNumero ?? "", linhaDigitavel: d.LinhaDigitavel ?? "", codBarras: d.CodBarras ?? "", url: d.URL || null, pdfBase64: d.PDF || null, rejeicoes };
}

function rejeicoesDoRetorno(r: unknown): string[] {
  if (!r || typeof r !== "object") return [];
  return Object.entries(r as Record<string, Record<string, string>>)
    .filter(([s]) => /^REJEICAO/i.test(s))
    .map(([, v]) => [v.Codigo ?? v.CodRejeicao, v.Mensagem ?? v.MsgRejeicao].filter(Boolean).join(" "))
    .filter(Boolean);
}

/** Um título pelo nosso número: devolve o INI de retorno (objeto) com ValorPago/DataCredito. */
export async function consultarBoleto(o: OpcoesNext, cliente: { cnpj: string; token: string }, p: { nossoNumero: string; data: string; numeroBanco: number }) {
  const d = await chamar<{ Retorno?: unknown; LinhaDigitavel?: string }>(o, cliente, "boleto", "ConsultarTituloRetorno", { Identificador: p.nossoNumero, IndSituacao: 0, DataTitulo: p.data, NumeroBanco: p.numeroBanco });
  return d.Retorno ?? {};
}

/** Lista de títulos por período de movimento (pagos/baixados), com paginação do banco. */
export async function boletosPagos(o: OpcoesNext, cliente: { cnpj: string; token: string }, p: { numeroBanco: number; de: string; ate: string; situacao?: number }): Promise<Record<string, Record<string, unknown>>> {
  const dmy = (iso: string) => iso.split("-").reverse().join("/");
  const filtro = { SituacaoBoleto: p.situacao ?? 2, BoletoVencido: 0, DataInicioMov: dmy(p.de), DataFinalMov: dmy(p.ate), NumeroBanco: p.numeroBanco };
  const tudo: Record<string, Record<string, unknown>> = {};
  let indice = 0;
  for (let pagina = 0; pagina < 20; pagina++) {
    const d = await chamar<{ Retorno?: Record<string, Record<string, unknown>> }>(o, cliente, "boleto", pagina === 0 ? "ConsultarTitulos" : "ConsultarTitulosPagina", pagina === 0 ? filtro : { ...filtro, IndiceContinuidade: indice });
    const r = (d.Retorno ?? {}) as Record<string, Record<string, unknown>>;
    for (const [k, v] of Object.entries(r)) tudo[`${k}_${pagina}`] = v;
    const reg = Object.entries(r).find(([k]) => /^REGISTRO/i.test(k))?.[1];
    if (!reg || String(reg.IndicadorContinuidade ?? "0") !== "1") break;
    indice = Number(reg.ProximoIndice ?? 0);
  }
  return tudo;
}

// ---------------- PagFor: pagar fornecedores por arquivo CNAB 240 (spec 72 §10) ----------------

/** Grava o banco e a empresa pagadora (a conta de onde saem os pagamentos). */
export async function configurarPagFor(o: OpcoesNext, cliente: { cnpj: string; token: string }, banco: string, empresaIni: string) {
  await chamar(o, cliente, "pagfor", "Config", { Banco: banco, EmpresaIni: empresaIni });
}

/** Gera a remessa; devolve o texto do arquivo (a NeXT manda base64). */
export async function gerarRemessaPagFor(o: OpcoesNext, cliente: { cnpj: string; token: string }, ini: string): Promise<{ nome: string | null; arquivo: string }> {
  const d = await chamar<{ NomeArquivo?: string; ArquivoRemessa?: string }>(o, cliente, "pagfor", "GerarRemessa", { ArquivoIni: ini });
  const bruto = d.ArquivoRemessa ?? "";
  const arquivo = /^[A-Za-z0-9+/=\r\n]+$/.test(bruto) && !bruto.includes(" ") ? Buffer.from(bruto, "base64").toString("latin1") : bruto;
  if (!arquivo.trim()) throw new ErroNext("A remessa veio vazia.");
  return { nome: d.NomeArquivo ?? null, arquivo };
}

/** Lê o retorno (texto puro do arquivo, como veio do banco) e devolve o INI em objeto. */
export async function lerRetornoPagFor(o: OpcoesNext, cliente: { cnpj: string; token: string }, arquivo: string): Promise<Record<string, Record<string, string>>> {
  const d = await chamar<{ ArqIniRetorno?: Record<string, Record<string, string>> | string | null }>(o, cliente, "pagfor", "LerRetorno", { ArquivoRetorno: arquivo });
  const r = d.ArqIniRetorno;
  if (!r) throw new ErroNext("O banco não reconheceu o arquivo de retorno.");
  if (typeof r === "string") {
    const ini: Record<string, Record<string, string>> = {};
    let sec = "";
    for (const l of r.split(/\r?\n/)) {
      const m = /^\[(.+)\]$/.exec(l.trim());
      if (m) ini[(sec = m[1]!)] = {};
      else if (sec && l.includes("=")) ini[sec]![l.slice(0, l.indexOf("=")).trim()] = l.slice(l.indexOf("=") + 1).trim();
    }
    return ini;
  }
  return r;
}
