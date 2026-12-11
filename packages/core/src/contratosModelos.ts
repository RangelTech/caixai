/**
 * Modelos de contrato por ramo (spec 94 §2.1): texto-base com a lei de cada assunto citada na cláusula, preenchido com os
 * dados da empresa (automático) e um formulário curto. Não é aconselhamento jurídico: a tela pede revisão do advogado
 * da empresa, e o texto pode ser ajustado à mão ou pelo Sócio antes de enviar para assinatura.
 * Marcadores: {{chave}}. Os da empresa (empresa_nome, empresa_documento, empresa_endereco, cidade, data) vêm do cadastro.
 */
import type { RamoOnboarding } from "./onboarding.js";

export interface CampoModelo { chave: string; rotulo: string; tipo: "texto" | "longo" | "moeda" | "data" | "numero"; exemplo?: string; obrigatorio?: boolean }
export interface ModeloContrato { id: string; titulo: string; descricao: string; ramos: RamoOnboarding[]; campos: CampoModelo[]; texto: string }

const CONTRATANTE: CampoModelo[] = [
  { chave: "contratante_nome", rotulo: "Nome completo do cliente", tipo: "texto", exemplo: "Maria Silva", obrigatorio: true },
  { chave: "contratante_documento", rotulo: "CPF ou CNPJ do cliente", tipo: "texto", exemplo: "529.982.247-25", obrigatorio: true },
  { chave: "contratante_endereco", rotulo: "Endereço do cliente", tipo: "texto", exemplo: "Rua 10, 200, Setor Oeste, Goiânia/GO" },
];
const PAGAMENTO: CampoModelo[] = [
  { chave: "valor", rotulo: "Valor total", tipo: "moeda", exemplo: "1.350,00", obrigatorio: true },
  { chave: "forma_pagamento", rotulo: "Como paga", tipo: "texto", exemplo: "3 parcelas mensais de R$ 450,00 por Pix", obrigatorio: true },
];
const PARTES = `CLÁUSULA 1 - DAS PARTES
CONTRATADA: {{empresa_nome}}, inscrita sob o nº {{empresa_documento}}, com endereço em {{empresa_endereco}}.
CONTRATANTE: {{contratante_nome}}, inscrito(a) sob o nº {{contratante_documento}}, com endereço em {{contratante_endereco}}.`;
const FECHO = (n: number) => `CLÁUSULA ${n} - DOS DADOS PESSOAIS
As partes tratarão os dados pessoais deste contrato somente para executá-lo e cumprir obrigações legais, nos termos da Lei nº 13.709/2018 (LGPD).

CLÁUSULA ${n + 1} - DA ASSINATURA ELETRÔNICA
As partes aceitam assinar este contrato por meio eletrônico, com validade jurídica nos termos do art. 10, § 2º, da MP nº 2.200-2/2001 e da Lei nº 14.063/2020.

CLÁUSULA ${n + 2} - DO FORO
Fica eleito o foro da comarca de {{cidade}} para resolver qualquer questão deste contrato, salvo o direito do consumidor de propor ação no foro do seu domicílio.

{{cidade}}, {{data}}.`;

