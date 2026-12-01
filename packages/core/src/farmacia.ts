/**
 * Farmácia (spec 73 §8.5): lote e validade (sai primeiro o que vence primeiro, FEFO), preço máximo ao consumidor (PMC
 * da CMED) e o que a venda de medicamento controlado precisa registrar. Regras puras, usadas pela API e pelo caixa.
 */

export const TARJAS = ["sem", "vermelha", "vermelha_retencao", "preta"] as const;
export type Tarja = (typeof TARJAS)[number];
/** Listas da Portaria SVS/MS 344/98 que exigem escrituração (SNGPC) e a receita de cada uma. */
export const LISTAS_344: Record<string, { nome: string; receita: string }> = {
  A1: { nome: "Entorpecentes", receita: "Notificação de Receita A (amarela)" },
  A2: { nome: "Entorpecentes (uso permitido em concentrações especiais)", receita: "Notificação de Receita A (amarela)" },
  A3: { nome: "Psicotrópicos", receita: "Notificação de Receita A (amarela)" },
  B1: { nome: "Psicotrópicos", receita: "Notificação de Receita B (azul)" },
  B2: { nome: "Psicotrópicos anorexígenos", receita: "Notificação de Receita B2 (azul)" },
  C1: { nome: "Outras substâncias sujeitas a controle especial", receita: "Receita de Controle Especial (2 vias)" },
  C2: { nome: "Retinoides de uso sistêmico", receita: "Notificação de Receita Especial de Retinoides" },
  C3: { nome: "Imunossupressores", receita: "Notificação de Receita Especial (talidomida)" },
  C4: { nome: "Antirretrovirais", receita: "Receituário do programa" },
  C5: { nome: "Anabolizantes", receita: "Receita de Controle Especial (2 vias)" },
  ANTIMICROBIANO: { nome: "Antimicrobianos (RDC 471/2021)", receita: "Receita em 2 vias, validade de 10 dias" },
};

export interface SaldoLote {
  lote_id: string;
  lote: string;
  validade: string;
  saldo: number;
}

/**
 * De quais lotes sai a venda: os válidos, do que vence primeiro. Se faltar e só sobrar lote vencido, a venda é
 * bloqueada (`vencido`). Se faltar sem lote nenhum (estoque desatualizado), o resto sai sem lote, como hoje.
 */
export function alocarLotes(lotes: SaldoLote[], quantidade: number, hoje: string): { saidas: { lote_id: string; quantidade: number }[]; resto: number; vencido: SaldoLote | null } {
  const validos = lotes.filter((l) => l.saldo > 0 && l.validade >= hoje).sort((a, b) => a.validade.localeCompare(b.validade) || a.lote.localeCompare(b.lote));
  const saidas: { lote_id: string; quantidade: number }[] = [];
  let falta = quantidade;
  for (const l of validos) {
    if (falta <= 0) break;
    const q = Math.min(l.saldo, falta);
    saidas.push({ lote_id: l.lote_id, quantidade: q });
    falta -= q;
  }
  const vencido = falta > 0 ? (lotes.filter((l) => l.saldo > 0 && l.validade < hoje).sort((a, b) => a.validade.localeCompare(b.validade))[0] ?? null) : null;
  return { saidas, resto: falta, vencido };
}

/** Vende acima do PMC? (infração na CMED). `pmc` nulo = sem preço máximo cadastrado. */
export function acimaDoPmc(preco: number, pmc: number | null | undefined): boolean {
  return pmc != null && pmc > 0 && preco > pmc;
}

/** Dias até vencer (negativo = vencido). */
export function diasParaVencer(validade: string, hoje: string): number {
  return Math.round((Date.parse(`${validade}T12:00:00Z`) - Date.parse(`${hoje}T12:00:00Z`)) / 86_400_000);
}

export interface DadosReceita {
  prescritor: string;
  conselho: string;
  numero_conselho: string;
  uf_conselho: string;
  data_receita: string;
  paciente: string;
}

/** Confere a receita: campos obrigatórios e validade (antimicrobiano 10 dias, controle especial 30 dias). */
export function conferirReceita344(r: DadosReceita, lista: string | null, hoje: string): string | null {
  if (r.prescritor.trim().length < 3) return "Informe o nome de quem prescreveu.";
  if (!["CRM", "CRO", "CRMV", "COREN", "CRF"].includes(r.conselho)) return "Conselho do prescritor inválido.";
  if (!/^\d{1,8}$/.test(r.numero_conselho.replace(/\D/g, ""))) return "Número do conselho inválido.";
  if (!/^[A-Z]{2}$/.test(r.uf_conselho)) return "UF do conselho com 2 letras.";
  if (r.paciente.trim().length < 3) return "Informe o nome do paciente.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(r.data_receita) || r.data_receita > hoje) return "Data da receita inválida.";
  const dias = -diasParaVencer(r.data_receita, hoje);
  const limite = lista === "ANTIMICROBIANO" ? 10 : 30;
  if (dias > limite) return `Receita vencida: vale ${limite} dias a partir da data.`;
  return null;
}
