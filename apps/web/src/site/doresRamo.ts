/**
 * As três dores principais de cada ramo (spec 89 §4.3): problema que o dono sente → como fica resolvido → o resultado.
 * Só o que o sistema já faz; a função nunca é o título.
 */
export interface Dor {
  dor: string;
  como: string;
  fim: string;
}

export const DORES_RAMO: Record<string, [Dor, Dor, Dor]> = {
  food: [
    { dor: "Pedido errado saindo da cozinha.", como: "O garçom lança na mesa e o pedido chega na tela da cozinha com a observação em destaque. Ninguém decifra letra de comanda.", fim: "Prato certo na primeira vez." },
    { dor: "iFood, WhatsApp e salão ao mesmo tempo.", como: "Pedido do iFood, do seu link de delivery e das mesas caem no mesmo quadro, com o sininho tocando até alguém aceitar.", fim: "Nenhum pedido esquecido." },
    { dor: "Motoboy, troco e acerto no fim da noite.", como: "O pedido sai com o troco calculado, a rota junta os do mesmo bairro e o acerto de cada entregador fecha sozinho.", fim: "Conta do motoboy batida em minutos." },
  ],
  mercado: [
    { dor: "Fila no caixa no sábado.", como: "Leitor, balança e atalhos de teclado: o item aparece na hora e o cartão vai direto para a maquininha ou o pinpad.", fim: "Fila andando e cliente voltando." },
    { dor: "Gaveta que nunca bate.", como: "Cada operadora com o próprio PIN, sangria com autorização do gerente e fechamento cego que mostra a diferença na hora.", fim: "Você sabe quem, quando e quanto." },
    { dor: "Mercadoria acabando sem ninguém ver.", como: "O estoque baixa a cada venda, a entrada vem pelo XML da nota e o alerta mostra o que está abaixo do mínimo.", fim: "Prateleira cheia, sem dinheiro parado." },
  ],
  atacado: [
    { dor: "Vendedor na rua anotando em papel.", como: "O pedido é feito na visita, pelo celular, com o preço de atacado e o histórico do cliente na tela.", fim: "Pedido certo no escritório no mesmo minuto." },
    { dor: "Boleto feito um por um.", como: "Faturou o pedido, a NF-e e o boleto saem pelo banco; quando o cliente paga, a baixa entra sozinha.", fim: "Financeiro sem digitação." },
    { dor: "Não sei quem está me devendo.", como: "Contas a receber por cliente e por vencimento, com a cobrança indo pelo WhatsApp.", fim: "Inadimplência à vista, não no susto." },
  ],
  auto: [
    { dor: "Cliente que some depois do orçamento.", como: "O orçamento com fotos vai pelo WhatsApp e o cliente aprova no celular, sem precisar voltar à oficina.", fim: "Carro no elevador mais cedo." },
    { dor: "Defeito difícil travando o mecânico.", como: "O assistente do reparador sugere causas, testes e peças pela placa e pelo sintoma, e confere as peças no seu estoque.", fim: "Diagnóstico em minutos." },
    { dor: "Histórico do carro perdido.", como: "Cada ordem de serviço fica na placa: serviços anteriores, quilometragem e peças trocadas.", fim: "Cliente confiando no que você fez." },
  ],
  veiculos: [
    { dor: "Carro parado no pátio há meses.", como: "Cada carro mostra quanto está abaixo da FIPE e há quantos dias está parado. O Sócio avisa qual baixar de preço.", fim: "Giro de pátio mais rápido." },
    { dor: "Consultor ligando para saber até quanto pode dar de desconto.", como: "Preço mínimo na ficha do carro: a proposta respeita o limite e a aprovada já vira venda com NF-e.", fim: "Negócio fechado na hora." },
    { dor: "Não sei quanto ganhei em cada carro.", como: "O custo da preparação entra no carro e a margem de cada venda aparece no relatório.", fim: "Lucro por carro, não por chute." },
  ],
  clinica: [
    { dor: "Paciente que falta.", como: "Lembrete da consulta e um link para o paciente marcar e remarcar sozinho, sem ligar.", fim: "Menos cadeira vazia." },
    { dor: "Prontuário em papel.", como: "Evolução com CID-10, receita e atestado impressos com o seu conselho, tudo na ficha do paciente.", fim: "Histórico completo em segundos." },
    { dor: "Tempo perdido lendo exame.", como: "O Sócio lê o exame anexado e destaca o que importa para o profissional conferir.", fim: "Mais tempo olhando para o paciente." },
  ],
  beleza: [
    { dor: "Cliente que esquece o horário.", como: "Lembrete do horário e um link para a cliente marcar com a profissional certa, a qualquer hora.", fim: "Menos buraco na agenda." },
    { dor: "Fórmula da coloração no caderninho.", como: "A ficha guarda a fórmula, as alergias e o que foi feito em cada visita.", fim: "O mesmo resultado toda vez." },
    { dor: "Comissão calculada na mão.", como: "Serviço e produto entram na mesma comanda e a comissão de cada profissional sai sozinha.", fim: "Fim do mês sem discussão." },
  ],
  campo: [
    { dor: "Chamado perdido no WhatsApp.", como: "Todo chamado entra no quadro do suporte e vai para o técnico certo, com a fila na tela.", fim: "Nada esquecido." },
    { dor: "Técnico sem comprovar o que fez.", como: "O técnico atende pelo celular com foto, localização e a assinatura do cliente.", fim: "Serviço provado, sem retrabalho." },
    { dor: "Cobrança depois, que ninguém paga.", como: "O técnico cobra na hora, com Pix ou link de pagamento pelo celular.", fim: "Dinheiro no ato." },
  ],
  moda: [
    { dor: "Vender o que já acabou.", como: "Loja física e loja online usam o mesmo estoque, por cor e por tamanho.", fim: "Nenhuma venda desfeita." },
    { dor: "Crediário no caderninho.", como: "Crediário próprio com limite por cliente e a cobrança indo pelo WhatsApp.", fim: "Fiado com controle." },
    { dor: "Venda do Instagram que se perde no direct.", como: "Uma loja online pronta para o link da bio, com Pix na hora e a entrega combinada.", fim: "O seguidor vira cliente." },
  ],
  farmacia: [
    { dor: "SNGPC atrasado e medo da fiscalização.", como: "A receita é lançada no balcão e o SNGPC vai para a ANVISA pelo próprio sistema.", fim: "Escrituração em dia." },
    { dor: "Remédio vencendo na prateleira.", como: "Lote e validade registrados na entrada de cada medicamento, com o alerta do que está para vencer.", fim: "Menos perda no estoque." },
    { dor: "Fila entre o balcão e o caixa.", como: "O farmacêutico faz a pré-venda no balcão e o caixa só puxa o número e recebe.", fim: "Atendimento rápido do começo ao fim." },
  ],
  academia: [
    { dor: "Mensalidade atrasada.", como: "A cobrança recorrente sai sozinha, no Pix ou no cartão, com o aviso para o aluno.", fim: "Caixa previsível todo mês." },
    { dor: "Catraca que trava sem internet.", como: "A catraca libera quem está em dia mesmo com a internet fora.", fim: "Recepção sem fila." },
    { dor: "Aluno que desiste em três meses.", como: "O app Shape leva treino e dieta para o celular do aluno, liberado enquanto a mensalidade está em dia.", fim: "Aluno engajado fica mais." },
  ],
  escola: [
    { dor: "Mensalidade atrasada no fim do mês.", como: "Os boletos saem sozinhos na matrícula, com desconto de irmão e bolsa, e a rematrícula avisa quem está devendo.", fim: "Caixa da escola previsível." },
    { dor: "Horário de aula que nunca fecha.", como: "O gerador monta o horário respeitando a disponibilidade de cada professor, o laboratório e a quadra, sem ninguém em duas salas.", fim: "Horário pronto em segundos." },
    { dor: "Família que só aparece na reunião.", como: "A área dos pais mostra notas, faltas, recados e o mural com as fotos da turma de cada filho, e a escola vê quem leu.", fim: "Família perto da escola." },
  ],
  eletronicos: [
    { dor: "Venda de valor alto com medo de dar errado.", como: "Cartão parcelado direto na maquininha ou no pinpad e a nota fiscal saindo em toda venda.", fim: "Venda segura, sem dor de cabeça fiscal." },
    { dor: "Garantia que ninguém acha.", como: "A garantia fica registrada na venda e a assistência abre a ordem de serviço já com o histórico.", fim: "Cliente atendido sem discussão." },
    { dor: "Aparelho esquecido na assistência.", como: "A ordem de serviço tem prazo, laudo e o aviso ao cliente quando fica pronto.", fim: "Bancada vazia, cliente satisfeito." },
  ],
  contratos: [
    { dor: "Contrato feito no improviso.", como: "O Sócio monta com você e o sistema confere os riscos antes de enviar: parcela que não fecha, multa acima da lei, imóvel que pede escritura.", fim: "Contrato que segura na hora da cobrança." },
    { dor: "Cliente que some para assinar.", como: "O link vai no WhatsApp, o código pelo outro canal e a pessoa assina no celular; o sistema lembra quem falta.", fim: "Assinado no mesmo dia." },
    { dor: "Pagar por cada assinatura.", como: "A assinatura vem no plano, com página de evidências e selo ICP-Brasil no documento final.", fim: "Quantos contratos precisar." },
  ],
};

/** O negócio com o artigo certo ("a sua clínica", "o seu salão"): o rótulo curto ("Food", "Beleza") não cabe na frase. */
export const SEU_NEGOCIO: Record<string, string> = {
  food: "o seu restaurante",
  mercado: "o seu mercado",
  atacado: "a sua distribuidora",
  auto: "a sua oficina",
  veiculos: "a sua revenda",
  clinica: "a sua clínica",
  beleza: "o seu salão",
  campo: "a sua equipe de campo",
  moda: "a sua loja",
  farmacia: "a sua farmácia",
  academia: "a sua academia",
  eletronicos: "a sua loja de eletrônicos",
  escola: "a sua escola",
};

/** "o seu salão" → "no seu salão"; "a sua clínica" → "na sua clínica". */
export const noSeuNegocio = (id: string) => (SEU_NEGOCIO[id] ?? "o seu negócio").replace(/^o /, "no ").replace(/^a /, "na ");
