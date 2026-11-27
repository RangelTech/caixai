/**
 * Arquivo do Sintegra (Convênio ICMS 57/95, leiaute com registros de 126 posições) a partir dos XMLs do período:
 * 10 e 11 (empresa), 50 (nota por CFOP e alíquota), 54 (itens), 75 (produtos) e 90 (totais).
 * Só NF-e modelo 55 entra (a NFC-e não vai para o Sintegra). Rascunho para o contador validar no programa da UF.
 */
import { cfopEntrada, lerItens, type DocumentoEfd, type InutilizadaFiscal, type EmpresaEfd } from "./sped.js";
import { valorTag } from "./sefaz.js";

const so = (t: string | null | undefined) => (t ?? "").replace(/\D/g, "");
/** Campo numérico: zeros à esquerda, cortando o excesso pela esquerda. */
export const num = (v: number | string, tam: number) => String(typeof v === "number" ? Math.max(0, Math.round(v)) : so(v)).padStart(tam, "0").slice(-tam);
/** Campo alfanumérico: sem acento, maiúsculo, espaços à direita. */
export const alfa = (t: string | null | undefined, tam: number) =>
  (t ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\x20-\x7E]/g, " ")
    .toUpperCase()
    .slice(0, tam)
    .padEnd(tam, " ");
const data = (iso: string) => iso.slice(0, 10).replace(/-/g, "");

export interface EntradaSintegra {
  empresa: EmpresaEfd & { municipio: string; contato?: string | null };
  /** AAAA-MM-DD */
  de: string;
  ate: string;
  documentos: DocumentoEfd[];
  inutilizadas?: InutilizadaFiscal[];
}

