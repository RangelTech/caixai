/**
 * Conteúdo das páginas por ramo (spec 73 §7): cada ramo conta o dia de cada pessoa do negócio, passo a passo, com print real
 * do sistema (cases de demonstração em produção). Prints em /site/c/<ramo>/<print>.webp; fotos de ambiente em /site/amb/<ramo>.webp, geradas por IA (sem crédito a dar).
 */
import { Bike, Car, Wrench, ChefHat, Dumbbell, FileSignature, GraduationCap, HardHat, Laptop, Pill, Scissors, Shirt, ShoppingBasket, Stethoscope, Truck, type LucideIcon } from "lucide-react";

export interface Passo {
  titulo: string;
  texto: string;
  img: string;
  /** print de celular (moldura de telefone) */
  cel?: boolean;
}
export interface Pessoa {
  quem: string;
  frase: string;
  passos: Passo[];
}
export interface Ramo {
  id: string;
  nome: string;
  curto: string;
  icone: LucideIcon;
  fotos: string[];
  titulo: string;
  chamada: string;
  pessoas: Pessoa[];
  ia: { atendimento: string; chat?: string; frase: string };
  destaques: string[];
  /** solução que serve a todo ramo (ex.: contratos): não entra no carrossel de negócios */
  solucao?: boolean;
}

const c = (ramo: string, n: string) => `/site/c/${ramo}/${n}.webp`;
const a = (n: string) => `/site/amb/${n}.webp`;

