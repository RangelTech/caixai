/**
 * EFD ICMS/IPI (SPED Fiscal) a partir dos XMLs do período: notas emitidas (saídas: NF-e 55 e NFC-e 65) e notas de
 * compra lançadas (entradas). Blocos 0, B, C, D, E, G, H, K, 1 e 9, com o que um comércio varejista precisa:
 * participantes, itens das entradas, C100/C170/C190 e a apuração do ICMS (E110).
 *
 * O arquivo é um RASCUNHO PARA O CONTADOR: precisa passar no PVA da Receita antes de transmitir, e os ajustes
 * (E111), o código de receita do E116 e o inventário (H) são da escrituração dele.
 */
import { valorTag } from "./sefaz.js";

export const VERSAO_LEIAUTE_EFD = "020"; // leiaute vigente em 2026 (conferir no PVA a cada ano)

export interface EmpresaEfd {
  nome: string;
  fantasia?: string | null;
  cnpj: string;
  uf: string;
  ie: string;
  cMun: string;
  im?: string | null;
  cep: string;
  endereco: string;
  numero: string;
  complemento?: string | null;
  bairro: string;
  fone?: string | null;
  email?: string | null;
  /** A, B ou C (o contador informa; varejo costuma ser A). */
  perfil?: "A" | "B" | "C";
  /** 0 industrial ou equiparado; 1 outros. */
  atividade?: 0 | 1;
}

export interface ContadorEfd {
  nome: string;
  cpf: string;
  crc: string;
  cnpj?: string | null;
  cep?: string | null;
  endereco?: string | null;
  numero?: string | null;
  bairro?: string | null;
  fone?: string | null;
  email?: string | null;
  cMun?: string | null;
}

export interface DocumentoEfd {
  xml: string;
  /** saída = nota emitida pela empresa; entrada = nota de compra de terceiro. */
  tipo: "saida" | "entrada";
  cancelada?: boolean;
  /** Entrada: nosso item para cada nItem (código, descrição, unidade, NCM, código de barras). */
  itens?: Record<number, { codigo: string; descricao: string; unidade: string; ncm?: string | null; ean?: string | null; cest?: string | null }>;
  /** Entrada: data de entrada (AAAA-MM-DD); padrão = emissão. */
  dataEntrada?: string;
}

/** Faixa de numeração inutilizada na SEFAZ (entra no mês da inutilização). */
export interface InutilizadaFiscal {
  modelo: 55 | 65;
  serie: number;
  inicio: number;
  fim: number;
  /** AAAA-MM-DD da homologação. */
  data: string;
}

export interface EntradaEfd {
  empresa: EmpresaEfd;
  contador: ContadorEfd | null;
  /** AAAA-MM-DD */
  de: string;
  ate: string;
  documentos: DocumentoEfd[];
  /** Saldo credor do mês anterior (centavos). */
  saldoCredorAnterior?: number;
  inutilizadas?: InutilizadaFiscal[];
}

const so = (t: string | null | undefined) => (t ?? "").replace(/\D/g, "");
const dt = (iso: string) => (iso ? `${iso.slice(8, 10)}${iso.slice(5, 7)}${iso.slice(0, 4)}` : "");
const v = (c: number) => (c / 100).toFixed(2).replace(".", ",");
const q = (n: number) => String(Number(n.toFixed(5))).replace(".", ",");
const pct = (n: number) => (n ? n.toFixed(2).replace(".", ",") : "0");
const cent = (t: string | null) => (t ? Math.round(Number(t) * 100) : 0);
/** Campo de texto: sem barra vertical nem quebra de linha. */
const tx = (t: string | null | undefined) => (t ?? "").replace(/[|\r\n]/g, " ").trim();

/** CFOP da entrada a partir do da saída do fornecedor (o contador revisa os casos especiais). */
export function cfopEntrada(cfopSaida: string): string {
  const d = cfopSaida[0];
  const pre = d === "5" ? "1" : d === "6" ? "2" : d === "7" ? "3" : d!;
  const fim = cfopSaida.slice(1);
  if (["101", "102", "103", "104", "105", "106"].includes(fim)) return `${pre}102`;
  if (["401", "403", "405"].includes(fim)) return `${pre}403`;
  return pre + fim;
}

export interface Item {
  n: number;
  cProd: string;
  xProd: string;
  ncm: string;
  cest: string;
  cfop: string;
  un: string;
  qtd: number;
  vProd: number;
  vDesc: number;
  vFrete: number;
  vSeg: number;
  vOutro: number;
  cst: string;
  vBC: number;
  pICMS: number;
  vICMS: number;
  vBCST: number;
  pST: number;
  vST: number;
  vIPI: number;
  pRedBC: number;
  ean: string;
}

