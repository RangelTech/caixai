/**
 * Extrai do XML da NFC-e (NFe assinada, com ou sem protNFe) o que o DANFCE imprime.
 * Serve para a primeira via e para reimprimir a partir do XML guardado.
 */
import { valorTag } from "./sefaz.js";

const cent = (v: string | null) => (v ? Math.round(Number(v) * 100) : 0);
const tudo = (xml: string, tag: string) => [...xml.matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "g"))].map((m) => m[1]!);
const des = (t: string | null) => (t ?? "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");

export function dadosDanfce(xml: string) {
  const infNFe = valorTag(xml, "infNFe");
  if (!infNFe) throw new Error("XML sem infNFe");
  const ide = valorTag(infNFe, "ide")!;
  const emit = valorTag(infNFe, "emit")!;
  const ender = valorTag(emit, "enderEmit")!;
  const dest = valorTag(infNFe, "dest");
  const tot = valorTag(infNFe, "ICMSTot")!;
  const chave = /Id="NFe(\d{44})"/.exec(xml)?.[1];
  if (!chave) throw new Error("XML sem chave");
  const prot = valorTag(xml, "infProt");
  const qr = /<qrCode>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/qrCode>/.exec(xml)?.[1] ?? "";
  const cpl = valorTag(ender, "xCpl");
  return {
    emitente: {
      razao: des(valorTag(emit, "xNome")),
      cnpj: valorTag(emit, "CNPJ") ?? "",
      ie: valorTag(emit, "IE"),
      endereco: `${des(valorTag(ender, "xLgr"))}, ${valorTag(ender, "nro")}${cpl ? ` ${des(cpl)}` : ""}, ${des(valorTag(ender, "xBairro"))}, ${des(valorTag(ender, "xMun"))} - ${valorTag(ender, "UF")}`,
    },
    itens: tudo(infNFe, "det").map((d) => {
      const p = valorTag(d, "prod")!;
      return {
        codigo: des(valorTag(p, "cProd")),
        descricao: des(valorTag(p, "xProd")),
        quantidade: String(Number(valorTag(p, "qCom"))).replace(".", ","),
        unidade: valorTag(p, "uCom") ?? "",
        unitario: cent(valorTag(p, "vUnCom")),
        total: cent(valorTag(p, "vProd")),
      };
    }),
    vProd: cent(valorTag(tot, "vProd")),
    vDesc: cent(valorTag(tot, "vDesc")),
    vNF: cent(valorTag(tot, "vNF")),
    pagamentos: tudo(infNFe, "detPag").map((p) => ({ tPag: valorTag(p, "tPag") ?? "99", valor: cent(valorTag(p, "vPag")) })),
    troco: cent(valorTag(infNFe, "vTroco")),
    vTotTrib: cent(valorTag(tot, "vTotTrib")),
    chave,
    urlChave: valorTag(xml, "urlChave") ?? "",
    qrCode: qr,
    numero: Number(valorTag(ide, "nNF")),
    serie: Number(valorTag(ide, "serie")),
    dhEmi: valorTag(ide, "dhEmi") ?? "",
    protocolo: prot ? valorTag(prot, "nProt") : null,
    dhRecbto: prot ? valorTag(prot, "dhRecbto") : null,
    consumidor: dest ? (valorTag(dest, "CPF") ?? valorTag(dest, "CNPJ")) : null,
    homologacao: valorTag(ide, "tpAmb") === "2",
    contingencia: valorTag(ide, "tpEmis") === "9" && !prot,
  };
}
