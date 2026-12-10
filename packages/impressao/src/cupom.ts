import { NOME_FORMA, formatar, formatarQuantidade, type Forma } from "@caixai/core";
import { Escpos } from "./escpos.js";

export interface DadosCupom {
  empresa: { nome: string; documento?: string | null; endereco?: string | null; telefone?: string | null };
  venda: {
    numero: number;
    momento: number;
    operador: string | null;
    status: string;
    subtotal: number;
    desconto: number;
    total: number;
    troco: number;
    cpf_nota: string | null;
    cliente: { nome: string; documento: string | null } | null;
    itens: { descricao: string; codigo: string; unidade: string; quantidade: number; preco_unitario: number; total: number }[];
    pagamentos: { forma: string; valor: number }[];
    titulos: { parcela: number; parcelas: number; vencimento: string; valor: number }[];
  };
  rodape?: string;
  /** Fuso para a data e hora do cupom (padrão: horário de Brasília). */
  fuso?: string;
  segundaVia?: boolean;
}

const reais = (c: number) => formatar(c).replace(/ /g, " ");

/** Texto à esquerda e valor à direita, na largura do papel. */
export function colunas(esq: string, dir: string, largura: number): string {
  const espaco = largura - dir.length;
  const e = esq.length > espaco - 1 ? `${esq.slice(0, Math.max(espaco - 2, 0))}…` : esq;
  return e + " ".repeat(Math.max(largura - e.length - dir.length, 1)) + dir;
}

/** Quebra texto longo em linhas da largura do papel, sem cortar palavras quando dá. */
export function quebrar(texto: string, largura: number): string[] {
  const r: string[] = [];
  let atual = "";
  for (const p of texto.split(/\s+/).filter(Boolean)) {
    if ((atual ? `${atual} ${p}` : p).length <= largura) atual = atual ? `${atual} ${p}` : p;
    else {
      if (atual) r.push(atual);
      atual = p.length > largura ? p.slice(0, largura) : p;
    }
  }
  if (atual) r.push(atual);
  return r.length ? r : [""];
}

const doc = (d: string | null | undefined) =>
  !d ? "" : d.length === 11 ? d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4") : d.length === 14 ? d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, "$1.$2.$3/$4-$5") : d;

