/**
 * NFS-e Nacional (padrão nacional, Sefin/ADN): a empresa envia a DPS (Declaração de Prestação de Serviço) assinada,
 * a Sefin Nacional devolve a NFS-e. Leiaute DPS v1.01 com a reforma (RTC): esquemas oficiais da produção restrita de
 * 24/11/2026 (gov.br, esquemas-xsd-producao-restrita-20261124.zip), que são os que a Sefin aplica hoje
 * (finNFSe logo após tpEmit e indDest logo após toma).
 * Envio: POST {base}/nfse com {"dpsXmlGZipB64": base64(gzip(DPS assinada))}, TLS mútuo com o A1 do prestador.
 */
import https from "node:https";
import tls from "node:tls";
import { gzipSync, gunzipSync } from "node:zlib";
import type { CertificadoA1 } from "./certificado.js";
import { esc, limpar, type Endereco } from "./xml.js";

export const NS_NFSE = "http://www.sped.fazenda.gov.br/nfse";
/** A DPS vai em 1.00 (o que o emissor oficial manda; a Sefin recusa 1.01 na restrita com E1235 e em produção com E999: 11/12/2026). */
export const VERSAO_DPS = "1.00";
/** Pedido de registro de evento (cancelamento). */
export const VERSAO_EVENTO = "1.01";

export const URL_SEFIN = {
  /** produção restrita = homologação */
  homologacao: "https://sefin.producaorestrita.nfse.gov.br/SefinNacional",
  producao: "https://sefin.nfse.gov.br/SefinNacional",
} as const;

export class ErroNfse extends Error {
  constructor(m: string) {
    super(m);
    this.name = "ErroNfse";
  }
}

const so = (t: string | null | undefined) => (t ?? "").replace(/\D/g, "");
const tag = (n: string, v: string | number | null | undefined) => (v === null || v === undefined || v === "" ? "" : `<${n}>${typeof v === "number" ? v : esc(v)}</${n}>`);
const g = (n: string, ...p: string[]) => `<${n}>${p.join("")}</${n}>`;
const v2 = (c: number) => (c / 100).toFixed(2);

export interface DadosDps {
  ambiente: 1 | 2;
  /** Data e hora com fuso (2026-11-26T10:00:00-03:00). */
  dhEmi: string;
  /** Competência (AAAA-MM-DD). */
  competencia: string;
  serie: number;
  numero: number;
  /** Município emissor (IBGE, 7 dígitos). */
  cMunEmissor: string;
  prestador: {
    cnpj: string;
    im?: string | null;
    fone?: string | null;
    email?: string | null;
    /** 1 não optante; 2 MEI; 3 ME/EPP do Simples. */
    opSimpNac: 1 | 2 | 3;
    /** 1 tributos federais e municipais pelo Simples; 2 federais pelo SN e ISS pela NFS-e; 3 tudo fora (excesso). Só p/ opSimpNac 3. */
    regApTribSN?: 1 | 2 | 3 | null;
    /** 0 nenhum regime especial. */
    regEspTrib?: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 9;
  };
  tomador?: {
    cpf?: string | null;
    cnpj?: string | null;
    nome: string;
    endereco?: Endereco | null;
    email?: string | null;
    fone?: string | null;
  } | null;
  servico: {
    /** Município onde o serviço foi prestado. */
    cMunPrestacao: string;
    /** Código de tributação nacional (6 dígitos, lista nacional da LC 116). */
    cTribNac: string;
    /** Código de tributação municipal (3 dígitos), quando o município exige. */
    cTribMun?: string | null;
    /** NBS (9 dígitos), exigida com a reforma. */
    cNBS?: string | null;
    descricao: string;
  };
  /** Valor do serviço em centavos. */
  valor: number;
  /** 1 operação tributável, 2 imunidade, 3 exportação, 4 não incidência. */
  tribISSQN?: 1 | 2 | 3 | 4;
  /** 1 não retido, 2 retido pelo tomador, 3 retido pelo intermediário. */
  tpRetISSQN?: 1 | 2 | 3;
  /** Alíquota do ISS (pontos-base, ex.: 500 = 5%). Para o Simples a Sefin usa a do município se omitida. */
  aliqIssBp?: number | null;
  /** Percentual aproximado de tributos do Simples (pontos-base) ou null para "não informar". */
  pTotTribSNBp?: number | null;
  /** Regime normal: PIS/COFINS da operação e retenções federais (valores em centavos, alíquotas em pontos-base). */
  federal?: {
    pisCofins?: { cst: string; base: number; aliqPisBp: number; aliqCofinsBp: number; vPis: number; vCofins: number; tpRet?: number | null } | null;
    vRetCP?: number | null;
    vRetIRRF?: number | null;
    vRetCSLL?: number | null;
  } | null;
  /** Reforma (LC 214/2025): CST e classificação do IBS/CBS; a Sefin calcula os valores. cIndOp = indicador da operação (Anexo VII). */
  ibscbs?: { cst: string; cClassTrib: string; cIndOp?: string | null; indFinal?: 0 | 1 | null } | null;
  /** Leiaute da reforma (finNFSe, indDest, IBSCBS). Padrão: só na produção restrita, até a Sefin de produção adotar. */
  leiauteReforma?: boolean;
  verAplic?: string;
}

