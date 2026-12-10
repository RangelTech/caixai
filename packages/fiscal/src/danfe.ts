/**
 * DANFE (NF-e modelo 55) em PDF A4 retrato, a partir do XML autorizado (nfeProc) ou da NF-e assinada.
 * Leiaute simplificado do Manual de Orientação do Contribuinte (anexo II): canhoto, emitente, quadro DANFE,
 * código de barras da chave (Code 128-C), destinatário, cálculo do imposto, transporte, produtos e dados adicionais.
 */
import { PDFDocument, StandardFonts, degrees, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { valorTag } from "./sefaz.js";

// ---------- Code 128 (conjunto C: pares de dígitos) ----------
const PADROES_128 = [
  "212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312", "132212", "221213", "221312", "231212", "112232", "122132", "122231", "113222",
  "123122", "123221", "223211", "221132", "221231", "213212", "223112", "312131", "311222", "321122", "321221", "312212", "322112", "322211", "212123", "212321",
  "232121", "111323", "131123", "131321", "112313", "132113", "132311", "211313", "231113", "231311", "112133", "112331", "132131", "113123", "113321", "133121",
  "313121", "211331", "231131", "213113", "213311", "213131", "311123", "311321", "331121", "312113", "312311", "332111", "314111", "221411", "431111", "111224",
  "111422", "121124", "121421", "141122", "141221", "112214", "112412", "122114", "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111",
  "111242", "121142", "121241", "114212", "124112", "124211", "411212", "421112", "421211", "212141", "214121", "412121", "111143", "111341", "131141", "114113",
  "114311", "411113", "411311", "113141", "114131", "311141", "411131", "211412", "211214", "211232", "2331112",
];

/** Larguras (em módulos) das barras e espaços do Code 128-C, começando por barra. Só dígitos, em quantidade par. */
export function code128C(digitos: string): number[] {
  if (!/^(\d\d)+$/.test(digitos)) throw new Error("Code 128-C precisa de quantidade par de dígitos");
  const valores = [105];
  for (let i = 0; i < digitos.length; i += 2) valores.push(Number(digitos.slice(i, i + 2)));
  const soma = valores.reduce((s, v, i) => s + v * (i === 0 ? 1 : i), 0);
  valores.push(soma % 103, 106);
  return valores.flatMap((v) => [...PADROES_128[v]!].map(Number));
}
export const PADROES_CODE128 = PADROES_128;

// ---------- leitura do XML ----------
const cent = (v: string | null) => (v ? Math.round(Number(v) * 100) : 0);
const des = (t: string | null) => (t ?? "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
const todos = (xml: string, tag: string) => [...xml.matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "g"))].map((m) => m[1]!);

