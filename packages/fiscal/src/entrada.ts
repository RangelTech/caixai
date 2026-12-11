/**
 * Leitura da NF-e de compra (XML do fornecedor, nfeProc ou NFe) para dar entrada no estoque e no contas a pagar.
 */
import { chaveValida } from "./chave.js";
import { valorTag } from "./sefaz.js";

export class ErroEntrada extends Error {
  constructor(m: string) {
    super(m);
    this.name = "ErroEntrada";
  }
}

const cent = (v: string | null) => (v ? Math.round(Number(v) * 100) : 0);
const mil = (v: string | null) => (v ? Math.round(Number(v) * 1000) : 0);
const des = (t: string | null) => (t ?? "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&").trim();
const todos = (xml: string, tag: string) => [...xml.matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "g"))].map((m) => m[1]!);

export interface ItemCompra {
  n: number;
  codigo: string;
  ean: string | null;
  descricao: string;
  ncm: string | null;
  cest: string | null;
  cfop: string | null;
  unidade: string;
  /** Milésimos na unidade do fornecedor. */
  quantidade: number;
  /** Total do item (vProd − vDesc + frete + outras + IPI + ST), em centavos: é o custo de verdade. */
  total: number;
  vProd: number;
  vDesc: number;
  /** ICMS destacado (fornecedor do regime normal) ou crédito do Simples (vCredICMSSN): o que o comprador pode creditar, em centavos. */
  creditoIcms: number;
  /** Alíquota do crédito, em centésimos de ponto percentual (1200 = 12%). */
  aliqCredito: number;
  /** Lote e validade do grupo rastro (medicamento, alimento); quantidade em milésimos na unidade da nota. */
  rastros?: { lote: string; quantidade: number; fabricacao: string | null; validade: string | null }[];
}

export interface NotaCompra {
  chave: string;
  modelo: number;
  serie: number;
  numero: number;
  emissao: string;
  emitente: { cnpj: string | null; cpf: string | null; nome: string; fantasia: string | null; ie: string | null };
  destinatario: { cnpj: string | null; cpf: string | null };
  itens: ItemCompra[];
  total: number;
  duplicatas: { numero: string; vencimento: string; valor: number }[];
  autorizada: boolean;
}

export function lerNotaCompra(xml: string): NotaCompra {
  const inf = valorTag(xml, "infNFe");
  const chave = /Id="NFe(\d{44})"/.exec(xml)?.[1];
  if (!inf || !chave || !chaveValida(chave)) throw new ErroEntrada("Esse arquivo não é o XML de uma NF-e.");
  const ide = valorTag(inf, "ide")!;
  const emit = valorTag(inf, "emit") ?? "";
  const dest = valorTag(inf, "dest") ?? "";
  const tot = valorTag(inf, "ICMSTot") ?? "";
  const dets = [...inf.matchAll(/<det\s+nItem="(\d+)"[^>]*>([\s\S]*?)<\/det>/g)].map((m) => ({ n: Number(m[1]), d: m[2]! }));
  const itens = dets.map(({ n, d }) => {
    const p = valorTag(d, "prod") ?? "";
    const imp = valorTag(d, "imposto") ?? "";
    const ean = valorTag(p, "cEAN");
    const vProd = cent(valorTag(p, "vProd"));
    const vDesc = cent(valorTag(p, "vDesc"));
    const extra = cent(valorTag(p, "vFrete")) + cent(valorTag(p, "vSeg")) + cent(valorTag(p, "vOutro")) + cent(valorTag(valorTag(imp, "IPI") ?? "", "vIPI")) + cent(valorTag(imp, "vICMSST"));
    return {
      n,
      codigo: des(valorTag(p, "cProd")),
      ean: ean && /^\d{8,14}$/.test(ean) ? ean : null,
      descricao: des(valorTag(p, "xProd")),
      ncm: valorTag(p, "NCM"),
      cest: valorTag(p, "CEST"),
      cfop: valorTag(p, "CFOP"),
      unidade: des(valorTag(p, "uCom")).toUpperCase(),
      quantidade: mil(valorTag(p, "qCom")),
      total: vProd - vDesc + extra,
      vProd,
      vDesc,
      ...(() => {
        const icms = valorTag(imp, "ICMS") ?? "";
        const cred = cent(valorTag(icms, "vICMS")) || cent(valorTag(icms, "vCredICMSSN"));
        const aliq = Math.round(Number(valorTag(icms, "pICMS") ?? valorTag(icms, "pCredSN") ?? 0) * 100);
        return { creditoIcms: cred, aliqCredito: cred ? aliq : 0 };
      })(),
      /** Lote e validade (medicamento, alimento): grupo rastro da NF-e. Quantidade em milésimos, na unidade da nota. */
      rastros: todos(d, "rastro").map((r) => ({ lote: des(valorTag(r, "nLote")), quantidade: mil(valorTag(r, "qLote")), fabricacao: valorTag(r, "dFab"), validade: valorTag(r, "dVal") })).filter((r) => r.lote && r.validade),
    };
  });
  if (!itens.length) throw new ErroEntrada("A nota não tem itens.");
  const dhEmi = valorTag(ide, "dhEmi") ?? valorTag(ide, "dEmi") ?? "";
  return {
    chave,
    modelo: Number(valorTag(ide, "mod")),
    serie: Number(valorTag(ide, "serie")),
    numero: Number(valorTag(ide, "nNF")),
    emissao: dhEmi.slice(0, 10),
    emitente: { cnpj: valorTag(emit, "CNPJ"), cpf: valorTag(emit, "CPF"), nome: des(valorTag(emit, "xNome")), fantasia: valorTag(emit, "xFant") ? des(valorTag(emit, "xFant")) : null, ie: valorTag(emit, "IE") },
    destinatario: { cnpj: valorTag(dest, "CNPJ"), cpf: valorTag(dest, "CPF") },
    itens,
    total: cent(valorTag(tot, "vNF")),
    duplicatas: todos(inf, "dup").map((d) => ({ numero: valorTag(d, "nDup") ?? "", vencimento: valorTag(d, "dVenc") ?? "", valor: cent(valorTag(d, "vDup")) })),
    autorizada: /<cStat>100<\/cStat>/.test(valorTag(xml, "protNFe") ?? ""),
  };
}

/** Custo unitário na NOSSA unidade: total do item ÷ (quantidade do fornecedor × fator). fator = quantas unidades nossas vêm em 1 do fornecedor (milésimos: 1000 = 1). */
export function custoUnitario(item: Pick<ItemCompra, "total" | "quantidade">, fator = 1000): { quantidade: number; custo: number } {
  const quantidade = Math.round((item.quantidade * fator) / 1000);
  if (quantidade <= 0) throw new ErroEntrada("Quantidade inválida no item.");
  return { quantidade, custo: Math.round((item.total * 1000) / quantidade) };
}