export const RAMOS: Ramo[] = [
  {
    id: "food",
    nome: "Restaurante, bar e delivery",
    curto: "Food",
    icone: ChefHat,
    fotos: [a("food")],
    titulo: "Seu restaurante perde dinheiro em pedido errado. O Sócio acaba com isso.",
    chamada: "Mesa, balcão, iFood e WhatsApp num só lugar, direto na cozinha. O Sócio atende o cliente, cobra no Pix e te mostra o prato que dá prejuízo.",
    pessoas: [
      {
        quem: "O seu cliente",
        frase: "Ele chega, senta e pede sozinho. Ninguém precisa baixar aplicativo.",
        passos: [
          { titulo: "Pede no QR Code da mesa", texto: "Aponta a câmera, vê o cardápio com foto, pede e chama o garçom pelo celular. A comanda da mesa abre sozinha.", img: c("food", "cliente_qr"), cel: true },
          { titulo: "Ou no totem, e já paga", texto: "Escolhe, paga no Pix ou cartão e recebe a senha. O pedido só vai para a cozinha depois de pago.", img: c("food", "cliente_totem") },
          { titulo: "Em casa, pede pelo seu link", texto: "Cardápio com a sua marca, taxa por bairro e Pix na hora. Sem marketplace no meio ficando com 27% do pedido.", img: c("food", "cliente_delivery"), cel: true },
        ],
      },
      {
        quem: "O garçom",
        frase: "Ele trabalha no próprio celular. Nada de bloquinho, nada de correr até o caixa.",
        passos: [
          { titulo: "Vê o salão inteiro na mão", texto: "Quais mesas estão ocupadas, há quanto tempo e quem está chamando. O chamado do QR pisca na tela.", img: c("food", "garcom_mesas"), cel: true },
          { titulo: "Lança o pedido na mesa", texto: "Toca na mesa, escolhe os itens, escreve a observação (\"sem cebola\") e manda. Chega na hora na cozinha e no bar.", img: c("food", "garcom_lancar"), cel: true },
        ],
      },
      {
        quem: "A cozinha e o bar",
        frase: "Cada área recebe só o que é dela, na ordem certa.",
        passos: [{ titulo: "A tela da produção", texto: "Chapa, cozinha, fritadeira e bar separados. Toca para começar, toca quando fica pronto, e o garçom fica sabendo.", img: c("food", "cozinha") }],
      },
      {
        quem: "O caixa",
        frase: "Fecha conta, cuida do delivery e não perde o fio da noite.",
        passos: [
          { titulo: "O mapa das mesas", texto: "Salão, varanda e balcão do bar. Quanto cada mesa consumiu e quem pediu a conta.", img: c("food", "caixa_mesas") },
          { titulo: "Fecha a conta do jeito do cliente", texto: "Divide por pessoa, cobra os 10%, recebe parte no Pix e parte no cartão. A NFC-e sai junto.", img: c("food", "caixa_conta") },
          { titulo: "Despacha o delivery", texto: "Novos, preparando, prontos e na rua. Junta os pedidos do mesmo bairro, escolhe o motoboy e faz o acerto no fim do dia.", img: c("food", "caixa_delivery") },
        ],
      },
      {
        quem: "Você, o dono",
        frase: "No sábado de manhã você já sabe como foi a noite. Sem abrir planilha.",
        passos: [
          { titulo: "O dia em um olhar", texto: "Quanto vendeu, quantas vendas e o ticket médio, atualizado na hora.", img: c("food", "dono_inicio") },
          { titulo: "Quanto veio de cada canal", texto: "Mesas, delivery, totem e balcão lado a lado. Você enxerga onde o dinheiro entra.", img: c("food", "dono_canal") },
          { titulo: "Pergunta à IA", texto: "\"Quais pratos mais venderam esta semana?\" Ela olha os números reais da sua casa e responde.", img: c("food", "dono_ia") },
        ],
      },
    ],
    ia: { atendimento: c("food", "ia_atendimento"), chat: c("food", "dono_ia"), frase: "O Sócio atende no WhatsApp, mostra o cardápio, calcula a entrega e anota o pedido." },
    destaques: ["QR na mesa e garçom no celular", "Cozinha e bar na tela", "Totem de autoatendimento", "Delivery próprio sem comissão", "Divisão de conta e 10%", "Acerto dos motoboys"],
  },
  {
    id: "mercado",
    nome: "Supermercado, mercearia e conveniência",
    curto: "Mercado",
    icone: ShoppingBasket,
    fotos: [a("mercado")],
    titulo: "Mercado que fecha o mês sem saber o lucro está trabalhando de graça.",
    chamada: "O Sócio lança a nota do fornecedor pela foto, avisa o que vai faltar e te diz de quem comprar para pagar menos imposto. Lucro do mês em reais, todo dia.",
    pessoas: [
      {
        quem: "A operadora de caixa",
        frase: "Ela abre o caixa, passa as compras e fecha o turno contando a gaveta. O sistema não atrapalha.",
        passos: [
          { titulo: "Abre o caixa com o troco", texto: "Começa o turno informando o troco da gaveta. Cada operadora tem o próprio caixa e o próprio PIN.", img: c("supermercado", "18_abrir_caixa") },
          { titulo: "Passa as compras sem travar", texto: "Leitor, balança e atalhos de teclado. \"6*\" antes do código para seis unidades. O item aparece em menos de 100 ms.", img: c("supermercado", "06_caixa") },
          { titulo: "Recebe do jeito que a loja quer", texto: "Só as formas que você ligou: Pix com QR na tela, cartão na maquininha, vale-alimentação, crediário. Atalho de 1 a 9.", img: c("supermercado", "07_pagamento") },
          { titulo: "Cartão direto na maquininha", texto: "Crédito ou débito vai sozinho para a maquininha do caixa, seja Stone, Cielo, Rede, Getnet ou PagBank. Aprovou, a venda fecha; ninguém digita valor.", img: c("supermercado", "smartpos_pdv_credito") },
          { titulo: "Troca de turno pelo PIN", texto: "Saiu para o almoço? Pausa o caixa. Chegou a outra? Ela entra com o PIN dela, sem fechar nada.", img: c("supermercado", "09_trocar_operador") },
          { titulo: "Sangria com autorização", texto: "Tirou dinheiro da gaveta para o cofre? Registra a sangria e o gerente autoriza com o PIN dele.", img: c("supermercado", "08_sangria") },
          { titulo: "Fecha contando a gaveta", texto: "Fechamento cego: ela digita o que contou antes de ver o esperado. Diferença aparece na hora e sai no comprovante.", img: c("supermercado", "10_fechar") },
        ],
      },
      {
        quem: "O gerente",
        frase: "Ele confere os três caixas do dia em dois minutos.",
        passos: [
          { titulo: "Todos os fechamentos numa tela", texto: "Cada caixa, cada operadora: vendas, esperado na gaveta, contado e a diferença em destaque.", img: c("supermercado", "11_fechamentos") },
          { titulo: "Abre, entende e confere", texto: "Vendas por forma, sangrias com quem autorizou, e um botão para marcar como conferido com a observação.", img: c("supermercado", "12_fechamento_detalhe") },
        ],
      },
      {
        quem: "O estoquista",
        frase: "A nota do fornecedor entra e o estoque se arruma sozinho.",
        passos: [
          { titulo: "Estoque que avisa", texto: "Entrada pela nota (XML), inventário, pedido de compra e o alerta do que está abaixo do mínimo.", img: c("supermercado", "04_estoque") },
          { titulo: "Cadastro com o fiscal certo", texto: "Escolhe o NCM e o sistema sugere o CEST e a tributação da reforma (IBS, CBS e cClassTrib).", img: c("supermercado", "03_ficha_fiscal") },
        ],
      },
      {
        quem: "Você, o dono",
        frase: "A loja roda mesmo quando você não está lá.",
        passos: [
          { titulo: "Caixa instalado vende sem internet", texto: "Baixe o Gesthor para o computador do caixa: ele vende, imprime e emite em contingência sem internet, e sincroniza quando volta.", img: c("supermercado", "19_aparelhos") },
          { titulo: "Todas as notas num lugar", texto: "NFC-e autorizadas, canceladas e em contingência, com XML e DANFE para o contador.", img: c("supermercado", "13_notas") },
          { titulo: "O mês em números", texto: "Por dia, produto, forma de pagamento, operadora e hora do dia.", img: c("supermercado", "16_relatorios") },
          { titulo: "Pergunta à IA", texto: "\"Qual operadora vendeu mais esta semana?\" A resposta vem com os números do seu caixa.", img: c("supermercado", "17_ia") },
        ],
      },
    ],
    ia: { atendimento: c("supermercado", "20_ia_atendimento"), chat: c("supermercado", "17_ia"), frase: "No WhatsApp o Sócio responde preço e disponibilidade direto do seu estoque e anota a entrega." },
    destaques: ["Vende sem internet (app instalado)", "Balança e leitor", "Vários caixas e operadoras com PIN", "Sangria e fechamento cego", "NFC-e e reforma tributária", "Crediário próprio"],
  },
  {
    id: "atacado",
    nome: "Distribuidora e atacado",
    curto: "Atacado",
    icone: Truck,
    fotos: [a("atacado")],
    titulo: "Vendedor na rua, boleto, cobrança e estoque. Sem uma planilha.",
    chamada: "O pedido entra pelo celular do vendedor ou pelo WhatsApp, a NF-e e o boleto saem juntos e o Sócio cobra quem atrasou. Você só olha o caixa crescer.",
    pessoas: [
      {
        quem: "O vendedor na rua",
        frase: "Ele não instala nada. Abre o Gesthor no navegador do celular e o dia dele já está lá.",
        passos: [
          { titulo: "O mês dele na primeira tela", texto: "Quanto vendeu, a meta, a comissão estimada e os pedidos que ainda não faturaram.", img: c("distribuidora", "vendedor_inicio"), cel: true },
          { titulo: "A rota do dia", texto: "As visitas marcadas, com endereço e botão de mapa. Chegou no cliente, toca em \"Fazer pedido\".", img: c("distribuidora", "vendedor_rota"), cel: true },
          { titulo: "Conhece o cliente antes de entrar", texto: "O que ele compra, de quanto em quanto tempo e o que está devendo. O Sócio sugere o que oferecer.", img: c("distribuidora", "vendedor_cliente"), cel: true },
          { titulo: "Lança o pedido na visita", texto: "Catálogo com o preço de atacado por quantidade e o prazo do boleto. O escritório recebe na hora.", img: c("distribuidora", "vendedor_pedido"), cel: true },
        ],
      },
      {
        quem: "O escritório",
        frase: "Os pedidos dos vendedores chegam organizados, do orçamento à entrega.",
        passos: [
          { titulo: "Todos os pedidos por etapa", texto: "Em aberto, em separação, prontos, em rota, faturados e entregues. Orçamentos na aba ao lado.", img: c("distribuidora", "escritorio_pedidos") },
          { titulo: "Fatura com NF-e e boleto", texto: "Um clique fatura: baixa o estoque, emite a NF-e e gera as parcelas do boleto 15/30 no seu banco.", img: c("distribuidora", "escritorio_pedido") },
          { titulo: "Recebe o pedido na maquininha", texto: "No faturamento, o valor vai direto para a maquininha do balcão ou do entregador. Aprovou, o pedido fatura sozinho, com a nota.", img: c("distribuidora", "smartpos_faturar_aguardando") },
          { titulo: "As notas de saída", texto: "NF-e autorizadas e canceladas, com XML e DANFE, prontas para o contador.", img: c("distribuidora", "escritorio_notas") },
        ],
      },
      {
        quem: "O comprador",
        frase: "A nota do fornecedor vira estoque em unidade, com o custo certo.",
        passos: [{ titulo: "Compra em fardo, estoque em unidade", texto: "Importa o XML: o sistema casa os itens, converte fardo em unidade, atualiza o custo e lança as duplicatas.", img: c("distribuidora", "estoque") }],
      },
      {
        quem: "O financeiro",
        frase: "Quem pagou, quem venceu e quanto sai esta semana.",
        passos: [
          { titulo: "Contas a receber e boletos", texto: "Boletos emitidos, pagos e vencidos por cliente. O retorno do banco dá baixa sozinho.", img: c("distribuidora", "financeiro_receber") },
          { titulo: "Contas a pagar", texto: "Fornecedores e despesas por vencimento. Pague em lote pelo banco, sem digitar boleto.", img: c("distribuidora", "financeiro_pagar") },
        ],
      },
      {
        quem: "Você, o dono",
        frase: "Você sabe qual vendedor traz resultado.",
        passos: [
          { titulo: "Vendas por vendedor", texto: "Quem vendeu quanto no período, com ticket médio. Base da comissão sem planilha.", img: c("distribuidora", "dono_vendedores") },
          { titulo: "Pergunta à IA", texto: "\"Quem está com boleto vencido?\" Ela lista os clientes e os valores.", img: c("distribuidora", "dono_ia") },
        ],
      },
    ],
    ia: { atendimento: c("distribuidora", "ia_atendimento"), chat: c("distribuidora", "dono_ia"), frase: "O cliente pergunta preço de atacado no WhatsApp e o Sócio responde pela sua tabela." },
    destaques: ["Força de vendas no celular, sem instalar", "Rota e carteira do vendedor", "Preço de atacado por quantidade", "Compra em fardo pelo XML", "NF-e e boleto no faturamento", "Metas e comissão"],
  },
  {
    id: "auto",
    nome: "Oficina mecânica",
    curto: "Oficina",
    icone: Wrench,
    fotos: [a("auto")],
    titulo: "Carro no elevador mais cedo, cliente sem sumir depois do orçamento.",
    chamada: "Orçamento com foto aprovado pelo celular, peça saindo do estoque na OS e nota da mão de obra sem digitar. E a IA do mecânico vem aí para o diagnóstico.",
    pessoas: [
      {
        quem: "A recepção",
        frase: "O cliente liga, ela marca. O carro chega, ela abre a OS.",
        passos: [
          { titulo: "Agenda dos mecânicos", texto: "Cada mecânico com a jornada dele. Revisão, troca de óleo e alinhamento com o tempo certo de cada serviço.", img: c("oficina", "recepcao_agenda") },
          { titulo: "Todas as OS num quadro", texto: "Aberta, aguardando o cliente, aprovada, em execução e pronta. Ninguém liga perguntando \"e o meu carro?\".", img: c("oficina", "recepcao_os") },
        ],
      },
      {
        quem: "O mecânico",
        frase: "Ele registra o que viu, com foto, e o orçamento sai somado.",
        passos: [{ titulo: "Foto, laudo, peças e mão de obra", texto: "Fotos do veículo, laudo técnico e itens do estoque. O orçamento soma sozinho.", img: c("oficina", "mecanico_os") }],
      },
      {
        quem: "O seu cliente",
        frase: "Ele aprova o serviço sem sair do trabalho.",
        passos: [{ titulo: "Aprova pelo celular", texto: "Recebe o link no WhatsApp, vê peça por peça e aprova. A OS muda de etapa sozinha.", img: c("oficina", "cliente_orcamento"), cel: true }],
      },
      {
        quem: "O gerente",
        frase: "Entrega o carro sem papelada: assinatura, cobrança e nota de uma vez.",
        passos: [
          { titulo: "Entregas do período", texto: "OS entregues com assinatura do cliente na tela e o pagamento registrado.", img: c("oficina", "gerente_entregues") },
          { titulo: "NFS-e da mão de obra", texto: "Nota de serviço no padrão nacional, com o código 14.01 e o ISS configurados.", img: c("oficina", "gerente_notas") },
        ],
      },
    ],
    ia: { atendimento: c("oficina", "ia_atendimento"), chat: c("oficina", "dono_ia"), frase: "O Sócio marca a revisão pelo WhatsApp e responde quanto custa cada serviço." },
    destaques: ["OS com foto e laudo", "Orçamento aprovado pelo celular", "Agenda dos mecânicos", "NFS-e da mão de obra e NF-e das peças", "Peças no estoque da OS", "IA do mecânico: em breve"],
  },
  {
    id: "veiculos",
    nome: "Revenda de veículos",
    curto: "Revenda",
    icone: Car,
    fotos: [a("auto")],
    titulo: "Carro parado no pátio é dinheiro parado. Venda mais rápido.",
    chamada: "Cada carro com FIPE, custo de preparação e preço mínimo. O consultor fecha sem ligar para você, a NF-e sai da proposta e o Sócio responde quem pergunta pelo carro.",
    pessoas: [
      {
        quem: "O consultor de vendas",
        frase: "Carro no pátio não fica esquecido: ficha, foto e FIPE na mão.",
        passos: [
          { titulo: "O pátio numa tela", texto: "Cada carro com foto, preço e quanto está abaixo da FIPE. Em estoque e vendidos.", img: c("veiculos", "estoque") },
          { titulo: "A ficha completa do carro", texto: "Marca, modelo e ano pela tabela FIPE, placa, km, opcionais, preço e preço mínimo para o consultor negociar.", img: c("veiculos", "ficha") },
          { titulo: "Anúncio na sua loja online", texto: "Marcou para publicar, o carro aparece no seu site com fotos e botão de WhatsApp.", img: c("veiculos", "vitrine_cel"), cel: true },
          { titulo: "Propostas para os interessados", texto: "O consultor monta a proposta com o carro e o desconto. Aprovada, vira venda com NF-e.", img: c("veiculos", "propostas") },
          { titulo: "Preparação antes do pátio", texto: "Cada carro que chega ganha uma OS interna: higienização, revisão e pneus, com custo somado ao carro.", img: c("veiculos", "preparacao") },
        ],
      },
    ],
    ia: { atendimento: c("oficina", "ia_atendimento"), chat: c("oficina", "dono_ia"), frase: "O Sócio responde no WhatsApp se o carro ainda está disponível, o preço e as condições." },
    destaques: ["Pátio com FIPE e preço mínimo", "Custo de preparação no carro", "Propostas e NF-e de venda", "Vitrine online dos carros", "Fotos e ficha completa", "Sócio atendendo no WhatsApp"],
  },
  {
    id: "clinica",
    nome: "Clínica e consultório",
    curto: "Clínica",
    icone: Stethoscope,
    fotos: [a("clinica")],
    titulo: "Cadeira vazia é faturamento que não volta.",
    chamada: "O Sócio confirma a consulta no WhatsApp, remarca quem desmarca e cobra no Pix. O prontuário com IA te devolve tempo de atender.",
    pessoas: [
      {
        quem: "A recepção",
        frase: "Ela vê o dia de todos os profissionais e avisa quando o paciente chega.",
        passos: [
          { titulo: "A agenda do dia", texto: "Cada profissional com sua cor e jornada. Encaixe, bloqueio e situação de cada horário.", img: c("clinica", "recepcao_dia") },
          { titulo: "\"Chegou\" e a fila anda", texto: "Marca a chegada e o paciente aparece na fila do consultório. Quem foi atendido aparece para cobrar.", img: c("clinica", "04_recepcao_fila") },
        ],
      },
      {
        quem: "O seu paciente",
        frase: "Ele marca sozinho, a qualquer hora.",
        passos: [
          { titulo: "Escolhe o serviço", texto: "Abre o seu link e vê cada consulta com preço e duração.", img: c("clinica", "cliente_link"), cel: true },
          { titulo: "Escolhe o horário", texto: "Só aparece horário livre de verdade. Confirma e recebe o lembrete.", img: c("clinica", "cliente_horario"), cel: true },
        ],
      },
      {
        quem: "O médico, o dentista, o psicólogo",
        frase: "Atende com o histórico na frente e sai com os documentos prontos.",
        passos: [
          { titulo: "A fila do consultório", texto: "Na recepção, em atendimento, atendido. As alergias aparecem em vermelho já na fila.", img: c("clinica", "01_consultorio_fila") },
          { titulo: "Evolução com CID-10", texto: "Queixa, história, exame, hipótese com a tabela CID-10 oficial e conduta. O rascunho salva sozinho.", img: c("clinica", "02_atendimento_tres_colunas") },
          { titulo: "IA que lê os exames", texto: "Resume o histórico, aponta o que mudou no exame em PDF e responde sobre os documentos do paciente. É apoio: a conduta é sua.", img: c("clinica", "03_ia_analisa_exame") },
          { titulo: "Receita e atestado na hora", texto: "Impressos com o cabeçalho da clínica, o seu nome e o seu conselho. Ficam no prontuário e não se editam.", img: c("clinica", "06_receita_impressa") },
        ],
      },
      {
        quem: "Você, a dona",
        frase: "Você vê a cadeira vazia e a falta antes de virarem prejuízo.",
        passos: [{ titulo: "Pergunta à IA", texto: "\"Quantos atendimentos hoje? Quem faltou na semana?\" A resposta vem da agenda real, por profissional.", img: c("clinica", "dono_ia") }],
      },
    ],
    ia: { atendimento: c("clinica", "ia_atendimento"), chat: c("clinica", "dono_ia"), frase: "O Sócio marca horário pelo WhatsApp e, no consultório, lê os exames do paciente para o profissional." },
    destaques: ["Fila do consultório", "Evolução com CID-10", "Receita e atestado impressos", "O Sócio lê os exames", "Prontuário com sigilo", "Link para o paciente marcar"],
  },
  {
    id: "beleza",
    nome: "Salão, barbearia e estética",
    curto: "Beleza",
    icone: Scissors,
    fotos: [a("beleza")],
    titulo: "Agenda furada e comissão na calculadora acabam aqui.",
    chamada: "A cliente marca e paga pelo link, o Sócio lembra e preenche o horário vago, e a comissão de cada profissional fecha sozinha.",
    pessoas: [
      {
        quem: "A recepção",
        frase: "Acabou o caderno de horários: a agenda de cada profissional numa tela só.",
        passos: [{ titulo: "O dia do salão", texto: "Quem está na cadeira, quem chega e os horários livres de cada profissional.", img: c("beleza", "01_agenda_do_dia") }],
      },
      {
        quem: "A profissional",
        frase: "Ela sabe o que a cliente fez da última vez e não perde a comissão.",
        passos: [
          { titulo: "Ficha da cliente e comanda", texto: "Alergias e preferências em destaque. Soma escova, hidratação ou o produto vendido e cobra tudo de uma vez; a venda conta na comissão dela.", img: c("beleza", "02_ficha_e_comanda") },
          { titulo: "O jeito do salão", texto: "Em Agenda › Configurar você escolhe \"Salão, barbearia e estética\": o menu mostra ficha e comanda, sem telas que o salão não usa.", img: c("beleza", "03_configurar_jeito") },
        ],
      },
      {
        quem: "A sua cliente",
        frase: "Marca pelo link ou pelo WhatsApp, a qualquer hora.",
        passos: [{ titulo: "Escolhe o serviço e o horário", texto: "Os serviços com foto, tempo e preço. Só aparece horário livre de verdade, com a profissional que faz o serviço.", img: c("beleza", "04_cliente_marca_pelo_link"), cel: true }],
      },
    ],
    ia: { atendimento: c("clinica", "ia_atendimento"), chat: c("clinica", "dono_ia"), frase: "O Sócio marca o horário pelo WhatsApp com a profissional certa." },
    destaques: ["Agenda por profissional", "Ficha com fórmula e alergias", "Comanda com produtos", "Comissão automática", "Link para a cliente marcar", "O Sócio no WhatsApp"],
  },
  {
    id: "campo",
    nome: "Técnico em campo",
    curto: "Campo",
    icone: HardHat,
    fotos: [c("campo", "05_despacho_quadro")],
    titulo: "Serviço feito hoje, cobrado hoje.",
    chamada: "A OS vai para o celular do técnico com rota, foto e assinatura do cliente. Terminou, o Sócio manda a cobrança e a nota. Nada de papel voltando no fim da semana.",
    pessoas: [
      {
        quem: "O suporte",
        frase: "Nenhum chamado esquecido: cada um vai para o técnico livre.",
        passos: [
          { titulo: "Abrir o chamado", texto: "Cliente, contrato, endereço, problema, janela de horário e se cobra ou não. O cliente recebe a marcação no WhatsApp.", img: c("campo", "06_despacho_abrir_chamado") },
          { titulo: "Quadro do dia", texto: "Uma coluna por técnico. Arraste para atribuir ou reagendar; atrasadas em vermelho; não atendidas voltam para a fila.", img: c("campo", "05_despacho_quadro") },
        ],
      },
      {
        quem: "O técnico",
        frase: "Um botão por vez no celular, até sem sinal.",
        passos: [
          { titulo: "Minha agenda", texto: "Os atendimentos do dia na ordem do horário, com endereço, mapa e telefone.", img: c("campo", "01_tecnico_agenda"), cel: true },
          { titulo: "Evidências com hora e GPS", texto: "Fotos de antes e depois, serial do equipamento, sinal medido e checklist. Sem elas a OS não fecha.", img: c("campo", "03_tecnico_no_local_evidencias"), cel: true },
          { titulo: "Assina e cobra", texto: "O cliente assina na tela; Pix com QR, maquininha, link, dinheiro no acerto ou boleto para depois.", img: c("campo", "04_tecnico_concluido"), cel: true },
        ],
      },
      {
        quem: "O seu cliente",
        frase: "Acompanha pelo link e avalia o atendimento.",
        passos: [{ titulo: "A caminho, no local, concluído", texto: "Vê o técnico chegando, o que foi feito, as fotos e dá a nota de 1 a 5.", img: c("campo", "09_cliente_acompanha"), cel: true }],
      },
      {
        quem: "Você, o dono",
        frase: "Você sabe quanto cada técnico resolve, sem ligar para ninguém.",
        passos: [{ titulo: "Relatório por técnico", texto: "Resolvido na 1ª visita, tempo no local, não atendidas por motivo, valor cobrado e avaliação.", img: c("campo", "08_relatorio_campo") }],
      },
    ],
    ia: { atendimento: c("clinica", "ia_atendimento"), chat: c("clinica", "dono_ia"), frase: "O cliente conta o problema no WhatsApp e o Sócio abre o chamado na fila do suporte." },
    destaques: ["Despacho com arrastar", "Técnico no celular", "Fotos com hora e GPS", "Cobrança na rua", "Funciona sem sinal", "Cliente acompanha e avalia"],
  },
  {
    id: "moda",
    nome: "Loja de roupas e calçados",
    curto: "Moda",
    icone: Shirt,
    fotos: [a("moda")],
    titulo: "Sua loja vendendo enquanto você dorme. E o estoque batendo.",
    chamada: "Grade de cor e tamanho que fecha, loja online e Instagram vendendo à noite e o Sócio respondendo cliente e cobrando o crediário. Sem caderno.",
    pessoas: [
      {
        quem: "A sua cliente",
        frase: "Ela vê no Instagram e compra pelo celular.",
        passos: [
          { titulo: "Sua loja online pronta", texto: "Fotos, preços e estoque já no site. Frete por região e retirada na loja.", img: c("roupas", "vitrine") },
          { titulo: "Compra pelo celular", texto: "Site rápido, Pix ou cartão. O pedido cai no seu sistema.", img: c("roupas", "vitrine_cel"), cel: true },
        ],
      },
      {
        quem: "A vendedora",
        frase: "Ela vende no balcão e não perde a venda por falta de tamanho.",
        passos: [{ titulo: "Caixa com grade e crediário", texto: "Cor e tamanho por variação, crediário em 3x com limite por cliente e cartão parcelado.", img: c("roupas", "caixa") }],
      },
      {
        quem: "Você, a dona",
        frase: "Você sabe quem está em dia e quem atrasou a parcela.",
        passos: [
          { titulo: "Produtos com grade e foto", texto: "Cada variação com o próprio estoque, foto e preço.", img: c("roupas", "produtos") },
          { titulo: "Crediário sob controle", texto: "Quem deve, o que vence e o que atrasou. O sistema lembra a cliente pelo WhatsApp.", img: c("roupas", "crediario") },
          { titulo: "O caixa de cada vendedora", texto: "Fechamento conferido: vendas por forma, o que tinha na gaveta e a diferença de cada uma.", img: c("roupas", "fechamentos") },
          { titulo: "Pergunta à IA", texto: "\"Quem está com parcela atrasada?\" Ela lista as clientes e os valores, e manda o link de pagamento se você pedir.", img: c("roupas", "dono_ia") },
        ],
      },
    ],
    ia: { atendimento: c("roupas", "ia_atendimento"), chat: c("roupas", "dono_ia"), frase: "O Sócio responde se tem o tamanho, manda o link e explica o parcelamento." },
    destaques: ["Grade de cor e tamanho", "Crediário próprio", "Loja online pronta", "Vendedoras e comissão", "Troca no caixa", "Lembrete de parcela"],
  },
  {
    id: "farmacia",
    nome: "Farmácia e drogaria",
    curto: "Farmácia",
    icone: Pill,
    fotos: [a("clinica")],
    titulo: "Remédio vencendo na prateleira é dinheiro no lixo.",
    chamada: "O Sócio avisa o que vence antes, vende o lote mais antigo primeiro e manda o SNGPC sozinho. Você cuida do balcão, o resto anda.",
    pessoas: [
      {
        quem: "O farmacêutico no balcão",
        frase: "Ele confere a receita uma vez só, no balcão.",
        passos: [
          { titulo: "Lança o medicamento", texto: "Passa o código, o sistema sabe se é controlado ou antibiótico e se precisa reter a receita.", img: c("farmacia", "balcao_itens") },
          { titulo: "Preenche a receita", texto: "Prescritor, notificação, paciente e documento de quem compra: tudo o que o livro de controlados e o SNGPC pedem.", img: c("farmacia", "balcao_receita") },
          { titulo: "Entrega o número", texto: "Sai a pré-venda numerada. O cliente leva o número ao caixa e aproveita para pegar o que mais precisa.", img: c("farmacia", "balcao_numero") },
        ],
      },
      {
        quem: "O caixa",
        frase: "Ele só puxa o número e recebe.",
        passos: [{ titulo: "Puxa a pré-venda (F5)", texto: "Os medicamentos entram com a receita já conferida. O caixa junta a perfumaria e a higiene e fecha a venda com a NFC-e.", img: c("farmacia", "caixa_prevenda") }],
      },
      {
        quem: "Você, o dono",
        frase: "A ANVISA recebe o arquivo sem ninguém digitar nada de novo.",
        passos: [{ titulo: "SNGPC pelo sistema", texto: "Entradas pela nota do distribuidor, vendas com receita e perdas viram o arquivo do SNGPC. O sistema mostra o que falta e envia direto para a ANVISA.", img: c("farmacia", "sngpc") }],
      },
    ],
    ia: { atendimento: c("clinica", "ia_atendimento"), chat: c("clinica", "dono_ia"), frase: "O Sócio responde preço e disponibilidade no WhatsApp e avisa quando o medicamento chega." },
    destaques: ["Pré-venda no balcão", "Receita retida e livro de controlados", "SNGPC direto para a ANVISA", "Lote, validade e PMC", "Vende o lote que vence primeiro", "NFC-e com dados do medicamento"],
  },
  {
    id: "academia",
    nome: "Academia e estúdio",
    curto: "Academia",
    icone: Dumbbell,
    fotos: [c("academia", "mensalidades_shape")],
    titulo: "Aluno que some leva a mensalidade junto. O Sócio traz de volta.",
    chamada: "Mensalidade cobrando sozinha no Pix ou cartão, catraca liberando só quem está em dia e o Sócio chamando no WhatsApp quem parou de vir, antes de cancelar.",
    pessoas: [
      {
        quem: "A recepção",
        frase: "Ela vê quem está em dia sem abrir planilha.",
        passos: [
          { titulo: "Mensalidades", texto: "Cada aluno com o seu plano. O sistema gera a cobrança, manda o link ou o boleto e mostra quem atrasou.", img: c("academia", "mensalidades_shape") },
          { titulo: "Catraca", texto: "Control iD, Topdata, Henry ou Toletus. Quem está em dia passa; quem atrasou é chamado na recepção. Sem internet, continua funcionando.", img: c("academia", "catracas") },
        ],
      },
      {
        quem: "O seu aluno",
        frase: "Ele treina com o app no celular, e se sumir, você fica sabendo.",
        passos: [{ titulo: "App Shape", texto: "Matriculou, o aluno ganha o app: o Gesthor cria o acesso e manda o link no WhatsApp ou no e-mail. Treino, dieta e evolução com IA no celular, liberados enquanto a mensalidade está em dia. Um valor pequeno por aluno, que a academia repassa na mensalidade. Com o servidor exclusivo, o app vai com a marca da sua academia, instalado no seu servidor.", img: c("academia", "mensalidades_shape") }],
      },
      {
        quem: "Os professores",
        frase: "Nada de folha de ponto em papel: eles batem no celular ou no tablet da recepção.",
        passos: [
          { titulo: "Ponto com foto", texto: "Pelo celular, com a localização e uma selfie. Ou no tablet da recepção, com o PIN.", img: c("equipe", "ponto_celular"), cel: true },
          { titulo: "Espelho do mês", texto: "Horas, extras e faltas de cada professor, com os feriados já descontados.", img: c("equipe", "ponto_espelho") },
        ],
      },
      {
        quem: "Você, o dono",
        frase: "A folha sai do ponto, sem conta de cabeça.",
        passos: [{ titulo: "Folha e custo da equipe", texto: "Salário, hora extra, comissão de personal e vales. Fechou o mês, os salários vão para Contas a pagar.", img: c("equipe", "folha") }],
      },
    ],
    ia: { atendimento: c("clinica", "ia_atendimento"), chat: c("clinica", "dono_ia"), frase: "O Sócio responde horários e planos no WhatsApp e manda o link de pagamento da mensalidade." },
    destaques: ["Mensalidade recorrente", "Catraca que não para sem internet", "App Shape para o aluno", "Ponto da equipe com foto", "Folha e comissão de personal", "Link e boleto da mensalidade"],
  },
  {
    id: "escola",
    nome: "Escola, faculdade e cursos",
    curto: "Escola",
    icone: GraduationCap,
    fotos: [c("escola", "horario")],
    titulo: "Inadimplência e secretaria afogada em papel. Resolvido.",
    chamada: "Rematrícula e contrato online, mensalidade cobrando sozinha, horário que fecha sem conflito e Educacenso saindo do sistema. Os pais acompanham tudo pelo celular.",
    pessoas: [
      {
        quem: "A secretaria",
        frase: "Ela matricula, e a mensalidade já sai com o desconto do irmão.",
        passos: [
          { titulo: "Matrícula", texto: "Aluno, turma, mensalidade, desconto de irmão e bolsa. Os boletos saem sozinhos e o aluno ganha o login dele na hora.", img: c("escola", "matricula") },
          { titulo: "Responsáveis e imagem", texto: "Liga mãe, pai ou avó ao aluno, escolhe quem vê a mensalidade e quem recebe os avisos, e registra a autorização de uso de imagem.", img: c("escola", "responsaveis") },
          { titulo: "Rematrícula online", texto: "Abre a campanha e o sistema já propõe a série de cada aluno. A família confirma pelo celular e assina o contrato; a matrícula do ano novo nasce sozinha. Débito: avisa ou bloqueia, você escolhe.", img: c("escola", "rematricula") },
          { titulo: "Educacenso", texto: "Mostra o que falta de cada aluno, professor e turma, gera o arquivo do Censo Escolar e lê de volta os códigos do Inep.", img: c("escola", "educacenso") },
          { titulo: "Nota ou conceito", texto: "A escola escolhe: nota de 0 a 10, conceito ou parecer no infantil, bimestre ou trimestre, média e frequência mínima.", img: c("escola", "avaliacao") },
        ],
      },
      {
        quem: "A coordenação",
        frase: "O horário de aula fecha em segundos, sem professor em duas salas.",
        passos: [{ titulo: "Gerador de horário", texto: "Turmas, professores, disponibilidade, laboratório e quadra: o gerador monta o horário respeitando todas as regras, você ajusta, trava o que quiser e publica.", img: c("escola", "horario") }, { titulo: "Conferências da LDB", texto: "Dias letivos, carga horária, frequência mínima, idade de corte e formação do professor: o sistema avisa o que não fecha com a lei, sem travar nada.", img: c("escola", "conferencias") }],
      },
      {
        quem: "O professor",
        frase: "Ele faz a chamada no celular e dita o conteúdo da aula.",
        passos: [
          { titulo: "Diário de classe", texto: "Minhas aulas do dia, chamada em um toque e o aviso de falta no WhatsApp do aluno. O conteúdo e a tarefa vão por voz.", img: c("escola", "chamada") },
          { titulo: "Notas", texto: "Lança as notas da prova e o sistema calcula a média do período e a situação de cada aluno.", img: c("escola", "notas") },
        ],
      },
      {
        quem: "Os pais",
        frase: "Eles acompanham cada filho e veem as fotos da turma.",
        passos: [
          { titulo: "Área dos pais", texto: "Um login para a família, com todos os filhos: horário, notas, faltas, recados e mensalidade de cada um. Falar com o professor é marcar reunião.", img: c("escola", "pais_filhos"), cel: true },
          { titulo: "Mural da turma", texto: "O professor posta as fotos da turma e só os pais daquela turma veem, curtem, comentam e salvam. Aluno sem autorização de imagem não sai na foto.", img: c("escola", "pais_mural"), cel: true },
          { titulo: "Rematrícula pelo celular", texto: "A família escolhe a turma, autoriza (ou não) a imagem e assina o contrato de serviços educacionais no celular.", img: c("escola", "rematricula_familia"), cel: true },
        ],
      },
      {
        quem: "O aluno",
        frase: "Ele vê o horário, as notas, os recados e os boletos no celular.",
        passos: [
          { titulo: "Área do aluno", texto: "Horário da semana, boletim, tarefas, recados com confirmação de leitura e as mensalidades. Um login por aluno.", img: c("escola", "aluno_recado"), cel: true },
          { titulo: "Faculdade", texto: "O aluno monta a grade do semestre: o sistema confere pré-requisito, choque de horário, vagas e créditos.", img: c("escola", "faculdade_grade"), cel: true },
        ],
      },
    ],
    ia: { atendimento: c("clinica", "ia_atendimento"), chat: c("clinica", "dono_ia"), frase: "O Sócio responde sobre matrícula e mensalidade no WhatsApp e manda a segunda via do boleto." },
    destaques: ["Área dos pais e mural da turma", "Rematrícula online com contrato assinado", "Educacenso", "Gerador de horário sem conflito", "Chamada pelo celular com aviso de falta", "Nota ou conceito, você escolhe", "Área do aluno com recados lidos", "Faculdade: o aluno monta a grade", "Mensalidade com desconto de irmão e bolsa"],
  },
  {
    id: "eletronicos",
    nome: "Eletrônicos e assistência técnica",
    curto: "Eletrônicos",
    icone: Laptop,
    fotos: [a("eletronicos")],
    titulo: "Conserto pronto, cliente avisado, dinheiro na conta.",
    chamada: "Cada aparelho com OS, peça e garantia. O Sócio avisa que ficou pronto, manda o Pix e responde preço e prazo no WhatsApp.",
    pessoas: [
      {
        quem: "O vendedor",
        frase: "Ele fecha a venda parcelada com a nota pronta.",
        passos: [{ titulo: "Caixa com crédito parcelado", texto: "Celular, capa e película numa venda só, crédito em 10x e NFC-e na hora.", img: c("eletronicos", "caixa_pagamento") }],
      },
      {
        quem: "O técnico",
        frase: "Ele sabe o que entra, o que espera peça e o que está pronto.",
        passos: [{ titulo: "Assistência técnica", texto: "OS de celular e notebook com IMEI, defeito, laudo e orçamento aprovado pelo cliente.", img: c("eletronicos", "assistencia") }],
      },
      {
        quem: "Você, o dono",
        frase: "Celular caro parado no estoque deixa de ser surpresa, e a vitrine online vende à noite.",
        passos: [
          { titulo: "Loja online com destaque", texto: "Os lançamentos em destaque, parcelamento e retirada na loja.", img: c("eletronicos", "vitrine") },
          { titulo: "Produtos com foto e garantia", texto: "Cada produto com EAN, foto, garantia e estoque mínimo.", img: c("eletronicos", "produtos") },
          { titulo: "Nota em toda venda", texto: "NFC-e das vendas e NFS-e da assistência num só lugar, com XML e DANFE para o contador.", img: c("eletronicos", "notas") },
        ],
      },
    ],
    ia: { atendimento: c("eletronicos", "ia_atendimento"), frase: "O Sócio calcula o parcelamento e oferece o acessório certo." },
    destaques: ["Crédito parcelado", "NFC-e em toda venda", "Assistência técnica com OS", "Loja online", "Garantia e IMEI na OS", "Estoque mínimo"],
  },
  {
    id: "contratos",
    nome: "Contratos com assinatura",
    curto: "Contratos",
    icone: FileSignature,
    solucao: true,
    fotos: [c("contratos", "concluido")],
    titulo: "Contrato pronto em minutos e assinado pelo celular.",
    chamada: "Fala para o Sócio o que quer, ele escreve o contrato, confere os valores e manda para assinar pelo celular, com validade jurídica e sem cartório.",
    pessoas: [
      {
        quem: "Você, o dono",
        frase: "Você fala o contrato e o Sócio redige.",
        passos: [
          { titulo: "Dois caminhos", texto: "Já tem o documento? Suba o PDF. Não tem? O Sócio monta com você, por texto ou pela voz.", img: c("contratos", "inicio") },
          { titulo: "O sistema confere", texto: "Parcela que não soma, multa acima do permitido, imóvel que precisa de escritura, menor sem representante: o sistema acusa antes de enviar.", img: c("contratos", "socio_alerta") },
          { titulo: "Ajustar sozinho", texto: "Um toque e o Sócio corrige o ponto e reescreve a cláusula; a linha que mudou fica marcada.", img: c("contratos", "socio_ajustado") },
        ],
      },
      {
        quem: "Quem assina",
        frase: "Assina no celular em um minuto.",
        passos: [
          { titulo: "Link e código", texto: "O link chega no WhatsApp ou no e-mail e o código de confirmação pelo outro canal. Confere o nome e o CPF, aceita e assina com o dedo.", img: c("contratos", "assinar_celular"), cel: true },
        ],
      },
      {
        quem: "Qualquer pessoa",
        frase: "Confere se o documento é o mesmo que foi assinado.",
        passos: [
          { titulo: "Documento final", texto: "Página de assinaturas, página de evidências (data, hora, IP, aparelho) e selo digital ICP-Brasil.", img: c("contratos", "concluido") },
          { titulo: "Verificação pública", texto: "O QR do documento abre a página de verificação; quem recebeu o PDF confere se ele não foi alterado.", img: c("contratos", "verificar") },
        ],
      },
    ],
    ia: { atendimento: c("contratos", "socio_ajustado"), frase: "O Sócio pergunta uma coisa de cada vez, nunca inventa nome, CPF ou valor e explica o que o sistema achou de risco." },
    destaques: ["Sobe o PDF ou monta com o Sócio", "Conferência jurídica automática", "Assinatura pelo celular", "Selo ICP-Brasil", "Verificação pública", "Sem custo por assinatura"],
  },
];

export const ICONE_MOTO = Bike;