export function dadosDanfe(xml: string) {
  const inf = valorTag(xml, "infNFe");
  const chave = /Id="NFe(\d{44})"/.exec(xml)?.[1];
  if (!inf || !chave) throw new Error("XML sem NF-e");
  const ide = valorTag(inf, "ide")!;
  const emit = valorTag(inf, "emit") ?? "";
  const ee = valorTag(emit, "enderEmit") ?? "";
  const dest = valorTag(inf, "dest") ?? "";
  const ed = valorTag(dest, "enderDest") ?? "";
  const tot = valorTag(inf, "ICMSTot") ?? "";
  const ibs = valorTag(inf, "IBSCBSTot");
  const prot = valorTag(xml, "infProt");
  const end = (e: string) => ({
    logradouro: `${des(valorTag(e, "xLgr"))}, ${valorTag(e, "nro") ?? ""}${valorTag(e, "xCpl") ? ` ${des(valorTag(e, "xCpl"))}` : ""}`,
    bairro: des(valorTag(e, "xBairro")),
    municipio: des(valorTag(e, "xMun")),
    uf: valorTag(e, "UF") ?? "",
    cep: valorTag(e, "CEP") ?? "",
    fone: valorTag(e, "fone") ?? "",
  });
  return {
    chave,
    numero: Number(valorTag(ide, "nNF")),
    serie: Number(valorTag(ide, "serie")),
    natOp: des(valorTag(ide, "natOp")),
    tpNF: valorTag(ide, "tpNF") ?? "1",
    dhEmi: valorTag(ide, "dhEmi") ?? "",
    dhSaiEnt: valorTag(ide, "dhSaiEnt"),
    homologacao: valorTag(ide, "tpAmb") === "2",
    emitente: { nome: des(valorTag(emit, "xNome")), cnpj: valorTag(emit, "CNPJ") ?? "", ie: valorTag(emit, "IE") ?? "", ...end(ee) },
    destinatario: { nome: des(valorTag(dest, "xNome")), doc: valorTag(dest, "CNPJ") ?? valorTag(dest, "CPF") ?? "", ie: valorTag(dest, "IE") ?? "", ...end(ed) },
    totais: {
      vBC: cent(valorTag(tot, "vBC")), vICMS: cent(valorTag(tot, "vICMS")), vBCST: cent(valorTag(tot, "vBCST")), vST: cent(valorTag(tot, "vST")),
      vProd: cent(valorTag(tot, "vProd")), vFrete: cent(valorTag(tot, "vFrete")), vSeg: cent(valorTag(tot, "vSeg")), vDesc: cent(valorTag(tot, "vDesc")),
      vOutro: cent(valorTag(tot, "vOutro")), vIPI: cent(valorTag(tot, "vIPI")), vNF: cent(valorTag(tot, "vNF")), vTotTrib: cent(valorTag(tot, "vTotTrib")),
    },
    /** Reforma (LC 214/2025): totais de IBS e CBS quando a nota traz o grupo IBSCBSTot. */
    ibscbs: ibs
      ? { vBC: cent(valorTag(ibs, "vBCIBSCBS")), vIBSUF: cent(valorTag(ibs, "vIBSUF")), vIBSMun: cent(valorTag(ibs, "vIBSMun")), vIBS: cent(valorTag(valorTag(ibs, "gIBS") ?? "", "vIBS")), vCBS: cent(valorTag(valorTag(ibs, "gCBS") ?? "", "vCBS")) }
      : null,
    modFrete: valorTag(valorTag(inf, "transp") ?? "", "modFrete") ?? "9",
    itens: [...inf.matchAll(/<det\s+nItem="\d+"[^>]*>([\s\S]*?)<\/det>/g)].map((m) => {
      const p = valorTag(m[1]!, "prod") ?? "";
      const icms = valorTag(m[1]!, "ICMS") ?? "";
      const ipi = valorTag(m[1]!, "IPITrib") ?? "";
      return {
        codigo: des(valorTag(p, "cProd")), descricao: des(valorTag(p, "xProd")), ncm: valorTag(p, "NCM") ?? "",
        cst: `${valorTag(icms, "orig") ?? ""}${valorTag(icms, "CST") ?? valorTag(icms, "CSOSN") ?? ""}`, cfop: valorTag(p, "CFOP") ?? "", un: valorTag(p, "uCom") ?? "",
        qtd: Number(valorTag(p, "qCom") ?? 0), vUn: Number(valorTag(p, "vUnCom") ?? 0), vProd: cent(valorTag(p, "vProd")),
        vBC: cent(valorTag(icms, "vBC")), vICMS: cent(valorTag(icms, "vICMS")), vIPI: cent(valorTag(ipi, "vIPI")), pICMS: Number(valorTag(icms, "pICMS") ?? 0), pIPI: Number(valorTag(ipi, "pIPI") ?? 0),
      };
    }),
    duplicatas: todos(inf, "dup").map((d) => ({ numero: valorTag(d, "nDup") ?? "", vencimento: valorTag(d, "dVenc") ?? "", valor: cent(valorTag(d, "vDup")) })),
    infCpl: des(valorTag(valorTag(inf, "infAdic") ?? "", "infCpl")),
    protocolo: prot && valorTag(prot, "nProt") ? `${valorTag(prot, "nProt")} ${dataHora(valorTag(prot, "dhRecbto") ?? "")}`.trim() : null,
  };
}