export function gerarSintegra(e: EntradaSintegra): string {
  const linhas: string[] = [];
  const emp = e.empresa;
  const add = (l: string) => {
    if (l.length !== 126) throw new Error(`registro ${l.slice(0, 2)} com ${l.length} posições`);
    linhas.push(l);
  };

  // 10: mestre do estabelecimento (convênio 3 = leiaute atual; natureza 3 = totalidade; finalidade 1 = normal)
  add(`10${num(emp.cnpj, 14)}${alfa(so(emp.ie) || "ISENTO", 14)}${alfa(emp.nome, 35)}${alfa(emp.municipio, 30)}${alfa(emp.uf, 2)}${num(0, 10)}${data(e.de)}${data(e.ate)}331`);
  // 11: dados complementares
  add(`11${alfa(emp.endereco, 34)}${num(so(emp.numero) || "0", 5)}${alfa(emp.complemento, 22)}${alfa(emp.bairro, 15)}${num(emp.cep, 8)}${alfa(emp.contato ?? emp.nome, 28)}${num(so(emp.fone) || "0", 12)}`);

  const produtos = new Map<string, { ncm: string; descricao: string; unidade: string; aliq: number }>();
  // o validador exige os registros agrupados por tipo (todos os 50, depois os 54, ...): junta e grava no fim
  const regs50: string[] = [];
  const regs54: string[] = [];
  let r50 = 0;
  let r54 = 0;
  for (const d of e.documentos) {
    const inf = valorTag(d.xml, "infNFe") ?? "";
    const ide = valorTag(inf, "ide") ?? "";
    if (valorTag(ide, "mod") !== "55") continue;
    const entrada = d.tipo === "entrada";
    const outro = entrada ? (valorTag(inf, "emit") ?? "") : (valorTag(inf, "dest") ?? "");
    const end = valorTag(outro, entrada ? "enderEmit" : "enderDest") ?? "";
    const doc = so(valorTag(outro, "CNPJ") ?? valorTag(outro, "CPF"));
    const ie = so(valorTag(outro, "IE")) || "ISENTO";
    const uf = valorTag(end, "UF") ?? emp.uf;
    const serie = valorTag(ide, "serie") ?? "1";
    const numero = valorTag(ide, "nNF") ?? "0";
    const dataDoc = entrada ? (d.dataEntrada ?? (valorTag(ide, "dhEmi") ?? "")) : (valorTag(ide, "dhEmi") ?? "");
    const its = lerItens(inf);
    const sit = d.cancelada ? "S" : "N";

    // 50: um por CFOP + alíquota
    const grupos = new Map<string, { cfop: string; aliq: number; total: number; bc: number; icms: number; isenta: number; outras: number }>();
    for (const it of its) {
      const cfop = entrada ? cfopEntrada(it.cfop) : it.cfop;
      const k = `${cfop}|${it.pICMS}`;
      const g = grupos.get(k) ?? { cfop, aliq: it.pICMS, total: 0, bc: 0, icms: 0, isenta: 0, outras: 0 };
      const valor = it.vProd - it.vDesc + it.vFrete + it.vSeg + it.vOutro + it.vST + it.vIPI;
      g.total += valor;
      g.bc += it.vBC;
      g.icms += it.vICMS;
      // sem base: isenta (CST 40/41) ou outras (ST, Simples)
      if (!it.vBC) {
        if (/^\d(40|41)$/.test(it.cst)) g.isenta += valor;
        else g.outras += valor;
      }
      grupos.set(k, g);
    }
    for (const g of grupos.values()) {
      regs50.push(
        `50${num(doc, 14)}${alfa(ie, 14)}${data(dataDoc)}${alfa(uf, 2)}55${alfa(serie, 3)}${num(numero, 6)}${num(g.cfop, 4)}${entrada ? "T" : "P"}` +
          `${num(d.cancelada ? 0 : g.total, 13)}${num(d.cancelada ? 0 : g.bc, 13)}${num(d.cancelada ? 0 : g.icms, 13)}${num(d.cancelada ? 0 : g.isenta, 13)}${num(d.cancelada ? 0 : g.outras, 13)}${num(Math.round(g.aliq * 100), 4)}${sit}`,
      );
      r50++;
    }
    if (d.cancelada) continue;

    // 54: itens
    for (const it of its) {
      const nosso = entrada ? d.itens?.[it.n] : undefined;
      const cod = nosso?.codigo ?? it.cProd;
      const cfop = entrada ? cfopEntrada(it.cfop) : it.cfop;
      // CST de 3 dígitos (origem + CST); CSOSN do Simples vira origem + 90
      const cst = it.cst.length === 4 ? `${it.cst[0]}90` : it.cst.padStart(3, "0");
      regs54.push(
        `54${num(doc, 14)}55${alfa(serie, 3)}${num(numero, 6)}${num(cfop, 4)}${cst}${num(it.n, 3)}${alfa(cod, 14)}${num(Math.round(it.qtd * 1000), 11)}` +
          `${num(it.vProd, 12)}${num(it.vDesc, 12)}${num(it.vBC, 12)}${num(it.vBCST, 12)}${num(it.vIPI, 12)}${num(Math.round(it.pICMS * 100), 4)}`,
      );
      r54++;
      if (!produtos.has(cod)) produtos.set(cod, { ncm: nosso?.ncm ?? it.ncm, descricao: nosso?.descricao ?? it.xProd, unidade: nosso?.unidade ?? it.un, aliq: it.pICMS });
    }
  }

  // 50 da numeração inutilizada de NF-e (situação 4): do próprio emitente, valores zerados
  for (const f of e.inutilizadas ?? []) {
    if (f.modelo !== 55) continue;
    for (let nn = f.inicio; nn <= f.fim; nn++) {
      regs50.push(`50${num(emp.cnpj, 14)}${alfa(so(emp.ie) || "ISENTO", 14)}${data(f.data)}${alfa(emp.uf, 2)}55${alfa(String(f.serie), 3)}${num(nn, 6)}${num(0, 4)}P${num(0, 13)}${num(0, 13)}${num(0, 13)}${num(0, 13)}${num(0, 13)}${num(0, 4)}4`);
      r50++;
    }
  }

  // 50 em ordem de data e número; 54 na ordem dos documentos
  regs50.sort((x, y) => x.slice(30, 38).localeCompare(y.slice(30, 38)) || x.slice(45, 51).localeCompare(y.slice(45, 51)));
  for (const l of regs50) add(l);
  for (const l of regs54) add(l);

  // 75: produtos citados nos 54
  for (const [cod, p] of [...produtos.entries()].sort()) {
    add(`75${data(e.de)}${data(e.ate)}${alfa(cod, 14)}${alfa(p.ncm, 8)}${alfa(p.descricao, 53)}${alfa(p.unidade, 6)}${num(0, 5)}${num(Math.round(p.aliq * 100), 4)}${num(0, 5)}${num(0, 13)}`);
  }

  // 90: totais por tipo + total geral (99), contando o próprio 90
  const totais: [string, number][] = [];
  if (r50) totais.push(["50", r50]);
  if (r54) totais.push(["54", r54]);
  if (produtos.size) totais.push(["75", produtos.size]);
  const porLinha = 9;
  const pares = [...totais, ["99", 0] as [string, number]];
  const qtd90 = Math.ceil(pares.length / porLinha);
  pares[pares.length - 1]![1] = linhas.length + qtd90;
  for (let i = 0; i < qtd90; i++) {
    const corpo = pares
      .slice(i * porLinha, (i + 1) * porLinha)
      .map(([t, n]) => `${t}${num(n, 8)}`)
      .join("");
    add(`90${num(emp.cnpj, 14)}${alfa(so(emp.ie) || "ISENTO", 14)}${corpo.padEnd(95, " ")}${qtd90}`);
  }
  return linhas.join("\r\n") + "\r\n";
}