/** Id da DPS: "DPS" + município (7) + tipo de inscrição (1 = CPF, 2 = CNPJ) + inscrição (14) + série (5) + número (15). */
export function idDps(cMun: string, cnpj: string, serie: number, numero: number): string {
  const c = so(cnpj);
  if (!/^\d{7}$/.test(cMun)) throw new ErroNfse("município do emissor precisa do código IBGE (7 dígitos)");
  if (c.length !== 14 && c.length !== 11) throw new ErroNfse("documento do prestador inválido");
  return `DPS${cMun}${c.length === 14 ? 2 : 1}${c.padStart(14, "0")}${String(serie).padStart(5, "0")}${String(numero).padStart(15, "0")}`;
}

function endereco(e: Endereco): string {
  return g("end", g("endNac", tag("cMun", e.cMun), tag("CEP", so(e.cep))), tag("xLgr", limpar(e.logradouro, 255)), tag("nro", limpar(e.numero, 60)), tag("xCpl", e.complemento ? limpar(e.complemento, 156) : null), tag("xBairro", limpar(e.bairro, 60)));
}

export function gerarDps(d: DadosDps): { id: string; xml: string } {
  if (d.numero < 1) throw new ErroNfse("número da DPS começa em 1");
  if (!/^\d{6}$/.test(d.servico.cTribNac)) throw new ErroNfse("código de tributação nacional tem 6 dígitos");
  if (d.valor <= 0) throw new ErroNfse("valor do serviço precisa ser maior que zero");
  const id = idDps(d.cMunEmissor, d.prestador.cnpj, d.serie, d.numero);
  const p = d.prestador;
  // A Sefin de PRODUÇÃO ainda aplica o leiaute anterior à reforma (medido em 02/12/2026: recusa finNFSe com E1235 e espera
  // cMotivoEmisTI/chNFSeRej/cLocEmi); a produção restrita já aplica o da reforma. Os grupos da reforma seguem o ambiente.
  const rtc = d.leiauteReforma ?? d.ambiente === 2;
  const regTrib = g("regTrib", tag("opSimpNac", p.opSimpNac), p.opSimpNac === 3 && p.regApTribSN ? tag("regApTribSN", p.regApTribSN) : "", tag("regEspTrib", p.regEspTrib ?? 0));
  const prest = g("prest", tag("CNPJ", so(p.cnpj)), tag("IM", p.im ? limpar(p.im, 15) : null), tag("fone", p.fone ? so(p.fone) : null), tag("email", p.email ?? null), regTrib);
  const t = d.tomador;
  const toma = t
    ? g(
        "toma",
        t.cnpj ? tag("CNPJ", so(t.cnpj)) : t.cpf ? tag("CPF", so(t.cpf)) : tag("cNaoNIF", "0"),
        tag("xNome", limpar(t.nome, 300)),
        t.endereco ? endereco(t.endereco) : "",
        tag("fone", t.fone ? so(t.fone) : null),
        tag("email", t.email ?? null),
      )
    : "";
  const serv = g(
    "serv",
    g("locPrest", tag("cLocPrestacao", d.servico.cMunPrestacao)),
    // leiaute da reforma: cNBS antes de xDescServ; o de produção (anterior) é xDescServ e depois cNBS (medido em 11/12/2026: E1235)
    g(
      "cServ",
      tag("cTribNac", d.servico.cTribNac),
      tag("cTribMun", d.servico.cTribMun ?? null),
      rtc ? tag("cNBS", d.servico.cNBS ?? null) : "",
      tag("xDescServ", limpar(d.servico.descricao, 2000)),
      rtc ? "" : tag("cNBS", d.servico.cNBS ?? null),
    ),
  );
  // ME/EPP do Simples (opSimpNac 3) informa o percentual aproximado do Simples (regra E0712: não pode usar o indicador);
  // MEI e não optante informam o indicador "não informar".
  const totTrib = p.opSimpNac === 3 ? tag("pTotTribSN", ((d.pTotTribSNBp ?? 0) / 100).toFixed(2)) : tag("indTotTrib", 0);
  const tribMun = g("tribMun", tag("tribISSQN", d.tribISSQN ?? 1), tag("tpRetISSQN", d.tpRetISSQN ?? 1), d.aliqIssBp ? tag("pAliq", (d.aliqIssBp / 100).toFixed(2)) : "");
  const f = d.federal;
  const pc = f?.pisCofins;
  const pct2 = (bp: number) => (bp / 100).toFixed(2);
  const tribFed =
    f && (pc || f.vRetCP || f.vRetIRRF || f.vRetCSLL)
      ? g(
          "tribFed",
          pc
            ? g("piscofins", tag("CST", pc.cst), tag("vBCPisCofins", v2(pc.base)), tag("pAliqPis", pct2(pc.aliqPisBp)), tag("pAliqCofins", pct2(pc.aliqCofinsBp)), tag("vPis", v2(pc.vPis)), tag("vCofins", v2(pc.vCofins)), pc.tpRet !== null && pc.tpRet !== undefined ? tag("tpRetPisCofins", pc.tpRet) : "")
            : "",
          f.vRetCP ? tag("vRetCP", v2(f.vRetCP)) : "",
          f.vRetIRRF ? tag("vRetIRRF", v2(f.vRetIRRF)) : "",
          f.vRetCSLL ? tag("vRetCSLL", v2(f.vRetCSLL)) : "",
        )
      : p.opSimpNac === 3
        ? // ME/EPP do Simples: igual ao emissor oficial (PIS/COFINS fora da nota e sem retenção)
          g("tribFed", g("piscofins", tag("CST", "00"), tag("tpRetPisCofins", 0)))
        : "";
  const valores = g("valores", g("vServPrest", tag("vServ", v2(d.valor))), g("trib", tribMun, tribFed, g("totTrib", totTrib)));
  const ib = rtc ? d.ibscbs : null;
  if (ib && (!/^\d{3}$/.test(ib.cst) || !/^\d{6}$/.test(ib.cClassTrib))) throw new ErroNfse("IBS/CBS: CST tem 3 dígitos e cClassTrib 6");
  const ibscbs = ib
    ? g(
        "IBSCBS",
        ib.indFinal !== null && ib.indFinal !== undefined ? tag("indFinal", ib.indFinal) : "",
        tag("cIndOp", ib.cIndOp ?? null),
        g("valores", g("trib", tag("CST", ib.cst), tag("cClassTrib", ib.cClassTrib))),
      )
    : "";
  const inf =
    `<infDPS Id="${id}">` +
    tag("tpAmb", d.ambiente) +
    tag("dhEmi", d.dhEmi) +
    tag("verAplic", d.verAplic ?? "Caixai 0.1") +
    tag("serie", d.serie) +
    tag("nDPS", d.numero) +
    tag("dCompet", d.competencia) +
    tag("tpEmit", 1) +
    // finalidade da NFS-e (reforma): 0 = regular
    (rtc ? tag("finNFSe", 0) : "") +
    tag("cLocEmi", d.cMunEmissor) +
    prest +
    toma +
    // destinatário da operação (reforma): 0 = o próprio tomador
    (rtc ? tag("indDest", 0) : "") +
    serv +
    valores +
    ibscbs +
    "</infDPS>";
  return { id, xml: `<DPS xmlns="${NS_NFSE}" versao="${VERSAO_DPS}">${inf}</DPS>` };
}

