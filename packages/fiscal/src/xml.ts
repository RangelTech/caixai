/**
 * Geração do XML da NF-e (55) e da NFC-e (65), leiaute 4.00.
 * Sai compacto (sem espaço entre tags), na ordem do XSD, pronto para assinar.
 */
import { CODIGO_UF, montarChave, type ModeloNota, type TipoEmissao } from "./chave.js";
import { CRT, calcularNota, conferirTipoRegime, UF_EXIGE_IBSCBS, type TipoRegimeIbsCbs, type Destino, type ItemCalculado, type ItemEntrada, type Operacao, type Regime } from "./tributacao.js";

export const NS_NFE = "http://www.portalfiscal.inf.br/nfe";
/** xProd do 1º item da NFC-e em homologação. */
export const TEXTO_HOMOLOGACAO = "NOTA FISCAL EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL";
/** xNome do destinatário em homologação (cabe nos 60 caracteres). */
export const NOME_HOMOLOGACAO = "NF-E EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL";

export function esc(v: string | number): string {
  return String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
/** Tira acento e caractere de controle e junta espaços: a SEFAZ aceita UTF-8, mas o DANFE e alguns validadores não gostam. */
export function limpar(t: string, max = 120): string {
  return t
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/º/g, "o")
    .replace(/ª/g, "a")
    .replace(/[\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}
const tag = (nome: string, v: string | number | null | undefined) => (v === null || v === undefined || v === "" ? "" : `<${nome}>${typeof v === "number" ? v : esc(v)}</${nome}>`);
const grupo = (nome: string, ...partes: string[]) => `<${nome}>${partes.join("")}</${nome}>`;
/** Centavos para "12.34". */
export const v2 = (c: number) => (c / 100).toFixed(2);
/** Milésimos para "1.0000". */
const q4 = (m: number) => (m / 1000).toFixed(4);
/** Pontos-base para "18.00". */
const p2 = (bp: number) => (bp / 100).toFixed(2);
const so = (t: string) => t.replace(/\D/g, "");

export interface Endereco {
  logradouro: string;
  numero: string;
  complemento?: string | null;
  bairro: string;
  /** Código IBGE do município (7 dígitos). */
  cMun: string;
  municipio: string;
  uf: string;
  cep: string;
  fone?: string | null;
}

export interface Emitente {
  cnpj: string;
  razao: string;
  fantasia?: string | null;
  ie: string;
  regime: Regime;
  /** Reforma (NT 2026.005): tpRegimeIBSCBS; vazio no caso comum. */
  tpRegimeIBSCBS?: TipoRegimeIbsCbs | null;
  endereco: Endereco;
}

export interface Destinatario {
  cpf?: string | null;
  cnpj?: string | null;
  nome?: string | null;
  /** 1 contribuinte com IE, 2 isento, 9 não contribuinte. */
  indIEDest?: 1 | 2 | 9;
  ie?: string | null;
  email?: string | null;
  endereco?: Endereco | null;
}

export interface ItemNota {
  codigo: string;
  descricao: string;
  gtin?: string | null;
  unidade: string;
  entrada: ItemEntrada;
  infAdProd?: string | null;
  /** Medicamento (grupo med): registro na ANVISA (13 dígitos; sem registro sai ISENTO) e preço máximo ao consumidor, em centavos. */
  medicamento?: { registro: string | null; pmc: number | null } | null;
  /** Rastreabilidade (grupo rastro): lotes que saíram neste item. Quantidade em milésimos; datas AAAA-MM-DD. */
  lotes?: { lote: string; quantidade: number; fabricacao: string; validade: string }[] | null;
}

/** tPag: 01 dinheiro, 03 crédito, 04 débito, 05 crédito loja, 15 boleto, 17 Pix, 90 sem pagamento, 99 outros. */
export interface PagamentoNota {
  tPag: "01" | "02" | "03" | "04" | "05" | "10" | "11" | "15" | "16" | "17" | "90" | "99";
  valor: number;
  descricao?: string;
}

export interface DadosNota {
  ambiente: 1 | 2;
  modelo: ModeloNota;
  serie: number;
  numero: number;
  cNF: number;
  /** Data e hora com fuso, ex.: 2026-11-26T16:50:00-03:00. */
  dhEmi: string;
  tpEmis?: TipoEmissao;
  natOp?: string;
  /** 1 normal, 2 complementar, 3 ajuste, 4 devolução. */
  finNFe?: 1 | 2 | 3 | 4;
  /** 0 não se aplica, 1 presencial, 2 internet, 4 entrega a domicílio (NFC-e), 9 outros. */
  indPres?: 0 | 1 | 2 | 3 | 4 | 5 | 9;
  operacao?: Operacao;
  destino?: Destino;
  emitente: Emitente;
  destinatario?: Destinatario | null;
  itens: ItemNota[];
  pagamentos: PagamentoNota[];
  /** 0 emitente, 1 destinatário, 9 sem frete. */
  modFrete?: 0 | 1 | 2 | 9;
  /** NF-e: quem transporta, o veículo (só operação interna) e os volumes. */
  transporte?: {
    transportadora?: { cnpj?: string; cpf?: string; nome: string; ie?: string | null; endereco?: string | null; municipio?: string | null; uf?: string | null } | null;
    veiculo?: { placa: string; uf: string; rntc?: string | null } | null;
    volumes?: { quantidade?: number | null; especie?: string | null; pesoLiquidoG?: number | null; pesoBrutoG?: number | null } | null;
  } | null;
  infCpl?: string | null;
  contingencia?: { dhCont: string; xJust: string } | null;
  referencias?: string[];
  reforma?: { cbs_bp: number; ibs_uf_bp: number; ibs_mun_bp: number } | null;
  /** Responsável técnico (exigido por várias UFs). */
  respTec?: { cnpj: string; contato: string; email: string; fone: string } | null;
  verProc?: string;
}

export class ErroNota extends Error {
  constructor(m: string) {
    super(m);
    this.name = "ErroNota";
  }
}

function endereco(nome: "enderEmit" | "enderDest", e: Endereco): string {
  return grupo(
    nome,
    tag("xLgr", limpar(e.logradouro, 60)),
    tag("nro", limpar(e.numero, 60)),
    tag("xCpl", e.complemento ? limpar(e.complemento, 60) : null),
    tag("xBairro", limpar(e.bairro, 60)),
    tag("cMun", e.cMun),
    tag("xMun", limpar(e.municipio, 60)),
    tag("UF", e.uf),
    tag("CEP", so(e.cep)),
    tag("cPais", "1058"),
    tag("xPais", "BRASIL"),
    tag("fone", e.fone ? so(e.fone) : null),
  );
}

function icmsXml(c: ItemCalculado["icms"]): string {
  const o = tag("orig", c.orig);
  if (c.csosn) {
    const cs = tag("CSOSN", c.csosn);
    const st = tag("modBCST", 4) + tag("pMVAST", p2(c.pMVAST)) + tag("vBCST", v2(c.vBCST)) + tag("pICMSST", p2(c.pICMSST)) + tag("vICMSST", v2(c.vICMSST));
    const cred = tag("pCredSN", p2(c.pCredSN)) + tag("vCredICMSSN", v2(c.vCredICMSSN));
    switch (c.csosn) {
      case "101":
        return grupo("ICMSSN101", o, cs, cred);
      case "201":
        return grupo("ICMSSN201", o, cs, st, cred);
      case "202":
        return grupo("ICMSSN202", o, cs, st);
      case "500":
        return grupo("ICMSSN500", o, cs);
      case "900":
        return grupo("ICMSSN900", o, cs);
      default:
        return grupo("ICMSSN102", o, cs);
    }
  }
  const cst = tag("CST", c.cst!);
  const proprio = tag("modBC", 3) + tag("vBC", v2(c.vBC)) + tag("pICMS", p2(c.pICMS)) + tag("vICMS", v2(c.vICMS));
  switch (c.cst) {
    case "00":
      return grupo("ICMS00", o, cst, proprio);
    case "10":
      return grupo("ICMS10", o, cst, proprio, tag("modBCST", 4), tag("pMVAST", p2(c.pMVAST)), tag("vBCST", v2(c.vBCST)), tag("pICMSST", p2(c.pICMSST)), tag("vICMSST", v2(c.vICMSST)));
    case "20":
      return grupo("ICMS20", o, cst, tag("modBC", 3), tag("pRedBC", p2(c.pRedBC)), tag("vBC", v2(c.vBC)), tag("pICMS", p2(c.pICMS)), tag("vICMS", v2(c.vICMS)));
    case "60":
      return grupo("ICMS60", o, cst);
    default:
      return grupo("ICMS40", o, cst);
  }
}

function pisCofinsXml(nome: "PIS" | "COFINS", x: ItemCalculado["pis"]): string {
  const s = nome === "PIS" ? "PIS" : "COFINS";
  if (x.cst === "01" || x.cst === "02") return grupo(nome, grupo(`${s}Aliq`, tag("CST", x.cst), tag("vBC", v2(x.vBC)), tag(`p${s}`, p2(x.p)), tag(`v${s}`, v2(x.v))));
  if (["04", "05", "06", "07", "08", "09"].includes(x.cst)) return grupo(nome, grupo(`${s}NT`, tag("CST", x.cst)));
  return grupo(nome, grupo(`${s}Outr`, tag("CST", x.cst), tag("vBC", v2(x.vBC)), tag(`p${s}`, p2(x.p)), tag(`v${s}`, v2(x.v))));
}

/** Percentual com 4 casas a partir de pontos-base (90 → "0.9000"). */
const p4 = (bp: number) => (bp / 100).toFixed(4);

/** Grupo IBSCBS do item (NT 2025.002, leiaute PL_010): CST, cClassTrib e os valores de IBS UF, IBS município e CBS. */
export function ibscbsXml(x: ItemCalculado["ibscbs"]): string {
  if (!x) return "";
  // CST 4xx (imunidade, não incidência) não leva o grupo de valores
  if (x.cst.startsWith("4")) return grupo("IBSCBS", tag("CST", x.cst), tag("cClassTrib", x.cClassTrib));
  const red = (efet: number) => (x.pRed ? grupo("gRed", tag("pRedAliq", p4(x.pRed)), tag("pAliqEfet", p4(efet))) : "");
  return grupo(
    "IBSCBS",
    tag("CST", x.cst),
    tag("cClassTrib", x.cClassTrib),
    grupo(
      "gIBSCBS",
      tag("vBC", v2(x.vBC)),
      grupo("gIBSUF", tag("pIBSUF", p4(x.pIBSUF)), red(x.efetIBSUF), tag("vIBSUF", v2(x.vIBSUF))),
      grupo("gIBSMun", tag("pIBSMun", p4(x.pIBSMun)), red(x.efetIBSMun), tag("vIBSMun", v2(x.vIBSMun))),
      tag("vIBS", v2(x.vIBSUF + x.vIBSMun)),
      grupo("gCBS", tag("pCBS", p4(x.pCBS)), red(x.efetCBS), tag("vCBS", v2(x.vCBS))),
    ),
  );
}

/** Totais do IBS/CBS (IBSCBSTot), depois do ICMSTot. */
export function ibscbsTotXml(itens: ItemCalculado[]): string {
  const com = itens.filter((i) => i.ibscbs);
  if (!com.length) return "";
  const s = (f: (x: NonNullable<ItemCalculado["ibscbs"]>) => number) => com.reduce((t, i) => t + f(i.ibscbs!), 0);
  const uf = s((x) => x.vIBSUF);
  const mun = s((x) => x.vIBSMun);
  const zero = "0.00";
  return grupo(
    "IBSCBSTot",
    tag("vBCIBSCBS", v2(s((x) => x.vBC))),
    grupo(
      "gIBS",
      grupo("gIBSUF", tag("vDif", zero), tag("vDevTrib", zero), tag("vIBSUF", v2(uf))),
      grupo("gIBSMun", tag("vDif", zero), tag("vDevTrib", zero), tag("vIBSMun", v2(mun))),
      tag("vIBS", v2(uf + mun)),
      tag("vCredPres", zero),
      tag("vCredPresCondSus", zero),
    ),
    grupo("gCBS", tag("vDif", zero), tag("vDevTrib", zero), tag("vCBS", v2(s((x) => x.vCBS))), tag("vCredPres", zero), tag("vCredPresCondSus", zero)),
  );
}

/** UFs que exigem o cBenef quando o CST do ICMS tem benefício (tabelas de cBenef de cada SEFAZ). */
export const UF_EXIGE_CBENEF = new Set(["GO", "PR", "RJ", "RS", "SC", "DF"]);
const CST_COM_BENEFICIO = new Set(["20", "30", "40", "41", "50", "51", "70", "90"]);

export function gerarNota(d: DadosNota) {
  const tpEmis = d.tpEmis ?? 1;
  const operacao = d.operacao ?? "venda";
  const destino = d.destino ?? "interna";
  if (d.modelo === 65 && destino !== "interna") throw new ErroNota("NFC-e só para operação dentro do estado");
  if (tpEmis !== 1 && !d.contingencia) throw new ErroNota("emissão em contingência precisa de data e justificativa");
  if (d.contingencia && (d.contingencia.xJust.length < 15 || d.contingencia.xJust.length > 256)) throw new ErroNota("justificativa da contingência precisa ter de 15 a 256 caracteres");
  const erroRegime = conferirTipoRegime(d.emitente.regime, d.emitente.tpRegimeIBSCBS);
  if (erroRegime) throw new ErroNota(erroRegime);
  const calc = calcularNota({ regime: d.emitente.regime, operacao, destino, reforma: d.reforma ?? null, tpRegimeIBSCBS: d.emitente.tpRegimeIBSCBS ?? null, exigeIbscbs: UF_EXIGE_IBSCBS.has(d.emitente.endereco.uf) }, d.itens.map((i) => i.entrada));
  // GO, PR, RJ, RS, SC e DF recusam (rejeição 930) CST com benefício sem o código cBenef: avisa antes de transmitir
  if (UF_EXIGE_CBENEF.has(d.emitente.endereco.uf)) {
    calc.itens.forEach((c, n) => {
      const cst = c.icms.cst;
      if (cst && CST_COM_BENEFICIO.has(cst) && !d.itens[n]!.entrada.perfil.cbenef)
        throw new ErroNota(`"${d.itens[n]!.descricao}" sai com CST ${cst} (redução, isenção ou não incidência) e ${d.emitente.endereco.uf} exige o código de benefício fiscal (cBenef). Informe no modelo tributário do produto (Notas fiscais > Modelos tributários).`);
    });
  }
  const pago = d.pagamentos.reduce((s, p) => s + p.valor, 0);
  const semPagamento = d.pagamentos.length === 1 && d.pagamentos[0]!.tPag === "90";
  if (!semPagamento && pago < calc.totais.vNF) throw new ErroNota(`pagamentos (${v2(pago)}) não cobrem o total da nota (${v2(calc.totais.vNF)})`);
  const troco = semPagamento ? 0 : pago - calc.totais.vNF;

  const [ano, mes] = d.dhEmi.slice(0, 7).split("-").map(Number) as [number, number];
  const cnpj = so(d.emitente.cnpj);
  const chave = montarChave({ uf: d.emitente.endereco.uf, ano, mes, cnpj, modelo: d.modelo, serie: d.serie, numero: d.numero, tpEmis, cNF: d.cNF });
  const homolog = d.ambiente === 2;
  const nfce = d.modelo === 65;

  const ide = grupo(
    "ide",
    tag("cUF", CODIGO_UF[d.emitente.endereco.uf]!),
    tag("cNF", String(d.cNF).padStart(8, "0")),
    tag("natOp", limpar(d.natOp ?? "VENDA", 60)),
    tag("mod", d.modelo),
    tag("serie", d.serie),
    tag("nNF", d.numero),
    tag("dhEmi", d.dhEmi),
    nfce ? "" : tag("dhSaiEnt", d.dhEmi),
    tag("tpNF", operacao === "devolucao_venda" ? 0 : 1),
    tag("idDest", calc.idDest),
    tag("cMunFG", d.emitente.endereco.cMun),
    tag("tpImp", nfce ? 4 : 1),
    tag("tpEmis", tpEmis),
    tag("cDV", chave.slice(-1)),
    tag("tpAmb", d.ambiente),
    tag("finNFe", d.finNFe ?? 1),
    tag("indFinal", nfce || !d.destinatario?.ie ? 1 : 0),
    tag("indPres", d.indPres ?? (nfce ? 1 : 0)),
    (d.indPres ?? (nfce ? 1 : 0)) === 0 ? "" : tag("indIntermed", 0),
    tag("procEmi", 0),
    tag("verProc", d.verProc ?? "Caixai 0.1"),
    d.contingencia ? tag("dhCont", d.contingencia.dhCont) + tag("xJust", limpar(d.contingencia.xJust, 256)) : "",
    ...(d.referencias ?? []).map((r) => grupo("NFref", tag("refNFe", r))),
  );

  const emit = grupo(
    "emit",
    tag("CNPJ", cnpj),
    tag("xNome", limpar(d.emitente.razao, 60)),
    tag("xFant", d.emitente.fantasia ? limpar(d.emitente.fantasia, 60) : null),
    endereco("enderEmit", d.emitente.endereco),
    tag("IE", so(d.emitente.ie) || "ISENTO"),
    tag("CRT", CRT[d.emitente.regime]),
    tag("tpRegimeIBSCBS", d.emitente.tpRegimeIBSCBS ?? null),
  );

  let dest = "";
  const de = d.destinatario;
  if (de && (de.cpf || de.cnpj)) {
    dest = grupo(
      "dest",
      de.cnpj ? tag("CNPJ", so(de.cnpj)) : tag("CPF", so(de.cpf!)),
      tag("xNome", homolog ? NOME_HOMOLOGACAO : de.nome ? limpar(de.nome, 60) : null),
      de.endereco ? endereco("enderDest", de.endereco) : "",
      tag("indIEDest", de.indIEDest ?? 9),
      de.indIEDest === 1 ? tag("IE", so(de.ie ?? "")) : "",
      tag("email", de.email ?? null),
    );
  } else if (!nfce) throw new ErroNota("NF-e precisa de destinatário");

  const det = d.itens
    .map((it, n) => {
      const c = calc.itens[n]!;
      const gtin = it.gtin && /^\d{8,14}$/.test(it.gtin) ? it.gtin : "SEM GTIN";
      const xProd = homolog && nfce && n === 0 ? TEXTO_HOMOLOGACAO : limpar(it.descricao);
      const un = limpar(it.unidade, 6).toUpperCase();
      const vUn = (it.entrada.valor_unitario / 100).toFixed(2);
      const prod = grupo(
        "prod",
        tag("cProd", limpar(it.codigo, 60)),
        tag("cEAN", gtin),
        tag("xProd", xProd),
        tag("NCM", it.entrada.ncm),
        tag("CEST", it.entrada.cest ?? null),
        tag("cBenef", it.entrada.perfil.cbenef ?? null),
        tag("CFOP", c.cfop),
        tag("uCom", un),
        tag("qCom", q4(it.entrada.quantidade)),
        tag("vUnCom", vUn),
        tag("vProd", v2(c.vProd)),
        tag("cEANTrib", gtin),
        tag("uTrib", un),
        tag("qTrib", q4(it.entrada.quantidade)),
        tag("vUnTrib", vUn),
        c.vFrete ? tag("vFrete", v2(c.vFrete)) : "",
        c.vDesc ? tag("vDesc", v2(c.vDesc)) : "",
        c.vOutro ? tag("vOutro", v2(c.vOutro)) : "",
        tag("indTot", 1),
        // rastro e med vêm depois de indTot (leiaute 4.00): lote/validade do medicamento e registro ANVISA + PMC
        (it.lotes ?? []).slice(0, 500).map((l) => grupo("rastro", tag("nLote", limpar(l.lote, 20)), tag("qLote", (l.quantidade / 1000).toFixed(3)), tag("dFab", l.fabricacao), tag("dVal", l.validade))).join(""),
        it.medicamento
          ? grupo(
              "med",
              tag("cProdANVISA", /^\d{13}$/.test(it.medicamento.registro ?? "") ? it.medicamento.registro : "ISENTO"),
              /^\d{13}$/.test(it.medicamento.registro ?? "") ? "" : tag("xMotivoIsencao", "Produto sem registro na ANVISA informado no cadastro"),
              tag("vPMC", ((it.medicamento.pmc ?? it.entrada.valor_unitario) / 100).toFixed(2)),
            )
          : "",
      );
      const ipi = c.ipi ? grupo("IPI", tag("cEnq", "999"), grupo("IPITrib", tag("CST", c.ipi.cst), tag("vBC", v2(c.ipi.vBC)), tag("pIPI", p2(c.ipi.pIPI)), tag("vIPI", v2(c.ipi.vIPI)))) : "";
      const imposto = grupo("imposto", c.vTotTrib ? tag("vTotTrib", v2(c.vTotTrib)) : "", grupo("ICMS", icmsXml(c.icms)), ipi, pisCofinsXml("PIS", c.pis), pisCofinsXml("COFINS", c.cofins), ibscbsXml(c.ibscbs));
      return `<det nItem="${n + 1}">${prod}${imposto}${tag("infAdProd", it.infAdProd ? limpar(it.infAdProd, 500) : null)}</det>`;
    })
    .join("");

  const t = calc.totais;
  const total = grupo(
    "total",
    grupo(
      "ICMSTot",
      tag("vBC", v2(t.vBC)),
      tag("vICMS", v2(t.vICMS)),
      tag("vICMSDeson", "0.00"),
      tag("vFCP", "0.00"),
      tag("vBCST", v2(t.vBCST)),
      tag("vST", v2(t.vST)),
      tag("vFCPST", "0.00"),
      tag("vFCPSTRet", "0.00"),
      tag("vProd", v2(t.vProd)),
      tag("vFrete", v2(t.vFrete)),
      tag("vSeg", "0.00"),
      tag("vDesc", v2(t.vDesc)),
      tag("vII", "0.00"),
      tag("vIPI", v2(t.vIPI)),
      tag("vIPIDevol", "0.00"),
      tag("vPIS", v2(t.vPIS)),
      tag("vCOFINS", v2(t.vCOFINS)),
      tag("vOutro", v2(t.vOutro)),
      tag("vNF", v2(t.vNF)),
      t.vTotTrib ? tag("vTotTrib", v2(t.vTotTrib)) : "",
    ),
    ibscbsTotXml(calc.itens),
  );

  const tr = d.modelo === 55 ? d.transporte : null;
  const kg = (g: number | null | undefined) => (g ? (g / 1000).toFixed(3) : null);
  const ta = tr?.transportadora;
  const vei = tr?.veiculo && destino === "interna" ? tr.veiculo : null;
  const vol = tr?.volumes;
  const transp = grupo(
    "transp",
    tag("modFrete", d.modFrete ?? 9),
    ta
      ? grupo(
          "transporta",
          ta.cnpj ? tag("CNPJ", ta.cnpj) : ta.cpf ? tag("CPF", ta.cpf) : "",
          tag("xNome", limpar(ta.nome, 60)),
          tag("IE", (ta.ie ?? "").replace(/\D/g, "") || null),
          tag("xEnder", ta.endereco ? limpar(ta.endereco, 60) : null),
          tag("xMun", ta.municipio ? limpar(ta.municipio, 60) : null),
          tag("UF", ta.uf ?? null),
        )
      : "",
    vei ? grupo("veicTransp", tag("placa", vei.placa.replace(/[^A-Z0-9]/gi, "").toUpperCase()), tag("UF", vei.uf), tag("RNTC", vei.rntc ?? null)) : "",
    vol && (vol.quantidade || vol.pesoBrutoG || vol.pesoLiquidoG) ? grupo("vol", tag("qVol", vol.quantidade ?? null), tag("esp", vol.especie ? limpar(vol.especie, 60) : null), tag("pesoL", kg(vol.pesoLiquidoG)), tag("pesoB", kg(vol.pesoBrutoG))) : "",
  );
  const pag = grupo(
    "pag",
    ...d.pagamentos.map((p) =>
      grupo(
        "detPag",
        tag("tPag", p.tPag),
        p.tPag === "99" ? tag("xPag", limpar(p.descricao ?? "Outros", 60)) : "",
        tag("vPag", v2(p.tPag === "90" ? 0 : p.valor)),
        ["03", "04", "17"].includes(p.tPag) ? grupo("card", tag("tpIntegra", 2)) : "",
      ),
    ),
    troco > 0 ? tag("vTroco", v2(troco)) : "",
  );
  const infAdic = d.infCpl ? grupo("infAdic", tag("infCpl", limpar(d.infCpl, 5000))) : "";
  const respTec = d.respTec ? grupo("infRespTec", tag("CNPJ", so(d.respTec.cnpj)), tag("xContato", limpar(d.respTec.contato, 60)), tag("email", d.respTec.email), tag("fone", so(d.respTec.fone))) : "";

  const infNFe = `<infNFe Id="NFe${chave}" versao="4.00">${ide}${emit}${dest}${det}${total}${transp}${pag}${infAdic}${respTec}</infNFe>`;
  return { chave, xml: `<NFe xmlns="${NS_NFE}">${infNFe}</NFe>`, calculo: calc, troco };
}