export function lerItens(inf: string): Item[] {
  return [...inf.matchAll(/<det\s+nItem="(\d+)"[^>]*>([\s\S]*?)<\/det>/g)].map((m) => {
    const d = m[2]!;
    const p = valorTag(d, "prod") ?? "";
    const icms = valorTag(d, "ICMS") ?? "";
    const ipi = valorTag(d, "IPITrib") ?? "";
    const csosn = valorTag(icms, "CSOSN");
    return {
      n: Number(m[1]),
      cProd: valorTag(p, "cProd") ?? "",
      xProd: valorTag(p, "xProd") ?? "",
      ncm: valorTag(p, "NCM") ?? "",
      cest: valorTag(p, "CEST") ?? "",
      cfop: valorTag(p, "CFOP") ?? "",
      un: (valorTag(p, "uCom") ?? "UN").toUpperCase(),
      qtd: Number(valorTag(p, "qCom") ?? 0),
      vProd: cent(valorTag(p, "vProd")),
      vDesc: cent(valorTag(p, "vDesc")),
      vFrete: cent(valorTag(p, "vFrete")),
      vSeg: cent(valorTag(p, "vSeg")),
      vOutro: cent(valorTag(p, "vOutro")),
      cst: `${valorTag(icms, "orig") ?? "0"}${csosn ?? valorTag(icms, "CST") ?? "00"}`,
      vBC: cent(valorTag(icms, "vBC")),
      pICMS: Number(valorTag(icms, "pICMS") ?? 0),
      vICMS: cent(valorTag(icms, "vICMS")),
      vBCST: cent(valorTag(icms, "vBCST")),
      pST: Number(valorTag(icms, "pICMSST") ?? 0),
      vST: cent(valorTag(icms, "vICMSST")),
      vIPI: cent(valorTag(ipi, "vIPI")),
      pRedBC: Number(valorTag(icms, "pRedBC") ?? 0),
      ean: valorTag(p, "cEAN") ?? "",
    };
  });
}