/** Cupom da venda (comprovante não fiscal; a NFC-e entra na fase fiscal). */
export function montarCupom(d: DadosCupom, largura: 32 | 48 = 48, abrirGaveta = false): Uint8Array {
  const v = d.venda;
  const p = new Escpos();
  const traco = "-".repeat(largura);
  const data = new Date(v.momento).toLocaleString("pt-BR", { timeZone: d.fuso ?? "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

  if (abrirGaveta) p.abrirGaveta();
  p.alinhar("centro").negrito(true);
  for (const l of quebrar(d.empresa.nome.toUpperCase(), largura)) p.linha(l);
  p.negrito(false);
  if (d.empresa.documento) p.linha(`CNPJ ${doc(d.empresa.documento)}`);
  if (d.empresa.endereco) for (const l of quebrar(d.empresa.endereco, largura)) p.linha(l);
  if (d.empresa.telefone) p.linha(d.empresa.telefone);
  p.alinhar("esquerda").linha(traco);
  p.alinhar("centro").negrito(true).linha("COMPROVANTE DE VENDA").negrito(false).alinhar("esquerda");
  if (d.segundaVia) p.alinhar("centro").negrito(true).linha("SEGUNDA VIA").negrito(false).alinhar("esquerda");
  if (v.status === "cancelada") p.alinhar("centro").negrito(true).linha("*** VENDA CANCELADA ***").negrito(false).alinhar("esquerda");
  p.linha(colunas(`Venda nº ${v.numero}`, data, largura));
  if (v.operador) p.linha(`Operador: ${v.operador}`);
  p.linha(traco);

  v.itens.forEach((it, i) => {
    for (const l of quebrar(`${String(i + 1).padStart(3, "0")} ${it.descricao}`, largura)) p.linha(l);
    const q = formatarQuantidade(it.quantidade, it.unidade !== "UN");
    p.linha(colunas(`    ${q} ${it.unidade} x ${reais(it.preco_unitario)}`, reais(it.total), largura));
  });
  p.linha(traco);
  if (v.desconto > 0) {
    p.linha(colunas("Subtotal", reais(v.subtotal), largura));
    p.linha(colunas("Desconto", `-${reais(v.desconto)}`, largura));
  }
  p.negrito(true).linha(colunas("TOTAL", reais(v.total), largura)).negrito(false);
  for (const pg of v.pagamentos) p.linha(colunas(NOME_FORMA[pg.forma as Forma] ?? pg.forma, reais(pg.valor), largura));
  if (v.troco > 0) p.negrito(true).linha(colunas("Troco", reais(v.troco), largura)).negrito(false);

  p.linha(traco);
  p.linha(`Cliente: ${v.cliente?.nome ?? "Consumidor final"}`);
  {
    const cpf = v.cpf_nota ?? v.cliente?.documento;
    if (cpf) p.linha(`CPF/CNPJ: ${doc(cpf)}`);
  }

  if (v.titulos.length) {
    p.linha(traco).negrito(true).linha("CREDIÁRIO").negrito(false);
    for (const t of v.titulos) {
      const venc = t.vencimento.split("-").reverse().join("/");
      p.linha(colunas(`${t.parcela}/${t.parcelas} venc. ${venc}`, reais(t.valor), largura));
    }
  }

  p.linha(traco).alinhar("centro").linha("NÃO É DOCUMENTO FISCAL");
  if (d.rodape) for (const l of quebrar(d.rodape, largura)) p.linha(l);
  return p.avancar(3).cortar().bytes();
}

/** Página de teste: confirma acentos, largura e corte. */
export function paginaTeste(nomeImpressora: string, largura: 32 | 48 = 48): Uint8Array {
  return new Escpos()
    .alinhar("centro")
    .negrito(true)
    .grande(true)
    .linha("Gesthor")
    .grande(false)
    .negrito(false)
    .linha("Teste de impressão")
    .linha(nomeImpressora)
    .alinhar("esquerda")
    .linha("-".repeat(largura))
    .linha("Acentos: ÁÉÍÓÚ ãõ ç ÂÊÔ à º ª")
    .linha(colunas("Esquerda", "Direita", largura))
    .linha("1234567890".repeat(Math.ceil(largura / 10)).slice(0, largura))
    .avancar(3)
    .cortar()
    .bytes();
}

export interface ComandaProducao {
  setor: string;
  /** "Mesa 4", "Senha 12", "Balcão"... */
  destino: string;
  cliente: string | null;
  momento: string;
  itens: { quantidade: string; descricao: string; obs: string | null }[];
}

/** Comanda da produção (cozinha, bar): letra grande, observação em destaque, sem preço. */
export function montarComandaProducao(d: ComandaProducao, largura: 32 | 48 = 48): Uint8Array {
  const e = new Escpos().alinhar("centro").negrito(true).linha(d.setor.toUpperCase()).grande(true).linha(d.destino).grande(false).negrito(false);
  if (d.cliente) e.linha(d.cliente);
  e.linha(d.momento).alinhar("esquerda").linha("-".repeat(largura));
  for (const it of d.itens) {
    e.grande(true).negrito(true);
    for (const l of quebrar(`${it.quantidade} ${it.descricao}`, Math.floor(largura / 2))) e.linha(l);
    e.grande(false).negrito(false);
    if (it.obs) for (const l of quebrar(`  >> ${it.obs}`, largura)) e.negrito(true).linha(l).negrito(false);
  }
  return e.linha("-".repeat(largura)).avancar(3).cortar().bytes();
}

/**
 * Termo do crediário (spec 67 §26): via da loja para o cliente assinar. Sai sempre que a venda tem crediário,
 * com ou sem cupom fiscal: as parcelas, o reconhecimento da compra e a linha de assinatura.
 */
export function montarTermoCrediario(d: DadosCupom, largura: 32 | 48 = 48): Uint8Array {
  const v = d.venda;
  const p = new Escpos();
  const traco = "-".repeat(largura);
  const data = new Date(v.momento).toLocaleString("pt-BR", { timeZone: d.fuso ?? "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  p.alinhar("centro").negrito(true);
  for (const l of quebrar(d.empresa.nome.toUpperCase(), largura)) p.linha(l);
  p.negrito(false);
  if (d.empresa.documento) p.linha(`CNPJ ${doc(d.empresa.documento)}`);
  p.linha(traco).negrito(true).linha("TERMO DE COMPRA NO CREDIÁRIO").negrito(false).linha("VIA DA LOJA").alinhar("esquerda").linha(traco);
  p.linha(colunas(`Venda nº ${v.numero}`, data, largura));
  p.linha(`Cliente: ${v.cliente?.nome ?? ""}`);
  if (v.cliente?.documento) p.linha(`CPF/CNPJ: ${doc(v.cliente.documento)}`);
  p.linha(traco);
  p.negrito(true).linha(colunas("VALOR DA COMPRA", reais(v.total), largura)).negrito(false);
  const cred = v.pagamentos.filter((x) => x.forma === "crediario").reduce((t, x) => t + x.valor, 0);
  if (cred !== v.total) p.linha(colunas("No crediário", reais(cred), largura));
  p.linha(traco).negrito(true).linha("PARCELAS").negrito(false);
  for (const t of v.titulos) p.linha(colunas(`${t.parcela}/${t.parcelas}  vence ${t.vencimento.split("-").reverse().join("/")}`, reais(t.valor), largura));
  p.linha(traco);
  const texto = `Reconheço a compra acima e me comprometo a pagar ${v.titulos.length > 1 ? `as ${v.titulos.length} parcelas` : "a parcela"} em ${d.empresa.nome}, nas datas de vencimento.`;
  for (const l of quebrar(texto, largura)) p.linha(l);
  p.avancar(4).alinhar("centro").linha("_".repeat(Math.min(largura, 40))).linha(v.cliente?.nome ?? "Assinatura do cliente");
  if (v.cliente?.documento) p.linha(`CPF/CNPJ ${doc(v.cliente.documento)}`);
  p.alinhar("esquerda").linha(traco).alinhar("centro").linha("NÃO É DOCUMENTO FISCAL");
  return p.avancar(3).cortar().bytes();
}


export interface DadosFechamento {
  empresa: { nome: string; documento?: string | null };
  caixa: string;
  operador: string;
  abertura_em: number;
  fechamento_em: number | null;
  valor_abertura: number;
  vendas: number;
  vendas_por_forma: Record<string, number>;
  movimentos: { tipo: string; valor: number; motivo: string | null; autorizado_por: string | null }[];
  esperado: Record<string, number>;
  declarado: Record<string, number>;
  diferenca: number;
  fuso?: string;
}

/** Comprovante do fechamento de caixa (spec 73 §3.2): o que vendeu por forma, sangrias, esperado x contado e assinatura. */
export function montarFechamentoCaixa(d: DadosFechamento, largura: 32 | 48 = 48): Uint8Array {
  const p = new Escpos();
  const traco = "-".repeat(largura);
  const hora = (t: number) => new Date(t).toLocaleString("pt-BR", { timeZone: d.fuso ?? "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const nome = (f: string) => NOME_FORMA[f as Forma] ?? f;
  p.alinhar("centro").negrito(true);
  for (const l of quebrar(d.empresa.nome.toUpperCase(), largura)) p.linha(l);
  p.negrito(false);
  if (d.empresa.documento) p.linha(`CNPJ ${doc(d.empresa.documento)}`);
  p.linha(traco).negrito(true).linha("FECHAMENTO DE CAIXA").negrito(false).alinhar("esquerda").linha(traco);
  p.linha(`Caixa: ${d.caixa}`).linha(`Operador: ${d.operador}`);
  p.linha(colunas("Abertura", hora(d.abertura_em), largura));
  if (d.fechamento_em) p.linha(colunas("Fechamento", hora(d.fechamento_em), largura));
  p.linha(colunas("Troco inicial", reais(d.valor_abertura), largura)).linha(traco);
  p.negrito(true).linha(`VENDAS (${d.vendas})`).negrito(false);
  for (const [f, v] of Object.entries(d.vendas_por_forma)) p.linha(colunas(nome(f), reais(v), largura));
  const total = Object.values(d.vendas_por_forma).reduce((t, v) => t + v, 0);
  p.negrito(true).linha(colunas("Total vendido", reais(total), largura)).negrito(false);
  if (d.movimentos.length) {
    p.linha(traco).negrito(true).linha("SANGRIAS E SUPRIMENTOS").negrito(false);
    for (const m of d.movimentos) {
      p.linha(colunas(`${m.tipo === "sangria" ? "Sangria" : "Suprimento"}${m.motivo ? ` (${m.motivo})` : ""}`, `${m.tipo === "sangria" ? "-" : "+"}${reais(m.valor)}`, largura));
      if (m.autorizado_por) p.linha(`  autorizado por ${m.autorizado_por}`);
    }
  }
  p.linha(traco).negrito(true).linha(colunas("CONFERÊNCIA", "esperado / contado", largura)).negrito(false);
  for (const f of Object.keys(d.esperado)) p.linha(colunas(nome(f), `${reais(d.esperado[f] ?? 0)} / ${reais(d.declarado[f] ?? 0)}`, largura));
  p.linha(traco).negrito(true).linha(colunas(d.diferenca === 0 ? "SEM DIFERENÇA" : d.diferenca > 0 ? "SOBRA" : "FALTA", reais(Math.abs(d.diferenca)), largura)).negrito(false);
  p.avancar(2).linha("_".repeat(Math.min(largura, 36))).linha(`${d.operador}`).avancar(2).linha("_".repeat(Math.min(largura, 36))).linha("Conferido por");
  return p.avancar(3).cortar().bytes();
}

/** Comprovante do TEF (spec 88 §2.5): o texto que o TEF devolve, via a via, com corte entre elas. */
export function montarComprovanteTef(vias: { titulo: string; texto: string }[], largura: 32 | 48 = 48): Uint8Array {
  const p = new Escpos();
  vias.forEach((v, i) => {
    p.alinhar("centro").negrito(true).linha(v.titulo).negrito(false).alinhar("esquerda");
    for (const bruta of v.texto.split(String.fromCharCode(10))) for (const l of quebrar(bruta, largura)) p.linha(l);
    p.avancar(3).cortar();
    if (i < vias.length - 1) p.avancar(1);
  });
  return p.bytes();
}