export interface RetornoNfse {
  ok: boolean;
  status: number;
  chaveAcesso: string | null;
  nfseXml: string | null;
  erros: { codigo: string; descricao: string; complemento?: string }[];
  alertas: { codigo: string; descricao: string }[];
  bruto: string;
}

export type TransporteRest = (url: string, corpo: string, cert: Pick<CertificadoA1, "pfx" | "senha">) => Promise<{ status: number; corpo: string }>;

function cas(): string[] | undefined {
  const fn = (tls as unknown as { getCACertificates?: (t: string) => string[] }).getCACertificates;
  try {
    return fn ? [...fn("bundled"), ...fn("system")] : undefined;
  } catch {
    return undefined;
  }
}

export const transporteRestHttps: TransporteRest = (url, corpo, cert) =>
  new Promise((ok, falha) => {
    const ca = cas();
    const req = https.request(
      url,
      { method: "POST", pfx: cert.pfx, passphrase: cert.senha, ...(ca ? { ca } : {}), headers: { "content-type": "application/json", accept: "application/json", "content-length": Buffer.byteLength(corpo) }, timeout: 40_000 },
      (r) => {
        const partes: Buffer[] = [];
        r.on("data", (p: Buffer) => partes.push(p));
        r.on("end", () => ok({ status: r.statusCode ?? 0, corpo: Buffer.concat(partes).toString("utf8") }));
      },
    );
    req.on("timeout", () => req.destroy(new Error("Sefin Nacional não respondeu em 40 s")));
    req.on("error", (e) => falha(new Error(`falha de conexão com a Sefin Nacional: ${e.message}`)));
    req.end(corpo);
  });