export const MODELOS_CONTRATO: ModeloContrato[] = [
  {
    id: "oficina-servico-garantia",
    titulo: "Ordem de serviço com garantia (oficina)",
    descricao: "Conserto ou revisão de veículo ou aparelho: orçamento aprovado, prazo, peças, garantia de 90 dias e retirada.",
    ramos: ["auto", "eletronicos"],
    campos: [
      ...CONTRATANTE,
      { chave: "bem", rotulo: "Veículo ou aparelho", tipo: "texto", exemplo: "HB20 2021, placa RBA-2J41", obrigatorio: true },
      { chave: "servicos", rotulo: "Serviços e peças do orçamento", tipo: "longo", exemplo: "Troca de óleo e filtros; pastilhas dianteiras; alinhamento", obrigatorio: true },
      ...PAGAMENTO,
      { chave: "prazo", rotulo: "Prazo de entrega", tipo: "texto", exemplo: "5 dias úteis", obrigatorio: true },
      { chave: "dias_retirada", rotulo: "Dias para retirar depois de pronto", tipo: "numero", exemplo: "10" },
    ],
    texto: `CONTRATO DE PRESTAÇÃO DE SERVIÇO DE MANUTENÇÃO COM GARANTIA

${PARTES}

CLÁUSULA 2 - DO OBJETO
A CONTRATADA executará no bem {{bem}} os serviços e peças do orçamento aprovado pelo CONTRATANTE: {{servicos}}.

CLÁUSULA 3 - DO ORÇAMENTO E DE SERVIÇOS ADICIONAIS
O orçamento foi apresentado antes do serviço, conforme o art. 40 do Código de Defesa do Consumidor. Qualquer serviço ou peça fora dele só será feito com autorização prévia do CONTRATANTE, por escrito ou mensagem.

CLÁUSULA 4 - DAS PEÇAS
Serão usadas peças novas e originais ou equivalentes de qualidade comprovada, salvo autorização expressa do CONTRATANTE (art. 21 do CDC). As peças substituídas ficam à disposição do CONTRATANTE na retirada.

CLÁUSULA 5 - DO PREÇO E DO PAGAMENTO
O valor total é de R$ {{valor}}, pago assim: {{forma_pagamento}}.

CLÁUSULA 6 - DO PRAZO
O serviço será entregue em {{prazo}}, contados da aprovação do orçamento e da chegada das peças. Atrasos por falta de peça no mercado serão avisados ao CONTRATANTE com nova data.

CLÁUSULA 7 - DA GARANTIA
Os serviços e as peças têm garantia de 90 (noventa) dias a contar da entrega (art. 26, II, do CDC), que não cobre mau uso, acidente, desgaste natural nem serviço feito por terceiros no mesmo item.

CLÁUSULA 8 - DA RETIRADA
Pronto o serviço, o CONTRATANTE será avisado e terá {{dias_retirada}} dias para retirar o bem. Depois disso, poderá ser cobrada a guarda (estadia), avisada antes, pelo período excedente.

${FECHO(9)}`,
  },
  {
    id: "clinica-servicos-consentimento",
    titulo: "Atendimento e consentimento (clínica e estética)",
    descricao: "Consulta, tratamento ou pacote de sessões: valores, remarcação, sigilo, dados de saúde e consentimento informado.",
    ramos: ["clinica", "beleza"],
    campos: [
      ...CONTRATANTE,
      { chave: "tratamento", rotulo: "Tratamento ou procedimento", tipo: "longo", exemplo: "Pacote de 10 sessões de fisioterapia para lombalgia", obrigatorio: true },
      { chave: "profissional", rotulo: "Profissional responsável (nome e registro)", tipo: "texto", exemplo: "Dra. Ana Lima, CREFITO 12345-F", obrigatorio: true },
      ...PAGAMENTO,
      { chave: "riscos", rotulo: "Riscos e cuidados explicados ao paciente", tipo: "longo", exemplo: "Dor muscular leve nas primeiras 48 horas; evitar esforço no dia da sessão", obrigatorio: true },
      { chave: "horas_remarcar", rotulo: "Antecedência para remarcar sem custo (horas)", tipo: "numero", exemplo: "24" },
    ],
    texto: `CONTRATO DE PRESTAÇÃO DE SERVIÇOS E TERMO DE CONSENTIMENTO

${PARTES}

CLÁUSULA 2 - DO OBJETO
A CONTRATADA prestará ao CONTRATANTE o seguinte atendimento: {{tratamento}}, sob responsabilidade de {{profissional}}.

CLÁUSULA 3 - DO CONSENTIMENTO INFORMADO
O CONTRATANTE declara que recebeu explicação clara sobre o tratamento, as alternativas, os resultados esperados (que não são garantidos) e os riscos e cuidados: {{riscos}}. Pode tirar dúvidas e desistir a qualquer momento.

CLÁUSULA 4 - DO PREÇO E DO PAGAMENTO
O valor total é de R$ {{valor}}, pago assim: {{forma_pagamento}}.

CLÁUSULA 5 - DA REMARCAÇÃO E DO CANCELAMENTO
Consultas e sessões podem ser remarcadas sem custo com {{horas_remarcar}} horas de antecedência. Em caso de desistência do pacote, o CONTRATANTE paga apenas as sessões já realizadas e recebe de volta o valor das restantes.

CLÁUSULA 6 - DO SIGILO E DOS DADOS DE SAÚDE
As informações de saúde do CONTRATANTE são sigilosas, ficam no prontuário e só são tratadas para o atendimento e para cumprir obrigação legal ou regulatória (art. 11 da Lei nº 13.709/2018 e normas do conselho profissional).

CLÁUSULA 7 - DAS OBRIGAÇÕES DO CONTRATANTE
O CONTRATANTE informará com verdade seu histórico de saúde, medicamentos e alergias, e seguirá as orientações dadas.

${FECHO(8)}`,
  },
  {
    id: "escola-servicos-educacionais",
    titulo: "Prestação de serviços educacionais (escola)",
    descricao: "Matrícula do ano letivo: anuidade em parcelas, reajuste, inadimplência sem prejuízo pedagógico, desistência e imagem.",
    ramos: ["escola"],
    campos: [
      { chave: "contratante_nome", rotulo: "Responsável financeiro", tipo: "texto", exemplo: "Marta Souza", obrigatorio: true },
      { chave: "contratante_documento", rotulo: "CPF do responsável", tipo: "texto", exemplo: "529.982.247-25", obrigatorio: true },
      { chave: "contratante_endereco", rotulo: "Endereço do responsável", tipo: "texto" },
      { chave: "aluno", rotulo: "Nome do aluno", tipo: "texto", exemplo: "Ana Clara Souza", obrigatorio: true },
      { chave: "serie", rotulo: "Série/curso e turno", tipo: "texto", exemplo: "3º ano do ensino fundamental, manhã", obrigatorio: true },
      { chave: "ano_letivo", rotulo: "Ano letivo", tipo: "numero", exemplo: "2027", obrigatorio: true },
      { chave: "valor", rotulo: "Anuidade total", tipo: "moeda", exemplo: "14.400,00", obrigatorio: true },
      { chave: "forma_pagamento", rotulo: "Parcelas e vencimento", tipo: "texto", exemplo: "12 parcelas de R$ 1.200,00, vencendo todo dia 10", obrigatorio: true },
    ],
    texto: `CONTRATO DE PRESTAÇÃO DE SERVIÇOS EDUCACIONAIS

${PARTES}
ALUNO(A): {{aluno}}.

CLÁUSULA 2 - DO OBJETO
A CONTRATADA prestará serviços educacionais ao ALUNO no ano letivo de {{ano_letivo}}, em {{serie}}, conforme o projeto pedagógico, o regimento escolar e o calendário da escola, que o CONTRATANTE declara conhecer.

CLÁUSULA 3 - DA ANUIDADE
Pelos serviços, o CONTRATANTE pagará a anuidade de R$ {{valor}}, dividida assim: {{forma_pagamento}}. O valor foi fixado conforme a Lei nº 9.870/1999 e só será reajustado uma vez por ano, na renovação.

CLÁUSULA 4 - DO ATRASO
A parcela paga em atraso terá multa de 2% e juros de 1% ao mês. O atraso não impede o ALUNO de fazer provas, receber documentos ou frequentar as aulas no ano em curso (art. 6º da Lei nº 9.870/1999); a escola pode negar a rematrícula de quem estiver inadimplente.

CLÁUSULA 5 - DA DESISTÊNCIA E DA TRANSFERÊNCIA
O CONTRATANTE pode desistir ou transferir o ALUNO a qualquer tempo, avisando por escrito. Paga as parcelas vencidas até o mês do aviso, sem multa; a taxa de matrícula cobre custos já realizados e não é devolvida depois do início das aulas.

CLÁUSULA 6 - DO USO DE IMAGEM
O uso da imagem do ALUNO em comunicação da escola depende de autorização própria e separada, que pode ser dada ou negada sem efeito neste contrato.

CLÁUSULA 7 - DOS DADOS DO ALUNO
Os dados do ALUNO, criança ou adolescente, são tratados no seu melhor interesse e com o consentimento do responsável (art. 14 da Lei nº 13.709/2018), para a vida escolar e para o Censo Escolar.

${FECHO(8)}`,
  },
  {
    id: "prestacao-servicos",
    titulo: "Prestação de serviços (geral)",
    descricao: "Qualquer serviço avulso ou mensal: o que será feito, prazo, preço, reajuste, rescisão e responsabilidades.",
    ramos: ["campo", "beleza", "outro", "food", "mercado", "atacado", "moda", "farmacia", "academia", "auto", "clinica", "eletronicos", "escola"],
    campos: [
      ...CONTRATANTE,
      { chave: "objeto", rotulo: "Serviço contratado", tipo: "longo", exemplo: "Manutenção mensal do jardim e da piscina, 2 visitas por semana", obrigatorio: true },
      ...PAGAMENTO,
      { chave: "vigencia", rotulo: "Duração", tipo: "texto", exemplo: "12 meses a partir da assinatura", obrigatorio: true },
      { chave: "aviso_dias", rotulo: "Aviso para cancelar (dias)", tipo: "numero", exemplo: "30" },
      { chave: "multa", rotulo: "Multa por cancelar antes (% do que falta)", tipo: "numero", exemplo: "10" },
    ],
    texto: `CONTRATO DE PRESTAÇÃO DE SERVIÇOS

${PARTES}

CLÁUSULA 2 - DO OBJETO
A CONTRATADA prestará ao CONTRATANTE o seguinte serviço: {{objeto}} (arts. 593 a 609 do Código Civil).

CLÁUSULA 3 - DO PREÇO E DO PAGAMENTO
O valor é de R$ {{valor}}, pago assim: {{forma_pagamento}}. Em contratos de mais de 12 meses, o valor será corrigido a cada 12 meses pelo IPCA.

CLÁUSULA 4 - DA VIGÊNCIA
Este contrato vale por {{vigencia}}.

CLÁUSULA 5 - DO CANCELAMENTO
Qualquer parte pode cancelar com aviso de {{aviso_dias}} dias. Se o cancelamento for antes do fim da vigência e sem motivo justo, quem cancelar paga multa de {{multa}}% sobre o valor que falta, limitada ao previsto no art. 603 do Código Civil.

CLÁUSULA 6 - DAS RESPONSABILIDADES
A CONTRATADA executará o serviço com técnica e cuidado, responde pelos danos que causar e mantém seus próprios empregados ou colaboradores, sem vínculo de emprego com o CONTRATANTE. O CONTRATANTE dará acesso e as informações necessárias.

${FECHO(7)}`,
  },
  {
    id: "locacao-bem-movel",
    titulo: "Aluguel de equipamento ou bem móvel",
    descricao: "Aluguel de equipamento, ferramenta, traje ou veículo: retirada, devolução, conservação, caução e multa por atraso.",
    ramos: ["campo", "moda", "eletronicos", "auto", "outro", "food", "academia"],
    campos: [
      ...CONTRATANTE,
      { chave: "bem", rotulo: "Bem alugado (com estado de conservação)", tipo: "longo", exemplo: "Betoneira 400 L, marca X, série 123, em bom estado e funcionando", obrigatorio: true },
      { chave: "periodo", rotulo: "Período do aluguel", tipo: "texto", exemplo: "de 10/03/2027 a 17/03/2027", obrigatorio: true },
      ...PAGAMENTO,
      { chave: "caucao", rotulo: "Caução (garantia)", tipo: "moeda", exemplo: "500,00" },
      { chave: "diaria_atraso", rotulo: "Valor por dia de atraso na devolução", tipo: "moeda", exemplo: "80,00", obrigatorio: true },
    ],
    texto: `CONTRATO DE LOCAÇÃO DE BEM MÓVEL

${PARTES}
(A CONTRATADA é a LOCADORA e o CONTRATANTE é o LOCATÁRIO.)

CLÁUSULA 2 - DO OBJETO
A LOCADORA aluga ao LOCATÁRIO o seguinte bem: {{bem}} (arts. 565 a 578 do Código Civil).

CLÁUSULA 3 - DO PERÍODO
A locação vale {{periodo}}. A prorrogação depende de acordo e é cobrada pelo mesmo valor.

CLÁUSULA 4 - DO PREÇO E DA CAUÇÃO
O aluguel é de R$ {{valor}}, pago assim: {{forma_pagamento}}. O LOCATÁRIO deixa caução de R$ {{caucao}}, devolvida na entrega do bem em boas condições, descontados danos e atrasos.

CLÁUSULA 5 - DA CONSERVAÇÃO
O LOCATÁRIO usará o bem só para o fim a que se destina, cuidará dele como se fosse seu e não o emprestará nem sublocará. Responde por perda, roubo ou dano, salvo desgaste natural pelo uso normal.

CLÁUSULA 6 - DA DEVOLUÇÃO
O bem deve ser devolvido no fim do período, no mesmo estado. Cada dia de atraso custa R$ {{diaria_atraso}} (art. 575 do Código Civil), sem prejuízo de outras medidas para reaver o bem.

${FECHO(7)}`,
  },
  {
    id: "locacao-imovel",
    titulo: "Aluguel de imóvel (residencial ou comercial)",
    descricao: "Locação de casa, apartamento, sala ou loja pela Lei do Inquilinato: prazo, aluguel, reajuste, garantia e entrega.",
    ramos: ["outro", "campo"],
    campos: [
      ...CONTRATANTE,
      { chave: "imovel", rotulo: "Imóvel (endereço e descrição)", tipo: "longo", exemplo: "Apartamento 302, Rua 5, nº 100, Setor Oeste, Goiânia/GO, com 2 quartos e 1 vaga", obrigatorio: true },
      { chave: "finalidade", rotulo: "Finalidade", tipo: "texto", exemplo: "residencial", obrigatorio: true },
      { chave: "prazo", rotulo: "Prazo da locação", tipo: "texto", exemplo: "30 meses, de 01/04/2027 a 30/09/2029", obrigatorio: true },
      { chave: "valor", rotulo: "Aluguel mensal", tipo: "moeda", exemplo: "2.300,00", obrigatorio: true },
      { chave: "vencimento", rotulo: "Dia do vencimento", tipo: "numero", exemplo: "5", obrigatorio: true },
      { chave: "garantia", rotulo: "Garantia", tipo: "texto", exemplo: "caução de 3 aluguéis (R$ 6.900,00)", obrigatorio: true },
    ],
    texto: `CONTRATO DE LOCAÇÃO DE IMÓVEL

${PARTES}
(A CONTRATADA é a LOCADORA e o CONTRATANTE é o LOCATÁRIO.)

CLÁUSULA 2 - DO OBJETO
A LOCADORA aluga ao LOCATÁRIO o imóvel {{imovel}}, para fim {{finalidade}}, nos termos da Lei nº 8.245/1991.

CLÁUSULA 3 - DO PRAZO
A locação vale por {{prazo}}. Antes do fim do prazo, o LOCATÁRIO pode devolver o imóvel pagando multa proporcional ao tempo que falta, com base em 3 aluguéis (art. 4º da Lei nº 8.245/1991).

CLÁUSULA 4 - DO ALUGUEL E DOS ENCARGOS
O aluguel mensal é de R$ {{valor}}, com vencimento no dia {{vencimento}} de cada mês, corrigido a cada 12 meses pelo IPCA. O LOCATÁRIO paga também as contas de consumo, a taxa de condomínio ordinária e o IPTU do período, salvo acordo diferente por escrito. O atraso tem multa de 10% e juros de 1% ao mês.

CLÁUSULA 5 - DA GARANTIA
Fica dada como garantia: {{garantia}} (art. 37 da Lei nº 8.245/1991).

CLÁUSULA 6 - DA VISTORIA, DO USO E DAS BENFEITORIAS
O imóvel é entregue conforme o laudo de vistoria, que faz parte deste contrato, e deve ser devolvido no mesmo estado, salvo o desgaste natural. Obras e benfeitorias dependem de autorização por escrito da LOCADORA.

${FECHO(7)}`,
  },
  {
    id: "academia-plano",
    titulo: "Plano de academia ou estúdio",
    descricao: "Matrícula em plano mensal, trimestral ou anual: valor, recorrência, cancelamento com multa justa, saúde e regras.",
    ramos: ["academia"],
    campos: [
      ...CONTRATANTE,
      { chave: "plano", rotulo: "Plano e modalidades", tipo: "texto", exemplo: "Plano anual: musculação e aulas coletivas, acesso livre", obrigatorio: true },
      ...PAGAMENTO,
      { chave: "fidelidade", rotulo: "Fidelidade", tipo: "texto", exemplo: "12 meses", obrigatorio: true },
      { chave: "multa", rotulo: "Multa por cancelar na fidelidade (% do que falta)", tipo: "numero", exemplo: "10" },
    ],
    texto: `CONTRATO DE PRESTAÇÃO DE SERVIÇOS DE ATIVIDADE FÍSICA

${PARTES}

CLÁUSULA 2 - DO OBJETO
A CONTRATADA oferece ao CONTRATANTE o plano: {{plano}}, nos horários de funcionamento divulgados.

CLÁUSULA 3 - DO PREÇO E DA RECORRÊNCIA
O valor é de R$ {{valor}}, pago assim: {{forma_pagamento}}. A cobrança recorrente pode ser feita no cartão ou por Pix automático autorizados pelo CONTRATANTE.

CLÁUSULA 4 - DA FIDELIDADE E DO CANCELAMENTO
O plano tem fidelidade de {{fidelidade}}, em troca do preço menor. O CONTRATANTE pode cancelar quando quiser; se for dentro da fidelidade, paga multa de {{multa}}% sobre as mensalidades que faltam, sem outra cobrança (art. 51, IV, do CDC). Mudança de cidade ou problema de saúde comprovado cancela sem multa.

CLÁUSULA 5 - DA SAÚDE
O CONTRATANTE declara estar apto à atividade física, respondeu ao questionário de prontidão (PAR-Q) e apresentará atestado médico quando o questionário indicar ou quando a CONTRATADA pedir. Seguirá as orientações dos professores.

CLÁUSULA 6 - DAS REGRAS
O CONTRATANTE seguirá o regulamento interno (uso dos aparelhos, roupas, armários e horários). Trancamento do plano por até 60 dias ao ano pode ser pedido por escrito.

${FECHO(7)}`,
  },
  {
    id: "buffet-evento",
    titulo: "Buffet e serviço para evento",
    descricao: "Festa, encomenda grande ou evento: data, cardápio, número de pessoas, sinal, cancelamento e o que está incluso.",
    ramos: ["food"],
    campos: [
      ...CONTRATANTE,
      { chave: "evento", rotulo: "Evento (tipo, data, horário e local)", tipo: "texto", exemplo: "Aniversário de 15 anos, 20/06/2027, das 19h às 23h, Salão Jardins", obrigatorio: true },
      { chave: "convidados", rotulo: "Número de convidados", tipo: "numero", exemplo: "120", obrigatorio: true },
      { chave: "cardapio", rotulo: "Cardápio e o que está incluso", tipo: "longo", exemplo: "Coquetel, 2 pratos quentes, sobremesa, bebidas não alcoólicas, 6 garçons", obrigatorio: true },
      ...PAGAMENTO,
      { chave: "sinal", rotulo: "Sinal para reservar a data", tipo: "moeda", exemplo: "3.000,00", obrigatorio: true },
    ],
    texto: `CONTRATO DE PRESTAÇÃO DE SERVIÇOS DE BUFFET

${PARTES}

CLÁUSULA 2 - DO OBJETO
A CONTRATADA prestará serviço de buffet para o evento {{evento}}, para {{convidados}} convidados, com: {{cardapio}}.

CLÁUSULA 3 - DO PREÇO, DO SINAL E DO PAGAMENTO
O valor total é de R$ {{valor}}, pago assim: {{forma_pagamento}}. O sinal de R$ {{sinal}} reserva a data e faz parte do total (arts. 417 a 420 do Código Civil).

CLÁUSULA 4 - DO NÚMERO DE CONVIDADOS
O número final de convidados deve ser confirmado até 10 dias antes do evento. Convidado a mais é cobrado pelo valor por pessoa deste contrato; a menos não reduz o valor depois da confirmação.

CLÁUSULA 5 - DO CANCELAMENTO E DA MUDANÇA DE DATA
Cancelando com mais de 60 dias de antecedência, o CONTRATANTE perde apenas o sinal. Com menos, paga também os insumos já comprados, comprovados. A mudança de data, se houver data livre, não tem custo uma vez.

CLÁUSULA 6 - DA QUALIDADE E DA SEGURANÇA DOS ALIMENTOS
A CONTRATADA segue as boas práticas de manipulação de alimentos (RDC nº 216/2004 da Anvisa) e responde pela qualidade do que serviu. Sobras não são levadas, por segurança sanitária, salvo acordo diferente.

${FECHO(7)}`,
  },
];

