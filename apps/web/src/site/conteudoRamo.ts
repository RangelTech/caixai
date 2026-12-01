/**
 * O que cada página de ramo mostra "de cara" (spec 73 §7b): o print do topo (tela grande + celular por cima), três números
 * e a grade de tudo que o sistema já faz naquele negócio. A jornada passo a passo continua em ramos.ts.
 */
import { Banknote, Bot, Boxes, CalendarClock, ChefHat, ClipboardList, FileText, Globe, Landmark, ReceiptText, Store, Truck, Users, Wrench, type LucideIcon } from "lucide-react";

export interface Recurso {
  grupo: string;
  icone: LucideIcon;
  itens: string[];
}
export interface Conteudo {
  /** tela grande do topo e, por cima, um celular */
  capa: { tela: string; cel?: string; legenda: string };
  numeros: [string, string][];
  recursos: Recurso[];
}

const c = (ramo: string, n: string) => `/site/c/${ramo}/${n}.webp`;

/** Grupos que todo ramo tem (todo plano leva tudo). */
const FISCAL: Recurso = { grupo: "Fiscal e reforma", icone: FileText, itens: ["NFC-e, NF-e e NFS-e", "Simples, MEI, presumido e lucro real", "IBS, CBS e cClassTrib sugeridos pelo NCM", "Contingência sem internet", "XML e DANFE para o contador", "Cancelamento e inutilização"] };
const DINHEIRO: Recurso = { grupo: "Dinheiro e bancos", icone: Landmark, itens: ["Pix pela sua chave, sem taxa", "Pix e boleto pela API de 13 bancos", "Mercado Pago e maquininha Point", "Link de pagamento no WhatsApp", "Contas a pagar e a receber", "Conciliação do extrato"] };
const IA: Recurso = { grupo: "IA que trabalha", icone: Bot, itens: ["Atende no WhatsApp e no Instagram", "Responde com os números da sua empresa", "Lança conta, cadastra e marca horário", "Ajusta a tributação da reforma", "Ou conecte o seu Claude, ChatGPT ou Gemini"] };