/** Envia a DPS assinada e devolve a NFS-e (ou os erros da Sefin). */
export async function enviarDps(o: { ambiente: 1 | 2; cert: Pick<CertificadoA1, "pfx" | "senha">; dpsAssinada: string; transporte?: TransporteRest }): Promise<RetornoNfse> {
  // a Sefin exige a declaração UTF-8 (erro E1229 sem ela)
  const xml = o.dpsAssinada.startsWith("<?xml") ? o.dpsAssinada : `<?xml version="1.0" encoding="UTF-8"?>${o.dpsAssinada}`;
  const corpo = JSON.stringify({ dpsXmlGZipB64: gzipSync(Buffer.from(xml, "utf8")).toString("base64") });
  const url = `${o.ambiente === 1 ? URL_SEFIN.producao : URL_SEFIN.homologacao}/nfse`;
  const r = await (o.transporte ?? transporteRestHttps)(url, corpo, o.cert);
  let j: Record<string, unknown> = {};
  try {
    j = JSON.parse(r.corpo) as Record<string, unknown>;
  } catch {
    /* corpo não JSON (erro de borda) */
  }
  const lista = (x: unknown) =>
    (Array.isArray(x) ? x : x ? [x] : []).map((e) => {
      const o2 = e as Record<string, unknown>;
      return { codigo: String(o2.Codigo ?? o2.codigo ?? ""), descricao: String(o2.Descricao ?? o2.descricao ?? ""), ...(o2.Complemento || o2.complemento ? { complemento: String(o2.Complemento ?? o2.complemento) } : {}) };
    });
  const nfseB64 = (j.nfseXmlGZipB64 as string | undefined) ?? null;
  return {
    ok: r.status >= 200 && r.status < 300 && !!nfseB64,
    status: r.status,
    chaveAcesso: (j.chaveAcesso as string | undefined) ?? null,
    nfseXml: nfseB64 ? gunzipSync(Buffer.from(nfseB64, "base64")).toString("utf8") : null,
    erros: lista(j.erros ?? j.Erros ?? (r.status >= 400 && !j.erros ? [{ Codigo: String(r.status), Descricao: r.corpo.slice(0, 300) }] : [])),
    alertas: lista(j.alertas ?? j.Alertas),
    bruto: r.corpo,
  };
}