export const CAMPOS_EMPRESA = ["empresa_nome", "empresa_documento", "empresa_endereco", "cidade", "data"] as const;

/** Modelos do ramo primeiro (os específicos antes do geral), depois os outros. */
export function modelosDoRamo(ramo: string | null | undefined): { recomendados: ModeloContrato[]; outros: ModeloContrato[] } {
  const r = (ramo ?? "outro") as RamoOnboarding;
  const rec = MODELOS_CONTRATO.filter((m) => m.ramos.includes(r)).sort((a, b) => a.ramos.length - b.ramos.length);
  return { recomendados: rec, outros: MODELOS_CONTRATO.filter((m) => !rec.includes(m)) };
}

/** Preenche o modelo. Marcador sem valor: opcional vira "____" (para preencher à mão); obrigatório sem valor entra em `faltam`. */
export function preencherModelo(m: ModeloContrato, valores: Record<string, string | null | undefined>): { titulo: string; texto: string; faltam: string[] } {
  const faltam = m.campos.filter((c) => c.obrigatorio && !String(valores[c.chave] ?? "").trim()).map((c) => c.rotulo);
  const texto = m.texto.replace(/\{\{(\w+)\}\}/g, (_, k: string) => {
    const v = String(valores[k] ?? "").trim().replace(/\s+/g, " ");
    return v || "____";
  });
  const nome = String(valores.contratante_nome ?? "").trim();
  return { titulo: nome ? `${m.titulo.replace(/ \(.*\)$/, "")} - ${nome}` : m.titulo, texto, faltam };
}