export const CONTEUDO: Record<string, Conteudo> = {
  food: {
    capa: { tela: c("food", "caixa_delivery"), cel: c("food", "garcom_lancar"), legenda: "O quadro do delivery e o garçom lançando o pedido no celular." },
    numeros: [
      ["4 canais", "mesa, totem, balcão e delivery no mesmo caixa"],
      ["0%", "de comissão no delivery pelo seu link"],
      ["1 toque", "e o pedido chega na cozinha e no bar"],
    ],
    recursos: [
      { grupo: "Salão e mesas", icone: Users, itens: ["Mapa de mesas com tempo e valor", "Garçom lança no próprio celular", "QR Code na mesa: o cliente pede sozinho", "Chamar garçom e pedir a conta pelo QR", "Divisão de conta e taxa de 10%", "Comandas e balcão do bar"] },
      { grupo: "Cozinha e produção", icone: ChefHat, itens: ["Tela da cozinha por área (chapa, bar, fritadeira)", "Observação do item (\"sem cebola\")", "Pronto avisa o garçom", "Cardápio com foto e categorias", "Combos montáveis (escolha o lanche e a bebida)"] },
      { grupo: "Delivery e totem", icone: Truck, itens: ["Cardápio online com a sua marca", "Taxa de entrega por bairro", "Quadro: novos, preparando, prontos, em rota", "Motoboys e acerto do dia", "Link para o cliente acompanhar", "Totem: pede e paga sozinho"] },
      { grupo: "Caixa", icone: Store, itens: ["Formas de pagamento por caixa", "Troca de operador pelo PIN", "Sangria com autorização", "Fechamento cego da gaveta", "Vende sem internet (app instalado)"] },
      FISCAL,
      DINHEIRO,
      IA,
      { grupo: "Gestão", icone: ClipboardList, itens: ["Vendas por canal, prato e hora", "Ticket médio e comparativos", "Estoque de insumos e compras pelo XML", "Perfis: garçom, cozinha, caixa, gerente", "Várias lojas no mesmo login"] },
    ],
  },
  mercado: {
    capa: { tela: c("supermercado", "06_caixa"), cel: c("supermercado", "20_ia_atendimento"), legenda: "O caixa passando as compras e a IA respondendo um cliente no WhatsApp." },
    numeros: [
      ["< 100 ms", "para o item aparecer na tela do caixa"],
      ["Offline", "o caixa instalado vende e emite sem internet"],
      ["2 min", "para o gerente conferir todos os caixas do dia"],
    ],
    recursos: [
      { grupo: "Frente de caixa", icone: Store, itens: ["Leitor, balança e etiqueta de peso", "Atalhos de teclado (F2, F4, F10, 6*)", "Vários caixas, cada um com suas formas", "Troca de operadora pelo PIN", "Sangria e suprimento com autorização", "Fechamento cego e comprovante"] },
      { grupo: "Estoque e compras", icone: Boxes, itens: ["Entrada pelo XML do fornecedor", "Fardo vira unidade com o custo certo", "Alerta de estoque mínimo", "Pedido de compra e inventário", "Código interno curto para a balança"] },
      { grupo: "Clientes", icone: Users, itens: ["Crediário próprio com limite", "Lembrete de parcela no WhatsApp", "Cliente identificado no cupom", "Entrega com taxa por bairro"] },
      FISCAL,
      DINHEIRO,
      IA,
      { grupo: "Gestão", icone: ClipboardList, itens: ["Vendas por dia, produto, hora e operadora", "Margem e curva ABC", "Fechamentos conferidos com observação", "Perfis: operadora, gerente, estoque, financeiro", "Várias lojas e caixas"] },
      { grupo: "Venda online", icone: Globe, itens: ["Loja online com seus produtos", "Pedido de entrega pelo WhatsApp", "Pix na hora pelo link"] },
    ],
  },
  atacado: {
    capa: { tela: c("distribuidora", "escritorio_pedidos"), cel: c("distribuidora", "vendedor_rota"), legenda: "Os pedidos por etapa no escritório e a rota do vendedor no celular." },
    numeros: [
      ["Sem instalar", "o vendedor usa o navegador do celular"],
      ["1 clique", "fatura com NF-e, baixa estoque e gera o boleto"],
      ["Automática", "a baixa do boleto pelo retorno do banco"],
    ],
    recursos: [
      { grupo: "Força de vendas", icone: Users, itens: ["Rota e agenda de visitas", "Carteira de clientes por vendedor", "Pedido na visita, com o preço de atacado", "Meta e comissão na primeira tela", "Sugestão da IA do que oferecer", "Funciona no navegador do celular"] },
      { grupo: "Pedidos e faturamento", icone: ClipboardList, itens: ["Orçamento vira pedido", "Etapas: separação, pronto, em rota", "Faturar gera NF-e e parcelas", "Preço de atacado por quantidade", "Entrega com endereço e motorista"] },
      { grupo: "Compras e estoque", icone: Boxes, itens: ["XML do fornecedor com fator de conversão", "Compra em fardo, vende em unidade", "Custo médio atualizado", "Duplicatas no contas a pagar", "Estoque mínimo"] },
      { grupo: "Financeiro", icone: Banknote, itens: ["Boleto pela API do seu banco", "Retorno dá baixa sozinho", "Aviso de vencimento no WhatsApp", "Pagamento em lote", "Fluxo de caixa"] },
      FISCAL,
      DINHEIRO,
      IA,
      { grupo: "Gestão", icone: ReceiptText, itens: ["Vendas por vendedor, cliente e produto", "Inadimplência por cliente", "Comissão calculada", "Perfis: vendedor, faturamento, financeiro"] },
    ],
  },
  auto: {
    capa: { tela: c("oficina", "recepcao_os"), cel: c("oficina", "cliente_orcamento"), legenda: "As ordens de serviço por etapa e o cliente aprovando o orçamento no celular." },
    numeros: [
      ["Pelo celular", "o cliente aprova o orçamento item a item"],
      ["NFS-e", "da mão de obra no padrão nacional"],
      ["FIPE", "na ficha de cada carro do pátio"],
    ],
    recursos: [
      { grupo: "Ordem de serviço", icone: Wrench, itens: ["Fotos do veículo e laudo", "Peças do estoque e mão de obra", "Etapas: aberta, aguardando, aprovada, pronta", "Aprovação do cliente por link", "Assinatura na entrega", "Busca por placa"] },
      { grupo: "Agenda", icone: CalendarClock, itens: ["Agenda por mecânico", "Tempo de cada serviço", "IA marca a revisão pelo WhatsApp", "Lembrete para o cliente"] },
      { grupo: "Revenda de veículos", icone: Store, itens: ["Ficha completa com tabela FIPE", "Fotos, opcionais e preço mínimo", "Vitrine online dos carros", "Propostas e NF-e na venda", "OS interna de preparação"] },
      { grupo: "Peças e estoque", icone: Boxes, itens: ["Entrada pelo XML", "Peça sai pela OS", "Estoque mínimo", "Custo e margem por peça"] },
      FISCAL,
      DINHEIRO,
      IA,
      { grupo: "Gestão", icone: ClipboardList, itens: ["OS por mecânico e por período", "Faturamento de serviço e peça", "Perfis: recepção, mecânico, gerente"] },
    ],
  },
  clinica: {
    capa: { tela: c("clinica", "recepcao_dia"), cel: c("clinica", "cliente_horario"), legenda: "A agenda do dia da equipe e o paciente escolhendo o horário pelo link." },
    numeros: [
      ["24 h", "o cliente marca sozinho pelo seu link"],
      ["Só livre", "a IA e o link só oferecem horário vago"],
      ["Por cor", "cada profissional com a sua jornada"],
    ],
    recursos: [
      { grupo: "Agenda", icone: CalendarClock, itens: ["Dia e semana de toda a equipe", "Jornada e cor por profissional", "Encaixe e bloqueio", "Situação: marcado, confirmado, atendido, faltou", "Duração por serviço"] },
      { grupo: "Cliente", icone: Users, itens: ["Link para marcar sozinho", "Lembrete e confirmação", "Confirmação pelo WhatsApp"] },
      { grupo: "Cobrança", icone: Banknote, itens: ["Pix ou link antes do horário", "Recebe no caixa ao fim do atendimento"] },
      FISCAL,
      DINHEIRO,
      IA,
    ],
  },
  moda: {
    capa: { tela: c("roupas", "vitrine"), cel: c("roupas", "vitrine_cel"), legenda: "A loja online pronta, no computador e no celular da cliente." },
    numeros: [
      ["1 estoque", "para a loja física e a loja online"],
      ["Grade", "de cor e tamanho com foto por variação"],
      ["3x", "no crediário, com lembrete de parcela"],
    ],
    recursos: [
      { grupo: "Produtos", icone: Boxes, itens: ["Grade de cor e tamanho", "Foto por variação", "Estoque por variação", "Entrada pelo XML"] },
      { grupo: "Venda", icone: Store, itens: ["Caixa com busca por nome", "Cartão parcelado", "Crediário com limite por cliente", "Troca e devolução no caixa", "Vendedoras com comissão"] },
      { grupo: "Loja online", icone: Globe, itens: ["Site pronto com a sua marca", "Destaques e categorias", "Frete por região e retirada", "Link para a bio do Instagram"] },
      { grupo: "Clientes", icone: Users, itens: ["Crediário sob controle", "Lembrete no WhatsApp", "Histórico de compras"] },
      FISCAL,
      DINHEIRO,
      IA,
    ],
  },
  eletronicos: {
    capa: { tela: c("eletronicos", "caixa_pagamento"), cel: c("eletronicos", "ia_atendimento"), legenda: "A venda parcelada no caixa e a IA respondendo o cliente." },
    numeros: [
      ["10x", "no crédito, com a NFC-e na hora"],
      ["IMEI", "e número de série na OS da assistência"],
      ["Online", "lançamentos em destaque na sua vitrine"],
    ],
    recursos: [
      { grupo: "Venda", icone: Store, itens: ["Produto com EAN, foto e garantia", "Crédito parcelado", "Combo: aparelho, capa e película", "Vendedores com comissão"] },
      { grupo: "Assistência técnica", icone: Wrench, itens: ["OS com IMEI ou número de série", "Laudo e orçamento", "Aprovação pelo celular", "NFS-e do serviço"] },
      { grupo: "Estoque", icone: Boxes, itens: ["Entrada pelo XML", "Estoque mínimo", "Custo e margem por produto"] },
      { grupo: "Loja online", icone: Globe, itens: ["Vitrine com destaques", "Parcelamento e retirada", "Pedido cai no sistema"] },
      FISCAL,
      DINHEIRO,
      IA,
    ],
  },
};