export function gerarEfd(e: EntradaEfd): string {
  const linhas: string[] = [];
  const reg = (...campos: (string | number | null | undefined)[]) => linhas.push(`|${campos.map((c) => (c === null || c === undefined ? "" : String(c))).join("|")}|`);
  const emp = e.empresa;
  const cnpjEmp = so(emp.cnpj);

  // ---- leitura dos documentos ----
  const participantes = new Map<string, { nome: string; cnpj: string; cpf: string; ie: string; cMun: string; end: string; nro: string; cpl: string; bairro: string }>();
  const itens0200 = new Map<string, { descricao: string; unidade: string; ncm: string; ean: string; cest: string }>();
  const unidades = new Set<string>();
  const docs = e.documentos.map((d) => {
    const inf = valorTag(d.xml, "infNFe") ?? "";
    const ide = valorTag(inf, "ide") ?? "";
    const chave = /Id="NFe(\d{44})"/.exec(d.xml)?.[1] ?? "";
    const tot = valorTag(inf, "ICMSTot") ?? "";
    const outro = d.tipo === "entrada" ? (valorTag(inf, "emit") ?? "") : (valorTag(inf, "dest") ?? "");
    const doc = so(valorTag(outro, "CNPJ") ?? valorTag(outro, "CPF"));
    const modelo = valorTag(ide, "mod") ?? "55";
    let codPart = "";
    // NFC-e não tem participante; NF-e tem (emitente da compra ou destinatário da venda)
    if (doc && modelo === "55") {
      codPart = doc;
      if (!participantes.has(doc)) {
        const en = valorTag(outro, d.tipo === "entrada" ? "enderEmit" : "enderDest") ?? "";
        participantes.set(doc, {
          nome: valorTag(outro, "xNome") ?? "", cnpj: doc.length === 14 ? doc : "", cpf: doc.length === 11 ? doc : "", ie: so(valorTag(outro, "IE")),
          cMun: valorTag(en, "cMun") ?? "", end: valorTag(en, "xLgr") ?? "", nro: valorTag(en, "nro") ?? "", cpl: valorTag(en, "xCpl") ?? "", bairro: valorTag(en, "xBairro") ?? "",
        });
      }
    }
    const its = lerItens(inf);
    if (d.tipo === "entrada" && !d.cancelada) {
      for (const it of its) {
        const nosso = d.itens?.[it.n];
        const cod = nosso?.codigo ?? it.cProd;
        const un = (nosso?.unidade ?? it.un).toUpperCase();
        unidades.add(un);
        unidades.add(it.un);
        if (!itens0200.has(cod)) itens0200.set(cod, { descricao: nosso?.descricao ?? it.xProd, unidade: un, ncm: nosso?.ncm ?? it.ncm, ean: nosso?.ean ?? (/^\d{8,14}$/.test(it.ean) ? it.ean : ""), cest: nosso?.cest ?? it.cest });
      }
    }
    return { d, ide, chave, tot, modelo, codPart, its, serie: valorTag(ide, "serie") ?? "", numero: valorTag(ide, "nNF") ?? "", emissao: (valorTag(ide, "dhEmi") ?? "").slice(0, 10) };
  });

  // ---- bloco 0 ----
  reg("0000", VERSAO_LEIAUTE_EFD, "0", dt(e.de), dt(e.ate), tx(emp.nome), cnpjEmp, "", emp.uf, so(emp.ie), emp.cMun, tx(emp.im), "", emp.perfil ?? "A", emp.atividade ?? 1);
  reg("0001", "0");
  reg("0005", tx(emp.fantasia ?? emp.nome), so(emp.cep), tx(emp.endereco), tx(emp.numero), tx(emp.complemento), tx(emp.bairro), so(emp.fone), "", tx(emp.email));
  if (e.contador) {
    const c = e.contador;
    reg("0100", tx(c.nome), so(c.cpf), tx(c.crc), so(c.cnpj), so(c.cep), tx(c.endereco), tx(c.numero), "", tx(c.bairro), so(c.fone), "", tx(c.email), c.cMun ?? "");
  }
  for (const [cod, p] of [...participantes.entries()].sort()) reg("0150", cod, tx(p.nome), "1058", p.cnpj, p.cpf, p.ie, p.cMun, "", tx(p.end), tx(p.nro), tx(p.cpl), tx(p.bairro));
  for (const u of [...unidades].sort()) reg("0190", u, u === "UN" ? "Unidade" : u === "KG" ? "Quilograma" : u === "CX" ? "Caixa" : u);
  for (const [cod, i] of [...itens0200.entries()].sort()) reg("0200", tx(cod), tx(i.descricao), i.ean, "", i.unidade, "00", i.ncm, "", i.ncm.slice(0, 2), "", "", i.cest);
  reg("0990", linhas.length + 1);

  // ---- bloco B (só DF) ----
  const iniB = linhas.length;
  reg("B001", "1");
  reg("B990", linhas.length - iniB + 1);

  // ---- bloco C ----
  const iniC = linhas.length;
  const validos = docs.filter((x) => x.chave);
  const inut = e.inutilizadas ?? [];
  void inut;
  reg("C001", validos.length ? "0" : "1");
  let debitos = 0;
  let creditos = 0;
  for (const x of validos) {
    const entrada = x.d.tipo === "entrada";
    if (x.d.cancelada) {
      // documento cancelado: só identificação
      reg("C100", entrada ? "0" : "1", entrada ? "1" : "0", "", x.modelo, "02", x.serie, x.numero, x.chave, "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "");
      continue;
    }
    const t = x.tot;
    const vFrete = cent(valorTag(t, "vFrete"));
    reg(
      "C100", entrada ? "0" : "1", entrada ? "1" : "0", x.codPart, x.modelo, "00", x.serie, x.numero, x.chave, dt(x.emissao), dt(entrada ? (x.d.dataEntrada ?? x.emissao) : x.emissao),
      v(cent(valorTag(t, "vNF"))), "0", v(cent(valorTag(t, "vDesc"))), "0,00", v(cent(valorTag(t, "vProd"))), vFrete ? "0" : "9", v(vFrete), v(cent(valorTag(t, "vSeg"))), v(cent(valorTag(t, "vOutro"))),
      v(cent(valorTag(t, "vBC"))), v(cent(valorTag(t, "vICMS"))),
      // NFC-e (modelo 65): o Guia manda deixar em branco ST, IPI, PIS e COFINS (o PVA recusa valor, mesmo zero)
      ...(x.modelo === "65" ? ["", "", "", "", "", "", ""] : [v(cent(valorTag(t, "vBCST"))), v(cent(valorTag(t, "vST"))), v(cent(valorTag(t, "vIPI"))), v(cent(valorTag(t, "vPIS"))), v(cent(valorTag(t, "vCOFINS"))), "", ""]),
    );
    // C170: itens das entradas (das saídas próprias com NF-e não se informa)
    if (entrada) {
      for (const it of x.its) {
        const nosso = x.d.itens?.[it.n];
        reg(
          "C170", it.n, tx(nosso?.codigo ?? it.cProd), "", q(it.qtd), it.un, v(it.vProd), v(it.vDesc), "0", it.cst, cfopEntrada(it.cfop), "", v(it.vBC), pct(it.pICMS), v(it.vICMS),
          v(it.vBCST), pct(it.pST), v(it.vST), "0", "", "", "", "", v(it.vIPI), "", "", "", "", "", "", "", "", "", "", "", "", "", "",
        );
      }
    }
    // C190: totais por CST, CFOP e alíquota
    const grupos = new Map<string, { cst: string; cfop: string; aliq: number; opr: number; bc: number; icms: number; bcst: number; st: number; red: number; ipi: number }>();
    for (const it of x.its) {
      const cfop = entrada ? cfopEntrada(it.cfop) : it.cfop;
      const k = `${it.cst}|${cfop}|${it.pICMS}`;
      const g = grupos.get(k) ?? { cst: it.cst, cfop, aliq: it.pICMS, opr: 0, bc: 0, icms: 0, bcst: 0, st: 0, red: 0, ipi: 0 };
      g.opr += it.vProd - it.vDesc + it.vFrete + it.vSeg + it.vOutro + it.vST + it.vIPI;
      g.bc += it.vBC;
      g.icms += it.vICMS;
      g.bcst += it.vBCST;
      g.st += it.vST;
      g.red += it.pRedBC ? it.vProd - it.vDesc - it.vBC : 0;
      g.ipi += it.vIPI;
      grupos.set(k, g);
    }
    for (const g of [...grupos.values()].sort((a, b) => (a.cst + a.cfop).localeCompare(b.cst + b.cfop))) {
      reg("C190", g.cst, g.cfop, pct(g.aliq), v(g.opr), v(g.bc), v(g.icms), v(g.bcst), v(g.st), v(g.red), v(g.ipi), "");
      if (entrada) creditos += g.icms;
      else debitos += g.icms;
    }
  }
  // numeração inutilizada NÃO entra no C100: o PVA 6.2.0 (leiaute 020) recusa COD_SIT 05 ("valor diferente dos válidos");
  // a inutilização já está na SEFAZ. Medido no PVA oficial em 27/11/2026.
  reg("C990", linhas.length - iniC + 1);

  // ---- bloco D (sem transporte/comunicação) ----
  const iniD = linhas.length;
  reg("D001", "1");
  reg("D990", linhas.length - iniD + 1);

  // ---- bloco E: apuração do ICMS ----
  const iniE = linhas.length;
  reg("E001", "0");
  reg("E100", dt(e.de), dt(e.ate));
  const anterior = e.saldoCredorAnterior ?? 0;
  const saldo = debitos - creditos - anterior;
  const recolher = Math.max(saldo, 0);
  const transportar = Math.max(-saldo, 0);
  reg("E110", v(debitos), "0,00", "0,00", "0,00", v(creditos), "0,00", "0,00", "0,00", v(anterior), v(recolher), "0,00", v(recolher), v(transportar), "0,00");
  reg("E990", linhas.length - iniE + 1);

  // ---- blocos G, H, K: sem movimento (CIAP, inventário e produção ficam com o contador) ----
  for (const b of ["G", "H", "K"]) {
    const ini = linhas.length;
    reg(`${b}001`, "1");
    reg(`${b}990`, linhas.length - ini + 1);
  }

  // ---- bloco 1 ----
  const ini1 = linhas.length;
  reg("1001", "0");
  reg("1010", "N", "N", "N", "N", "N", "N", "N", "N", "N", "N", "N", "N", "N");
  reg("1990", linhas.length - ini1 + 1);

  // ---- bloco 9: contagens ----
  const contagem = new Map<string, number>();
  for (const l of linhas) {
    const r = l.split("|")[1]!;
    contagem.set(r, (contagem.get(r) ?? 0) + 1);
  }
  const regs9 = [...contagem.keys()];
  const qtd9900 = regs9.length + 4; // + 9001, 9900, 9990, 9999
  const ini9 = linhas.length;
  reg("9001", "0");
  for (const r of regs9) reg("9900", r, contagem.get(r));
  reg("9900", "9001", 1);
  reg("9900", "9900", qtd9900);
  reg("9900", "9990", 1);
  reg("9900", "9999", 1);
  reg("9990", linhas.length - ini9 + 2);
  reg("9999", linhas.length + 1);
  return linhas.join("\r\n") + "\r\n";
}
