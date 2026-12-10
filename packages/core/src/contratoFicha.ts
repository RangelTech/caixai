/**
 * A Ficha do contrato (spec 92 §3) e o validador jurídico DETERMINÍSTICO: a IA conversa e redige, quem acusa risco é
 * código. Alerta "bloqueante" impede enviar; os outros só avisam. Cada alerta diz se dá para ajustar sozinho.
 * Valores de lei conferidos em 12/2026; reconferir com o advogado (spec 89 §7) antes de ir ao ar.
 */
import { cnpjValido, cpfValido } from "./cadastro.js";

export const SALARIO_MINIMO_CENTAVOS = 162_100; // R$ 1.621,00 (2026). Conferir todo ano.

export const TIPOS_CONTRATO = ["prestacao_servico", "locacao_imovel", "locacao_bem", "compra_venda_bem", "compra_venda_veiculo", "compra_venda_imovel", "confissao_divida", "servicos_educacionais", "confidencialidade", "outro"] as const;
export type TipoContrato = (typeof TIPOS_CONTRATO)[number];

export interface ParteFicha {
  papel: string;
  nome: string;
  documento?: string | null;
  pj?: boolean;
  representante?: string | null;
  menor?: boolean;
  casado?: boolean;
  email?: string | null;
  telefone?: string | null;
}
export interface FichaContrato {
  tipo: TipoContrato;
  consumidor?: boolean;
  partes: ParteFicha[];
  objeto: { descricao: string; valor_centavos?: number | null; placa?: string | null; renavam?: string | null; chassi?: string | null; imovel_matricula?: string | null };
  pagamento?: { total_centavos?: number | null; parcelas?: { valor_centavos: number; vencimento?: string | null }[]; forma?: string | null } | null;
  prazo?: string | null;
  multa_pct?: number | null;
  foro?: string | null;
  testemunhas?: number;
  pendencias?: string[];
}

export interface AlertaContrato {
  codigo: string;
  nivel: "bloqueante" | "aviso";
  mensagem: string;
  regra: string;
  /** dá para o sistema corrigir sozinho (o resto, o usuário decide ou a IA reescreve) */
  ajustavel: boolean;
}

const reais = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const dig = (t: string | null | undefined) => (t ?? "").replace(/\D/g, "");