// ---------------- eventos da NFS-e (cancelamento) ----------------

/** 1 erro na emissão; 2 serviço não prestado; 9 outros. */
/** Falha passageira da Sefin: não recusa o conteúdo (checagem de revogação do certificado fora, erro interno ou de borda). */
export function falhaPassageiraNfse(r: Pick<RetornoNfse, "ok" | "status" | "erros">): boolean {
  if (r.ok) return false;
  if (r.status >= 500) return true;
  return r.erros.some((e) => e.codigo === "E999" || (e.codigo === "E0715" && /RevocationStatusUnknown|OfflineRevocation/.test(e.complemento ?? "")));
}

/**
 * Envia a DPS e repete enquanto a falha for passageira. Sempre a MESMA DPS assinada: a Sefin só aceita cada identificador uma
 * vez, então repetir nunca duplica. Se a resposta se perder, procura a NFS-e pelo identificador da DPS.
 * Sem definição no fim, lança erro (a nota fica pendente, nunca rejeitada).
 */
export async function enviarDpsComRepeticao(
  o: Parameters<typeof enviarDps>[0] & { idDps: string; tentativas?: number; esperaMs?: number; transporteGet?: TransporteGet },
): Promise<RetornoNfse> {
  const base = o.ambiente === 1 ? URL_SEFIN.producao : URL_SEFIN.homologacao;
  const get = o.transporteGet ?? transporteGetHttps;
  const existente = async (): Promise<RetornoNfse | null> => {
    try {
      const d = await get(`${base}/dps/${o.idDps}`, o.cert);
      const chave = d.status === 200 ? (JSON.parse(d.corpo) as { chaveAcesso?: string }).chaveAcesso : null;
      if (!chave) return null;
      const n = await get(`${base}/nfse/${chave}`, o.cert);
      const b64 = n.status === 200 ? (JSON.parse(n.corpo) as { nfseXmlGZipB64?: string }).nfseXmlGZipB64 : null;
      return { ok: true, status: 200, chaveAcesso: chave, nfseXml: b64 ? gunzipSync(Buffer.from(b64, "base64")).toString("utf8") : null, erros: [], alertas: [], bruto: n.corpo };
    } catch {
      return null;
    }
  };
  let duvida = false;
  let ultimo = "a Sefin Nacional não respondeu";
  for (let i = 0; i < (o.tentativas ?? 12); i++) {
    if (i) await new Promise((ok) => setTimeout(ok, o.esperaMs ?? 1500));
    try {
      const r = await enviarDps(o);
      if (r.ok) return r;
      if (!falhaPassageiraNfse(r)) return (duvida ? await existente() : null) ?? r;
      if (r.status >= 500) duvida = true;
      ultimo = r.erros[0] ? `${r.erros[0].codigo} ${r.erros[0].descricao}`.slice(0, 150) : ultimo;
    } catch (err) {
      duvida = true;
      ultimo = err instanceof Error ? err.message : ultimo;
    }
    if (duvida) {
      const ja = await existente();
      if (ja) return ja;
    }
  }
  throw new ErroNfse(`Sefin Nacional instável: ${ultimo}`);
}

export type MotivoCancelamentoNfse = 1 | 2 | 9;

