/**
 * O que cada página de ramo mostra "de cara" (spec 73 §7b): o print do topo (tela grande + celular por cima), três números
 * e a grade de tudo que o sistema já faz naquele negócio. A jornada passo a passo continua em ramos.ts.
 */
import { Banknote, Bot, Boxes, FileSignature, ShieldCheck, CalendarClock, ChefHat, ClipboardList, Clock, DoorOpen, Dumbbell, FileText, Globe, Landmark, Pill, ReceiptText, Store, Truck, Users, Wrench, type LucideIcon } from "lucide-react";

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
const FISCAL: Recurso = { grupo: "Fiscal e reforma", icone: FileText, itens: ["NFC-e e NF-e em todos os estados", "NFS-e pelo emissor nacional", "Simples, MEI, presumido e lucro real", "IBS, CBS e cClassTrib sugeridos pelo NCM", "Contingência sem internet", "Situação da SEFAZ do seu estado na tela", "XML e DANFE para o contador"] };
const DINHEIRO: Recurso = { grupo: "Dinheiro e bancos", icone: Landmark, itens: ["Pix pela sua chave, sem taxa", "Boleto automático em 17 bancos e Pix direto no banco em 11", "Maquininha integrada: Point, Stone, Cielo, Rede, Getnet, PagBank", "Link de pagamento no WhatsApp", "Contas a pagar e a receber", "Conciliação do extrato"] };
const EQUIPE: Recurso = { grupo: "Equipe e ponto", icone: Clock, itens: ["Ponto pelo celular com foto e localização", "Tablet de ponto com PIN e foto", "Espelho do mês com extra, falta e feriado", "Folha com salário, comissão e vales", "Custo da equipe por mês"] };
const IA: Recurso = { grupo: "O Sócio trabalha junto", icone: Bot, itens: ["Atende no WhatsApp e no Instagram", "Responde com os números da sua empresa", "Lança conta, cadastra e marca horário", "Ajusta a tributação da reforma", "Ou conecte o seu Claude, ChatGPT ou Gemini"] };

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
      EQUIPE,
      IA,
      { grupo: "Gestão", icone: ClipboardList, itens: ["Vendas por canal, prato e hora", "Ticket médio e comparativos", "Estoque de insumos e compras pelo XML", "Perfis: garçom, cozinha, caixa, gerente", "Várias lojas no mesmo login"] },
    ],
  },
  mercado: {
    capa: { tela: c("supermercado", "06_caixa"), cel: c("supermercado", "20_ia_atendimento"), legenda: "O caixa passando as compras e o Sócio respondendo um cliente no WhatsApp." },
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
      EQUIPE,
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
      { grupo: "Força de vendas", icone: Users, itens: ["Rota e agenda de visitas", "Carteira de clientes por vendedor", "Pedido na visita, com o preço de atacado", "Meta e comissão na primeira tela", "Sugestão do Sócio do que oferecer", "Funciona no navegador do celular"] },
      { grupo: "Pedidos e faturamento", icone: ClipboardList, itens: ["Orçamento vira pedido", "Etapas: separação, pronto, em rota", "Faturar gera NF-e e parcelas", "Preço de atacado por quantidade", "Entrega com endereço e motorista"] },
      { grupo: "Compras e estoque", icone: Boxes, itens: ["XML do fornecedor com fator de conversão", "Compra em fardo, vende em unidade", "Custo médio atualizado", "Duplicatas no contas a pagar", "Estoque mínimo"] },
      { grupo: "Financeiro", icone: Banknote, itens: ["Boleto pela API do seu banco", "Retorno dá baixa sozinho", "Aviso de vencimento no WhatsApp", "Pagamento em lote", "Fluxo de caixa"] },
      FISCAL,
      DINHEIRO,
      EQUIPE,
      IA,
      { grupo: "Gestão", icone: ReceiptText, itens: ["Vendas por vendedor, cliente e produto", "Inadimplência por cliente", "Comissão calculada", "Perfis: vendedor, faturamento, financeiro"] },
    ],
  },
  auto: {
    capa: { tela: c("oficina", "recepcao_os"), cel: c("oficina", "cliente_orcamento"), legenda: "As ordens de serviço por etapa e o cliente aprovando o orçamento no celular." },
    numeros: [
      ["Pelo celular", "o cliente aprova o orçamento item a item"],
      ["NFS-e", "da mão de obra no padrão nacional"],
      ["Histórico", "de cada carro pela placa"],
    ],
    recursos: [
      { grupo: "Ordem de serviço", icone: Wrench, itens: ["Fotos do veículo e laudo", "Peças do estoque e mão de obra", "Etapas: aberta, aguardando, aprovada, pronta", "Aprovação do cliente por link", "Assinatura na entrega", "Busca por placa"] },
      { grupo: "Agenda", icone: CalendarClock, itens: ["Agenda por mecânico", "Tempo de cada serviço", "O Sócio marca a revisão pelo WhatsApp", "Lembrete para o cliente"] },
      { grupo: "Peças e estoque", icone: Boxes, itens: ["Entrada pelo XML", "Peça sai pela OS", "Estoque mínimo", "Custo e margem por peça"] },
      FISCAL,
      DINHEIRO,
      EQUIPE,
      IA,
      { grupo: "Gestão", icone: ClipboardList, itens: ["OS por mecânico e por período", "Faturamento de serviço e peça", "Perfis: recepção, mecânico, gerente"] },
    ],
  },  veiculos: {
    capa: { tela: c("veiculos", "estoque"), cel: c("veiculos", "vitrine_cel"), legenda: "O pátio com a FIPE de cada carro e a vitrine no celular do cliente." },
    numeros: [
      ["FIPE", "na ficha de cada carro do pátio"],
      ["Preço mínimo", "para o consultor negociar sem ligar para o dono"],
      ["NF-e", "da venda saindo da proposta aprovada"],
    ],
    recursos: [
      { grupo: "Pátio", icone: Store, itens: ["Ficha completa com tabela FIPE", "Fotos, opcionais, placa e km", "Preço e preço mínimo", "Em estoque e vendidos"] },
      { grupo: "Venda", icone: ReceiptText, itens: ["Propostas por interessado", "Proposta aprovada vira venda", "NF-e de venda do veículo", "Comissão do consultor"] },
      { grupo: "Preparação", icone: Wrench, itens: ["OS interna de higienização e revisão", "Custo somado ao carro", "Margem real de cada venda"] },
      { grupo: "Vitrine online", icone: Boxes, itens: ["Carros publicados com fotos", "Botão de WhatsApp", "O Sócio responde quem pergunta"] },
      FISCAL,
      DINHEIRO,
      EQUIPE,
      IA,
      { grupo: "Gestão", icone: ClipboardList, itens: ["OS por mecânico e por período", "Faturamento de serviço e peça", "Perfis: recepção, mecânico, gerente"] },
    ],
  },
  clinica: {
    capa: { tela: c("clinica", "02_atendimento_tres_colunas"), cel: c("clinica", "cliente_horario"), legenda: "O atendimento com evolução, CID-10 e IA, e o paciente marcando pelo link." },
    numeros: [
      ["24 h", "o cliente marca sozinho pelo seu link"],
      ["Só livre", "a IA e o link só oferecem horário vago"],
      ["Por cor", "cada profissional com a sua jornada"],
    ],
    recursos: [
      { grupo: "Agenda", icone: CalendarClock, itens: ["Dia e semana de toda a equipe", "Jornada e cor por profissional", "Encaixe e bloqueio", "Situação: marcado, confirmado, atendido, faltou", "Duração por serviço"] },
      { grupo: "Cliente", icone: Users, itens: ["Link para marcar sozinho", "Lembrete e confirmação", "Confirmação pelo WhatsApp"] },
      { grupo: "Consultório", icone: FileText, itens: ["Fila do dia com alergias em destaque", "Evolução com CID-10 oficial", "Receita, atestado e exames impressos", "IA que lê os exames do paciente", "Prontuário com sigilo e leitura registrada"] },
      { grupo: "Cobrança", icone: Banknote, itens: ["Particular, convênio ou retorno", "Recebe no caixa ao fim do atendimento"] },
      FISCAL,
      DINHEIRO,
      EQUIPE,
      IA,
    ],
  },
  beleza: {
    capa: { tela: c("beleza", "02_ficha_e_comanda"), cel: c("beleza", "04_cliente_marca_pelo_link"), legenda: "A ficha da cliente com a comanda e a cliente marcando pelo link." },
    numeros: [
      ["1 cobrança", "serviço, extra e produto na mesma comanda"],
      ["Por profissional", "comissão calculada sozinha"],
      ["24 h", "a cliente marca pelo link ou pelo WhatsApp"],
    ],
    recursos: [
      { grupo: "Agenda", icone: CalendarClock, itens: ["Agenda por profissional e por serviço", "Encaixe e bloqueio", "Link para a cliente marcar", "IA marca pelo WhatsApp"] },
      { grupo: "Ficha e comanda", icone: ClipboardList, itens: ["Alergias e cuidados em destaque", "Fórmula da coloração e preferências", "Fotos de antes e depois", "Comanda com serviços extras e produtos", "Comissão de cada profissional"] },
      FISCAL,
      DINHEIRO,
      EQUIPE,
      IA,
    ],
  },
  campo: {
    capa: { tela: c("campo", "05_despacho_quadro"), cel: c("campo", "01_tecnico_agenda"), legenda: "O quadro do despacho e a agenda do técnico no celular." },
    numeros: [
      ["Foto + GPS", "evidência com hora e lugar em cada visita"],
      ["Sem sinal", "o celular guarda e envia quando volta"],
      ["Nota 1 a 5", "o cliente acompanha e avalia pelo link"],
    ],
    recursos: [
      { grupo: "Despacho", icone: Truck, itens: ["Chamado com endereço, contrato e janela", "Quadro por técnico com arrastar", "Atrasadas em vermelho, não atendidas na fila", "Chamado aberto pela IA do WhatsApp"] },
      { grupo: "Técnico", icone: Wrench, itens: ["Aceitar, a caminho, cheguei", "Fotos, serial, medições e checklist obrigatórios", "Materiais do catálogo", "Assinatura do cliente na tela", "Pix, maquininha, link, dinheiro ou boleto"] },
      { grupo: "Gestão", icone: Users, itens: ["Resolvido na 1ª visita e tempo no local", "Não atendidas por motivo", "Valor cobrado e avaliação por técnico"] },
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
      EQUIPE,
      IA,
    ],
  },
  farmacia: {
    capa: { tela: c("farmacia", "balcao_receita"), legenda: "A receita preenchida no balcão; o caixa só puxa o número." },
    numeros: [
      ["1 vez", "a receita é digitada, no balcão"],
      ["SNGPC", "enviado direto para a ANVISA"],
      ["FEFO", "sai primeiro o lote que vence primeiro"],
    ],
    recursos: [
      { grupo: "Balcão e caixa", icone: Pill, itens: ["Pré-venda numerada no balcão", "Receita retida (controlados e antibióticos)", "Caixa puxa pelo número (F5)", "Perfumaria e higiene no mesmo cupom"] },
      { grupo: "Medicamentos", icone: Boxes, itens: ["Registro na ANVISA, PMC e tarja", "Lote e validade na entrada da nota", "Vence primeiro, sai primeiro", "Aviso do que está vencendo"] },
      { grupo: "Controlados", icone: ClipboardList, itens: ["Livro de controlados", "SNGPC: inventário e movimentação", "Envio e validação pela API da ANVISA", "Perdas com o motivo da ANVISA"] },
      FISCAL,
      DINHEIRO,
      EQUIPE,
      IA,
    ],
  },
  academia: {
    capa: { tela: c("academia", "mensalidades_shape"), cel: c("equipe", "ponto_celular"), legenda: "As mensalidades com o app Shape e o ponto do professor pelo celular." },
    numeros: [
      ["Sem internet", "a catraca continua liberando quem está em dia"],
      ["1 clique", "na matrícula o aluno ganha o app Shape de treino e dieta"],
      ["0 planilha", "mensalidade, ponto e folha no mesmo sistema"],
    ],
    recursos: [
      { grupo: "Alunos e mensalidades", icone: Users, itens: ["Plano recorrente por aluno", "Boleto, link e Pix da mensalidade", "Quem está em dia e quem atrasou", "Bloqueio automático depois da tolerância"] },
      { grupo: "Catraca", icone: DoorOpen, itens: ["Control iD, Topdata, Henry e Toletus", "Lista dentro da catraca (funciona sem o computador)", "Modo online pelo caixa instalado", "Registro de cada passagem"] },
      { grupo: "App Shape", icone: Dumbbell, itens: ["Acesso criado na matrícula, link no WhatsApp ou e-mail", "Treino e dieta com IA no celular do aluno", "Evolução, check-ins e ranking", "Atrasou a mensalidade, o app pausa junto com a catraca"] },
      FISCAL,
      DINHEIRO,
      EQUIPE,
      IA,
    ],
  },
  escola: {
    capa: { tela: c("escola", "horario"), cel: c("escola", "aluno_horario"), legenda: "O horário gerado sem conflito e a área do aluno no celular." },
    numeros: [
      ["5 s", "para gerar o horário de 12 turmas e 25 professores, sem conflito (medido)"],
      ["1 login", "para a família ver todos os filhos, com o mural da turma"],
      ["Celular", "rematrícula com contrato assinado, sem papel"],
    ],
    recursos: [
      { grupo: "Secretaria", icone: Users, itens: ["Matrícula e rematrícula online com contrato", "Mensalidade com desconto de irmão e bolsa", "Matrícula nova pelo link da escola", "Educacenso e conferências da LDB", "Boletim e declaração para imprimir"] },
      { grupo: "Pais", icone: ShieldCheck, itens: ["Área dos pais com todos os filhos", "Mural da turma com fotos", "Autorização de uso de imagem", "Reunião com o professor pela agenda"] },
      { grupo: "Horário e diário", icone: CalendarClock, itens: ["Gerador de horário com regras da escola", "Ajuste e trava com conferência na hora", "Chamada, conteúdo e tarefa pelo celular", "Nota, conceito ou parecer"] },
      { grupo: "Área do aluno", icone: Globe, itens: ["Horário, notas e frequência", "Recados com confirmação de leitura", "Boletos e mensalidades", "Faculdade: grade montada pelo aluno"] },
      DINHEIRO,
      EQUIPE,
      IA,
    ],
  },
  eletronicos: {
    capa: { tela: c("eletronicos", "caixa_pagamento"), cel: c("eletronicos", "ia_atendimento"), legenda: "A venda parcelada no caixa e o Sócio respondendo o cliente." },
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
      EQUIPE,
      IA,
    ],
  },
  contratos: {
    capa: { tela: c("contratos", "concluido"), cel: c("contratos", "assinar_celular"), legenda: "O contrato assinado por todos e a assinatura pelo celular." },
    numeros: [
      ["1 minuto", "para assinar pelo celular, com código pelo outro canal"],
      ["ICP-Brasil", "selo digital no documento final, conferível por qualquer um"],
      ["R$ 0", "por assinatura: vem no plano"],
    ],
    recursos: [
      { grupo: "Montar o contrato", icone: FileSignature, itens: ["Sobe o PDF pronto", "Ou monta com o Sócio, por texto ou voz", "Conferência jurídica automática", "Ajustar sozinho com o que mudou marcado"] },
      { grupo: "Assinar", icone: ShieldCheck, itens: ["Link no WhatsApp ou e-mail", "Código pelo outro canal, nome e CPF", "Ordem: todos juntos ou um depois do outro", "Lembrete, recusa e prazo"] },
      { grupo: "Guardar e provar", icone: FileText, itens: ["Página de assinaturas e de evidências", "Selo PAdES com certificado ICP-Brasil", "Verificação pública pelo QR", "Histórico que acusa alteração"] },
      IA,
    ],
  },
};
