/**
 * Catálogo de telas (spec 67 §9). A permissão é POR TELA: ter a tela é poder usar tudo o que está nela.
 * Ações sensíveis moram numa tela própria (ex.: `autorizacoes_caixa`).
 * Todo endpoint da API declara a tela a que pertence; o CI confere que nenhum fica sem tela.
 */

export const GRUPOS = {
  vendas: "Vendas",
  pedidos_food: "Pedidos e food",
  servicos: "Serviços",
  escola: "Escola",
  cadastros: "Cadastros",
  financeiro: "Financeiro",
  fiscal: "Fiscal",
  gestao: "Gestão",
  equipe: "Equipe",
  configuracao: "Configuração",
} as const;

export type Grupo = keyof typeof GRUPOS;

interface DefTela {
  nome: string;
  grupo: Grupo;
  descricao: string;
}

export const TELAS = {
  pdv: { nome: "Frente de caixa", grupo: "vendas", descricao: "Vender no balcão, receber e imprimir" },
  totem: { nome: "Totem de autoatendimento", grupo: "vendas", descricao: "O cliente pede e paga sozinho, no Pix ou no cartão do pinpad" },
  balcao: { nome: "Balcão (pré-venda)", grupo: "vendas", descricao: "Lançar os itens e a receita no balcão e mandar ao caixa pelo número" },
  caixa_sessao: { nome: "Caixa do dia", grupo: "vendas", descricao: "Abrir, suprir e fechar o caixa" },
  vendas: { nome: "Vendas", grupo: "vendas", descricao: "Histórico, reimpressão e cancelamento de venda" },
  autorizacoes_caixa: { nome: "Autorizações do caixa", grupo: "vendas", descricao: "Liberar desconto acima do limite e sangria com o próprio PIN" },
  fechamentos_caixa: { nome: "Fechamentos de caixa", grupo: "vendas", descricao: "Ver o fechamento de todos os caixas e operadores, as diferenças, e conferir" },

  pedidos: { nome: "Pedidos", grupo: "pedidos_food", descricao: "Orçamentos e pedidos de venda" },
  pedidos_equipe: { nome: "Pedidos da equipe", grupo: "pedidos_food", descricao: "Ver e faturar os pedidos de todos os vendedores (sem ela, o vendedor externo só vê os dele)" },
  forca_vendas: { nome: "Força de vendas", grupo: "pedidos_food", descricao: "Carteira de clientes, pedido na visita e IA para o vendedor externo" },
  mesas_comandas: { nome: "Mesas e comandas", grupo: "pedidos_food", descricao: "Abrir mesa, lançar e fechar comanda" },
  cozinha: { nome: "Cozinha", grupo: "pedidos_food", descricao: "Tela de produção por setor" },
  delivery: { nome: "Delivery", grupo: "pedidos_food", descricao: "Entregas e retiradas" },
  loja_online: { nome: "Loja online", grupo: "pedidos_food", descricao: "O site de venda da loja: endereço, aparência, frete e produtos à venda" },

  agenda: { nome: "Agenda", grupo: "servicos", descricao: "Horários marcados, visitas e o link para o cliente agendar" },
  agenda_equipe: { nome: "Agenda da equipe", grupo: "servicos", descricao: "Ver e marcar na agenda de todos e configurar a agenda (sem ela, cada um vê só a sua)" },
  ordens_servico: { nome: "Ordens de serviço", grupo: "servicos", descricao: "Abrir, orçar, executar e entregar OS" },
  reparador: { nome: "Assistente do reparador", grupo: "servicos", descricao: "Ajuda na manutenção do veículo: causa provável, teste, passo a passo e peças" },
  consultorio: { nome: "Consultório", grupo: "servicos", descricao: "Atender o paciente: fila do dia, evolução com CID, receita, atestado, exames e IA de apoio no prontuário" },
  campo: { nome: "Técnico em campo", grupo: "servicos", descricao: "Minha agenda de OS na rua: a caminho, cheguei, evidências, cobrança e assinatura do cliente" },
  campo_despacho: { nome: "Despacho de campo", grupo: "servicos", descricao: "Abrir chamado, agendar e distribuir as OS de campo entre os técnicos, ver todas e os relatórios do campo" },
  senhas: { nome: "Senhas e chamada", grupo: "servicos", descricao: "Chamar a próxima senha no guichê, balcão ou consultório, emitir senha na recepção e ver quem espera" },
  senhas_config: { nome: "Configurar senhas", grupo: "configuracao", descricao: "Filas, guichês, modelo (clínica, food, balcão...), totem de senha e TV de chamada" },
  ficha_clientes: { nome: "Fichas de clientes", grupo: "servicos", descricao: "Prontuário do paciente ou ficha do cliente: registro de cada atendimento, anexos, alertas e preferências" },

  produtos: { nome: "Produtos", grupo: "cadastros", descricao: "Produtos, serviços, preços e tributação" },
  veiculos: { nome: "Veículos", grupo: "cadastros", descricao: "Estoque de carros e motos: ficha, fotos, FIPE e anúncio na loja online" },
  estoque: { nome: "Estoque", grupo: "cadastros", descricao: "Entradas, ajustes e inventário" },
  etiquetas: { nome: "Etiquetas", grupo: "cadastros", descricao: "Impressão de etiquetas de preço e balança" },
  clientes: { nome: "Clientes", grupo: "cadastros", descricao: "Cadastro e limite de crédito" },
  fornecedores: { nome: "Fornecedores", grupo: "cadastros", descricao: "Cadastro de fornecedores" },
  equipe: { nome: "Funcionários", grupo: "equipe", descricao: "Cadastro da equipe, jornada, salário, PIN e link do ponto" },
  ponto: { nome: "Ponto", grupo: "equipe", descricao: "Marcações, quem está na loja, espelho do mês, ajustes e totens" },
  folha: { nome: "Folha de pagamento", grupo: "equipe", descricao: "Fechamento do mês, vales, comissões, custo da equipe" },

  contas_receber: { nome: "Contas a receber", grupo: "financeiro", descricao: "Crediário, títulos, cobrança e baixa" },
  contas_pagar: { nome: "Contas a pagar", grupo: "financeiro", descricao: "Lançar, agendar e pagar contas" },
  fluxo_caixa: { nome: "Fluxo de caixa", grupo: "financeiro", descricao: "Previsto e realizado por conta" },

  notas: { nome: "Notas fiscais", grupo: "fiscal", descricao: "Emitir, consultar e cancelar notas" },

  relatorios: { nome: "Relatórios", grupo: "gestao", descricao: "Vendas, margem, estoque e inadimplência" },
  ia: { nome: "Assistente IA", grupo: "gestao", descricao: "Conversar com a IA do sistema" },
  contratos: { nome: "Contratos", grupo: "gestao", descricao: "Subir ou montar contratos com o Sócio, mandar para assinar e acompanhar quem já assinou" },
  contratos_assinar: { nome: "Assinar pela empresa", grupo: "gestao", descricao: "Assinar contratos em nome da empresa (com o certificado da empresa, quando houver)" },
  canais: { nome: "Canais", grupo: "gestao", descricao: "WhatsApp, Instagram e perfil de atendimento" },

  empresa_lojas: { nome: "Empresa e lojas", grupo: "configuracao", descricao: "Dados da empresa e das lojas" },
  usuarios_perfis: { nome: "Usuários e perfis", grupo: "configuracao", descricao: "Usuários, perfis e telas de cada perfil" },
  terminais: { nome: "Computadores", grupo: "configuracao", descricao: "Onde o Gesthor está instalado e o servidor da loja" },
  config_fiscal: { nome: "Configuração fiscal", grupo: "configuracao", descricao: "Certificado, séries e ambiente" },
  config_pagamentos: { nome: "Pagamentos online", grupo: "configuracao", descricao: "Contas de Pix e link de pagamento" },
  perifericos: { nome: "Periféricos", grupo: "configuracao", descricao: "Impressoras, balanças e gaveta" },
  assinatura: { nome: "Assinatura", grupo: "configuracao", descricao: "Plano e pagamento do Gesthor" },
  escola: { nome: "Secretaria escolar", grupo: "escola", descricao: "Ano letivo, cursos, séries, disciplinas, turmas, salas, professores, matrículas, mensalidades, boletim e configuração da avaliação" },
  escola_horario: { nome: "Horário de aula", grupo: "escola", descricao: "Gerar, ajustar e publicar o horário das turmas e dos professores" },
  escola_diario: { nome: "Diário de classe", grupo: "escola", descricao: "Minhas aulas, chamada, conteúdo, tarefa e notas" },
  escola_recados: { nome: "Recados da escola", grupo: "escola", descricao: "Recados para a escola, a turma ou o aluno, com confirmação de leitura" },
} as const satisfies Record<string, DefTela>;

export type Tela = keyof typeof TELAS;

export const TODAS_TELAS = Object.keys(TELAS) as Tela[];

export function ehTela(v: unknown): v is Tela {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(TELAS, v);
}

export function telasDoGrupo(g: Grupo): Tela[] {
  return TODAS_TELAS.filter((t) => TELAS[t].grupo === g);
}