/** Pedido de registro do evento de cancelamento (e101101). Id = "PRE" + chave de acesso (50) + tipo do evento (6). */
export function gerarCancelamentoNfse(o: { ambiente: 1 | 2; dhEvento: string; cnpjAutor: string; chave: string; cMotivo: MotivoCancelamentoNfse; xMotivo: string; verAplic?: string }): { id: string; xml: string } {
  if (!/^\d{50}$/.test(o.chave)) throw new ErroNfse("chave de acesso da NFS-e tem 50 dígitos");
  const motivo = limpar(o.xMotivo, 255);
  if (motivo.length < 15) throw new ErroNfse("motivo do cancelamento precisa de pelo menos 15 letras");
  const id = `PRE${o.chave}101101`;
  const doc = so(o.cnpjAutor);
  const inf =
    `<infPedReg Id="${id}">` +
    tag("tpAmb", o.ambiente) +
    tag("verAplic", o.verAplic ?? "Caixai 0.1") +
    tag("dhEvento", o.dhEvento) +
    (doc.length === 11 ? tag("CPFAutor", doc) : tag("CNPJAutor", doc)) +
    tag("chNFSe", o.chave) +
    g("e101101", tag("xDesc", "Cancelamento de NFS-e"), tag("cMotivo", o.cMotivo), tag("xMotivo", motivo)) +
    "</infPedReg>";
  return { id, xml: `<pedRegEvento xmlns="${NS_NFSE}" versao="${VERSAO_EVENTO}">${inf}</pedRegEvento>` };
}

export interface RetornoEventoNfse {
  ok: boolean;
  status: number;
  eventoXml: string | null;
  erros: { codigo: string; descricao: string; complemento?: string }[];
  bruto: string;
}

/** Registra o evento na Sefin Nacional: POST {base}/nfse/{chave}/eventos com o pedido em gzip+base64. */
export async function enviarEventoNfse(o: { ambiente: 1 | 2; cert: Pick<CertificadoA1, "pfx" | "senha">; chave: string; pedidoAssinado: string; transporte?: TransporteRest }): Promise<RetornoEventoNfse> {
  const xml = o.pedidoAssinado.startsWith("<?xml") ? o.pedidoAssinado : `<?xml version="1.0" encoding="UTF-8"?>${o.pedidoAssinado}`;
  const corpo = JSON.stringify({ pedidoRegistroEventoXmlGZipB64: gzipSync(Buffer.from(xml, "utf8")).toString("base64") });
  const url = `${o.ambiente === 1 ? URL_SEFIN.producao : URL_SEFIN.homologacao}/nfse/${o.chave}/eventos`;
  const r = await (o.transporte ?? transporteRestHttps)(url, corpo, o.cert);
  let j: Record<string, unknown> = {};
  try {
    j = JSON.parse(r.corpo) as Record<string, unknown>;
  } catch {
    /* corpo não JSON */
  }
  const b64 = (j.eventoXmlGZipB64 as string | undefined) ?? null;
  const lista = (x: unknown) =>
    (Array.isArray(x) ? x : x ? [x] : []).map((e) => {
      const e2 = e as Record<string, unknown>;
      return { codigo: String(e2.Codigo ?? e2.codigo ?? ""), descricao: String(e2.Descricao ?? e2.descricao ?? ""), ...(e2.Complemento || e2.complemento ? { complemento: String(e2.Complemento ?? e2.complemento) } : {}) };
    });
  return {
    ok: r.status >= 200 && r.status < 300 && !!b64,
    status: r.status,
    eventoXml: b64 ? gunzipSync(Buffer.from(b64, "base64")).toString("utf8") : null,
    erros: lista(j.erros ?? j.Erros ?? (r.status >= 400 && !j.erros ? [{ Codigo: String(r.status), Descricao: r.corpo.slice(0, 300) }] : [])),
    bruto: r.corpo,
  };
}

// ---------------- parâmetros municipais (ADN, só consulta) ----------------

/** A consulta de parâmetros usa o ADN de produção (é só leitura; a produção restrita não publica esse serviço). */
export const URL_PARAMETROS = "https://adn.nfse.gov.br/parametrizacao";

export type TransporteGet = (url: string, cert: Pick<CertificadoA1, "pfx" | "senha">) => Promise<{ status: number; corpo: string }>;

