/**
 * Fluxo de caixa como extrato (spec 81 itens 35, 36 e 80): lançamentos do período, do realizado e do previsto, dia a
 * dia, com o saldo depois de cada dia a partir do saldo inicial. Valores em centavos; entrada positiva, saída negativa.
 */

export interface LancamentoExtrato {
  /** AAAA-MM-DD */
  data: string;
  /** centavos: + entra, - sai */
  valor: number;
  descricao: string;
  /** previsto = ainda não aconteceu (título a vencer, cartão a cair) */
  previsto: boolean;
  categoria?: string | null;
  origem?: { tipo: "venda" | "recebimento" | "pagamento" | "titulo_receber" | "titulo_pagar" | "cartao"; id: string } | null;
}

export interface DiaExtrato {
  dia: string;
  lancamentos: LancamentoExtrato[];
  entrou: number;
  saiu: number;
  saldo: number;
}

export interface Extrato {
  saldo_inicial: number;
  dias: DiaExtrato[];
  totais: { entra: number; sai: number; entra_previsto: number; sai_previsto: number; saldo_final: number };
  /** dias em que o saldo fica negativo, com quanto falta */
  negativos: { dia: string; falta: number }[];
}

export function montarExtrato(saldoInicial: number, lancamentos: LancamentoExtrato[]): Extrato {
  const porDia = new Map<string, LancamentoExtrato[]>();
  for (const l of lancamentos) {
    if (!l.valor) continue;
    porDia.set(l.data, [...(porDia.get(l.data) ?? []), l]);
  }
  let saldo = saldoInicial;
  const totais = { entra: 0, sai: 0, entra_previsto: 0, sai_previsto: 0, saldo_final: 0 };
  const dias: DiaExtrato[] = [...porDia.keys()].sort().map((dia) => {
    // realizado antes do previsto; dentro de cada um, entradas antes das saídas
    const ls = porDia.get(dia)!.sort((x, y) => Number(x.previsto) - Number(y.previsto) || y.valor - x.valor);
    const entrou = ls.filter((l) => l.valor > 0).reduce((s, l) => s + l.valor, 0);
    const saiu = -ls.filter((l) => l.valor < 0).reduce((s, l) => s + l.valor, 0);
    for (const l of ls) {
      if (l.valor > 0) l.previsto ? (totais.entra_previsto += l.valor) : (totais.entra += l.valor);
      else l.previsto ? (totais.sai_previsto -= l.valor) : (totais.sai -= l.valor);
    }
    saldo += entrou - saiu;
    return { dia, lancamentos: ls, entrou, saiu, saldo };
  });
  totais.saldo_final = saldo;
  return { saldo_inicial: saldoInicial, dias, totais, negativos: dias.filter((d) => d.saldo < 0).map((d) => ({ dia: d.dia, falta: -d.saldo })) };
}

/** Dia em que o dinheiro do cartão cai (spec 81 item 36): crédito e vales em D+30, débito em D+1 (configurável por loja). */
export function diaDoCredito(dia: string, forma: string, prazo: { credito: number; debito: number }): string {
  const n = forma === "cartao_debito" ? prazo.debito : forma === "cartao_credito" || forma === "vale_refeicao" || forma === "vale_alimentacao" ? prazo.credito : 0;
  return n ? new Date(Date.parse(`${dia}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10) : dia;
}
