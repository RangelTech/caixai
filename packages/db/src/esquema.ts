/**
 * Schema ÚNICO do Gesthor (spec 67 §4). Daqui saem:
 *  - os tipos do Kysely (`Banco`), por inferência;
 *  - o DDL do Postgres (nuvem, com RLS) e do SQLite (instalado).
 *
 * Representação igual nos dois bancos, para a sincronização não converter nada:
 *  - dinheiro e quantidade: inteiro (centavos / milésimos);
 *  - momento: inteiro em ms desde 1970 (UTC);
 *  - booleano: inteiro 0/1;
 *  - json: texto.
 */

export type TipoColuna = "uuid" | "texto" | "inteiro" | "booleano" | "momento" | "json";

export interface Coluna {
  tipo: TipoColuna;
  nulo?: boolean;
  padrao?: string | number;
  unico?: boolean;
}

export interface Tabela {
  colunas: Record<string, Coluna>;
  /** Tem `tenant_id` + RLS no Postgres. */
  porTenant: boolean;
  /** Recebe as colunas de controle (criado_em, atualizado_em, versao, apagado_em, origem). */
  controle: boolean;
  indices?: readonly (readonly string[])[];
  unicos?: readonly (readonly string[])[];
}

const c = {
  uuid: { tipo: "uuid" },
  uuidNulo: { tipo: "uuid", nulo: true },
  texto: { tipo: "texto" },
  textoNulo: { tipo: "texto", nulo: true },
  inteiro: { tipo: "inteiro" },
  inteiroNulo: { tipo: "inteiro", nulo: true },
  sim: { tipo: "booleano", padrao: 1 },
  nao: { tipo: "booleano", padrao: 0 },
  momento: { tipo: "momento" },
  momentoNulo: { tipo: "momento", nulo: true },
  json: { tipo: "json" },
} as const satisfies Record<string, Coluna>;