export const transporteGetHttps: TransporteGet = (url, cert) =>
  new Promise((ok, falha) => {
    const ca = cas();
    const req = https.request(url, { method: "GET", pfx: cert.pfx, passphrase: cert.senha, ...(ca ? { ca } : {}), headers: { accept: "application/json" }, timeout: 20_000 }, (r) => {
      const partes: Buffer[] = [];
      r.on("data", (p: Buffer) => partes.push(p));
      r.on("end", () => ok({ status: r.statusCode ?? 0, corpo: Buffer.concat(partes).toString("utf8") }));
    });
    req.on("timeout", () => req.destroy(new Error("ADN não respondeu em 20 s")));
    req.on("error", (e) => falha(new Error(`falha de conexão com o ADN: ${e.message}`)));
    req.end();
  });

/** Código do serviço no formato do ADN: cTribNac "010101" + cTribMun "000" → "01.01.01.000". */
export function codigoServicoAdn(cTribNac: string, cTribMun?: string | null): string {
  if (!/^\d{6}$/.test(cTribNac)) throw new ErroNfse("código de tributação nacional tem 6 dígitos");
  return `${cTribNac.slice(0, 2)}.${cTribNac.slice(2, 4)}.${cTribNac.slice(4, 6)}.${(cTribMun ?? "000").padStart(3, "0")}`;
}

export interface AliquotaIss {
  /** Alíquota em pontos-base (5% = 500). */
  aliquotaBp: number;
  incidencia: boolean;
  desde: string | null;
}

/** Alíquota de ISS do serviço no município, na competência (API oficial de parâmetros municipais). */
export async function consultarAliquotaIss(o: { cMun: string; cTribNac: string; cTribMun?: string | null; competencia: string; cert: Pick<CertificadoA1, "pfx" | "senha">; transporte?: TransporteGet }): Promise<AliquotaIss | null> {
  const cod = codigoServicoAdn(o.cTribNac, o.cTribMun);
  const r = await (o.transporte ?? transporteGetHttps)(`${URL_PARAMETROS}/${o.cMun}/${cod}/${o.competencia}/aliquota`, o.cert);
  if (r.status === 404) return null;
  const j = JSON.parse(r.corpo || "{}") as { aliquotas?: Record<string, { Incidencia?: string; Aliq?: number; DtIni?: string }[]> | null; mensagem?: string };
  if (r.status >= 400) throw new ErroNfse(j.mensagem ?? `ADN respondeu ${r.status}`);
  const lista = j.aliquotas?.[cod] ?? Object.values(j.aliquotas ?? {})[0];
  const a = lista?.[0];
  if (!a || a.Aliq === undefined) return null;
  return { aliquotaBp: Math.round(a.Aliq * 100), incidencia: (a.Incidencia ?? "SIM").toUpperCase() === "SIM", desde: a.DtIni?.slice(0, 10) ?? null };
}

/** O município aderiu ao ambiente e ao emissor nacional? */
export async function consultarConvenio(o: { cMun: string; cert: Pick<CertificadoA1, "pfx" | "senha">; transporte?: TransporteGet }) {
  const r = await (o.transporte ?? transporteGetHttps)(`${URL_PARAMETROS}/${o.cMun}/convenio`, o.cert);
  const j = JSON.parse(r.corpo || "{}") as { parametrosConvenio?: { aderenteAmbienteNacional?: number; aderenteEmissorNacional?: number } | null; mensagem?: string };
  const p = j.parametrosConvenio;
  return { aderenteAmbienteNacional: p?.aderenteAmbienteNacional === 1, aderenteEmissorNacional: p?.aderenteEmissorNacional === 1, mensagem: j.mensagem ?? null };
}

// ---------------- distribuição de DF-e (ADN): NFS-e e eventos em que a empresa aparece ----------------

/** Distribuição do Ambiente de Dados Nacional (exige cnpjConsulta; sem ele a produção restrita rejeita sem dizer o motivo). */
export const URL_ADN_CONTRIBUINTES = {
  producao: "https://adn.nfse.gov.br/contribuintes",
  homologacao: "https://adn.producaorestrita.nfse.gov.br/contribuintes",
} as const;