const dataHora = (iso: string) => (iso.length >= 19 ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)} ${iso.slice(11, 19)}` : "");
const data = (iso: string | null) => (iso && iso.length >= 10 ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "");
const moeda = (c: number) => (c / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const num = (n: number, casas: number) => n.toLocaleString("pt-BR", { minimumFractionDigits: casas, maximumFractionDigits: casas });
const doc = (d: string) => (d.length === 14 ? d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5") : d.length === 11 ? d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4") : d);
const MOD_FRETE: Record<string, string> = { "0": "0-Emitente", "1": "1-Destinatário", "2": "2-Terceiros", "9": "9-Sem frete" };

// ---------- desenho ----------
const MM = 72 / 25.4;
const A4 = { w: 210 * MM, h: 297 * MM };
const MARGEM = 7 * MM;

/** Só caracteres que a fonte padrão (WinAnsi) desenha. */
const seguro = (t: string) => t.replace(/[^\x20-\x7E\xA0-\xFF]/g, "?");

export async function gerarDanfePdf(xml: string): Promise<Uint8Array> {
  const d = dadosDanfe(xml);
  const pdf = await PDFDocument.create();
  pdf.setTitle(`DANFE ${d.numero}`);
  pdf.setProducer("Gesthor");
  const f = await pdf.embedFont(StandardFonts.Helvetica);
  const fb = await pdf.embedFont(StandardFonts.HelveticaBold);
  const L = A4.w - 2 * MARGEM;

  const texto = (pg: PDFPage, t: string, x: number, y: number, tam: number, fonte: PDFFont = f, larg?: number) => {
    let s = seguro(t);
    if (larg) while (s.length > 1 && fonte.widthOfTextAtSize(s, tam) > larg) s = s.slice(0, -1);
    pg.drawText(s, { x, y, size: tam, font: fonte, color: rgb(0, 0, 0) });
  };
  /** Caixa com rótulo pequeno em cima e valor embaixo. y = topo. */
  const campo = (pg: PDFPage, rot: string, val: string, x: number, y: number, w: number, h = 7.5 * MM, alinhar: "e" | "d" = "e", tam = 8) => {
    pg.drawRectangle({ x, y: y - h, width: w, height: h, borderColor: rgb(0, 0, 0), borderWidth: 0.5 });
    texto(pg, rot.toUpperCase(), x + 1.5, y - 6, 5);
    const s = seguro(val);
    const tx = alinhar === "d" ? x + w - 2 - f.widthOfTextAtSize(s, tam) : x + 2;
    texto(pg, s, Math.max(tx, x + 2), y - h + 3, tam, f, w - 4);
  };
  const titulo = (pg: PDFPage, t: string, y: number) => texto(pg, t, MARGEM, y - 7, 6.5, fb);

  const POR_PAGINA_1 = 18;
  const POR_PAGINA = 52;
  const paginas = 1 + Math.max(0, Math.ceil((d.itens.length - POR_PAGINA_1) / POR_PAGINA));
  let item = 0;

  for (let pn = 1; pn <= paginas; pn++) {
    const pg = pdf.addPage([A4.w, A4.h]);
    let y = A4.h - MARGEM;
    const x0 = MARGEM;

    if (d.homologacao) {
      pg.drawText("SEM VALOR FISCAL", { x: 40 * MM, y: 110 * MM, size: 54, font: fb, color: rgb(0.85, 0.85, 0.85), rotate: degrees(35) });
    }

    if (pn === 1) {
      // canhoto
      const hc = 16 * MM;
      pg.drawRectangle({ x: x0, y: y - hc, width: L, height: hc, borderColor: rgb(0, 0, 0), borderWidth: 0.5 });
      texto(pg, `RECEBEMOS DE ${d.emitente.nome.toUpperCase()} OS PRODUTOS E/OU SERVIÇOS CONSTANTES DA NOTA FISCAL ELETRÔNICA INDICADA AO LADO`, x0 + 2, y - 7, 5.5, f, L * 0.78);
      campo(pg, "Data de recebimento", "", x0, y - 8 * MM, L * 0.2, 8 * MM);
      campo(pg, "Identificação e assinatura do recebedor", "", x0 + L * 0.2, y - 8 * MM, L * 0.6, 8 * MM);
      pg.drawRectangle({ x: x0 + L * 0.8, y: y - hc, width: L * 0.2, height: hc, borderColor: rgb(0, 0, 0), borderWidth: 0.5 });
      texto(pg, "NF-e", x0 + L * 0.8 + 18 * MM, y - 6 * MM, 11, fb);
      texto(pg, `Nº ${String(d.numero).padStart(9, "0").replace(/(\d{3})(?=\d)/g, "$1.")}`, x0 + L * 0.8 + 6 * MM, y - 10.5 * MM, 8, fb);
      texto(pg, `Série ${String(d.serie).padStart(3, "0")}`, x0 + L * 0.8 + 14 * MM, y - 14 * MM, 8, fb);
      y -= hc + 3 * MM;
      pg.drawLine({ start: { x: x0, y: y + 1.5 * MM }, end: { x: x0 + L, y: y + 1.5 * MM }, thickness: 0.4, dashArray: [3, 2] });
    }

    // cabeçalho: emitente | DANFE | código de barras
    const hh = 32 * MM;
    const we = L * 0.4;
    const wd = L * 0.16;
    const wb = L - we - wd;
    pg.drawRectangle({ x: x0, y: y - hh, width: we, height: hh, borderColor: rgb(0, 0, 0), borderWidth: 0.5 });
    texto(pg, d.emitente.nome, x0 + 3, y - 9 * MM, 10, fb, we - 6);
    texto(pg, d.emitente.logradouro, x0 + 3, y - 15 * MM, 7.5, f, we - 6);
    texto(pg, `${d.emitente.bairro} - ${d.emitente.cep}`, x0 + 3, y - 19 * MM, 7.5, f, we - 6);
    texto(pg, `${d.emitente.municipio} - ${d.emitente.uf}${d.emitente.fone ? `  Fone: ${d.emitente.fone}` : ""}`, x0 + 3, y - 23 * MM, 7.5, f, we - 6);

    const xd = x0 + we;
    pg.drawRectangle({ x: xd, y: y - hh, width: wd, height: hh, borderColor: rgb(0, 0, 0), borderWidth: 0.5 });
    texto(pg, "DANFE", xd + wd / 2 - fb.widthOfTextAtSize("DANFE", 13) / 2, y - 6 * MM, 13, fb);
    texto(pg, "Documento Auxiliar da", xd + 3, y - 10 * MM, 6);
    texto(pg, "Nota Fiscal Eletrônica", xd + 3, y - 12.5 * MM, 6);
    texto(pg, "0 - ENTRADA", xd + 3, y - 16.5 * MM, 6.5);
    texto(pg, "1 - SAÍDA", xd + 3, y - 19.5 * MM, 6.5);
    pg.drawRectangle({ x: xd + wd - 9 * MM, y: y - 20 * MM, width: 6 * MM, height: 6 * MM, borderColor: rgb(0, 0, 0), borderWidth: 0.5 });
    texto(pg, d.tpNF, xd + wd - 7.3 * MM, y - 18.5 * MM, 10, fb);
    texto(pg, `Nº ${String(d.numero).padStart(9, "0").replace(/(\d{3})(?=\d)/g, "$1.")}`, xd + 3, y - 24.5 * MM, 7.5, fb);
    texto(pg, `SÉRIE ${String(d.serie).padStart(3, "0")}`, xd + 3, y - 27.5 * MM, 7.5, fb);
    texto(pg, `FOLHA ${pn}/${paginas}`, xd + 3, y - 30.5 * MM, 7.5, fb);

    const xb = xd + wd;
    pg.drawRectangle({ x: xb, y: y - hh, width: wb, height: hh, borderColor: rgb(0, 0, 0), borderWidth: 0.5 });
    // código de barras: largura útil ~ wb - 8 mm, altura 11 mm
    const barras = code128C(d.chave);
    const modulos = barras.reduce((s, v) => s + v, 0);
    const m = (wb - 8 * MM) / modulos;
    let bx = xb + 4 * MM;
    barras.forEach((w, i) => {
      if (i % 2 === 0) pg.drawRectangle({ x: bx, y: y - 13 * MM, width: w * m, height: 11 * MM, color: rgb(0, 0, 0) });
      bx += w * m;
    });
    texto(pg, "CHAVE DE ACESSO", xb + 3, y - 16.5 * MM, 5);
    texto(pg, d.chave.replace(/(\d{4})(?=\d)/g, "$1 "), xb + 3, y - 20.5 * MM, 8.5, fb);
    texto(pg, "Consulta de autenticidade no portal nacional da NF-e", xb + 3, y - 25 * MM, 6.5);
    texto(pg, "www.nfe.fazenda.gov.br/portal ou no site da Sefaz Autorizadora", xb + 3, y - 28 * MM, 6.5);
    y -= hh;

    campo(pg, "Natureza da operação", d.natOp, x0, y, we + wd);
    campo(pg, "Protocolo de autorização de uso", d.protocolo ?? (d.homologacao ? "HOMOLOGAÇÃO" : "PENDENTE"), x0 + we + wd, y, wb);
    y -= 7.5 * MM;
    campo(pg, "Inscrição estadual", d.emitente.ie, x0, y, L / 3);
    campo(pg, "Insc. estadual do subst. tributário", "", x0 + L / 3, y, L / 3);
    campo(pg, "CNPJ", doc(d.emitente.cnpj), x0 + (2 * L) / 3, y, L / 3);
    y -= 7.5 * MM;

    if (pn === 1) {
      titulo(pg, "DESTINATÁRIO / REMETENTE", y);
      y -= 9;
      campo(pg, "Nome / razão social", d.destinatario.nome, x0, y, L * 0.6);
      campo(pg, "CNPJ / CPF", doc(d.destinatario.doc), x0 + L * 0.6, y, L * 0.24);
      campo(pg, "Data da emissão", data(d.dhEmi), x0 + L * 0.84, y, L * 0.16);
      y -= 7.5 * MM;
      campo(pg, "Endereço", d.destinatario.logradouro, x0, y, L * 0.48);
      campo(pg, "Bairro / distrito", d.destinatario.bairro, x0 + L * 0.48, y, L * 0.24);
      campo(pg, "CEP", d.destinatario.cep, x0 + L * 0.72, y, L * 0.12);
      campo(pg, "Data da saída", data(d.dhSaiEnt), x0 + L * 0.84, y, L * 0.16);
      y -= 7.5 * MM;
      campo(pg, "Município", d.destinatario.municipio, x0, y, L * 0.4);
      campo(pg, "UF", d.destinatario.uf, x0 + L * 0.4, y, L * 0.06);
      campo(pg, "Fone / fax", d.destinatario.fone, x0 + L * 0.46, y, L * 0.2);
      campo(pg, "Inscrição estadual", d.destinatario.ie, x0 + L * 0.66, y, L * 0.18);
      campo(pg, "Hora da saída", d.dhSaiEnt?.slice(11, 19) ?? "", x0 + L * 0.84, y, L * 0.16);
      y -= 7.5 * MM;

      if (d.duplicatas.length) {
        titulo(pg, "FATURA / DUPLICATAS", y);
        y -= 9;
        const w = L / Math.min(d.duplicatas.length, 6);
        d.duplicatas.slice(0, 6).forEach((dp, i) => campo(pg, `Nº ${dp.numero} · venc. ${data(dp.vencimento)}`, `R$ ${moeda(dp.valor)}`, x0 + i * w, y, w));
        y -= 7.5 * MM;
      }

      titulo(pg, "CÁLCULO DO IMPOSTO", y);
      y -= 9;
      const t = d.totais;
      const l1: [string, number][] = [["Base de cálc. do ICMS", t.vBC], ["Valor do ICMS", t.vICMS], ["Base de cálc. ICMS ST", t.vBCST], ["Valor do ICMS ST", t.vST], ["Valor aprox. tributos", t.vTotTrib], ["Valor total dos produtos", t.vProd]];
      const l2: [string, number][] = [["Valor do frete", t.vFrete], ["Valor do seguro", t.vSeg], ["Desconto", t.vDesc], ["Outras despesas", t.vOutro], ["Valor total do IPI", t.vIPI], ["Valor total da nota", t.vNF]];
      const l3: [string, number][] | null = d.ibscbs
        ? [["Base de cálc. IBS/CBS", d.ibscbs.vBC], ["IBS estadual", d.ibscbs.vIBSUF], ["IBS municipal", d.ibscbs.vIBSMun], ["Valor total do IBS", d.ibscbs.vIBS], ["Valor total da CBS", d.ibscbs.vCBS], ["IBS + CBS", d.ibscbs.vIBS + d.ibscbs.vCBS]]
        : null;
      for (const linha of l3 ? [l1, l2, l3] : [l1, l2]) {
        linha.forEach(([r, v], i) => campo(pg, r, moeda(v), x0 + (i * L) / 6, y, L / 6, 7.5 * MM, "d"));
        y -= 7.5 * MM;
      }

      titulo(pg, "TRANSPORTADOR / VOLUMES TRANSPORTADOS", y);
      y -= 9;
      campo(pg, "Modalidade do frete", MOD_FRETE[d.modFrete] ?? d.modFrete, x0, y, L * 0.3);
      campo(pg, "Razão social", "", x0 + L * 0.3, y, L * 0.7);
      y -= 7.5 * MM;
    }

    // produtos
    titulo(pg, "DADOS DOS PRODUTOS / SERVIÇOS", y);
    y -= 9;
    const cols: [string, number, "e" | "d"][] = [
      ["Código", 0.09, "e"], ["Descrição", 0.265, "e"], ["NCM", 0.065, "e"], ["CST", 0.04, "e"], ["CFOP", 0.045, "e"], ["Un", 0.035, "e"], ["Qtd", 0.065, "d"],
      ["V. unit.", 0.07, "d"], ["V. total", 0.075, "d"], ["BC ICMS", 0.07, "d"], ["V. ICMS", 0.06, "d"], ["V. IPI", 0.05, "d"], ["% ICMS", 0.035, "d"], ["% IPI", 0.035, "d"],
    ];
    let cx = x0;
    const hcab = 5 * MM;
    for (const [n, w] of cols) {
      pg.drawRectangle({ x: cx, y: y - hcab, width: w * L, height: hcab, borderColor: rgb(0, 0, 0), borderWidth: 0.5 });
      texto(pg, n.toUpperCase(), cx + 1.5, y - hcab + 4, 5, fb, w * L - 2);
      cx += w * L;
    }
    y -= hcab;
    const limite = pn === 1 ? POR_PAGINA_1 : POR_PAGINA;
    const hl = 4.2 * MM;
    const inicio = y;
    for (let k = 0; k < limite && item < d.itens.length; k++, item++) {
      const it = d.itens[item]!;
      const vals = [it.codigo, it.descricao, it.ncm, it.cst, it.cfop, it.un, num(it.qtd, 4), num(it.vUn, 2), moeda(it.vProd), moeda(it.vBC), moeda(it.vICMS), moeda(it.vIPI), num(it.pICMS, 2), num(it.pIPI, 2)];
      cx = x0;
      vals.forEach((v, i) => {
        const [, w, al] = cols[i]!;
        const s = seguro(v);
        const tx = al === "d" ? cx + w * L - 1.5 - f.widthOfTextAtSize(s, 6) : cx + 1.5;
        texto(pg, s, Math.max(tx, cx + 1), y - hl + 3.5, 6, f, w * L - 2.5);
        cx += w * L;
      });
      y -= hl;
    }
    // grade das colunas
    pg.drawRectangle({ x: x0, y, width: L, height: inicio - y, borderColor: rgb(0, 0, 0), borderWidth: 0.5 });
    cx = x0;
    for (const [, w] of cols.slice(0, -1)) {
      cx += w * L;
      pg.drawLine({ start: { x: cx, y: inicio }, end: { x: cx, y }, thickness: 0.3 });
    }

    if (pn === paginas) {
      y -= 3 * MM;
      titulo(pg, "DADOS ADICIONAIS", y);
      y -= 9;
      const ha = 24 * MM;
      pg.drawRectangle({ x: x0, y: y - ha, width: L * 0.65, height: ha, borderColor: rgb(0, 0, 0), borderWidth: 0.5 });
      texto(pg, "INFORMAÇÕES COMPLEMENTARES", x0 + 1.5, y - 6, 5);
      const extra = [d.homologacao ? "NF-E EMITIDA EM AMBIENTE DE HOMOLOGAÇÃO - SEM VALOR FISCAL." : "", d.infCpl].filter(Boolean).join(" ");
      const palavras = extra.split(/\s+/);
      let linha = "";
      let ly = y - 12;
      for (const p of palavras) {
        const t2 = linha ? `${linha} ${p}` : p;
        if (f.widthOfTextAtSize(seguro(t2), 6.5) > L * 0.65 - 5) {
          texto(pg, linha, x0 + 2, ly, 6.5);
          ly -= 8;
          linha = p;
          if (ly < y - ha + 4) break;
        } else linha = t2;
      }
      if (linha && ly >= y - ha + 4) texto(pg, linha, x0 + 2, ly, 6.5);
      pg.drawRectangle({ x: x0 + L * 0.65, y: y - ha, width: L * 0.35, height: ha, borderColor: rgb(0, 0, 0), borderWidth: 0.5 });
      texto(pg, "RESERVADO AO FISCO", x0 + L * 0.65 + 1.5, y - 6, 5);
    }
  }
  return pdf.save();
}
