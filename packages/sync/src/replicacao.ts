import { STATUS_PEDIDO, validarMovimento, type Tela } from "@caixai/core";
import type { NomeTabela } from "@caixai/db";

/**
 * O que sincroniza, em que sentido e com que proteção (spec 67 §6.4).
 * Tabela fora desta lista não sobe nem desce.
 */
export interface RegraReplicacao {
  /** Tela exigida de quem envia linhas desta tabela (lista: basta uma delas). */
  tela: Tela | readonly Tela[];
  /** false: só sobe (fotos pesadas ficam na nuvem; o aparelho vê as que ele mesmo tirou). */
  desce?: boolean;
  /** O instalado pode enviar alterações desta tabela. */
  sobe: boolean;
  /** Colunas que NUNCA descem para os terminais; ao subir, nulo não apaga o valor da nuvem. */
  segredos?: readonly string[];
  /** Colunas que o terminal não altera: na atualização vale o da nuvem; na criação, o padrão. */
  protegidas?: Readonly<Record<string, string | number | null>>;
  /** Regra de negócio aplicada também na nuvem (a mesma do core). Devolve o motivo da recusa. */
  validar?: (dados: Record<string, unknown>, existe: boolean) => string | null;
  /** Linha que nunca muda depois de criada (movimentos, vendas): alteração vinda do terminal é recusada. */
  imutavel?: boolean;
}

const TELAS_OS = ["ordens_servico", "reparador", "campo", "campo_despacho"] as const;

export const REPLICACAO: Partial<Record<NomeTabela, RegraReplicacao>> = {
  loja: { tela: "empresa_lojas", sobe: true },
  perfil: { tela: "usuarios_perfis", sobe: true, protegidas: { padrao: 0 } },
  perfil_tela: { tela: "usuarios_perfis", sobe: true },
  usuario: { tela: "usuarios_perfis", sobe: true, segredos: ["senha_hash"], protegidas: { dono: 0 } },
  usuario_perfil: { tela: "usuarios_perfis", sobe: true },
  usuario_loja: { tela: "usuarios_perfis", sobe: true },
  terminal: { tela: "terminais", sobe: false },
  categoria: { tela: "produtos", sobe: true },
  area_producao: { tela: "produtos", sobe: true },
  produto: { tela: "produtos", sobe: true },
  produto_codigo: { tela: "produtos", sobe: true },
  /** Receita/rendimento (spec 73 §9.3): desce para o caixa instalado baixar os insumos vendendo sem internet. */
  produto_composicao: { tela: "produtos", sobe: true },
  produto_farmacia: { tela: "produtos", sobe: true },
  estoque_lote: { tela: "estoque", sobe: true },
  venda_receita: { tela: "pdv", sobe: true, imutavel: true },
  cliente: { tela: "clientes", sobe: true },
  fornecedor: { tela: "fornecedores", sobe: true },
  estoque_mov: { tela: "estoque", sobe: true, imutavel: true, validar: (d) => validarMovimento(String(d.tipo), Number(d.quantidade)) },
  caixa_sessao: { tela: "caixa_sessao", sobe: true },
  caixa_mov: { tela: "caixa_sessao", sobe: true, imutavel: true, validar: (d) => (["sangria", "suprimento"].includes(String(d.tipo)) && Number(d.valor) > 0 ? null : "Movimento de caixa inválido.") },
  // a venda só muda para ser cancelada (o status é o único campo que o terminal altera depois)
  venda: { tela: "pdv", sobe: true, validar: (d) => (["concluida", "cancelada"].includes(String(d.status)) && Number(d.total) >= 0 ? null : "Venda inválida.") },
  venda_item: { tela: "pdv", sobe: true, imutavel: true },
  pagamento: { tela: "pdv", sobe: true, imutavel: true, validar: (d) => (Number(d.valor) > 0 ? null : "Pagamento inválido.") },
  titulo_receber: { tela: "pdv", sobe: true },
  impressora: { tela: "perifericos", sobe: true },
  modelo_tributario: { tela: "notas", sobe: true },
  // a nota é emitida na nuvem e desce para o caixa (reimpressão do DANFCE sem internet)
  nota_fiscal: { tela: "notas", sobe: false },
  entrada_nota: { tela: "estoque", sobe: true },
  produto_fornecedor: { tela: "estoque", sobe: true },
  nota_evento: { tela: "notas", sobe: false },
  orcamento: { tela: "pedidos", sobe: true },
  orcamento_item: { tela: "pedidos", sobe: true },
  pedido: { tela: "pedidos", sobe: true, validar: (d) => (STATUS_PEDIDO.includes(String(d.status) as never) ? null : "Status de pedido inválido.") },
  pedido_item: { tela: "pedidos", sobe: true },
  pedido_status_hist: { tela: "pedidos", sobe: true, imutavel: true },
  categoria_financeira: { tela: "contas_pagar", sobe: true },
  titulo_pagar: { tela: "contas_pagar", sobe: true },
  pagamento_conta: { tela: "contas_pagar", sobe: true, imutavel: true, validar: (d) => (Number(d.valor) > 0 ? null : "Pagamento inválido.") },
  // food e delivery: o caixa instalado vê e fecha as comandas e entregas mesmo sem internet
  mesa: { tela: "mesas_comandas", sobe: true },
  adicional: { tela: "produtos", sobe: true },
  comanda: { tela: "mesas_comandas", sobe: true },
  comanda_item: { tela: "mesas_comandas", sobe: true },
  mesa_chamado: { tela: "mesas_comandas", sobe: true },
  entregador: { tela: "delivery", sobe: true },
  bairro_taxa: { tela: "delivery", sobe: true },
  entrega: { tela: "delivery", sobe: true },
  balanca: { tela: "perifericos", sobe: true },
  // TEF (spec 88 §2.4): a configuração desce para o caixa (o segredo cifrado nunca desce: ControlPay vai pela nuvem);
  // as transações do pinpad do caixa sobem (conciliação, suporte, roteiro de homologação)
  tef_config: { tela: "config_pagamentos", sobe: false, segredos: ["segredos_cifrados"] },
  tef_transacao: { tela: "pdv", sobe: true },
  // sem internet também: mensalidades (catraca), pré-venda do balcão, equipe e ponto, catraca e passagens (spec 75)
  recorrencia: { tela: "contas_receber", sobe: true },
  prevenda: { tela: "pdv", sobe: true },
  funcionario: { tela: "equipe", sobe: true },
  ponto_totem: { tela: "ponto", sobe: false },
  ponto_marcacao: { tela: "ponto", sobe: true },
  funcionario_lancamento: { tela: "folha", sobe: true },
  catraca: { tela: "perifericos", sobe: true },
  acesso_passagem: { tela: "contas_receber", sobe: true, imutavel: true },
  // OS e serviço em campo sem internet (spec 97 §3: técnico offline). Número de OS repetido entre aparelhos offline é
  // renumerado na nuvem; o índice do link público (orçamento, acompanhamento) é criado na nuvem ao chegar.
  ordem_servico: { tela: TELAS_OS, sobe: true },
  os_item: { tela: TELAS_OS, sobe: true },
  os_foto: { tela: TELAS_OS, sobe: true, desce: false, imutavel: true },
  campo_tipo: { tela: "campo_despacho", sobe: false },
  os_campo: { tela: ["campo", "campo_despacho"], sobe: true },
  campo_evento: { tela: ["campo", "campo_despacho"], sobe: true, imutavel: true },
  baixa: { tela: "contas_receber", sobe: true, imutavel: true, validar: (d) => (Number(d.valor) > 0 && Number(d.total_recebido) >= Number(d.valor) ? null : "Recebimento inválido.") },
};