export const ESQUEMA = {
  tenant: {
    porTenant: false,
    controle: true,
    colunas: {
      /** Voz ao vivo (spec 89 §9.2): chave do 9Router só para a voz, cifrada; existe quando a empresa liga a conta Claude dela. */
      voz_chave_cifrada: c.textoNulo,
      id: c.uuid, nome: c.texto, documento: c.textoNulo, plano: c.textoNulo, ativo: c.sim,
      /** Empresa de demonstração (spec 73 §4): nota fiscal passa pelo fluxo todo com SEFAZ simulada. Só por SQL, nunca pela tela. */
      demonstracao: c.nao,
      /** Telas que o dono tirou do menu (spec 77): JSON de ids. Só esconde do menu; o acesso continua pelo perfil. */
      telas_ocultas: c.textoNulo,
      /** Sócio faz sozinho o que é pequeno e reversível (spec 99 §5): lançar na mesa, remarcar, cadastro. Dinheiro, nota e apagar sempre pedem "sim". */
      ia_autonomia: { tipo: "booleano", nulo: true },
      /** Onboarding (spec 89 §3): ramo, pessoa (CPF) ou empresa (CNPJ), respostas das perguntas do ramo, quando terminou. */
      ramo: c.textoNulo,
      perfil_negocio: c.textoNulo,
      respostas_onboarding: c.textoNulo,
      onboarding_concluido_em: c.momentoNulo,
      /** Logo da empresa (spec 83): id de uma imagem em loja_online_imagem; aparece no menu, nos impressos e nos PDFs. */
      logo_id: c.uuidNulo,
      /** Conta encerrada pelo dono (spec 81 item 25): inativa, nada apagado; reativar ou excluir só pelos sócios. */
      encerrada_em: c.momentoNulo,
      /** Dados pessoais excluídos a pedido (LGPD): clientes e usuários anonimizados, documentos fiscais mantidos. */
      dados_excluidos_em: c.momentoNulo,
    },
  },
  loja: {
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, nome: c.texto, cnpj: c.textoNulo, ie: c.textoNulo, im: c.textoNulo,
      regime: c.textoNulo, endereco_json: { tipo: "json", nulo: true }, telefone: c.textoNulo, ativa: c.sim,
      /** Caixa (spec 67 §26): ao finalizar, emitir NFC-e e/ou imprimir comprovante sozinho. Nulo = perguntar na hora. */
      nfce_auto: { tipo: "booleano", nulo: true }, comprovante_auto: { tipo: "booleano", nulo: true },
      /** OS (spec 80): a venda conta para "tecnico" (padrão) ou para "quem_cobrou" */
      os_comissao: c.textoNulo,
      /** dia do mês em que a folha é paga (spec 81 item 32); nulo = 5. Cai no dia útil anterior se for fim de semana ou feriado. */
      folha_dia: c.inteiroNulo,
      /** Saldo de partida do extrato do fluxo de caixa (spec 81 item 80): quanto a loja tinha (caixa + bancos) no dia `saldo_partida_em`. */
      saldo_partida: c.inteiroNulo,
      saldo_partida_em: c.textoNulo,
      /** Em quantos dias o dinheiro do cartão cai na conta (spec 81 item 36). Nulo: crédito 30, débito 1. */
      cartao_credito_dias: c.inteiroNulo,
      cartao_debito_dias: c.inteiroNulo,
      /** Envio automático da nota ao cliente (spec 67 §27.5): nulo = ligado. */
      aviso_email: { tipo: "booleano", nulo: true }, aviso_whatsapp: { tipo: "booleano", nulo: true },
      /** Formas de pagamento do caixa (spec 73 §3.2): quais, ordem, modo do Pix e do cartão. Nulo = padrão. */
      formas_caixa_json: { tipo: "json", nulo: true },
      /** Ponto (spec 75 §3): onde fica a loja (microgrados) e o raio aceito para bater pelo celular. */
      geo_lat: c.inteiroNulo, geo_lng: c.inteiroNulo, ponto_raio_m: c.inteiroNulo,
      /** Academia: usa o app Shape para os alunos (spec 75 §2.1). */
      shape_ativo: c.inteiroNulo,
      /** Ponto (spec 76 §6): 0 = o patrão dispensou a foto ao bater; nulo/1 = exige foto. */
      ponto_foto: c.inteiroNulo,
      /** Plano do Shape que a academia dá ao aluno (spec 76 §3): "pro" ou "elite". Nulo = pro. */
      shape_plano: c.textoNulo,
    },
    indices: [["tenant_id"]],
  },
  usuario: {
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, nome: c.texto, email: c.texto, senha_hash: c.textoNulo,
      pin_hash: c.textoNulo, dono: c.nao, ativo: c.sim,
    },
    unicos: [["tenant_id", "email"]],
  },
  perfil: {
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, nome: c.texto, padrao: c.nao },
    unicos: [["tenant_id", "nome"]],
  },
  perfil_tela: {
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, perfil_id: c.uuid, tela: c.texto },
    unicos: [["perfil_id", "tela"]],
  },
  usuario_perfil: {
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, usuario_id: c.uuid, perfil_id: c.uuid },
    unicos: [["usuario_id", "perfil_id"]],
  },
  usuario_loja: {
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, usuario_id: c.uuid, loja_id: c.uuid },
    unicos: [["usuario_id", "loja_id"]],
  },
  terminal: {
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, nome: c.texto, chave_publica: c.texto,
      sistema: c.textoNulo, versao_app: c.textoNulo, servidor_loja: c.nao, visto_em: c.momentoNulo, ativo: c.sim,
      /** Formas deste computador de caixa (spec 73): nulo = segue a loja. */
      formas_caixa_json: { tipo: "json", nulo: true },
      /** Função do computador (spec 81 item 12): livre, caixa, balcao, totem, ponto, cozinha. Nulo = livre. */
      funcao: c.textoNulo,
      /** Setor da cozinha (chapa, bar, pizza...) quando a função é cozinha. */
      setor: c.textoNulo,
    },
    indices: [["tenant_id", "loja_id"]],
  },
  // ---------------- cadastros (fase 1) ----------------
  categoria: {
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, nome: c.texto, ordem: { tipo: "inteiro", padrao: 0 } },
    unicos: [["tenant_id", "nome"]],
  },
  produto: {
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, codigo: c.texto, descricao: c.texto, tipo: c.texto, unidade: c.texto,
      por_peso: c.nao, preco: c.inteiro, custo: c.inteiroNulo, controla_estoque: c.sim, estoque_minimo: c.inteiroNulo,
      categoria_id: c.uuidNulo, ncm: c.textoNulo, cest: c.textoNulo, modelo_tributario_id: c.uuidNulo, ativo: c.sim,
      /** Food: setor que prepara (cozinha, bar...); vazio = sai pronto, não vai para a produção. */
      setor: c.textoNulo,
      /** Food: aparece no cardápio (QR da mesa, totem, garçom, delivery). Desligado = só no caixa (ex.: sacola, gelo). */
      no_cardapio: c.sim,
      /** Disponível no iFood (spec 88 §4): entra no cardápio enviado ao iFood; o externalCode é o código do produto. */
      no_ifood: { tipo: "booleano", nulo: true },
      /** Food (spec 99 §4.1): oferecer no totem antes de pagar ("leva uma água?") quando não está na sacola. */
      oferta_totem: { tipo: "booleano", nulo: true },
      /** Distribuidora, autopeças, material: marca, referência do fabricante e onde fica na loja. */
      marca: c.textoNulo, referencia: c.textoNulo, localizacao: c.textoNulo,
      /** Quantas unidades vêm na caixa/fardo do fornecedor (ex.: 12). Informativo e para a entrada por caixa. */
      embalagem_qtd: c.inteiroNulo,
      /** agenda: duração do serviço (min) e se aparece no link público de agendamento */
      duracao_min: c.inteiroNulo, agenda_online: { tipo: "booleano", nulo: true },
      /** Atacado: a partir de atacado_min (milésimos) o preço é preco_atacado. */
      preco_atacado: c.inteiroNulo, atacado_min: c.inteiroNulo,
      /** Serviço: código de tributação nacional (6) e NBS (9) da NFS-e; vazio = o padrão da loja. */
      ctribnac: c.textoNulo, cnbs: c.textoNulo,
      /** Loja online (spec 67 §29): vende no site da loja, texto próprio do site e destaque na página inicial. */
      online: { tipo: "booleano", nulo: true }, descricao_online: c.textoNulo, destaque_online: { tipo: "booleano", nulo: true },
      /** Grade: produtos da mesma grade dividem o grupo (o site mostra um produto com as opções de cor e tamanho). */
      grupo_grade: c.uuidNulo, cor: c.textoNulo, tamanho: c.textoNulo,
      /** Peso em gramas (frete por peso e envio, fase 2). */
      peso_g: c.inteiroNulo,
      busca: c.texto,
    },
    unicos: [["tenant_id", "codigo"]],
    indices: [["tenant_id", "busca"], ["tenant_id", "categoria_id"]],
  },
  adicional: {
    // extra do produto no cardápio (bacon, queijo...): soma no preço do item
    porTenant: true,
    controle: true,
    // grupo com escolha obrigatória (ex.: "Bebida" do combo): o cliente escolhe exatamente uma opção do grupo
    // grupo_min/grupo_max: limites do grupo (iguais em todos os adicionais do grupo); null = "escolha exatamente 1"; max 0 = sem limite
    colunas: { id: c.uuid, tenant_id: c.uuid, produto_id: c.uuid, nome: c.texto, preco: c.inteiro, ordem: { tipo: "inteiro", padrao: 0 }, ativo: c.sim, grupo: c.textoNulo, grupo_min: c.inteiroNulo, grupo_max: c.inteiroNulo },
    indices: [["tenant_id", "produto_id"]],
  },
  veiculo: {
    // ficha do veículo (spec 67 §30): o veículo é um produto com estoque 1; aqui ficam placa, chassi, ano, km...
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, produto_id: c.uuid, tipo_veiculo: c.texto, marca: c.texto, modelo: c.texto,
      /** versão do carro (ex.: Highline 2.0). "versao" é coluna de controle da sincronização. */
      versao_modelo: c.textoNulo,
      ano_fabricacao: c.inteiro, ano_modelo: c.inteiro, cor: c.textoNulo, combustivel: c.textoNulo, cambio: c.textoNulo, km: c.inteiroNulo,
      placa: c.textoNulo, chassi: c.textoNulo, renavam: c.textoNulo, portas: c.inteiroNulo,
      /** lista de opcionais (texto JSON) */
      opcionais_json: c.textoNulo,
      /** seminovo | novo | consignado */
      situacao: c.texto,
      /** menor preço que o vendedor pode aceitar (centavos) */
      preco_minimo: c.inteiroNulo,
      /** tabela FIPE: código, valor (centavos) e mês de referência */
      fipe_codigo: c.textoNulo, fipe_valor: c.inteiroNulo, fipe_referencia: c.textoNulo,
      observacao: c.textoNulo, entrada_em: c.momento,
    },
    unicos: [["tenant_id", "produto_id"]],
    indices: [["tenant_id", "placa"], ["tenant_id", "chassi"]],
  },
  produto_galeria: {
    // várias fotos do produto (veículo, loja online); a primeira também vira a foto principal (produto_foto)
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, produto_id: c.uuid, imagem: c.texto, ordem: { tipo: "inteiro", padrao: 0 }, momento: c.momento },
    indices: [["tenant_id", "produto_id"]],
  },
  produto_codigo: {
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, produto_id: c.uuid, codigo: c.texto },
    unicos: [["tenant_id", "codigo"]],
    indices: [["produto_id"]],
  },
  cliente: {
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, nome: c.texto, documento: c.textoNulo, telefone: c.textoNulo, email: c.textoNulo,
      endereco_json: { tipo: "json", nulo: true }, limite_credito: { tipo: "inteiro", padrao: 0 }, bloqueado: c.nao,
      observacao: c.textoNulo, ativo: c.sim, busca: c.texto,
    },
    indices: [["tenant_id", "busca"], ["tenant_id", "documento"]],
  },
  fornecedor: {
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, nome: c.texto, documento: c.textoNulo, telefone: c.textoNulo, email: c.textoNulo,
      observacao: c.textoNulo, ativo: c.sim, busca: c.texto,
      /** Como pagar o fornecedor pelo banco (spec 72 §10): { pix_chave?, banco?, agencia?, agencia_dv?, conta?, conta_dv? }. */
      banco_json: c.textoNulo,
    },
    indices: [["tenant_id", "busca"]],
  },
  estoque_mov: {
    // imutável: o saldo é a soma; corrigir = lançar outro movimento
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, produto_id: c.uuid, tipo: c.texto, quantidade: c.inteiro,
      custo_unitario: c.inteiroNulo, origem_tipo: c.textoNulo, origem_id: c.uuidNulo, motivo: c.textoNulo,
      usuario_id: c.uuidNulo, momento: c.momento,
      /** Farmácia (spec 73 §8.5): o lote que entrou ou saiu (nulo = produto sem controle de lote). */
      lote_id: c.uuidNulo,
    },
    indices: [["tenant_id", "loja_id", "produto_id"], ["tenant_id", "produto_id", "momento"], ["tenant_id", "lote_id"]],
  },
  estoque_lote: {
    // farmácia e alimentos: lote e validade de cada entrada; o saldo do lote é a soma dos movimentos com esse lote_id
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, produto_id: c.uuid, lote: c.texto, fabricacao: c.textoNulo, validade: c.texto, momento: c.momento },
    indices: [["tenant_id", "loja_id", "produto_id", "validade"]],
    unicos: [["tenant_id", "loja_id", "produto_id", "lote"]],
  },
  produto_farmacia: {
    // medicamento (spec 73 §8.5): registro na ANVISA, preço máximo (PMC/CMED), tarja, receita e lista da Portaria 344
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, produto_id: c.uuid, registro_ms: c.textoNulo, pmc: c.inteiroNulo, tarja: c.texto,
      retem_receita: c.nao, lista_344: c.textoNulo, controla_lote: c.sim, principio_ativo: c.textoNulo,
      /** SNGPC: unidade da embalagem (1 caixa, 2 frasco). */
      unidade_sngpc: c.textoNulo,
    },
    unicos: [["tenant_id", "produto_id"]],
  },
  venda_receita: {
    // receita retida na venda de medicamento controlado/antibiótico (escrituração e SNGPC)
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, venda_id: c.uuid, produto_id: c.uuid, lote_id: c.uuidNulo, quantidade: c.inteiro,
      prescritor: c.texto, conselho: c.texto, numero_conselho: c.texto, uf_conselho: c.texto, data_receita: c.texto, tipo_receita: c.texto,
      paciente: c.texto, paciente_documento: c.textoNulo, comprador: c.textoNulo, comprador_documento: c.textoNulo, momento: c.momento,
      // SNGPC: número da notificação (receita A/B/especial), documento de quem comprou, uso e paciente (antimicrobiano)
      numero_notificacao: c.textoNulo, comprador_tipo_doc: c.textoNulo, comprador_orgao: c.textoNulo, comprador_uf: c.textoNulo,
      veterinario: c.inteiroNulo, uso_prolongado: c.inteiroNulo, paciente_idade: c.inteiroNulo, paciente_unidade_idade: c.inteiroNulo,
      paciente_sexo: c.inteiroNulo, cid: c.textoNulo,
    },
    indices: [["tenant_id", "momento"], ["venda_id"]],
  },
  funcionario: {
    // equipe (spec 75 §3): liga opcionalmente no usuário (caixa, vendedor, balcão) e no entregador
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, nome: c.texto, cpf: c.textoNulo, cargo: c.textoNulo, telefone: c.textoNulo,
      usuario_id: c.uuidNulo, entregador_id: c.uuidNulo, admissao: c.textoNulo, desligamento: c.textoNulo, vinculo: c.texto,
      base_pagamento: c.texto, valor: c.inteiro, dependentes: c.inteiroNulo, jornada_json: c.textoNulo, pix: c.textoNulo,
      pin_hash: c.textoNulo, ponto_celular: c.nao, token_ponto: c.textoNulo, foto: c.textoNulo, ativo: c.sim, observacao: c.textoNulo,
    },
    indices: [["tenant_id", "loja_id"], ["token_ponto"]],
  },
  ponto_marcacao: {
    // nunca apaga: ajuste é outra linha (substitui_id) com motivo e quem ajustou
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, funcionario_id: c.uuid, momento: c.momento, tipo: c.texto, meio: c.texto,
      lat: c.inteiroNulo, lng: c.inteiroNulo, precisao_m: c.inteiroNulo, distancia_m: c.inteiroNulo, foto: c.textoNulo,
      situacao: c.texto, motivo: c.textoNulo, ajustado_por: c.uuidNulo, substitui_id: c.uuidNulo, aparelho: c.textoNulo, anulada: c.nao,
    },
    indices: [["tenant_id", "funcionario_id", "momento"], ["tenant_id", "loja_id", "momento"]],
  },
  // ---------- senha e chamada (spec 85): um motor para clínica, hospital, balcão de vendas, food e atendimento ao público ----------
  fila: {
    // onde a pessoa espera: letra da senha, ordem na tela e se pede nome (clínica) ou não (balcão)
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, nome: c.texto, letra: c.texto, ordem: c.inteiro, pede_nome: c.nao, ativo: c.sim, cor: c.textoNulo, descricao: c.textoNulo },
    indices: [["tenant_id", "loja_id"]],
  },
  fila_ponto: {
    // para onde a pessoa vai quando é chamada: guichê, consultório, vendedor, balcão de retirada
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, nome: c.texto, ordem: c.inteiro, ativo: c.sim },
    indices: [["tenant_id", "loja_id"]],
  },
  fila_config: {
    // uma por loja: o modelo escolhido (clínica, food...) e o jeito do painel
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, modelo: c.texto, voz: c.sim, proporcao_pref: c.inteiro, mensagem_painel: c.textoNulo, mostrar_nome: c.nao },
    indices: [["tenant_id", "loja_id"]],
  },
  fila_aparelho: {
    // totem de senha e TV de chamada, pareados por link com chave (sem login de pessoa), como o totem do ponto
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, tipo: c.texto, nome: c.texto, token_hash: c.texto, ativo: c.sim, visto_em: c.momentoNulo },
    indices: [["token_hash"]],
  },
  fila_senha: {
    // a senha: numerada por fila e por dia; passa de fila em fila (etapas) mantendo o número; nunca apaga
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, fila_id: c.uuid, fila_emissao_id: c.uuid, dia: c.texto, numero: c.inteiro, codigo: c.texto,
      prioridade: c.texto, status: c.texto, nome: c.textoNulo, telefone: c.textoNulo, cliente_id: c.uuidNulo, meio: c.texto,
      emitida_em: c.momento, entrou_fila_em: c.momento, chamada_em: c.momentoNulo, chamadas: c.inteiro, ponto_id: c.uuidNulo, ponto_nome: c.textoNulo,
      atendente_id: c.uuidNulo, atendimento_em: c.momentoNulo, encerrada_em: c.momentoNulo, token_publico: c.texto, historico_json: c.textoNulo,
      ref_tipo: c.textoNulo, ref_id: c.uuidNulo,
    },
    unicos: [["tenant_id", "fila_emissao_id", "dia", "numero"]],
    indices: [["tenant_id", "loja_id", "dia", "status"], ["token_publico"]],
  },
  ponto_totem: {
    // tablet da loja pareado pelo gestor para bater o ponto com PIN e foto
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, nome: c.texto, token_hash: c.texto, ativo: c.sim, visto_em: c.momentoNulo },
    indices: [["token_hash"]],
  },
  funcionario_lancamento: {
    // vale, adiantamento, bônus, desconto, comissão manual, extra manual do mês
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, funcionario_id: c.uuid, mes: c.texto, tipo: c.texto, valor: c.inteiro, descricao: c.textoNulo, data: c.texto, usuario_id: c.uuidNulo },
    indices: [["tenant_id", "funcionario_id", "mes"]],
  },
  folha: {
    // fechamento do mês por pessoa: aberta -> fechada (gera conta a pagar) -> paga
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, funcionario_id: c.uuid, mes: c.texto, status: c.texto, calculo_json: c.texto,
      liquido: c.inteiro, custo: c.inteiro, titulo_pagar_id: c.uuidNulo, fechada_em: c.momentoNulo, fechada_por: c.uuidNulo,
    },
    unicos: [["tenant_id", "funcionario_id", "mes"]],
  },
  catraca: {
    // catraca da loja (spec 75 §2.2): o servidor local do caixa fala com ela na rede da loja, sem depender da internet
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, nome: c.texto, fabricante: c.texto, endereco: c.texto, porta: c.inteiroNulo,
      usuario: c.textoNulo, senha: c.textoNulo, ativo: c.sim, situacao: c.textoNulo, sincronizado_em: c.momentoNulo, enviados_json: c.textoNulo,
    },
    indices: [["tenant_id", "loja_id"]],
  },
  acesso_passagem: {
    // cada identificação na catraca (liberada ou não); sobe do caixa instalado quando a internet volta
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, catraca_id: c.uuidNulo, cliente_id: c.uuidNulo, identificador: c.texto, momento: c.momento, liberado: c.inteiro },
    indices: [["tenant_id", "loja_id", "momento"]],
  },
  sngpc_config: {
    // SNGPC por loja (cada farmácia tem o seu CNPJ e o seu farmacêutico responsável): login da ANVISA cifrado
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, cpf_rt: c.texto, nome_rt: c.textoNulo, email: c.textoNulo, usuario: c.textoNulo,
      senha_cifrada: c.textoNulo, inicio: c.textoNulo,
    },
    unicos: [["tenant_id", "loja_id"]],
  },
  sngpc_envio: {
    // cada arquivo mandado à ANVISA: inventário ou movimentação, o hash que ela devolve e a validação
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, tipo: c.texto, inicio: c.texto, fim: c.texto, hash: c.textoNulo, status: c.texto,
      mensagem: c.textoNulo, xml: c.texto, usuario_id: c.uuidNulo, momento: c.momento, validado_em: c.momentoNulo,
    },
    indices: [["tenant_id", "loja_id", "momento"]],
  },
  prevenda: {
    // pré-venda do balcão (farmácia, loja de peças): o atendente lança os itens (e a receita), o caixa puxa pelo número e fecha
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, numero: c.inteiro, status: c.texto, itens: c.texto, receitas: c.textoNulo,
      cliente_id: c.uuidNulo, observacao: c.textoNulo, total: c.inteiro, usuario_id: c.uuid, venda_id: c.uuidNulo, momento: c.momento,
      fechada_em: c.momentoNulo,
    },
    indices: [["tenant_id", "loja_id", "status", "numero"]],
  },
  recorrencia: {
    // cobrança recorrente de um cliente (spec 73 §9.6): academia, mensalidade, plano. Gera um título por período.
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, cliente_id: c.uuid, descricao: c.texto, valor: c.inteiro,
      periodicidade: c.texto, dia_vencimento: c.inteiro, forma: c.texto, status: c.texto, inicio: c.texto, fim: c.textoNulo,
      proximo_vencimento: c.texto, produto_id: c.uuidNulo, observacao: c.textoNulo, cancelada_em: c.momentoNulo,
      /** App Shape (spec 76 §3): 1 = o aluno ganha o acesso; até quando foi liberado (AAAA-MM-DD) e o link de entrada. */
      shape: c.inteiroNulo, shape_ate: c.textoNulo, shape_link: c.textoNulo,
    },
    indices: [["tenant_id", "status", "proximo_vencimento"], ["tenant_id", "cliente_id"]],
  },
  produto_composicao: {
    // spec 73 §9.3. tipo "receita": vender 1 un. (1000) do produto baixa `quantidade` (milésimos) do insumo, mais a perda.
    // tipo "rendimento": desmontar 1 un. do produto (carcaça) rende `rendimento_bp` (pontos-base) do destino; `fator_bp`
    // pesa o rateio do custo (picanha vale mais que músculo; 10000 = mesmo valor por quilo).
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, produto_id: c.uuid, insumo_id: c.uuid, tipo: c.texto, ordem: c.inteiro,
      quantidade: c.inteiroNulo, perda_bp: c.inteiroNulo, rendimento_bp: c.inteiroNulo, fator_bp: c.inteiroNulo,
    },
    indices: [["tenant_id", "produto_id", "tipo"], ["tenant_id", "insumo_id"]],
  },
  transformacao: {
    // desmontagem/produção (spec 73 §9.3): a origem sai do estoque, os destinos entram com o custo rateado, o resto é perda
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, origem_produto_id: c.uuid, quantidade: c.inteiro, custo_total: c.inteiroNulo,
      quantidade_destinos: c.inteiro, perda: c.inteiro, perda_motivo: c.textoNulo, observacao: c.textoNulo, usuario_id: c.uuid, momento: c.momento,
    },
    indices: [["tenant_id", "loja_id", "momento"], ["tenant_id", "origem_produto_id"]],
  },
  transformacao_item: {
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, transformacao_id: c.uuid, produto_id: c.uuid, quantidade: c.inteiro, custo_unitario: c.inteiroNulo, rendimento_esperado_bp: c.inteiroNulo },
    indices: [["transformacao_id"], ["tenant_id", "produto_id"]],
  },
  // ---------------- caixa e venda (fase 1) ----------------
  caixa_sessao: {
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, terminal_id: c.uuidNulo, usuario_id: c.uuid, status: c.texto,
      abertura_em: c.momento, valor_abertura: c.inteiro, fechamento_em: c.momentoNulo, fechado_por: c.uuidNulo,
      declarado_json: { tipo: "json", nulo: true }, esperado_json: { tipo: "json", nulo: true }, diferenca: c.inteiroNulo,
      /** Conferência do gerente (spec 73 §3.2). */
      conferido_em: c.momentoNulo, conferido_por: c.uuidNulo, conferencia_obs: c.textoNulo,
    },
    indices: [["tenant_id", "loja_id", "status"]],
  },
  caixa_mov: {
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, sessao_id: c.uuid, tipo: c.texto, valor: c.inteiro, motivo: c.textoNulo,
      usuario_id: c.uuid, autorizado_por: c.uuidNulo, momento: c.momento,
    },
    indices: [["sessao_id"]],
  },
  venda: {
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, sessao_id: c.uuidNulo, terminal_id: c.uuidNulo, numero: c.inteiro,
      operador_id: c.uuid, cliente_id: c.uuidNulo, status: c.texto, subtotal: c.inteiro, desconto: c.inteiro, total: c.inteiro,
      troco: c.inteiro, cpf_nota: c.textoNulo, autorizado_por: c.uuidNulo, momento: c.momento,
      cancelada_em: c.momentoNulo, cancelada_por: c.uuidNulo, motivo_cancelamento: c.textoNulo,
    },
    indices: [["tenant_id", "loja_id", "momento"], ["sessao_id"], ["cliente_id"]],
  },
  troca: {
    // troca/devolução de itens de uma venda (spec 99 §8): o que voltou, quanto valia e o destino do dinheiro
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, venda_id: c.uuid, numero: c.inteiro, cliente_id: c.uuidNulo, motivo: c.texto,
      /** vale (vale-troca) | dinheiro | pix | cartao | outro: como o cliente recebeu o valor de volta */
      destino: c.texto, valor: c.inteiro, vale_id: c.uuidNulo, usuario_id: c.uuid, autorizado_por: c.uuidNulo, momento: c.momento,
    },
    indices: [["venda_id"], ["tenant_id", "loja_id", "momento"]],
  },
  troca_item: {
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, troca_id: c.uuid, venda_item_id: c.uuid, produto_id: c.uuid, descricao: c.texto, quantidade: c.inteiro, valor: c.inteiro, voltou_estoque: c.inteiro },
    indices: [["troca_id"], ["venda_item_id"]],
  },
  vale_troca: {
    // crédito da loja para o cliente (spec 99 §8): usa como forma de pagamento "vale_troca" com o código; saldo cai a cada uso
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, codigo: c.texto, cliente_id: c.uuidNulo, valor: c.inteiro, saldo: c.inteiro,
      valido_ate: c.momento, origem_troca_id: c.uuidNulo, momento: c.momento, cancelado_em: c.momentoNulo,
    },
    indices: [["tenant_id", "codigo"], ["cliente_id"]],
    unicos: [["tenant_id", "codigo"]],
  },
  venda_item: {
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, venda_id: c.uuid, ordem: c.inteiro, produto_id: c.uuid, codigo: c.texto, descricao: c.texto,
      unidade: c.texto, quantidade: c.inteiro, preco_unitario: c.inteiro, desconto: c.inteiro, total: c.inteiro,
    },
    indices: [["venda_id"], ["tenant_id", "produto_id"]],
  },
  pagamento: {
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, venda_id: c.uuid, forma: c.texto, valor: c.inteiro, detalhe: c.textoNulo },
    indices: [["venda_id"]],
  },
  titulo_receber: {
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, cliente_id: c.uuid, origem_tipo: c.texto, origem_id: c.uuid,
      parcela: c.inteiro, parcelas: c.inteiro, vencimento: c.texto, valor: c.inteiro, status: c.texto, momento: c.momento,
      /** null = crediário da loja; "boleto" = parcela de boleto (boleto_status: a_emitir até o banco emitir). */
      forma: c.textoNulo, boleto_status: c.textoNulo, boleto_ref: c.textoNulo, boleto_linha: c.textoNulo,
      /** Boleto registrado pela API NeXT (spec 72 §6): código de barras, link do banco, quando e por qual conta. */
      boleto_codbarras: c.textoNulo, boleto_url: c.textoNulo, boleto_emitido_em: c.momentoNulo, conta_pagamento_id: c.uuidNulo,
    },
    indices: [["tenant_id", "cliente_id", "status"], ["tenant_id", "vencimento"], ["origem_id"]],
  },
  orcamento: {
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, numero: c.inteiro, cliente_id: c.uuidNulo, vendedor_id: c.uuid, status: c.texto,
      validade: c.texto, subtotal: c.inteiro, desconto: c.inteiro, total: c.inteiro, observacao: c.textoNulo, pedido_id: c.uuidNulo,
      momento: c.momento,
    },
    indices: [["tenant_id", "loja_id", "momento"]],
  },
  orcamento_item: {
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, orcamento_id: c.uuid, ordem: c.inteiro, produto_id: c.uuid, codigo: c.texto, descricao: c.texto,
      unidade: c.texto, quantidade: c.inteiro, preco_unitario: c.inteiro, desconto: c.inteiro, total: c.inteiro,
    },
    indices: [["orcamento_id"]],
  },
  pedido: {
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, numero: c.inteiro, orcamento_id: c.uuidNulo, cliente_id: c.uuidNulo, vendedor_id: c.uuid,
      status: c.texto, entrega: c.nao, endereco: c.textoNulo, taxa_entrega: { tipo: "inteiro", padrao: 0 }, subtotal: c.inteiro,
      desconto: c.inteiro, total: c.inteiro, observacao: c.textoNulo, previsto_para: c.textoNulo, venda_id: c.uuidNulo, momento: c.momento,
      /** retira (balcão) | entrega (entregador da loja) | transportadora. null = antigo (vale o campo entrega). */
      transporte: c.textoNulo, transportadora_id: c.uuidNulo,
      /** NF-e: 0 emitente, 1 destinatário, 2 terceiros, 9 sem frete. */
      mod_frete: c.inteiroNulo, volumes: c.inteiroNulo, peso_bruto_g: c.inteiroNulo,
      /** Como o cliente combinou pagar: {"forma":"boleto","prazos":[30,60]} (vem preenchido ao faturar). */
      pagamento_json: c.textoNulo,
      /** Conferência da expedição com o leitor (spec 99 §4.3): quando e quem bateu item a item. */
      conferido_em: c.momentoNulo, conferido_por: c.uuidNulo,
      /** Por onde chegou: null = balcão/equipe; "online" = loja online (spec 67 §29). Nunca usar "origem" (é coluna de controle). */
      via: c.textoNulo,
      /** Loja online: forma de entrega escolhida (retirada | entrega_propria | tabela), nome mostrado e prazo em dias úteis. */
      frete_tipo: c.textoNulo, frete_nome: c.textoNulo, frete_prazo: c.inteiroNulo,
      /** Envio pela transportadora: quem leva e o código de rastreio (o cliente recebe o link). */
      rastreio_transportadora: c.textoNulo, rastreio_codigo: c.textoNulo, enviado_em: c.momentoNulo, entregue_em: c.momentoNulo,
      /** Página pública do pedido (acompanhar, pagar, desistir). */
      token_publico: c.textoNulo,
      /** Cliente pediu para desistir (CDC art. 49) e o motivo. */
      desistencia_em: c.momentoNulo, desistencia_motivo: c.textoNulo,
    },
    indices: [["tenant_id", "loja_id", "status"], ["tenant_id", "via"]],
  },
  transportadora: {
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, nome: c.texto, documento: c.textoNulo, ie: c.textoNulo, telefone: c.textoNulo, email: c.textoNulo,
      endereco: c.textoNulo, municipio: c.textoNulo, uf: c.textoNulo, placa: c.textoNulo, placa_uf: c.textoNulo, rntc: c.textoNulo,
      ativo: c.sim, busca: c.texto,
    },
    indices: [["tenant_id", "busca"]],
  },
  pedido_item: {
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, pedido_id: c.uuid, ordem: c.inteiro, produto_id: c.uuid, codigo: c.texto, descricao: c.texto,
      unidade: c.texto, quantidade: c.inteiro, preco_unitario: c.inteiro, desconto: c.inteiro, total: c.inteiro,
      /** Produção do item do delivery na cozinha (só itens com área de produção): pendente -> preparo -> pronto. */
      producao: c.textoNulo, impresso_em: c.momentoNulo, pronto_em: c.momentoNulo,
    },
    indices: [["pedido_id"], ["tenant_id", "produto_id"]],
  },
  pedido_status_hist: {
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, pedido_id: c.uuid, de: c.textoNulo, para: c.texto, usuario_id: c.uuid, momento: c.momento },
    indices: [["pedido_id"]],
  },
  categoria_financeira: {
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, nome: c.texto, tipo: c.texto },
    unicos: [["tenant_id", "nome"]],
  },
  titulo_pagar: {
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, fornecedor_id: c.uuidNulo, categoria_id: c.uuidNulo, descricao: c.texto,
      documento: c.textoNulo, vencimento: c.texto, valor: c.inteiro, status: c.texto, grupo_id: c.uuidNulo, parcela: { tipo: "inteiro", padrao: 1 },
      parcelas: { tipo: "inteiro", padrao: 1 }, origem_tipo: c.textoNulo, origem_id: c.uuidNulo, momento: c.momento,
      /** Pagar pelo banco (PagFor, spec 72 §10): { forma: boleto|pix|ted, linha?, pix_chave? } — TED usa a conta do fornecedor. */
      pagar_json: c.textoNulo,
      /** remessa | agendado | pago | rejeitado (null = fora do banco). */
      pagfor_status: c.textoNulo,
      pagfor_ref: c.textoNulo,
      pagfor_erro: c.textoNulo,
    },
    indices: [["tenant_id", "status", "vencimento"], ["tenant_id", "fornecedor_id"], ["tenant_id", "pagfor_ref"]],
  },
  pagamento_conta: {
    // imutável: o saldo da conta é valor − soma dos pagamentos
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, titulo_id: c.uuid, valor: c.inteiro, juros: c.inteiro, desconto: c.inteiro,
      forma: c.texto, sessao_id: c.uuidNulo, usuario_id: c.uuid, momento: c.momento,
    },
    indices: [["titulo_id"], ["sessao_id"], ["tenant_id", "momento"]],
  },
  baixa: {
    // imutável: recebimento de um título; o saldo é valor − soma das baixas
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, titulo_id: c.uuid, cliente_id: c.uuid, valor: c.inteiro, multa: c.inteiro,
      juros: c.inteiro, total_recebido: c.inteiro, forma: c.texto, sessao_id: c.uuidNulo, usuario_id: c.uuid, momento: c.momento,
    },
    indices: [["titulo_id"], ["tenant_id", "cliente_id"], ["sessao_id"]],
  },
  modelo_tributario: {
    // perfil tributário (packages/fiscal PerfilTributario) em JSON; o padrão vale para produto sem modelo
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, nome: c.texto, perfil_json: c.json, padrao: c.nao },
    unicos: [["tenant_id", "nome"]],
  },
  config_fiscal: {
    // uma por loja; certificado, senha e CSC ficam cifrados (AES-256-GCM) e nunca saem da nuvem
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, ambiente: { tipo: "inteiro", padrao: 2 }, razao_social: c.textoNulo,
      serie_nfce: { tipo: "inteiro", padrao: 1 }, proximo_nfce: { tipo: "inteiro", padrao: 1 },
      serie_nfe: { tipo: "inteiro", padrao: 1 }, proximo_nfe: { tipo: "inteiro", padrao: 1 },
      /** CT-e (spec 73 §8.6): série, próximo número e o RNTRC (registro da transportadora na ANTT). */
      serie_cte: { tipo: "inteiro", padrao: 1 }, proximo_cte: { tipo: "inteiro", padrao: 1 }, rntrc: c.textoNulo,
      csc_id: c.textoNulo, csc_cifrado: c.textoNulo, certificado_cifrado: c.textoNulo, senha_cifrada: c.textoNulo,
      certificado_titular: c.textoNulo, certificado_validade: c.momentoNulo, resp_tec_json: { tipo: "json", nulo: true },
      contador_json: { tipo: "json", nulo: true },
      reforma_json: { tipo: "json", nulo: true },
      /** NFS-e Nacional: inscrição municipal, numeração da DPS, código de serviço padrão, ISS e % aproximado do Simples. */
      /** Ambiente da NFS-e (1 produção, 2 homologação), separado do da NF-e/NFC-e. */
      ambiente_nfse: { tipo: "inteiro", padrao: 2 },
      im: c.textoNulo, serie_dps: { tipo: "inteiro", padrao: 1 }, proximo_dps: { tipo: "inteiro", padrao: 1 }, ctribnac_padrao: c.textoNulo,
      cnbs_padrao: c.textoNulo, aliq_iss_bp: c.inteiroNulo, ptottribsn_bp: c.inteiroNulo,
      /** Reforma: tpRegimeIBSCBS da NF-e (1 = Simples com opção pelo regime regular do IBS/CBS; 2 a 4 = regime normal com opção pendente pelo Simples). */
      tp_regime_ibscbs: c.inteiroNulo,
      /** Último NSU lido da distribuição de DF-e da NFS-e (ADN). */
      ult_nsu_nfse: { tipo: "inteiro", padrao: 0 },
    },
    unicos: [["tenant_id", "loja_id"]],
  },
  nota_fiscal: {
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, venda_id: c.uuidNulo, pedido_id: c.uuidNulo, modelo: c.inteiro, serie: c.inteiro,
      numero: c.inteiro, chave: c.textoNulo, ambiente: c.inteiro, tp_emis: { tipo: "inteiro", padrao: 1 }, status: c.texto,
      cstat: c.textoNulo, motivo: c.textoNulo, protocolo: c.textoNulo, total: c.inteiro, xml: c.textoNulo, usuario_id: c.uuid,
      momento: c.momento, autorizada_em: c.momentoNulo, cancelada_em: c.momentoNulo,
      /** 1 normal, 4 devolução; ref_chave = nota referenciada (devolução). */
      finalidade: { tipo: "inteiro", padrao: 1 }, ref_chave: c.textoNulo,
    },
    indices: [["tenant_id", "loja_id", "momento"], ["venda_id"], ["chave"], ["tenant_id", "status"]],
    unicos: [["tenant_id", "loja_id", "modelo", "serie", "numero"]],
  },
  nota_evento: {
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, nota_id: c.uuid, tipo: c.texto, seq: c.inteiro, cstat: c.textoNulo, motivo: c.textoNulo,
      protocolo: c.textoNulo, texto: c.textoNulo, xml: c.textoNulo, usuario_id: c.uuid, momento: c.momento,
    },
    indices: [["nota_id"]],
  },
  inutilizacao: {
    // faixa de numeração de NF-e/NFC-e inutilizada na SEFAZ (nota que nunca vai existir)
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, modelo: c.inteiro, serie: c.inteiro, inicio: c.inteiro, fim: c.inteiro, ano: c.inteiro,
      justificativa: c.texto, status: c.texto, cstat: c.textoNulo, motivo: c.textoNulo, protocolo: c.textoNulo, xml: c.textoNulo,
      usuario_id: c.uuid, momento: c.momento,
    },
    indices: [["tenant_id", "loja_id", "momento"]],
  },
  ia_roteador: {
    // a empresa no 9Router multi-tenant: chave de consumo restrita ao combo do Gesthor, cifrada (só na nuvem)
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, chave_cifrada: c.texto, combo: c.texto, momento: c.momento },
    unicos: [["tenant_id"]],
  },
  nfse_recebida: {
    // documentos da distribuição do ADN em que a empresa aparece (NFS-e tomada, eventos); só na nuvem
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, nsu: c.inteiro, tipo: c.texto, tipo_evento: c.textoNulo, chave: c.textoNulo,
      numero: c.textoNulo, prestador_doc: c.textoNulo, prestador_nome: c.textoNulo, tomador_doc: c.textoNulo, emissao: c.textoNulo,
      valor: c.inteiro, descricao: c.textoNulo, cancelada: c.nao, xml: c.texto, momento: c.momento,
    },
    unicos: [["tenant_id", "loja_id", "nsu"]],
    indices: [["tenant_id", "loja_id", "momento"], ["chave"]],
  },
  entrada_nota: {
    // NF-e de compra importada pelo XML: conferindo → lancada (estoque, custo e contas a pagar)
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, fornecedor_id: c.uuidNulo, chave: c.texto, numero: c.inteiro, serie: c.inteiro,
      emissao: c.texto, total: c.inteiro, status: c.texto, xml: c.texto, usuario_id: c.uuid, momento: c.momento, lancada_em: c.momentoNulo,
      /** De onde veio (spec 81 item 40): "xml" (subiu o arquivo) ou "sefaz" (buscado pela distribuição). Nulo = xml. */
      fonte: c.textoNulo,
      /** Manifestação do destinatário: ciencia | confirmacao | desconhecimento | nao_realizada */
      manifestacao: c.textoNulo,
      emitente_cnpj: c.textoNulo,
      emitente_nome: c.textoNulo,
    },
    indices: [["tenant_id", "loja_id", "momento"]],
    unicos: [["tenant_id", "chave"]],
  },
  pedido_compra: {
    // pedido de compra ao fornecedor: aberto -> enviado -> recebido (vira entrada de nota) | cancelado
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, numero: c.inteiro, fornecedor_id: c.uuid, status: c.texto, previsto_para: c.textoNulo,
      observacao: c.textoNulo, total: c.inteiro, entrada_id: c.uuidNulo, usuario_id: c.uuid, momento: c.momento,
    },
    indices: [["tenant_id", "loja_id", "momento"]],
  },
  pedido_compra_item: {
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, pedido_compra_id: c.uuid, ordem: c.inteiro, produto_id: c.uuid, descricao: c.texto, unidade: c.texto,
      quantidade: c.inteiro, custo_unitario: c.inteiro, total: c.inteiro,
    },
    indices: [["pedido_compra_id"]],
  },
  produto_fornecedor: {
    // memória do casamento: código do item no fornecedor → nosso produto (fator = nossas unidades em 1 do fornecedor, milésimos)
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, fornecedor_id: c.uuid, codigo: c.texto, produto_id: c.uuid, fator: { tipo: "inteiro", padrao: 1000 } },
    unicos: [["tenant_id", "fornecedor_id", "codigo"]],
  },
  ia_conversa: {
    // conversas com a IA (só na nuvem); cada usuário vê as suas
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, usuario_id: c.uuid, titulo: c.texto, tela: c.textoNulo, momento: c.momento, atualizada_em: c.momento },
    indices: [["tenant_id", "usuario_id", "atualizada_em"]],
  },
  ia_mensagem: {
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, conversa_id: c.uuid, papel: c.texto, texto: c.texto, contexto_json: { tipo: "json", nulo: true }, momento: c.momento },
    indices: [["conversa_id", "momento"]],
  },
  balanca: {
    // balança de checkout ligada a um computador (serial COM ou rede); protocolo toledo|filizola|urano
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, terminal_id: c.uuidNulo, nome: c.texto, protocolo: c.texto, tipo: c.texto, endereco: c.texto,
      baud: { tipo: "inteiro", padrao: 9600 }, ativa: c.sim,
    },
    indices: [["tenant_id", "loja_id"]],
  },
  area_producao: {
    // áreas de produção (cozinha, bar, cozinha 1, confeitaria...): o produto vai para a área; a tela e a impressora da área mostram
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, nome: c.texto, chave: c.texto, ordem: { tipo: "inteiro", padrao: 0 }, ativo: c.sim },
    unicos: [["tenant_id", "chave"]],
  },
  impressora: {
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, terminal_id: c.uuidNulo, nome: c.texto, tipo: c.texto, endereco: c.texto,
      largura: { tipo: "inteiro", padrao: 48 }, abre_gaveta: c.nao, padrao: c.nao, ativa: c.sim, rodape: c.textoNulo, setor: c.textoNulo,
    },
    indices: [["tenant_id", "loja_id"]],
  },
  mesa: {
    // food: cada mesa tem um QR (token) que abre o cardápio no celular do cliente
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, numero: c.inteiro, nome: c.textoNulo, area: c.textoNulo, token_qr: c.texto, ativa: c.sim },
    unicos: [["tenant_id", "loja_id", "numero"], ["token_qr"]],
  },
  comanda: {
    // conta aberta de uma mesa (ou balcão/totem): aberta -> conta (pediu a conta) -> fechada (virou venda) | cancelada
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, mesa_id: c.uuidNulo, numero: c.inteiro, status: c.texto, canal: c.texto,
      pessoas: c.inteiroNulo, garcom_id: c.uuidNulo, cliente_nome: c.textoNulo, aberta_em: c.momento, fechada_em: c.momentoNulo, venda_id: c.uuidNulo,
      /** Comanda de cartão físico (padaria, self-service, catraca; spec 73 §9.5): o número impresso no cartão. */
      cartao: c.textoNulo,
    },
    indices: [["tenant_id", "loja_id", "status"], ["mesa_id"], ["tenant_id", "loja_id", "cartao"]],
  },
  comanda_item: {
    // item lançado pelo garçom, pelo QR da mesa ou pelo totem; status da produção: pendente -> preparo -> pronto -> entregue | cancelado
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, comanda_id: c.uuid, produto_id: c.uuid, descricao: c.texto, unidade: c.texto, quantidade: c.inteiro,
      preco_unitario: c.inteiro, total: c.inteiro, obs: c.textoNulo, setor: c.textoNulo, status: c.texto, canal: c.texto, usuario_id: c.uuidNulo,
      momento: c.momento, pronto_em: c.momentoNulo, motivo_cancelamento: c.textoNulo, impresso_em: c.momentoNulo,
    },
    indices: [["comanda_id"], ["tenant_id", "status"]],
  },
  mesa_chamado: {
    // cliente chamou o garçom ou pediu a conta pelo celular
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, mesa_id: c.uuid, tipo: c.texto, momento: c.momento, atendido_em: c.momentoNulo },
    indices: [["tenant_id", "loja_id", "atendido_em"]],
  },
  ordem_servico: {
    // OS: aberta -> orcamento (link ao cliente) -> aprovada | recusada -> execucao -> pronta -> entregue (vira venda) | cancelada
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, numero: c.inteiro, status: c.texto, cliente_id: c.uuidNulo, cliente_nome: c.texto,
      telefone: c.textoNulo, equipamento: c.texto, marca_modelo: c.textoNulo, serie: c.textoNulo, defeito: c.texto, observacoes: c.textoNulo,
      laudo: c.textoNulo, responsavel_id: c.uuidNulo, previsao: c.textoNulo, token: c.texto, aprovada_em: c.momentoNulo, aprovado_por: c.textoNulo,
      recusa_motivo: c.textoNulo, entregue_em: c.momentoNulo, recebido_por: c.textoNulo, assinatura: c.textoNulo, venda_id: c.uuidNulo,
      usuario_id: c.uuid, momento: c.momento,
      /** quem fez o serviço (spec 80): recebe o crédito da venda no relatório por vendedor e na comissão */
      tecnico_id: c.uuidNulo,
      /** Veículo do cliente na oficina (spec 90 §3, opcional): placa, ano, motor, combustível e km. */
      placa: c.textoNulo,
      veiculo_ano: c.textoNulo,
      veiculo_motor: c.textoNulo,
      veiculo_combustivel: c.textoNulo,
      km: c.textoNulo,
    },
    unicos: [["tenant_id", "loja_id", "numero"], ["token"]],
    indices: [["tenant_id", "loja_id", "status"]],
  },
  os_item: {
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, os_id: c.uuid, produto_id: c.uuid, tipo: c.texto, descricao: c.texto, unidade: c.texto,
      quantidade: c.inteiro, preco_unitario: c.inteiro, total: c.inteiro, momento: c.momento,
    },
    indices: [["os_id"]],
  },
  pessoa_foto: {
    // foto do cadastro do cliente (catraca) ou do funcionário (ponto), JPEG reduzido no aparelho; só na nuvem
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, tipo: c.texto, pessoa_id: c.uuid, imagem: c.texto, momento: c.momento },
    unicos: [["tenant_id", "tipo", "pessoa_id"]],
  },
  produto_foto: {
    // foto do produto no cardápio/totem (JPEG reduzido no aparelho); só na nuvem (não desce para o caixa)
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, produto_id: c.uuid, imagem: c.texto, momento: c.momento },
    unicos: [["tenant_id", "produto_id"]],
  },
  os_foto: {
    // fotos do equipamento na entrada (JPEG reduzido no aparelho, até ~600 KB)
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, os_id: c.uuid, imagem: c.texto, legenda: c.textoNulo, momento: c.momento,
      /** campo (spec 81 item 89): antes, depois, equipamento, medicao, nao_atendida; GPS em microgaus (graus x 1e6) */
      tipo: c.textoNulo, lat: c.inteiroNulo, lng: c.inteiroNulo,
    },
    indices: [["os_id"]],
  },
  os_indice: {
    // sem RLS: o link de aprovação do orçamento acha a empresa pelo token
    porTenant: false,
    controle: false,
    colunas: { id: c.uuid, token: c.texto, tenant_id: c.uuid, os_id: c.uuid, criado_em: c.momento },
    unicos: [["token"]],
  },
  os_campo: {
    // OS em campo (spec 81 itens 85 a 96): onde, quando, quem, o passo a passo do técnico na rua e a cobrança
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, os_id: c.uuid, tipo_id: c.uuidNulo, endereco_json: c.json, lat: c.inteiroNulo, lng: c.inteiroNulo,
      data: c.textoNulo, janela_ini: c.textoNulo, janela_fim: c.textoNulo, prioridade: c.texto, contato_nome: c.textoNulo, contato_tel: c.textoNulo,
      contrato: c.textoNulo, tecnico_id: c.uuidNulo,
      /** agendada -> aceita -> a_caminho -> no_local -> concluida | nao_atendida (volta para a fila do despacho) */
      etapa: c.texto, aceita_em: c.momentoNulo, a_caminho_em: c.momentoNulo, chegada_em: c.momentoNulo, concluida_em: c.momentoNulo,
      diagnostico: c.textoNulo, medicoes_json: { tipo: "json", nulo: true }, checklist_json: { tipo: "json", nulo: true },
      /** nao_cobrar (garantia, contrato, cortesia) | na_hora | depois; quem decide é a OS (o técnico só segue) */
      cobranca: c.texto, cobranca_motivo: c.textoNulo, dinheiro_com_tecnico: c.inteiroNulo,
      nao_atendida_motivo: c.textoNulo, visitas: c.inteiro, assinatura_nome: c.textoNulo, assinatura_doc: c.textoNulo,
      token: c.texto, avaliacao: c.inteiroNulo, avaliacao_comentario: c.textoNulo,
    },
    unicos: [["tenant_id", "os_id"], ["token"]],
    indices: [["tenant_id", "data"], ["tenant_id", "tecnico_id", "data"]],
  },
  campo_tipo: {
    // tipo de serviço em campo e as evidências obrigatórias (fotos antes/depois, serial, medições, checklist, assinatura)
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, nome: c.texto, exigencias_json: c.json, ativo: c.sim },
  },
  campo_evento: {
    // linha do tempo da OS de campo (aceitar, a caminho, cheguei com GPS, não atendida...) e último ponto do técnico
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, os_id: c.uuid, usuario_id: c.uuidNulo, etapa: c.texto, momento: c.momento, lat: c.inteiroNulo, lng: c.inteiroNulo, obs: c.textoNulo },
    indices: [["os_id"], ["tenant_id", "usuario_id", "momento"]],
  },
  campo_indice: {
    // sem RLS: o link de acompanhamento do cliente final acha a empresa pelo token
    porTenant: false,
    controle: false,
    colunas: { id: c.uuid, token: c.texto, tenant_id: c.uuid, os_id: c.uuid, criado_em: c.momento },
    unicos: [["token"]],
  },
  meta_vendedor: {
    // meta do mês (centavos) e comissão (pontos-base) de cada vendedor
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, usuario_id: c.uuid, mes: c.texto, valor: c.inteiro, comissao_bp: c.inteiro },
    unicos: [["tenant_id", "usuario_id", "mes"]],
  },
  entregador: {
    // comissão: fixa (centavos por entrega) ou percentual (pontos-base sobre a taxa de entrega)
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, nome: c.texto, telefone: c.textoNulo, comissao_tipo: c.texto, comissao_valor: c.inteiro, ativo: c.sim },
    indices: [["tenant_id", "loja_id"]],
  },
  agenda_config: {
    // agenda (spec 67 §25): como a loja chama quem atende, grade, antecedência e janela do link público
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, rotulo: c.texto, intervalo_min: { tipo: "inteiro", padrao: 15 },
      antecedencia_min: { tipo: "inteiro", padrao: 120 }, janela_dias: { tipo: "inteiro", padrao: 30 }, avisar_whatsapp: c.nao,
      /** Spec 78: null = iniciar atendimento abre OS (oficina, técnico); "saude" ou "beleza" = abre a ficha do cliente. */
      ficha_modelo: c.textoNulo,
    },
    unicos: [["tenant_id", "loja_id"]],
  },
  agenda_profissional: {
    // quem atende: usuário do sistema (vendedor, técnico) ou só um nome (o médico que não usa o sistema)
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, nome: c.texto, usuario_id: c.uuidNulo, cor: c.textoNulo, ativo: c.sim, online: c.sim,
      /** {"1":[["08:00","12:00"],["14:00","18:00"]], ...} dia da semana 0=domingo */
      jornada_json: c.texto, servicos_json: c.textoNulo,
      /** clínica (spec 82): conselho e registro (CRM 12345/GO) e especialidade, impressos na receita e no atestado */
      conselho: c.textoNulo, especialidade: c.textoNulo,
    },
    indices: [["tenant_id", "loja_id"]],
  },
  agendamento: {
    // atendimento, visita do vendedor ou bloqueio (folga, almoço) na agenda de um profissional
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, profissional_id: c.uuid, tipo: c.texto, status: c.texto, inicio: c.momento, fim: c.momento,
      cliente_id: c.uuidNulo, cliente_nome: c.textoNulo, telefone: c.textoNulo, servico_id: c.uuidNulo, titulo: c.texto,
      local_tipo: c.texto, endereco: c.textoNulo, via: c.texto, observacao: c.textoNulo, token: c.texto,
      os_id: c.uuidNulo, venda_id: c.uuidNulo, pedido_id: c.uuidNulo, usuario_id: c.uuidNulo, momento: c.momento,
    },
    unicos: [["token"]],
    indices: [["tenant_id", "profissional_id", "inicio"], ["tenant_id", "loja_id", "inicio"]],
  },
  pix_config: {
    // como a loja recebe Pix (spec 72 §4-§5): a chave (Pix pela chave, confirmado à mão) e o modo de cada canal.
    // Sincroniza com o caixa instalado: o Pix pela chave sai até sem internet.
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, chave: c.textoNulo, chave_tipo: c.textoNulo, nome_recebedor: c.textoNulo, cidade: c.textoNulo,
      /** { canal: { principal, reserva } } */
      canais_json: { tipo: "json", nulo: true },
      /** Conta do banco (conta_pagamento, provedor "next") que recebe o Pix "Meu banco" desta loja. */
      conta_banco_id: c.uuidNulo,
      /** Conta do banco que emite o boleto desta loja (spec 81 item 66: boleto num banco, Pix noutro). Nulo = a mesma do Pix. */
      conta_boleto_id: c.uuidNulo,
    },
    unicos: [["tenant_id", "loja_id"]],
  },
  ncm_apelido: {
    // nome do dia a dia -> NCM (compartilhada): aprende com as notas de compra e os produtos cadastrados
    porTenant: false,
    controle: false,
    colunas: { id: c.uuid, termo: c.texto, ncm: c.texto, fonte: c.texto, vezes: c.inteiro, momento: c.momento },
    indices: [["termo"]],
    unicos: [["termo", "ncm"]],
  },
  banco_chamada: {
    // registro de cada chamada à API de bancos (spec 81 item 74): sem corpo, senha nem token. Guarda 30 dias.
    porTenant: false,
    controle: false,
    colunas: { id: c.uuid, momento: c.momento, cnpj: c.texto, servico: c.texto, metodo: c.texto, ok: c.sim, http: c.inteiro, mensagem: c.textoNulo, ms: c.inteiro },
    indices: [["momento"], ["cnpj", "momento"]],
  },
  comprovante_pix: {
    // comprovante de Pix já aceito (spec 99 §1.1): o mesmo print/E2E não paga duas vendas
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, e2e: c.texto, valor: c.inteiro, data: c.textoNulo, pagador: c.textoNulo,
      origem_tipo: c.textoNulo, origem_id: c.uuidNulo, situacao: c.texto, usuario_id: c.uuid, momento: c.momento,
    },
    indices: [["tenant_id", "e2e"]],
    unicos: [["tenant_id", "e2e"]],
  },
  extrato_lancamento: {
    // lançamento do extrato do banco importado para conciliar (spec 72 §7); identificador do banco evita duplicar
    porTenant: true,
    controle: false,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, conta_id: c.uuid, identificador: c.texto, data: c.texto, valor: c.inteiro, credito: c.nao, descricao: c.texto,
      contraparte: c.textoNulo, casado_tipo: c.textoNulo, casado_id: c.uuidNulo, situacao: c.texto, momento: c.momento,
    },
    indices: [["tenant_id", "conta_id", "identificador"], ["tenant_id", "situacao"]],
  },
  cancelamento: {
    // motivo de cancelar a assinatura ou encerrar a conta (spec 81 itens 25 e 26), para o painel interno
    porTenant: false,
    controle: false,
    colunas: { id: c.uuid, tenant_id: c.uuid, tipo: c.texto, motivo: c.texto, detalhe: c.textoNulo, usuario_id: c.uuidNulo, momento: c.momento },
    indices: [["tenant_id"], ["momento"]],
  },
  smartpos_assinatura: {
    // cobrança da maquininha Smart POS (spec 81 itens 18 a 23): uma assinatura de R$ 45/mês na Cakto por maquininha
    porTenant: false,
    controle: false,
    colunas: {
      id: c.uuid, pedido: c.texto, assinatura: c.textoNulo, email: c.texto, tenant_id: c.uuidNulo, status: c.texto, valido_ate: c.momentoNulo,
      criado_em: c.momento, atualizado_em: c.momento,
    },
    unicos: [["pedido"]],
    indices: [["tenant_id"]],
  },
  dfe_controle: {
    // último NSU da distribuição de documentos por CNPJ (spec 81 item 40) e quando a SEFAZ deixa buscar de novo
    porTenant: true,
    controle: false,
    colunas: { id: c.uuid, tenant_id: c.uuid, cnpj: c.texto, ult_nsu: c.texto, ultima_busca: c.momentoNulo, proxima_busca: c.momentoNulo, ultimo_cstat: c.textoNulo, erro: c.textoNulo },
    indices: [["tenant_id", "cnpj"]],
  },
  conciliacao_regra: {
    // "lembrar" da conciliação (spec 81 item 79): lançamento do extrato com este texto vira tarifa/despesa ou é ignorado
    porTenant: true,
    controle: false,
    colunas: { id: c.uuid, tenant_id: c.uuid, texto: c.texto, acao: c.texto, categoria_id: c.uuidNulo, criado_em: c.momento },
    indices: [["tenant_id"]],
  },
  boleto_remessa: {
    // arquivo de remessa CNAB gerado para o lojista subir no banco (boleto por arquivo, spec 72 §6.5)
    porTenant: true,
    controle: false,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, conta_id: c.uuid, numero: c.inteiro, layout: c.inteiro, nome_arquivo: c.texto, arquivo: c.texto, pdf: c.textoNulo,
      quantidade: c.inteiro, total: c.inteiro, titulos_json: { tipo: "json", nulo: true }, momento: c.momento,
    },
    indices: [["tenant_id", "momento"]],
  },
  boleto_pdf: {
    // PDF do boleto devolvido pelo banco na emissão (base64), para reenviar e imprimir (spec 72 §6)
    porTenant: true,
    controle: false,
    colunas: { id: c.uuid, tenant_id: c.uuid, titulo_id: c.uuid, pdf: c.texto, momento: c.momento },
    indices: [["tenant_id", "titulo_id"]],
  },
  uso_mensal: {
    // quanto a empresa usou no mês de cada recurso medido do plano (Pix pelo banco, boletos, perguntas à IA) — spec 72 §2
    porTenant: true,
    controle: false,
    colunas: { id: c.uuid, tenant_id: c.uuid, mes: c.texto, recurso: c.texto, quantidade: c.inteiro, momento: c.momento },
    unicos: [["tenant_id", "mes", "recurso"]],
  },
  pacote_extra: {
    // pacote pré-pago comprado além da cota do plano (Cakto); consome depois da cota; validade de 12 meses — spec 72 §2.3
    porTenant: true,
    controle: false,
    colunas: { id: c.uuid, tenant_id: c.uuid, recurso: c.texto, quantidade: c.inteiro, saldo: c.inteiro, comprado_em: c.momento, validade: c.momento, fonte: c.texto, ref: c.textoNulo },
    indices: [["tenant_id", "recurso"]],
  },
  envio_doc: {
    // cada envio de documento ao cliente (nota, comprovante, orçamento, pedido): canal, destino e se saiu (spec 67 §27.5)
    porTenant: true,
    controle: false,
    colunas: { id: c.uuid, tenant_id: c.uuid, alvo_tipo: c.texto, alvo_id: c.uuid, canal: c.texto, destino: c.texto, assunto: c.texto, ok: c.nao, erro: c.textoNulo, momento: c.momento },
    indices: [["tenant_id", "alvo_tipo", "alvo_id"]],
  },
  termos_aceite: {
    // quem aceitou os termos de uso e a política de privacidade do Gesthor, qual versão, quando e de onde (spec 67 §27.6)
    porTenant: true,
    controle: false,
    colunas: { id: c.uuid, tenant_id: c.uuid, usuario_id: c.uuid, email: c.texto, documento: c.texto, versao: c.texto, ip: c.textoNulo, momento: c.momento },
    indices: [["tenant_id", "usuario_id"]],
  },
  loja_online: {
    // site de venda de cada loja (spec 67 §29): <apelido>.loja.rangeltech.net, tema do modelo fechado, frete e textos legais
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, apelido: c.texto, ativa: c.nao,
      /** loja (varejo: variações e frete) | cardapio (food: adicionais e combos) */
      modo: c.texto,
      /** tema publicado (o site mostra) e o rascunho (a prévia; a IA e o editor mexem aqui) */
      tema_json: c.textoNulo, tema_rascunho_json: c.textoNulo,
      sobre: c.textoNulo, politica_troca: c.textoNulo, whatsapp: c.textoNulo,
      retirada: { tipo: "booleano", nulo: true }, retirada_info: c.textoNulo, entrega_propria: { tipo: "booleano", nulo: true },
      /** tabela própria de frete: [{nome, ufs?, cep_de?, cep_ate?, valor, prazo_dias}] */
      frete_tabela_json: c.textoNulo, frete_gratis_acima: c.inteiroNulo, pedido_minimo: c.inteiroNulo,
      publicada_em: c.momentoNulo,
      /** Mensagens automáticas da loja (spec 99 §6.1): {"carrinho":true,"pos_compra":true,"reconquista":false} */
      reguas_json: c.textoNulo,
    },
    unicos: [["tenant_id", "loja_id"]],
  },
  vitrine_carrinho: {
    // carrinho do cliente identificado na loja online (spec 99 §6.1): base do aviso de carrinho esquecido
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, cliente_id: c.uuid, itens_json: c.texto, atualizado: c.momento,
      /** 0 nenhum aviso, 1 avisou com 1 h, 2 avisou com 24 h */ etapa: c.inteiro, fechado: c.nao,
    },
    indices: [["tenant_id", "cliente_id"]],
    unicos: [["tenant_id", "loja_id", "cliente_id"]],
  },
  loja_regua_envio: {
    // o que cada régua já mandou (não repete): pos_compra por pedido, reconquista por cliente a cada 90 dias
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, cliente_id: c.uuid, tipo: c.texto, referencia: c.textoNulo, momento: c.momento },
    indices: [["tenant_id", "cliente_id", "tipo"]],
  },
  loja_online_tema_hist: {
    // cada publicação do tema (para desfazer)
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, loja_online_id: c.uuid, tema_json: c.texto, usuario_id: c.uuidNulo, momento: c.momento },
    indices: [["tenant_id", "loja_online_id"]],
  },
  loja_online_imagem: {
    // logo e banners enviados pelo lojista (JPEG reduzido no aparelho); servidos pelo mesmo endereço público das fotos
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, imagem: c.texto, momento: c.momento },
  },
  loja_online_indice: {
    // sem RLS: o site acha a loja pelo endereço (Host). Apelido antigo fica inativo apontando para o novo (redireciona 90 dias).
    porTenant: false,
    controle: false,
    colunas: { id: c.uuid, apelido: c.texto, tenant_id: c.uuid, loja_id: c.uuid, ativo: c.sim, novo_apelido: c.textoNulo, criado_em: c.momento },
    unicos: [["apelido"]],
    indices: [["tenant_id", "loja_id"]],
  },
  cliente_acesso: {
    // código de 6 dígitos para o cliente da loja online entrar (sem senha), pelo e-mail ou WhatsApp
    porTenant: true,
    controle: false,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, contato: c.texto, canal: c.texto, codigo_hash: c.texto, expira_em: c.momento,
      tentativas: { tipo: "inteiro", padrao: 0 }, usado_em: c.momentoNulo, criado_em: c.momento,
    },
    indices: [["tenant_id", "contato"]],
  },
  pedido_indice: {
    // sem RLS: página pública do pedido online (acompanhar, pagar, desistir) acha a empresa pelo token
    porTenant: false,
    controle: false,
    colunas: { id: c.uuid, token: c.texto, tenant_id: c.uuid, pedido_id: c.uuid, criado_em: c.momento },
    unicos: [["token"]],
  },
  delivery_config: {
    // taxa de entrega: por bairro (bairro_taxa) ou por distância (faixas em km a partir da loja)
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, modo: c.texto, faixas_json: c.textoNulo,
      /** onde a loja fica (graus x 1.000.000) e o endereço usado para achar */
      lat_e6: c.inteiroNulo, lng_e6: c.inteiroNulo, endereco_origem: c.textoNulo,
    },
    unicos: [["tenant_id", "loja_id"]],
  },
  bairro_taxa: {
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, bairro: c.texto, chave: c.texto, taxa: c.inteiro, ativo: c.sim },
    unicos: [["tenant_id", "loja_id", "chave"]],
  },
  entrega: {
    // o lado logístico do pedido com entrega: [pagamento ->] aguardando -> em_rota -> entregue | cancelada (pagamento -> expirada)
    // "pagamento": o cliente escolheu pagar agora pelo celular e ainda não pagou; não aparece no quadro nem na cozinha
    porTenant: true,
    controle: true,
    colunas: {
      /** CEP e distância calculada (metros, em linha reta) quando a taxa é por distância */
      cep: c.textoNulo, metros: c.inteiroNulo,
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, pedido_id: c.uuid, nome: c.textoNulo, telefone: c.textoNulo, bairro: c.textoNulo,
      forma_prevista: c.textoNulo, troco_para: c.inteiroNulo, entregador_id: c.uuidNulo, status: c.texto, token: c.texto,
      saiu_em: c.momentoNulo, entregue_em: c.momentoNulo, momento: c.momento,
    },
    unicos: [["pedido_id"], ["token"]],
    indices: [["tenant_id", "loja_id", "status"]],
  },
  ficha_cliente: {
    // spec 78: alertas (alergia, medicamento), preferências e a ficha fixa do ramo; só na nuvem
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, cliente_id: c.uuid, alertas: c.textoNulo, preferencias: c.textoNulo, campos_json: c.textoNulo, atualizado_por: c.uuidNulo },
    unicos: [["tenant_id", "cliente_id"]],
  },
  ficha_registro: {
    // spec 78: registro de atendimento imutável (CFM 1.821/2007); correção é outro registro com substitui_id
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, cliente_id: c.uuid, agendamento_id: c.uuidNulo, profissional: c.textoNulo, usuario_id: c.uuid,
      autor: c.texto, tipo: c.texto, titulo: c.textoNulo, texto: c.texto, momento: c.momento, substitui_id: c.uuidNulo,
      /** spec 82: evolução estruturada (SOAP + CID), itens da receita, dias do atestado, exames pedidos */
      dados_json: { tipo: "json", nulo: true },
    },
    indices: [["tenant_id", "cliente_id", "momento"]],
  },
  consulta: {
    // spec 82: o atendimento clínico de um horário da agenda (chegada, início, fim, rascunho salvo sozinho, cobrança)
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, agendamento_id: c.uuid, cliente_id: c.uuid, usuario_id: c.uuidNulo, chegada_em: c.momentoNulo, inicio_em: c.momentoNulo,
      fim_em: c.momentoNulo, rascunho_json: { tipo: "json", nulo: true },
      /** recepcao (particular: a recepção cobra) | convenio | retorno (sem cobrança) */
      cobranca: c.textoNulo, convenio: c.textoNulo,
    },
    unicos: [["tenant_id", "agendamento_id"]],
  },
  ficha_anexo: {
    // spec 78: exame, laudo, foto de antes e depois (imagem ou PDF em data URL, até 3 MB); só na nuvem
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, cliente_id: c.uuid, registro_id: c.uuidNulo, nome: c.texto, mime: c.texto, conteudo: c.texto, legenda: c.textoNulo, usuario_id: c.uuid, momento: c.momento },
    indices: [["tenant_id", "cliente_id"]],
  },
  agenda_link: {
    // sem RLS: o link público de agendamento acha a empresa e a loja pelo token
    porTenant: false,
    controle: false,
    colunas: { id: c.uuid, token: c.texto, tenant_id: c.uuid, loja_id: c.uuid, ativo: c.sim, criado_em: c.momento },
    unicos: [["token"]],
    indices: [["tenant_id", "loja_id"]],
  },
  agendamento_indice: {
    // sem RLS: a página do agendamento (confirmar/cancelar) acha a empresa pelo token
    porTenant: false,
    controle: false,
    colunas: { id: c.uuid, token: c.texto, tenant_id: c.uuid, agendamento_id: c.uuid, criado_em: c.momento },
    unicos: [["token"]],
  },
  delivery_link: {
    // sem RLS: link público do cardápio de delivery da loja (o cliente pede de casa)
    porTenant: false,
    controle: false,
    colunas: { id: c.uuid, token: c.texto, tenant_id: c.uuid, loja_id: c.uuid, ativo: c.sim, criado_em: c.momento },
    unicos: [["token"]],
    indices: [["tenant_id", "loja_id"]],
  },
  tef_config: {
    // TEF com pinpad por loja e, se quiser, por caixa (spec 88 §2.4): qual TEF, ambiente e parâmetros não secretos
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, terminal_id: c.uuidNulo,
      /** paygo_dll | paygo_api | sitef_dll | tef_dial | simulador */
      provedor: c.texto,
      /** homologacao | producao */
      ambiente: c.texto,
      /** CNPJ da loja, ponto de captura PayGo, terminal ControlPay, IP/loja/terminal SiTef, pasta do TEF discado */
      parametros_json: c.textoNulo,
      /** chave ControlPay e senha técnica, cifradas */
      segredos_cifrados: c.textoNulo,
      formas_json: c.textoNulo, parcelas_max: c.inteiroNulo, ativo: c.sim,
    },
    unicos: [["tenant_id", "loja_id", "terminal_id"]],
  },
  tef_transacao: {
    // cada conversa com o TEF, gravada a cada passo (sobrevive à queda de energia): o PDV, o suporte e a homologação leem daqui
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, terminal_id: c.uuidNulo, usuario_id: c.uuid, provedor: c.texto, ambiente: c.texto,
      operacao: c.texto, valor: c.inteiroNulo, forma: c.textoNulo, parcelas: c.inteiroNulo,
      /** andamento | pergunta | aprovada | confirmada | desfeita | negada | cancelada | erro */
      status: c.texto, mensagem: c.textoNulo,
      venda_id: c.uuidNulo, nota_id: c.uuidNulo,
      nsu: c.textoNulo, nsu_host: c.textoNulo, autorizacao: c.textoNulo, bandeira: c.textoNulo, rede: c.textoNulo,
      comprovante_cliente: c.textoNulo, comprovante_loja: c.textoNulo, comprovante_reduzido: c.textoNulo,
      confirmacao_json: c.textoNulo, log_json: c.textoNulo, roteiro_passo: c.textoNulo,
      momento: c.momento, finalizada_em: c.momentoNulo,
    },
    indices: [["tenant_id", "loja_id", "status"], ["tenant_id", "venda_id"]],
  },
  ifood_loja: {
    // vínculo de uma loja do Gesthor com a loja no iFood (spec 88 §4.4): aceite manual (sininho) ou automático
    porTenant: true,
    controle: false,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, merchant_id: c.texto, nome: c.textoNulo, ativo: c.sim,
      /** manual (sininho até alguém aceitar) | automatico (confirma ao chegar) */
      aceite: c.texto,
      /** manual: ninguém aceitou e faltam 30 s para os 8 min do iFood → aceita sozinho para não perder o pedido */
      aceitar_no_limite: c.sim,
      ultimo_polling: c.momentoNulo, ultimo_evento: c.momentoNulo, erro: c.textoNulo, criado_em: c.momento,
    },
    unicos: [["tenant_id", "loja_id"]],
  },
  ifood_catalogo: {
    // produto do Gesthor enviado ao cardápio do iFood (Catalog v2): ids UUID v4 que o iFood exige, preço e situação enviados
    porTenant: true,
    controle: false,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, produto_id: c.uuid, item_id: c.texto, produto_ifood_id: c.texto, categoria_ifood_id: c.texto,
      /** ids dos complementos: {"grupos":{"Bebida":"<v4>"},"adicionais":{"<adicional_id>":{"produto":"<v4>","opcao":"<v4>"}}} */
      ids_json: c.textoNulo,
      preco_enviado: c.inteiro, status_enviado: c.texto, enviado_em: c.momento, erro: c.textoNulo,
    },
    unicos: [["tenant_id", "loja_id", "produto_id"]],
  },
  ifood_categoria: {
    // categoria do Gesthor (pelo nome) → categoria criada no catálogo do iFood
    porTenant: true,
    controle: false,
    colunas: { id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, chave: c.texto, ifood_id: c.texto, criado_em: c.momento },
    unicos: [["tenant_id", "loja_id", "chave"]],
  },
  ifood_merchant_indice: {
    // sem RLS: o polling e o webhook acham a empresa pela loja do iFood
    porTenant: false,
    controle: false,
    colunas: { id: c.uuid, merchant_id: c.texto, tenant_id: c.uuid, loja_id: c.uuid, ativo: c.sim, criado_em: c.momento },
    unicos: [["merchant_id"]],
  },
  ifood_repasse: {
    // spec 88 §8.4 / 97 §1.3: loja do iFood atendida por um servidor exclusivo (a chave do iFood fica só na nuvem
    // central; o exclusivo pede por repasse e só vê os pedidos das lojas dele). Sem RLS: só a central usa.
    porTenant: false,
    controle: false,
    colunas: { id: c.uuid, merchant_id: c.texto, servidor_id: c.uuid, criado_em: c.momento },
    unicos: [["merchant_id"]],
  },
  ifood_evento: {
    // eventos já recebidos (deduplicação antes do ACK, spec 88 §4.1); sem RLS, gravado pelo ciclo do polling
    porTenant: false,
    controle: false,
    colunas: { id: c.uuid, evento_id: c.texto, tenant_id: c.uuidNulo, merchant_id: c.texto, order_id: c.texto, codigo: c.texto, momento: c.momento, processado_em: c.momentoNulo, erro: c.textoNulo },
    unicos: [["evento_id"]],
    indices: [["order_id"]],
  },
  ifood_pedido: {
    // o pedido do iFood ligado ao pedido do Gesthor: situação lá, o que já mandamos, prazo para aceitar
    porTenant: true,
    controle: false,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, pedido_id: c.uuid, order_id: c.texto, merchant_id: c.texto, numero_ifood: c.textoNulo,
      /** situação no iFood: PLACED, CONFIRMED, READY_TO_PICKUP, DISPATCHED, CONCLUDED, CANCELLED */
      status: c.texto,
      /** DELIVERY | TAKEOUT | INDOOR; quem entrega: IFOOD | MERCHANT */
      tipo: c.texto, entregador: c.textoNulo, codigo_coleta: c.textoNulo, agendado_para: c.momentoNulo,
      /** formas e troco como vieram (pago online ou na entrega) */
      pagamento_json: c.textoNulo, cliente_documento: c.textoNulo,
      /** prazo para confirmar (8 min) e quem aceitou: usuario | automatico | limite */
      prazo_aceite: c.momento, aceito_em: c.momentoNulo, aceito_por: c.textoNulo,
      /** último status do Gesthor já enviado ao iFood (pronto, saiu, cancelado) e erro da última tentativa */
      enviado: c.textoNulo, erro: c.textoNulo, cancelar_motivo: c.textoNulo, momento: c.momento,
    },
    unicos: [["order_id"], ["pedido_id"]],
    indices: [["tenant_id", "loja_id", "status"]],
  },
  entrega_indice: {
    // sem RLS: a página pública de acompanhamento acha a empresa pelo token
    porTenant: false,
    controle: false,
    colunas: { id: c.uuid, token: c.texto, tenant_id: c.uuid, entrega_id: c.uuid, criado_em: c.momento },
    unicos: [["token"]],
  },
  canal: {
    // WhatsApp/Instagram pelo gateway de canais da casa (rt-canais); IA desligada até o dono ligar
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, provedor: c.texto, conexao_id: c.texto, estado: c.texto, rotulo: c.textoNulo,
      ia_ligada: c.nao, token: c.texto, segredo_cifrado: c.textoNulo, entregue: c.nao, ultimo_erro: c.textoNulo,
    },
    unicos: [["token"]],
    indices: [["tenant_id"]],
  },
  canal_indice: {
    // sem RLS: o aviso do gateway acha a empresa pelo token do canal
    porTenant: false,
    controle: false,
    colunas: { id: c.uuid, token: c.texto, tenant_id: c.uuid, canal_id: c.uuid, criado_em: c.momento },
    unicos: [["token"]],
  },
  canal_conta: {
    // número da conta da empresa no gateway (account_id), único entre todas as empresas
    porTenant: false,
    controle: false,
    colunas: { id: c.uuid, tenant_id: c.uuid, numero: c.inteiro, criado_em: c.momento },
    unicos: [["tenant_id"], ["numero"]],
  },
  canal_evento: {
    // avisos já recebidos (o gateway pode repetir; replay é recusado)
    porTenant: false,
    controle: false,
    colunas: { id: c.uuid, evento_id: c.texto, criado_em: c.momento },
    unicos: [["evento_id"]],
  },
  canal_conversa: {
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, canal_id: c.uuid, externo: c.texto, contato_nome: c.textoNulo, contato_ref: c.textoNulo,
      cliente_id: c.uuidNulo, ultima_em: c.momento, nao_lidas: { tipo: "inteiro", padrao: 0 }, ia_pausada: c.nao, ultimo_texto: c.textoNulo,
    },
    unicos: [["tenant_id", "canal_id", "externo"]],
    indices: [["tenant_id", "ultima_em"]],
  },
  canal_mensagem: {
    // direcao: cliente | atendente (pessoa) | ia
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, conversa_id: c.uuid, direcao: c.texto, texto: c.texto, externo_id: c.textoNulo, status: c.textoNulo, usuario_id: c.uuidNulo, momento: c.momento },
    indices: [["tenant_id", "conversa_id", "momento"], ["externo_id"]],
  },
  relatorio_salvo: {
    // relatório montado pelo cliente (spec 79 §2): fonte, colunas, filtros, agrupamento e o gráfico, em JSON
    porTenant: true,
    controle: false,
    colunas: { id: c.uuid, tenant_id: c.uuid, usuario_id: c.uuid, nome: c.texto, definicao_json: c.texto, visual: c.texto, compartilhado: c.nao, criado_em: c.momento, atualizado_em: c.momento },
    indices: [["tenant_id", "usuario_id"]],
  },
  ia_skill: {
    // habilidade (.md) da IA que atende os clientes da loja (spec 79 §4): escrita na tela ou arquivo .md enviado
    porTenant: true,
    controle: false,
    colunas: { id: c.uuid, tenant_id: c.uuid, nome: c.texto, descricao: c.texto, conteudo: c.texto, alvo: c.texto, ativa: c.sim, origem: c.texto, usuario_id: c.uuidNulo, criado_em: c.momento, atualizado_em: c.momento },
    indices: [["tenant_id"]],
  },
  ia_conhecimento: {
    // base de conhecimento: link de site, PDF, planilha ou texto; guarda o texto extraído (spec 79 §4)
    porTenant: true,
    controle: false,
    colunas: { id: c.uuid, tenant_id: c.uuid, tipo: c.texto, titulo: c.texto, origem: c.texto, texto: c.texto, caracteres: c.inteiro, ativo: c.sim, erro: c.textoNulo, usuario_id: c.uuidNulo, criado_em: c.momento, atualizado_em: c.momento },
    indices: [["tenant_id"]],
  },
  ia_memoria: {
    // o que a IA aprendeu nas conversas (spec 79 §4): da empresa (vale para todos) ou do usuário; sugerida → confirmada
    porTenant: true,
    controle: false,
    colunas: { id: c.uuid, tenant_id: c.uuid, escopo: c.texto, usuario_id: c.uuidNulo, texto: c.texto, status: c.texto, origem: c.texto, conversa_id: c.uuidNulo, criado_em: c.momento, atualizado_em: c.momento },
    indices: [["tenant_id", "escopo", "status"]],
  },
  perfil_atendimento: {
    // como a IA atende os clientes desta empresa; gerado dos dados e revisado pelo dono antes de ligar
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, texto: c.texto, revisado: c.nao, usuario_id: c.uuidNulo, momento: c.momento,
      /** O que a IA pode fazer pelo cliente (spec 88 §5.2): { orcamento, limite_orcamento (centavos), validade_dias }. */
      acoes_json: { tipo: "json", nulo: true },
    },
    unicos: [["tenant_id"]],
  },
  maquininha: {
    // Point da conta com nome ("Caixa 1", "Totem") e, se quiser, presa a um caixa instalado (terminal)
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, point_id: c.texto, nome: c.texto, terminal_id: c.uuidNulo },
    unicos: [["tenant_id", "point_id"]],
  },
  config_pagamento: {
    // conta do PRÓPRIO cliente no Mercado Pago (token cifrado); sem token = modo simulado (para testar)
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, provedor: c.texto, token_cifrado: c.textoNulo, conta: c.textoNulo, ativo: c.sim, point_terminal: c.textoNulo,
      /** "oauth" = conta conectada pelo botão do Gesthor (marketplace, com comissão); null = token colado à mão. */
      conexao: c.textoNulo, refresh_cifrado: c.textoNulo, expira_em: c.momentoNulo,
      /** user_id da conta Mercado Pago conectada (a dona do marketplace não paga comissão a si mesma). */
      conta_id: c.textoNulo,
      /** Conta escolhida (conta_pagamento); null = nenhuma: o sistema só registra a forma de pagamento. */
      conta_pagamento_id: c.uuidNulo,
      public_key: c.textoNulo,
    },
    unicos: [["tenant_id", "loja_id"]],
  },
  regua_config: {
    // régua de cobrança do crediário (uma por empresa; sem linha = padrão: 3 dias antes, no dia, 1 e 7 dias depois)
    porTenant: true,
    controle: false,
    colunas: { id: c.uuid, tenant_id: c.uuid, ligada: c.sim, dias_antes: { tipo: "inteiro", padrao: 3 }, no_dia: c.sim, dias_depois: c.texto, criado_em: c.momento, atualizado_em: c.momento },
    unicos: [["tenant_id"]],
  },
  regua_aviso: {
    // cada parcela recebe cada etapa da régua uma vez só
    porTenant: true,
    controle: false,
    colunas: { id: c.uuid, tenant_id: c.uuid, titulo_id: c.uuid, etapa: c.texto, canais: c.inteiro, momento: c.momento },
    unicos: [["tenant_id", "titulo_id", "etapa"]],
  },
  conta_pagamento: {
    // contas de recebimento conectadas pela empresa (várias); a loja escolhe qual usar (config_pagamento.conta_pagamento_id)
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, provedor: c.texto, conexao: c.texto, conta: c.textoNulo, conta_id: c.textoNulo,
      token_cifrado: c.texto, refresh_cifrado: c.textoNulo, expira_em: c.momentoNulo,
      /** Chave pública da conta (cartão digitado: o formulário do Mercado Pago cifra o cartão no navegador). */
      public_key: c.textoNulo,
      /** Banco do lojista via API NeXT (provedor "next"): { banco, psp, chave, chave_tipo, testado_em, situacao }. spec 72 §8 */
      banco_json: { tipo: "json", nulo: true },
    },
    indices: [["tenant_id"]],
  },
  cobranca: {
    // Pix na tela ou link de pagamento; pendente -> pago | cancelado | expirado
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, tipo: c.texto, modo: c.texto, valor: c.inteiro, descricao: c.texto, origem_tipo: c.textoNulo, origem_id: c.uuidNulo,
      cliente_id: c.uuidNulo, status: c.texto, provedor_id: c.textoNulo, qr_code: c.textoNulo, qr_base64: c.textoNulo, link: c.textoNulo, token: c.texto,
      /** Canal da cobrança (spec 72 §5) e quem confirmou o Pix pela chave. */
      canal: c.textoNulo, confirmado_por: c.uuidNulo,
      pago_em: c.momentoNulo, usuario_id: c.uuid, momento: c.momento,
      /** Conta que gerou a cobrança (o aviso confere nela, mesmo se a loja trocar de conta depois). */
      conta_pagamento_id: c.uuidNulo,
      /** Smart POS (ConnectTEF): autorização devolvida pela maquininha (estorno precisa dela) e o motivo da recusa. */
      autorizacao_json: { tipo: "json", nulo: true },
      motivo: c.textoNulo,
    },
    unicos: [["token"]],
    indices: [["tenant_id", "loja_id", "status"], ["provedor_id"]],
  },
  cobranca_indice: {
    // sem RLS: o aviso do Mercado Pago (webhook) acha a empresa pelo token da cobrança
    porTenant: false,
    controle: false,
    colunas: { id: c.uuid, token: c.texto, tenant_id: c.uuid, cobranca_id: c.uuid, criado_em: c.momento },
    unicos: [["token"]],
  },
  mesa_qr_indice: {
    // sem RLS: o cardápio público acha a empresa e a mesa pelo token do QR antes de saber o tenant
    porTenant: false,
    controle: false,
    colunas: { id: c.uuid, token: c.texto, tenant_id: c.uuid, loja_id: c.uuid, mesa_id: c.uuid, criado_em: c.momento },
    unicos: [["token"]],
  },
  assinatura: {
    // sem RLS: assinatura do Gesthor comprada na Cakto, por e-mail do dono (vale quando a empresa existir)
    porTenant: false,
    controle: false,
    colunas: {
      id: c.uuid, email: c.texto, nome: c.textoNulo, telefone: c.textoNulo, plano: c.texto, periodo: c.texto, status: c.texto, pedido: c.textoNulo,
      evento: c.textoNulo, tenant_id: c.uuidNulo, criado_em: c.momento, atualizado_em: c.momento,
      /** id da assinatura na Cakto (para cancelar pela API, spec 81 item 26) */
      cakto_assinatura: c.textoNulo,
      /** Teste com cartão (spec 89 §2.1): quando foi o aviso "amanhã o cartão é cobrado" (uma vez só). */
      aviso_cobranca_em: c.momentoNulo,
      /** Até quando vale (fim do teste ou do período pago + folga). status: teste | ativa | recusada | cancelada. */
      valido_ate: c.momentoNulo,
      /** CPF/CNPJ de quem pagou (Cakto customer.docNumber): o teste vale uma vez por documento. */
      documento: c.textoNulo,
      /** De onde veio (spec 89): "teste_gratis" (sem cartão, criado aqui) ou nulo (Cakto). */
      origem: c.textoNulo,
    },
    indices: [["email"], ["tenant_id"], ["documento"]],
  },
  // ================= Contratos e assinatura (spec 92, Fecha Aí dentro do Gesthor) =================
  ctr_contrato: {
    // fonte: upload (caminho A), ia (caminho B) ou registro (matrícula, OS...); codigo = verificação pública
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, titulo: c.texto, fonte: c.texto, estado: c.texto, vinculo_tipo: c.textoNulo, vinculo_id: c.uuidNulo,
      ficha: c.textoNulo, texto: c.textoNulo, hash_original: c.textoNulo, hash_final: c.textoNulo, codigo: c.texto, ordem: c.texto,
      prazo: c.momentoNulo, enviado_em: c.momentoNulo, concluido_em: c.momentoNulo, motivo: c.textoNulo, criado_por: c.uuid, selo: c.textoNulo,
    },
    unicos: [["codigo"]],
    indices: [["tenant_id", "estado"], ["tenant_id", "vinculo_tipo", "vinculo_id"]],
  },
  ctr_arquivo: {
    // original e final (PDF em base64); só a nuvem
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, contrato_id: c.uuid, tipo: c.texto, mime: c.texto, conteudo: c.texto, hash: c.texto },
    unicos: [["contrato_id", "tipo"]],
  },
  ctr_signatario: {
    // tipo: empresa (assina quem tem a permissão), avancada (link + código), icp (A3 pelo app instalado: diploma)
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, contrato_id: c.uuid, ordem: c.inteiro, papel: c.texto, nome: c.texto, documento: c.textoNulo,
      email: c.textoNulo, telefone: c.textoNulo, cliente_id: c.uuidNulo, usuario_id: c.uuidNulo, tipo: c.texto, estado: c.texto,
      token_hash: c.textoNulo, codigo_hash: c.textoNulo, codigo_expira: c.momentoNulo, codigo_canal: c.textoNulo, tentativas: c.inteiro,
      assinado_em: c.momentoNulo, desenho: c.textoNulo, ip: c.textoNulo, aparelho: c.textoNulo, motivo: c.textoNulo, lembretes: c.inteiro, ultimo_lembrete: c.momentoNulo,
    },
    unicos: [["token_hash"]],
    indices: [["tenant_id", "contrato_id"]],
  },
  ctr_evento: {
    // só entra, nunca muda: hash encadeado ao anterior (packages/assinatura cadeia.ts)
    porTenant: true,
    controle: false,
    colunas: { id: c.uuid, tenant_id: c.uuid, contrato_id: c.uuid, seq: c.inteiro, tipo: c.texto, em: c.momento, signatario_id: c.uuidNulo, dados: c.texto, hash_anterior: c.texto, hash: c.texto },
    unicos: [["contrato_id", "seq"]],
  },
  ctr_mensagem: {
    // conversa do caminho B (o Sócio monta o contrato)
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, contrato_id: c.uuid, papel: c.texto, conteudo: c.texto },
    indices: [["tenant_id", "contrato_id"]],
  },
  // ================= Escolas (spec 91): só na nuvem (o caixa instalado não precisa) =================
  esc_config: {
    // configuração da escola: avaliação (nota ou conceito, períodos, médias) e avisos
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, avaliacao: c.texto, aviso_falta: c.sim, recado_whatsapp: c.sim, sabado: c.nao,
      // fase 2 (spec 91 §9): rematrícula com débito bloqueia? mural com aprovação da coordenação? resumo diário do mural no WhatsApp; link público de matrícula nova; código INEP da escola
      rematricula_bloqueia: c.nao, mural_aprovacao: c.nao, mural_resumo: c.sim, link_matricula: c.textoNulo, inep_codigo: c.textoNulo,
    },
    unicos: [["tenant_id"]],
  },
  esc_ano: {
    // ano letivo (ou semestre da faculdade): períodos, dias sem aula e carga diária para a conta da LDB
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, nome: c.texto, inicio: c.texto, fim: c.texto, periodos: c.texto, sem_aula: c.texto, minutos_por_dia: c.inteiro, situacao: c.texto },
    indices: [["tenant_id", "inicio"]],
  },
  esc_curso: {
    // nível/curso: infantil, fundamental, médio, superior, técnico ou livre; avaliação própria opcional (ex.: infantil com parecer)
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, nome: c.texto, nivel: c.texto, creditos_total: c.inteiroNulo, creditos_min: c.inteiroNulo, creditos_max: c.inteiroNulo, avaliacao: c.textoNulo },
    indices: [["tenant_id"]],
  },
  esc_serie: {
    // série/ano (6º ano) ou período da faculdade (3º semestre), com a mensalidade padrão
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, curso_id: c.uuid, nome: c.texto, ordem: c.inteiro, mensalidade: c.inteiroNulo },
    indices: [["tenant_id", "curso_id"]],
  },
  esc_disciplina: {
    // disciplina; na faculdade, créditos, semestre da matriz, optativa e pré-requisitos (JSON de ids)
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, curso_id: c.uuidNulo, nome: c.texto, sigla: c.textoNulo, creditos: c.inteiro, carga_horaria: c.inteiroNulo,
      semestre: c.inteiro, optativa: c.nao, pre_requisitos: c.texto, tipo_sala: c.textoNulo, pesada: c.nao,
    },
    indices: [["tenant_id", "curso_id"]],
  },
  esc_grade: {
    // grade curricular: quantas aulas por semana de cada disciplina na série
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, serie_id: c.uuid, disciplina_id: c.uuid, aulas_semana: c.inteiro },
    unicos: [["serie_id", "disciplina_id"]],
  },
  esc_sala: {
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, nome: c.texto, capacidade: c.inteiroNulo, tipo: c.textoNulo },
    indices: [["tenant_id"]],
  },
  esc_tempo: {
    // tempos de aula por turno (1ª aula 07:00-07:50...)
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, turno: c.texto, ordem: c.inteiro, inicio: c.texto, fim: c.texto },
    unicos: [["tenant_id", "turno", "ordem"]],
  },
  esc_professor: {
    // professor (pode ou não ter login no sistema); disponibilidade em slots (JSON)
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, usuario_id: c.uuidNulo, nome: c.texto, telefone: c.textoNulo, email: c.textoNulo,
      max_semana: c.inteiroNulo, max_dia: c.inteiroNulo, indisponivel: c.texto, evitar: c.texto, ativo: c.sim,
    },
    indices: [["tenant_id"], ["usuario_id"]],
  },
  esc_turma: {
    // turma (7º A) ou turma ofertada de uma disciplina (faculdade, curso livre: oferta = 1)
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, ano_id: c.uuid, curso_id: c.uuidNulo, serie_id: c.uuidNulo, nome: c.texto, turno: c.texto,
      capacidade: c.inteiroNulo, sala_id: c.uuidNulo, sem_janela: c.sim, oferta: c.nao, mensalidade: c.inteiroNulo,
    },
    indices: [["tenant_id", "ano_id"]],
  },
  esc_turma_disciplina: {
    // a disciplina na turma com o professor e as aulas por semana (cada linha vira uma "aula" do gerador)
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, turma_id: c.uuid, disciplina_id: c.uuid, professor_id: c.uuidNulo, aulas_semana: c.inteiro, dupla: c.nao },
    unicos: [["turma_id", "disciplina_id"]],
    indices: [["tenant_id", "professor_id"]],
  },
  esc_matricula: {
    // aluno (cliente) na turma no ano; mensalidade pela recorrência que já existe; desconto (irmão) e bolsa em %
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, ano_id: c.uuid, aluno_id: c.uuid, turma_id: c.uuid, numero: c.inteiro, situacao: c.texto,
      recorrencia_id: c.uuidNulo, desconto_pct: c.inteiro, bolsa_pct: c.inteiro, motivo_desconto: c.textoNulo, data: c.texto, encerrada_em: c.momentoNulo,
    },
    indices: [["tenant_id", "turma_id"], ["tenant_id", "aluno_id"]],
  },
  esc_horario_versao: {
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, ano_id: c.uuid, nome: c.texto, situacao: c.texto, turno: c.textoNulo, custo: c.textoNulo, mensagem: c.textoNulo, gerado_em: c.momento, publicado_em: c.momentoNulo },
    indices: [["tenant_id", "ano_id"]],
  },
  esc_horario_aula: {
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, versao_id: c.uuid, td_id: c.uuid, slot: c.inteiro, sala_id: c.uuidNulo, travada: c.nao },
    indices: [["tenant_id", "versao_id"]],
  },
  esc_aula_dada: {
    // diário de classe: a aula do dia (conteúdo e tarefa) e se a chamada foi feita
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, td_id: c.uuid, data: c.texto, tempo: c.inteiro, conteudo: c.textoNulo, tarefa: c.textoNulo, professor_id: c.uuidNulo, chamada_feita: c.nao },
    unicos: [["td_id", "data", "tempo"]],
  },
  esc_frequencia: {
    // P presente, F falta, A atraso
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, aula_id: c.uuid, matricula_id: c.uuid, presenca: c.texto, justificada: c.nao, avisado: c.nao },
    unicos: [["aula_id", "matricula_id"]],
    indices: [["tenant_id", "matricula_id"]],
  },
  esc_avaliacao: {
    // prova/trabalho do período; peso inteiro; recuperação do período ou final
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, td_id: c.uuid, periodo: c.inteiro, nome: c.texto, peso: c.inteiro, data: c.textoNulo, recuperacao: c.nao, final: c.nao },
    indices: [["tenant_id", "td_id"]],
  },
  esc_nota: {
    // nota em centésimos (0 a 1000) ou conceito; parecer descritivo no infantil
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, avaliacao_id: c.uuid, matricula_id: c.uuid, valor: c.inteiroNulo, conceito: c.textoNulo, parecer: c.textoNulo },
    unicos: [["avaliacao_id", "matricula_id"]],
    indices: [["tenant_id", "matricula_id"]],
  },
  esc_recado: {
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, autor_id: c.uuid, titulo: c.texto, texto: c.texto, alvo: c.texto, alvo_id: c.uuidNulo, whatsapp: c.nao, enviados: c.inteiro },
    indices: [["tenant_id", "alvo", "alvo_id"]],
  },
  esc_recado_leitura: {
    porTenant: true,
    controle: false,
    colunas: { id: c.uuid, tenant_id: c.uuid, recado_id: c.uuid, aluno_id: c.uuid, lido_em: c.momento, leitor_id: c.uuidNulo },
    unicos: [["recado_id", "aluno_id"]],
  },
  // ---------------- fase 2 (spec 91 §9) ----------------
  esc_responsavel: {
    // responsável (cliente) ligado ao aluno (cliente); financeiro vê mensalidades, pedagógico vê notas/recados e recebe avisos
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, aluno_id: c.uuid, responsavel_id: c.uuid, parentesco: c.texto, financeiro: c.sim, pedagogico: c.sim, pode_buscar: c.nao, ativo: c.sim },
    unicos: [["aluno_id", "responsavel_id"]],
    indices: [["tenant_id", "responsavel_id"]],
  },
  esc_autorizacao_imagem: {
    // uso de imagem interno (mural da turma): uma linha por aluno, a última decisão vale (histórico na auditoria)
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, aluno_id: c.uuid, autorizado: c.nao, autorizado_por: c.uuidNulo, termo_versao: c.texto, em: c.momento },
    unicos: [["aluno_id"]],
  },
  esc_post: {
    // mural da turma: fotos do professor para os responsáveis e alunos daquela turma
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, turma_id: c.uuid, autor_id: c.uuid, legenda: c.textoNulo, estado: c.texto, publicado_em: c.momentoNulo },
    indices: [["tenant_id", "turma_id"]],
  },
  esc_post_midia: {
    // foto reduzida no navegador (WebP, data URL, até ~400 KB)
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, post_id: c.uuid, ordem: c.inteiro, mime: c.texto, conteudo: c.texto },
    indices: [["tenant_id", "post_id"]],
  },
  esc_post_marcacao: {
    porTenant: true,
    controle: false,
    colunas: { id: c.uuid, tenant_id: c.uuid, post_id: c.uuid, aluno_id: c.uuid },
    unicos: [["post_id", "aluno_id"]],
  },
  esc_curtida: {
    porTenant: true,
    controle: false,
    colunas: { id: c.uuid, tenant_id: c.uuid, post_id: c.uuid, leitor_id: c.uuid, em: c.momento },
    unicos: [["post_id", "leitor_id"]],
  },
  esc_comentario: {
    // leitor_id = cliente (pai/aluno) ou usuario_id = equipe da escola
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, post_id: c.uuid, leitor_id: c.uuidNulo, usuario_id: c.uuidNulo, nome: c.texto, texto: c.texto, denunciado: c.nao },
    indices: [["tenant_id", "post_id"]],
  },
  esc_campanha: {
    // rematrícula do ano: prazo, taxa, ano de destino; a mensalidade do ano novo vem da série/turma de destino
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, nome: c.texto, ano_origem_id: c.uuid, ano_destino_id: c.uuid, prazo: c.texto, taxa: c.inteiro, situacao: c.texto, contrato: c.textoNulo },
    indices: [["tenant_id"]],
  },
  esc_rematricula: {
    // um aluno na campanha: série/turma propostas, estado do fluxo e o link de uso único
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, campanha_id: c.uuid, matricula_id: c.uuidNulo, aluno_id: c.uuid, serie_destino_id: c.uuidNulo, turma_destino_id: c.uuidNulo,
      estado: c.texto, token: c.texto, debito: c.inteiro, contrato_id: c.uuidNulo, titulo_taxa_id: c.uuidNulo, nova_matricula_id: c.uuidNulo, confirmada_em: c.momentoNulo,
      dados: c.textoNulo, lembretes: c.inteiro, ultimo_lembrete: c.momentoNulo,
    },
    unicos: [["token"]],
    indices: [["tenant_id", "campanha_id"], ["tenant_id", "aluno_id"]],
  },
  esc_prematricula: {
    // matrícula nova pelo link público da escola; a secretaria confirma (vira cliente + matrícula)
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, serie_id: c.uuidNulo, turma_id: c.uuidNulo, dados: c.texto, estado: c.texto, contrato_id: c.uuidNulo, aluno_id: c.uuidNulo, matricula_id: c.uuidNulo },
    indices: [["tenant_id", "estado"]],
  },
  esc_diploma: {
    // diploma digital (spec 91 §9.7): documentação acadêmica v1.05 do MEC, assinaturas A3 (pelo app) e e-CNPJ da IES
    porTenant: true,
    controle: true,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, aluno_id: c.uuid, curso_id: c.uuid, estado: c.texto, xml: c.texto, id_diploma: c.texto, id_requisicao: c.texto,
      pendente: c.textoNulo, assinantes: c.texto, codigo_validacao: c.textoNulo, dados: c.texto,
    },
    indices: [["tenant_id", "aluno_id"]],
  },
  esc_censo: {
    // dados extras do Educacenso por pessoa/turma (JSON) e o ID que o Inep devolve; alvo = aluno | professor | turma
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, alvo: c.texto, alvo_id: c.uuid, dados: c.texto, inep_id: c.textoNulo },
    unicos: [["alvo", "alvo_id"]],
    indices: [["tenant_id", "alvo"]],
  },
  esc_ocorrencia: {
    // disciplinar ou saúde: restrita = só secretaria/coordenação; nunca vai para o Sócio com nome
    porTenant: true,
    controle: true,
    colunas: { id: c.uuid, tenant_id: c.uuid, matricula_id: c.uuid, tipo: c.texto, texto: c.texto, restrita: c.sim, autor_id: c.uuid, visivel_aluno: c.nao },
    indices: [["tenant_id", "matricula_id"]],
  },
  area_cliente: {
    // sem RLS: área do cliente (spec 90 §2), uma por cliente por empresa. Login (WhatsApp ou e-mail) e senha (só o hash).
    porTenant: false,
    controle: false,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, cliente_id: c.uuid, token: c.texto, login: c.texto, senha_hash: c.texto, provisoria: c.sim,
      bloqueado: c.nao, erros: c.inteiro, travado_ate: c.momentoNulo, ultimo_acesso: c.momentoNulo, criado_em: c.momento,
    },
    unicos: [["token"], ["tenant_id", "cliente_id"]],
    indices: [["tenant_id", "login"]],
  },
  area_cliente_item: {
    // o que o profissional publicou para o cliente (só a lista; o documento continua na tabela dele)
    porTenant: false,
    controle: false,
    colunas: { id: c.uuid, tenant_id: c.uuid, cliente_id: c.uuid, tipo: c.texto, ref_id: c.uuid, titulo: c.texto, publicado_em: c.momento, publicado_por: c.uuid, despublicado_em: c.momentoNulo },
    indices: [["tenant_id", "cliente_id"], ["ref_id"]],
  },
  area_cliente_sessao: {
    porTenant: false,
    controle: false,
    colunas: { id: c.uuid, area_id: c.uuid, token_hash: c.texto, expira_em: c.momento, revogada_em: c.momentoNulo, criado_em: c.momento },
    indices: [["token_hash"], ["area_id"]],
  },
  area_cliente_acesso: {
    // entradas, redefinições de senha e downloads (obrigatório na clínica: dado de saúde)
    porTenant: false,
    controle: false,
    colunas: { id: c.uuid, area_id: c.uuid, acao: c.texto, item_id: c.uuidNulo, ip: c.textoNulo, momento: c.momento },
    indices: [["area_id"]],
  },
  teste_gratis_trava: {
    // sem RLS: um teste grátis por documento, e-mail, telefone e aparelho, para sempre (spec 89 §2.4). Só o hash (HMAC):
    // o dado pessoal pode ser apagado a pedido e a trava continua (prevenção a fraude).
    porTenant: false,
    controle: false,
    colunas: { id: c.uuid, tipo: c.texto, hash: c.texto, tenant_id: c.uuidNulo, criado_em: c.momento },
    indices: [["tipo", "hash"]],
  },
  codigo_verificacao: {
    // sem RLS: código de 6 dígitos do teste grátis (só o hash; vence em 10 minutos, 5 tentativas)
    porTenant: false,
    controle: false,
    colunas: { id: c.uuid, destino: c.texto, codigo_hash: c.texto, expira_em: c.momento, tentativas: c.inteiro, usado_em: c.momentoNulo, criado_em: c.momento },
    indices: [["destino"]],
  },
  uso_diario: {
    // sem RLS: contador do dia (cota do Sócio no teste grátis, spec 89 §4.2)
    porTenant: false,
    controle: false,
    colunas: { id: c.uuid, tenant_id: c.uuid, dia: c.texto, recurso: c.texto, quantidade: c.inteiro },
    unicos: [["tenant_id", "dia", "recurso"]],
  },
  pagfor_remessa: {
    // remessa CNAB 240 de pagamentos a fornecedores (spec 72 §10): arquivo para o lojista subir no banco e aprovar
    porTenant: true,
    controle: false,
    colunas: { id: c.uuid, tenant_id: c.uuid, conta_id: c.uuid, numero: c.inteiro, nome_arquivo: c.texto, arquivo: c.texto, quantidade: c.inteiro, total: c.inteiro, titulos_json: c.texto, momento: c.momento },
    indices: [["tenant_id", "momento"]],
  },
  pacote_compra: {
    // sem RLS: cada pedido de pacote extra da Cakto (spec 72 §2.3); credita a empresa do dono com o mesmo e-mail
    // (ou fica pendente até a conta existir); reembolso zera o saldo. status: pendente | creditado | estornado
    porTenant: false,
    controle: false,
    colunas: { id: c.uuid, pedido: c.texto, email: c.texto, pacote: c.texto, status: c.texto, tenant_id: c.uuidNulo, pacote_extra_id: c.uuidNulo, momento: c.momento },
    unicos: [["pedido"]],
    indices: [["email"]],
  },
  loja_adicional: {
    // sem RLS: assinatura de "loja adicional" na Cakto (80% do plano por loja). Ativa = soma 1 loja e os caixas dela ao limite.
    // status: ativa | recusada | cancelada; vale até valido_ate (próxima cobrança + folga)
    porTenant: false,
    controle: false,
    colunas: { id: c.uuid, pedido: c.texto, email: c.texto, plano: c.texto, status: c.texto, tenant_id: c.uuidNulo, valido_ate: c.momento, criado_em: c.momento, atualizado_em: c.momento, cakto_assinatura: c.textoNulo },
    unicos: [["pedido"]],
    indices: [["email"], ["tenant_id"]],
  },
  servidor_exclusivo: {
    // sem RLS (spec 74): servidor só do cliente, comprado na Cakto. A nuvem cria na Contabo, instala e acompanha.
    // status: pago | criando | instalando | pronto | suspenso | cancelado | erro. cobranca: ativa | recusada | cancelada
    porTenant: false,
    controle: false,
    colunas: {
      id: c.uuid, email: c.texto, nome: c.textoNulo, telefone: c.textoNulo, plano: c.texto, pedido: c.textoNulo, status: c.texto, cobranca: c.texto,
      contabo_id: c.textoNulo, nome_maquina: c.texto, ip: c.textoNulo, endereco: c.textoNulo,
      /** sha256 da chave de instalação (o servidor do cliente usa para baixar a imagem e avisar que ficou pronto). */
      token_hash: c.texto,
      versao: c.textoNulo, ultimo_erro: c.textoNulo, valido_ate: c.momentoNulo,
      criado_em: c.momento, atualizado_em: c.momento, pronto_em: c.momentoNulo, suspenso_em: c.momentoNulo,
      /** <subdominio>.caixai.rangeltech.net (nome da loja escolhido no checkout). */
      subdominio: c.textoNulo,
    },
    unicos: [["token_hash"], ["nome_maquina"]],
    indices: [["email"], ["status"], ["subdominio"]],
  },
  servidor_exclusivo_reserva: {
    // nome da loja escolhido no checkout, antes do pagamento: o webhook usa para o endereço do servidor
    porTenant: false,
    controle: false,
    colunas: { id: c.uuid, email: c.texto, nome_loja: c.texto, subdominio: c.texto, criado_em: c.momento },
    indices: [["email"], ["subdominio"]],
  },
  servidor_exclusivo_evento: {
    // linha do tempo do servidor exclusivo (comprado, criando, instalando, pronto, suspenso, erro...)
    porTenant: false,
    controle: false,
    colunas: { id: c.uuid, servidor_id: c.uuid, momento: c.momento, tipo: c.texto, detalhe: c.textoNulo },
    indices: [["servidor_id", "momento"]],
  },
  serie_contingencia: {
    // série da NFC-e em contingência de cada computador de caixa (só a nuvem grava; não sincroniza)
    porTenant: true,
    controle: false,
    colunas: { id: c.uuid, tenant_id: c.uuid, loja_id: c.uuid, terminal_id: c.uuid, serie: c.inteiro, criado_em: c.momento },
    unicos: [["tenant_id", "loja_id", "terminal_id"], ["tenant_id", "loja_id", "serie"]],
  },
  login_indice: {
    // sem RLS: o login precisa achar a empresa pelo e-mail antes de saber o tenant
    porTenant: false,
    controle: false,
    colunas: { id: c.uuid, email: c.texto, tenant_id: c.uuid, usuario_id: c.uuid, criado_em: c.momento },
    unicos: [["email", "tenant_id"]],
  },
  sessao: {
    porTenant: true,
    controle: false,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, usuario_id: c.uuid, token_hash: c.texto, terminal_id: c.uuidNulo,
      criado_em: c.momento, expira_em: c.momento, revogada_em: c.momentoNulo,
      /** De onde entrou ("Chrome no Windows", "App Android"): lista "Meus aparelhos" e aviso de aparelho novo (spec 99 §2). */
      aparelho: c.textoNulo,
    },
    unicos: [["token_hash"]],
  },
  verificador_local: {
    // só no instalado: permite entrar sem internet com a senha usada da última vez online. Nunca sincroniza.
    porTenant: false,
    controle: false,
    colunas: { id: c.uuid, tenant_id: c.uuid, email: c.texto, verificador: c.texto, atualizado_em: c.momento },
    unicos: [["tenant_id", "email"]],
  },
  evento_sync: {
    porTenant: true,
    controle: false,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, terminal_id: c.uuidNulo, seq: c.inteiro, tipo: c.texto, payload: c.json,
      hlc: c.texto, criado_em: c.momento, recebido_em: c.momentoNulo, resultado: c.textoNulo, motivo: c.textoNulo,
    },
    unicos: [["terminal_id", "seq"]],
    indices: [["tenant_id", "hlc"]],
  },
  cursor_sync: {
    porTenant: true,
    controle: false,
    colunas: { id: c.uuid, tenant_id: c.uuid, terminal_id: c.uuid, cursor: c.texto, atualizado_em: c.momento },
    unicos: [["terminal_id"]],
  },
  auditoria: {
    porTenant: true,
    controle: false,
    colunas: {
      id: c.uuid, tenant_id: c.uuid, loja_id: c.uuidNulo, usuario_id: c.uuidNulo, pela_ia: c.nao,
      autorizado_por: c.uuidNulo, tela: c.textoNulo, acao: c.texto, entidade: c.texto, entidade_id: c.uuidNulo,
      antes: { tipo: "json", nulo: true }, depois: { tipo: "json", nulo: true }, criado_em: c.momento,
    },
    indices: [["tenant_id", "criado_em"], ["entidade", "entidade_id"]],
  },
} as const satisfies Record<string, Tabela>;