export function validarFicha(f: FichaContrato): AlertaContrato[] {
  const out: AlertaContrato[] = [];
  if (!f.partes?.length || f.partes.length < 2) out.push({ codigo: "partes", nivel: "bloqueante", mensagem: "Um contrato precisa de pelo menos duas partes.", regra: "CC art. 104", ajustavel: false });
  for (const p of f.partes ?? []) {
    const d = dig(p.documento);
    if (!d) out.push({ codigo: `documento:${p.nome}`, nivel: "aviso", mensagem: `${p.nome} está sem CPF/CNPJ: a identificação de quem assina fica fraca.`, regra: "Identificação das partes", ajustavel: false });
    else if (!(d.length === 11 ? cpfValido(d) : d.length === 14 ? cnpjValido(d) : false)) out.push({ codigo: `documento_invalido:${p.nome}`, nivel: "bloqueante", mensagem: `O documento de ${p.nome} é inválido. Confira os números.`, regra: "Identificação das partes", ajustavel: false });
    if (p.menor && !p.representante) out.push({ codigo: `menor:${p.nome}`, nivel: "bloqueante", mensagem: `${p.nome} é menor de idade e precisa de um representante (pai, mãe ou responsável legal) no contrato.`, regra: "CC arts. 3º, 4º e 1.634", ajustavel: false });
    if ((p.pj || d.length === 14) && !p.representante) out.push({ codigo: `pj:${p.nome}`, nivel: "aviso", mensagem: `${p.nome} é empresa: diga quem assina por ela (representante com poderes).`, regra: "CC art. 47", ajustavel: false });
    if (p.casado && (f.tipo === "compra_venda_imovel")) out.push({ codigo: `conjuge:${p.nome}`, nivel: "aviso", mensagem: `${p.nome} é casado(a): a venda de imóvel pede a autorização do cônjuge (salvo separação total de bens).`, regra: "CC art. 1.647", ajustavel: false });
  }
  const valor = f.objeto?.valor_centavos ?? f.pagamento?.total_centavos ?? null;
  if (f.tipo === "compra_venda_imovel" && valor != null && valor > 30 * SALARIO_MINIMO_CENTAVOS)
    out.push({ codigo: "escritura", nivel: "bloqueante", mensagem: `Imóvel de ${reais(valor)} (acima de 30 salários mínimos) exige escritura pública em cartório; contrato particular não transfere o imóvel.`, regra: "CC art. 108", ajustavel: false });
  if (f.tipo === "compra_venda_veiculo" && (!f.objeto?.placa || !f.objeto?.renavam || !f.objeto?.chassi))
    out.push({ codigo: "veiculo", nivel: "aviso", mensagem: "Veículo sem placa, Renavam ou chassi: sem isso a transferência e a cobrança ficam fracas.", regra: "Identificação do bem", ajustavel: false });
  const parcelas = f.pagamento?.parcelas ?? [];
  const total = f.pagamento?.total_centavos ?? null;
  if (parcelas.length && total != null) {
    const soma = parcelas.reduce((t, p) => t + p.valor_centavos, 0);
    if (soma !== total) out.push({ codigo: "soma_parcelas", nivel: "aviso", mensagem: `As parcelas somam ${reais(soma)}, mas o total é ${reais(total)}.`, regra: "Coerência dos valores", ajustavel: true });
  }
  if (f.consumidor && (f.multa_pct ?? 0) > 2) out.push({ codigo: "multa_cdc", nivel: "aviso", mensagem: `Multa de ${f.multa_pct}% por atraso: com consumidor, o limite é 2%.`, regra: "CDC art. 52 §1º", ajustavel: true });
  if (f.tipo === "servicos_educacionais" && (f.multa_pct ?? 0) > 2) out.push({ codigo: "multa_escola", nivel: "aviso", mensagem: `Multa de ${f.multa_pct}% na mensalidade: escola segue o CDC (limite de 2%).`, regra: "CDC art. 52 §1º e Lei 9.870/1999", ajustavel: true });
  if ((f.testemunhas ?? 0) < 2 && ["confissao_divida", "prestacao_servico", "compra_venda_bem", "compra_venda_veiculo", "locacao_imovel"].includes(f.tipo))
    out.push({ codigo: "testemunhas", nivel: "aviso", mensagem: "Com duas testemunhas o contrato vira título executivo (cobra direto, sem processo longo). A assinatura eletrônica com provedor também ajuda.", regra: "CPC art. 784, III e §4º", ajustavel: false });
  if (!f.foro) out.push({ codigo: "foro", nivel: "aviso", mensagem: "Sem foro: escolha a cidade onde eventuais disputas serão resolvidas.", regra: "CPC art. 63", ajustavel: true });
  for (const p of f.pendencias ?? []) out.push({ codigo: `pendencia:${p.slice(0, 40)}`, nivel: "aviso", mensagem: `Falta: ${p}`, regra: "Dados do contrato", ajustavel: false });
  return out;
}

/** Correções que o código faz sozinho (as outras, o usuário decide). Devolve a ficha nova e o que mudou. */
export function ajustarFicha(f: FichaContrato, codigo: string, o: { cidadeEmpresa?: string | null } = {}): { ficha: FichaContrato; mudou: string } | null {
  const g = structuredClone(f);
  if (codigo === "soma_parcelas" && g.pagamento?.total_centavos != null && g.pagamento.parcelas?.length) {
    const n = g.pagamento.parcelas.length;
    const base = Math.floor(g.pagamento.total_centavos / n);
    const resto = g.pagamento.total_centavos - base * n;
    g.pagamento.parcelas = g.pagamento.parcelas.map((p, i) => ({ ...p, valor_centavos: base + (i === n - 1 ? resto : 0) }));
    return { ficha: g, mudou: `Parcelas refeitas: ${n} de ${reais(base)}${resto ? ` (a última com ${reais(base + resto)})` : ""}, somando ${reais(g.pagamento.total_centavos)}.` };
  }
  if ((codigo === "multa_cdc" || codigo === "multa_escola") && (g.multa_pct ?? 0) > 2) {
    g.multa_pct = 2;
    return { ficha: g, mudou: "Multa por atraso ajustada para 2%." };
  }
  if (codigo === "foro" && !g.foro && o.cidadeEmpresa) {
    g.foro = o.cidadeEmpresa;
    return { ficha: g, mudou: `Foro definido: ${o.cidadeEmpresa}.` };
  }
  return null;
}