/** Ordem de aplicação: pais antes dos filhos. */
export const ORDEM_TABELAS: NomeTabela[] = [
  "loja", "perfil", "perfil_tela", "usuario", "usuario_perfil", "usuario_loja", "terminal",
  "modelo_tributario", "categoria", "area_producao", "produto", "produto_codigo", "produto_composicao", "produto_farmacia", "estoque_lote", "cliente", "fornecedor", "estoque_mov",
  "caixa_sessao", "caixa_mov", "venda", "venda_item", "venda_receita", "pagamento", "titulo_receber", "impressora",
  "orcamento", "orcamento_item", "pedido", "pedido_item", "pedido_status_hist", "baixa",
  "categoria_financeira", "titulo_pagar", "pagamento_conta", "nota_fiscal", "nota_evento", "entrada_nota", "produto_fornecedor",
  "adicional", "mesa", "comanda", "comanda_item", "mesa_chamado", "entregador", "bairro_taxa", "entrega", "balanca",
  "recorrencia", "prevenda", "funcionario", "ponto_totem", "ponto_marcacao", "funcionario_lancamento", "catraca", "acesso_passagem",
  "tef_config", "tef_transacao",
  "ordem_servico", "os_item", "os_foto", "campo_tipo", "os_campo", "campo_evento",
];

export function regraDe(tabela: string): RegraReplicacao | undefined {
  return (REPLICACAO as Record<string, RegraReplicacao | undefined>)[tabela];
}

export interface LinhaSync {
  tabela: NomeTabela;
  dados: Record<string, unknown>;
}

export type ResultadoLinha =
  | { id: string; tabela: string; resultado: "aceito"; sinc: string }
  | { id: string; tabela: string; resultado: "ignorado"; sinc: string; motivo: "versao_antiga" }
  | { id: string; tabela: string; resultado: "recusado"; motivo: string };