export type NomeTabela = keyof typeof ESQUEMA;

export const COLUNAS_CONTROLE = {
  criado_em: c.momento,
  atualizado_em: c.momento,
  versao: c.texto,
  apagado_em: c.momentoNulo,
  origem: c.textoNulo,
  /** Carimbo da NUVEM quando ela gravou a linha (nulo no instalado = ainda não subiu). A descida ordena por ele. */
  sinc: c.textoNulo,
} as const satisfies Record<string, Coluna>;

// ---------- tipos inferidos (fonte única) ----------

type TsDe<C extends Coluna> = (C["tipo"] extends "inteiro" | "momento" | "booleano" ? number : string) | (C["nulo"] extends true ? null : never);

type ColunasDe<T extends Tabela> = T["colunas"] & (T["controle"] extends true ? typeof COLUNAS_CONTROLE : {});

export type Linha<N extends NomeTabela> = {
  [K in keyof ColunasDe<(typeof ESQUEMA)[N]>]: ColunasDe<(typeof ESQUEMA)[N]>[K] extends Coluna ? TsDe<ColunasDe<(typeof ESQUEMA)[N]>[K]> : never;
};

/** Interface de banco para o Kysely: `Kysely<Banco>`. */
export type Banco = { [N in NomeTabela]: Linha<N> };

export function colunasDe(nome: NomeTabela): Record<string, Coluna> {
  const t: Tabela = ESQUEMA[nome];
  return t.controle ? { ...t.colunas, ...COLUNAS_CONTROLE } : { ...t.colunas };
}