export interface DfeNfse {
  nsu: number;
  /** NFSE, EVENTO, DPS, PEDIDO_REGISTRO_EVENTO ou CNC. */
  tipo: string;
  tipoEvento: string | null;
  chave: string | null;
  geradoEm: string | null;
  xml: string;
}

/** Resumo de uma NFS-e lida do XML (para a lista de notas recebidas). */
export function resumoNfse(xml: string) {
  const inf = /<infNFSe[\s>][\s\S]*<\/infNFSe>/.exec(xml)?.[0] ?? xml;
  const tag = (t: string, de = inf) => new RegExp(`<${t}>([^<]*)</${t}>`).exec(de)?.[1] ?? null;
  const emit = /<emit>[\s\S]*?<\/emit>/.exec(inf)?.[0] ?? "";
  const toma = /<toma>[\s\S]*?<\/toma>/.exec(inf)?.[0] ?? "";
  const valor = tag("vLiq") ?? tag("vServ");
  return {
    chave: /Id="NFS(\d{50})"/.exec(inf)?.[1] ?? null,
    numero: tag("nNFSe"),
    prestadorDoc: tag("CNPJ", emit) ?? tag("CPF", emit),
    prestadorNome: tag("xNome", emit),
    tomadorDoc: tag("CNPJ", toma) ?? tag("CPF", toma),
    emissao: tag("dhProc") ?? tag("dhEmi"),
    valor: valor ? Math.round(Number(valor) * 100) : 0,
    descricao: tag("xDescServ"),
  };
}

/** Documentos a partir do NSU informado (exclusive). Sem documento novo devolve lista vazia (E2220). */
export async function consultarDfeNfse(o: { ambiente: 1 | 2; cnpj: string; ultimoNsu: number; cert: Pick<CertificadoA1, "pfx" | "senha">; transporte?: TransporteGet }): Promise<{ documentos: DfeNfse[]; erros: { codigo: string; descricao: string }[] }> {
  const base = o.ambiente === 1 ? URL_ADN_CONTRIBUINTES.producao : URL_ADN_CONTRIBUINTES.homologacao;
  const r = await (o.transporte ?? transporteGetHttps)(`${base}/DFe/${o.ultimoNsu}?cnpjConsulta=${o.cnpj}&lote=true`, o.cert);
  let j: { StatusProcessamento?: string; LoteDFe?: { NSU?: number; ChaveAcesso?: string; TipoDocumento?: string; TipoEvento?: string; ArquivoXml?: string; DataHoraGeracao?: string }[] | null; Erros?: { Codigo?: string; Descricao?: string }[] | null } = {};
  try {
    j = JSON.parse(r.corpo || "{}");
  } catch {
    throw new ErroNfse(`ADN respondeu ${r.status} sem JSON`);
  }
  const erros = (j.Erros ?? []).map((e) => ({ codigo: e.Codigo ?? "", descricao: e.Descricao ?? "" }));
  if (j.StatusProcessamento === "NENHUM_DOCUMENTO_LOCALIZADO" || erros.some((e) => e.codigo === "E2220")) return { documentos: [], erros: [] };
  if (r.status >= 400 || j.StatusProcessamento === "REJEICAO") throw new ErroNfse(erros.map((e) => `${e.codigo} ${e.descricao}`).join("; ") || `ADN rejeitou a consulta (${r.status})`);
  const documentos = (j.LoteDFe ?? [])
    .filter((d) => d.NSU != null && d.ArquivoXml)
    .map((d) => ({
      nsu: Number(d.NSU),
      tipo: d.TipoDocumento ?? "NENHUM",
      tipoEvento: d.TipoEvento ?? null,
      chave: d.ChaveAcesso ?? null,
      geradoEm: d.DataHoraGeracao ?? null,
      xml: gunzipSync(Buffer.from(d.ArquivoXml!, "base64")).toString("utf8"),
    }))
    .sort((a, b) => a.nsu - b.nsu);
  return { documentos, erros };
}
