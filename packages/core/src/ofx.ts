/**
 * Leitor de extrato OFX (spec 81 item 81): o arquivo que todo internet banking exporta. Aceita OFX 1.x (SGML, tags sem
 * fechamento) e 2.x (XML). Devolve a conta, os lançamentos (centavos; crédito positivo) e o saldo, quando vier.
 */

export interface LancamentoOfx {
  /** identificador do banco (FITID) */
  id: string;
  /** AAAA-MM-DD */
  data: string;
  /** centavos, com sinal: + entrou, - saiu */
  valor: number;
  descricao: string;
  documento: string | null;
}

export interface ExtratoOfx {
  banco: string | null;
  agencia: string | null;
  conta: string | null;
  lancamentos: LancamentoOfx[];
  saldo: { valor: number; data: string } | null;
}

const tag = (bloco: string, nome: string): string | null => {
  const m = new RegExp(`<${nome}>([^<\r\n]*)`, "i").exec(bloco);
  return m ? m[1]!.trim() : null;
};
const data = (s: string | null) => (s && /^\d{8}/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : null);
const centavos = (s: string | null) => {
  if (!s) return 0;
  const t = s.trim().replace(/\s/g, "");
  // "1.234,56" (vírgula decimal) ou "1234.56"
  const n = /,\d{1,2}$/.test(t) ? Number(t.replace(/\./g, "").replace(",", ".")) : Number(t.replace(/,/g, ""));
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};

export function lerOfx(texto: string): ExtratoOfx {
  if (!/<OFX>/i.test(texto)) throw new Error("Este arquivo não parece um extrato OFX.");
  const corpo = texto.slice(texto.search(/<OFX>/i));
  const lancamentos: LancamentoOfx[] = [];
  const re = /<STMTTRN>([\s\S]*?)(?=<\/STMTTRN>|<STMTTRN>|<\/BANKTRANLIST>)/gi;
  for (let m = re.exec(corpo); m; m = re.exec(corpo)) {
    const b = m[1]!;
    const d = data(tag(b, "DTPOSTED"));
    if (!d) continue;
    const valor = centavos(tag(b, "TRNAMT"));
    const nome = tag(b, "NAME");
    const memo = tag(b, "MEMO");
    lancamentos.push({
      id: tag(b, "FITID") || `${d}|${valor}|${tag(b, "CHECKNUM") ?? ""}|${memo ?? nome ?? ""}`,
      data: d,
      valor,
      descricao: [nome, memo].filter((x, i, a) => x && a.indexOf(x) === i).join(" · ").slice(0, 200) || (valor >= 0 ? "Crédito" : "Débito"),
      documento: tag(b, "CHECKNUM") || tag(b, "REFNUM"),
    });
  }
  const sb = /<LEDGERBAL>([\s\S]*?)(?=<\/LEDGERBAL>|<AVAILBAL>|<\/STMTRS>)/i.exec(corpo)?.[1] ?? "";
  const saldoData = data(tag(sb, "DTASOF"));
  return {
    banco: tag(corpo, "BANKID"),
    agencia: tag(corpo, "BRANCHID"),
    conta: tag(corpo, "ACCTID"),
    lancamentos,
    saldo: sb && saldoData ? { valor: centavos(tag(sb, "BALAMT")), data: saldoData } : null,
  };
}
