/**
 * Bancos que o lojista conecta pela API NeXT (spec 72 §8). Para cada banco: o código do PSP na NeXT, os campos que o
 * banco pede, se tem extrato (conciliação), a dificuldade e o passo a passo que a tela mostra.
 * Passo a passo escrito a partir da documentação do Inter/Itaú e de guias de integradores (Sicoob, BB, Bradesco);
 * conferir no portal oficial de cada banco antes de liberar o banco para todos.
 */

export type BancoId =
  | "inter" | "sicoob" | "bb" | "itau" | "bradesco" | "santander" | "sicredi" | "c6" | "caixa" | "banrisul" | "safra" | "cresol"
  | "btg" | "cora" | "asaas" | "credisis" | "sisprime" | "ailos" | "pagseguro" | "efi";

/** Campos que a tela pede (os arquivos vão em base64). */
export type CampoBanco = "client_id" | "client_secret" | "cert_key" | "cert_cer" | "cert_pfx" | "senha_pfx" | "dev_app_key" | "cert_root" | "api_key";

/** O que cada serviço do banco faz pela NeXT (documentação oficial e `ListaBancos`, consultados em 03/12/2026; spec 81 §N). */
export interface Banco {
  id: BancoId;
  nome: string;
  codigo: string;
  /** Pix pelo banco: código do PSP na NeXT (p_PSP) e o método de configuração; null = o banco não tem Pix pela NeXT. */
  psp: number | null;
  metodo: string | null;
  /** Boleto registrado pela API do banco (p_TipoCobranca de registro on-line); null = boleto só por arquivo (CNAB). */
  tipoCobranca: number | null;
  /** Aceita juros de mora no INI? */
  jurosNoBoleto: boolean;
  /** Campos para conectar (Pix); sem Pix, os do boleto. */
  campos: CampoBanco[];
  /** Campos da API de cobrança (boleto) no Config do boleto. */
  camposBoleto: CampoBanco[];
  extrato: boolean;
  /** Pagar contas pelo banco (PagFor) */
  pagfor: boolean;
  /** Débito automático */
  debito: boolean;
  /** Observação do banco (ex.: só em produção) */
  obs?: string;
  dificuldade: "fácil" | "média" | "difícil";
  tempo: string;
  /** Em teste: liberado, mas validado no primeiro cliente real desse banco (spec 81 §O). */
  emTeste: boolean;
  passos: string[];
  /** Precisa do gerente? (a tela oferece a carta pronta). */
  gerente: boolean;
}

/** Bancos que só têm boleto por arquivo na NeXT entram no `BANCOS_CNAB` (boleto.ts); aqui ficam os que ligam por API. */
const CHAVE_CERT: CampoBanco[] = ["client_id", "client_secret", "cert_key", "cert_cer"];
const SO_CLIENTE: CampoBanco[] = ["client_id", "client_secret"];

export const BANCOS: readonly Banco[] = [
  {
    id: "inter", nome: "Banco Inter", codigo: "077", psp: 10, metodo: "ConfigPSPInter", tipoCobranca: 42, jurosNoBoleto: true,
    campos: CHAVE_CERT, camposBoleto: CHAVE_CERT, extrato: true, pagfor: true, debito: false,
    dificuldade: "fácil", tempo: "uns 10 minutos, sem gerente", emTeste: false, gerente: false,
    passos: [
      "Entre no Internet Banking do Inter Empresas (pelo computador).",
      "Vá em Soluções para sua empresa > Nova integração (API Banking).",
      "Dê um nome (ex.: Gesthor) e marque as permissões de Pix (cobranças, Pix recebidos, webhook), de Boleto/Cobrança e de Extrato.",
      "Conclua: o Inter baixa um arquivo .zip com o certificado (.crt e .key) e mostra o Client ID e o Client Secret.",
      "Volte aqui, cole o Client ID e o Client Secret e envie os dois arquivos do certificado.",
    ],
  },
  {
    id: "sicoob", nome: "Sicoob", codigo: "756", psp: 6, metodo: "ConfigPSPSicoob", tipoCobranca: 57, jurosNoBoleto: true,
    campos: ["client_id", "cert_key", "cert_cer"], camposBoleto: ["client_id", "cert_key", "cert_cer"], extrato: true, pagfor: true, debito: false,
    dificuldade: "média", tempo: "uns 30 minutos, pode precisar da cooperativa", emTeste: true, gerente: false,
    passos: [
      "Entre em developers.sicoob.com.br com o usuário da conta da empresa.",
      "Crie um aplicativo e marque as APIs de Pix (recebimentos e webhook), Cobrança Bancária (boleto v3) e Conta Corrente (extrato).",
      "Cadastre o certificado A1 ICP-Brasil da própria empresa (o mesmo da nota fiscal serve) e anote o Client ID.",
      "Se o portal pedir, a cooperativa libera o aplicativo para produção.",
      "Volte aqui, cole o Client ID e envie o certificado (.key e .cer).",
    ],
  },
  {
    id: "bb", nome: "Banco do Brasil", codigo: "001", psp: 2, metodo: "ConfigPSPBB", tipoCobranca: 36, jurosNoBoleto: true,
    campos: ["client_id", "client_secret", "dev_app_key", "cert_pfx", "senha_pfx"], camposBoleto: ["client_id", "client_secret", "dev_app_key"], extrato: true, pagfor: true, debito: true,
    dificuldade: "média", tempo: "de 1 a 3 dias", emTeste: true, gerente: false,
    passos: [
      "Entre em developers.bb.com.br (com o CPF do representante da empresa) e crie uma aplicação com as APIs Pix, Cobranças (v2) e Extratos.",
      "Peça a passagem para produção: o representante da empresa assina o convênio da API no app/gerenciador financeiro do BB.",
      "Copie o Client ID, o Client Secret e a Developer Application Key da aba Credenciais.",
      "Envie o certificado (.pfx) cadastrado para a aplicação e a senha dele.",
    ],
  },
  {
    id: "itau", nome: "Itaú", codigo: "341", psp: 1, metodo: "ConfigPSPItau", tipoCobranca: 6, jurosNoBoleto: true,
    campos: CHAVE_CERT, camposBoleto: CHAVE_CERT, extrato: false, pagfor: true, debito: false,
    dificuldade: "difícil", tempo: "de 2 a 7 dias, pelo gerente", emTeste: true, gerente: true,
    passos: [
      "Peça ao seu gerente do Itaú a liberação da \"API Pix Recebimentos\" e da \"API de Cobrança (boleto)\" para integrar com o seu sistema (a carta pronta está abaixo).",
      "O Itaú manda por e-mail o Client ID e um token temporário; com eles você gera o certificado no portal do Itaú.",
      "Volte aqui, cole o Client ID e o Client Secret e envie o certificado (.key e .cer).",
    ],
  },
  {
    id: "bradesco", nome: "Bradesco", codigo: "237", psp: 0, metodo: "ConfigPSPBradesco", tipoCobranca: 5, jurosNoBoleto: true,
    campos: ["client_id", "client_secret", "cert_pfx", "senha_pfx"], camposBoleto: CHAVE_CERT, extrato: false, pagfor: true, debito: false,
    dificuldade: "difícil", tempo: "de 2 a 7 dias, pelo gerente", emTeste: true, gerente: true,
    passos: [
      "Peça ao seu gerente do Bradesco a liberação da \"API Pix\" e da \"API de Cobrança\" para integrar com o seu sistema (a carta pronta está abaixo).",
      "No portal Bradesco Developers, gere as credenciais de produção (pode levar até 2 dias para aprovar).",
      "Use um certificado A1 (.pfx) da empresa com mais de 60 dias de validade.",
      "Volte aqui, cole o Client ID e o Client Secret e envie o .pfx com a senha.",
    ],
  },
  {
    id: "santander", nome: "Santander", codigo: "033", psp: 3, metodo: "ConfigPSPSantander", tipoCobranca: 2, jurosNoBoleto: true,
    campos: ["client_id", "client_secret", "cert_pfx", "senha_pfx"], camposBoleto: CHAVE_CERT, extrato: false, pagfor: true, debito: true,
    dificuldade: "difícil", tempo: "de 2 a 7 dias, pelo gerente", emTeste: true, gerente: true,
    passos: [
      "Peça ao seu gerente do Santander a liberação da \"API Pix\" e da \"API de Cobrança (boleto)\" para integrar com o seu sistema (a carta pronta está abaixo).",
      "No portal Santander Developer, crie a aplicação de produção: ele mostra a Consumer Key (cole como Client ID) e a Consumer Secret (cole como Client Secret).",
      "Cadastre o certificado A1 da empresa na aplicação (.pfx com a senha).",
      "Volte aqui, cole as duas chaves e envie o .pfx com a senha.",
    ],
  },
  {
    id: "sicredi", nome: "Sicredi", codigo: "748", psp: 5, metodo: "ConfigPSPSicredi", tipoCobranca: 8, jurosNoBoleto: true,
    campos: CHAVE_CERT, camposBoleto: ["client_id", "client_secret", "dev_app_key"], extrato: true, pagfor: true, debito: true,
    dificuldade: "média", tempo: "de 1 a 3 dias, com a cooperativa", emTeste: true, gerente: true,
    passos: [
      "Peça à sua cooperativa Sicredi a liberação da API Pix e da API de Cobrança para integração (a carta pronta está abaixo).",
      "No portal developer.sicredi.com.br, gere as credenciais de produção (Client ID, Client Secret) e o certificado da aplicação.",
      "Para o boleto, o Sicredi também dá uma chave de acesso (x-api-key): cole no campo Chave do desenvolvedor.",
      "Volte aqui, cole as credenciais e envie o certificado (.key e .cer).",
    ],
  },
  {
    id: "c6", nome: "C6 Bank", codigo: "336", psp: 17, metodo: "ConfigPSPC6Bank", tipoCobranca: 40, jurosNoBoleto: true,
    campos: CHAVE_CERT, camposBoleto: CHAVE_CERT, extrato: true, pagfor: false, debito: false,
    dificuldade: "média", tempo: "de 1 a 3 dias", emTeste: true, gerente: true,
    passos: [
      "Peça ao atendimento C6 Empresas a liberação das APIs de Pix, Boleto e Extrato para integração (a carta pronta está abaixo).",
      "O C6 envia o Client ID, o Client Secret e o certificado (.key e .crt) da aplicação.",
      "Volte aqui, cole as credenciais e envie os dois arquivos do certificado.",
    ],
  },
  {
    id: "caixa", nome: "Caixa Econômica Federal", codigo: "104", psp: null, metodo: null, tipoCobranca: 3, jurosNoBoleto: true,
    campos: [], camposBoleto: [], extrato: false, pagfor: true, debito: false, obs: "O serviço de cobrança da Caixa só funciona em produção.",
    dificuldade: "média", tempo: "de 1 a 5 dias, pela agência", emTeste: true, gerente: true,
    passos: [
      "Peça à sua agência da Caixa o convênio de Cobrança Registrada (SIGCB) com registro por WebService (a carta pronta está abaixo).",
      "Anote o código do beneficiário e o convênio que a Caixa informar.",
      "Volte aqui e preencha agência, conta e o código do beneficiário na configuração do boleto.",
    ],
  },
  {
    id: "banrisul", nome: "Banrisul", codigo: "041", psp: null, metodo: null, tipoCobranca: 10, jurosNoBoleto: true,
    campos: SO_CLIENTE, camposBoleto: SO_CLIENTE, extrato: false, pagfor: true, debito: true,
    dificuldade: "difícil", tempo: "de 2 a 7 dias, pelo gerente", emTeste: true, gerente: true,
    passos: ["Peça ao seu gerente do Banrisul a liberação da API de Cobrança para integração (a carta pronta está abaixo).", "Cole aqui o Client ID e o Client Secret que o banco enviar."],
  },
  {
    id: "safra", nome: "Safra", codigo: "422", psp: null, metodo: null, tipoCobranca: 17, jurosNoBoleto: true,
    campos: SO_CLIENTE, camposBoleto: SO_CLIENTE, extrato: false, pagfor: true, debito: false,
    dificuldade: "difícil", tempo: "de 2 a 7 dias, pelo gerente", emTeste: true, gerente: true,
    passos: ["Peça ao seu gerente do Safra a liberação da API de Cobrança para integração (a carta pronta está abaixo).", "Cole aqui o Client ID e o Client Secret que o banco enviar."],
  },
  {
    id: "cresol", nome: "Cresol", codigo: "133", psp: null, metodo: null, tipoCobranca: 38, jurosNoBoleto: true,
    campos: SO_CLIENTE, camposBoleto: SO_CLIENTE, extrato: false, pagfor: true, debito: false,
    dificuldade: "média", tempo: "de 1 a 3 dias, com a cooperativa", emTeste: true, gerente: true,
    passos: ["Peça à sua cooperativa Cresol a liberação da API de Cobrança (a carta pronta está abaixo).", "Cole aqui o Client ID e o Client Secret que a cooperativa enviar."],
  },
  {
    id: "btg", nome: "BTG Pactual", codigo: "208", psp: null, metodo: null, tipoCobranca: 46, jurosNoBoleto: true,
    campos: SO_CLIENTE, camposBoleto: SO_CLIENTE, extrato: false, pagfor: false, debito: false,
    dificuldade: "média", tempo: "de 1 a 3 dias", emTeste: true, gerente: false,
    passos: ["No BTG Empresas, vá em Integrações/API e crie as credenciais de Cobrança (boleto).", "Cole aqui o Client ID e o Client Secret."],
  },
  {
    id: "cora", nome: "Cora", codigo: "403", psp: null, metodo: null, tipoCobranca: 60, jurosNoBoleto: true,
    campos: ["client_id", "cert_key", "cert_cer"], camposBoleto: ["client_id", "cert_key", "cert_cer"], extrato: false, pagfor: false, debito: false,
    dificuldade: "fácil", tempo: "uns 15 minutos", emTeste: true, gerente: false,
    passos: ["No app/web da Cora, vá em Integrações > API e crie uma integração direta (gera o Client ID e o certificado).", "Volte aqui, cole o Client ID e envie o certificado (.key e .pem/.cer)."],
  },
  {
    id: "asaas", nome: "Asaas", codigo: "461", psp: null, metodo: null, tipoCobranca: 65, jurosNoBoleto: true,
    campos: ["api_key"], camposBoleto: ["api_key"], extrato: true, pagfor: false, debito: false,
    dificuldade: "fácil", tempo: "uns 5 minutos", emTeste: true, gerente: false,
    passos: ["No Asaas, vá em Integrações > Chave de API e gere uma chave de produção.", "Cole a chave aqui (ela vale para boleto e extrato)."],
  },
  {
    id: "credisis", nome: "CrediSIS", codigo: "097", psp: null, metodo: null, tipoCobranca: 25, jurosNoBoleto: true,
    campos: SO_CLIENTE, camposBoleto: SO_CLIENTE, extrato: false, pagfor: false, debito: false, obs: "O serviço de cobrança da CrediSIS só funciona em produção.",
    dificuldade: "média", tempo: "de 1 a 3 dias, com a cooperativa", emTeste: true, gerente: true,
    passos: ["Peça à sua cooperativa a liberação da API de Cobrança (a carta pronta está abaixo).", "Cole aqui o Client ID e o Client Secret."],
  },
  {
    id: "sisprime", nome: "Sisprime", codigo: "084", psp: null, metodo: null, tipoCobranca: 68, jurosNoBoleto: true,
    campos: SO_CLIENTE, camposBoleto: SO_CLIENTE, extrato: false, pagfor: false, debito: false,
    dificuldade: "média", tempo: "de 1 a 3 dias, com a cooperativa", emTeste: true, gerente: true,
    passos: ["Peça à sua cooperativa a liberação da API de Cobrança (a carta pronta está abaixo).", "Cole aqui o Client ID e o Client Secret."],
  },
  {
    id: "ailos", nome: "Ailos", codigo: "085", psp: 11, metodo: "ConfigPSPAilos", tipoCobranca: null, jurosNoBoleto: true,
    campos: ["client_id", "client_secret", "cert_key", "cert_cer", "cert_root"], camposBoleto: [], extrato: false, pagfor: true, debito: false,
    obs: "Boleto do Ailos é por arquivo (remessa e retorno).",
    dificuldade: "média", tempo: "de 1 a 3 dias, com a cooperativa", emTeste: true, gerente: true,
    passos: ["Peça à sua cooperativa Ailos a liberação da API Pix (a carta pronta está abaixo).", "Cole aqui o Client ID e o Client Secret e envie o certificado (.key, .cer e o certificado raiz)."],
  },
  {
    id: "pagseguro", nome: "PagBank (PagSeguro)", codigo: "290", psp: 7, metodo: "ConfigPSPPagSeguro", tipoCobranca: null, jurosNoBoleto: false,
    campos: CHAVE_CERT, camposBoleto: [], extrato: false, pagfor: false, debito: false,
    dificuldade: "média", tempo: "uns 30 minutos", emTeste: true, gerente: false,
    passos: ["No portal de desenvolvedores do PagBank, crie a aplicação de Pix e gere o certificado.", "Cole aqui o Client ID e o Client Secret e envie o certificado (.key e .cer)."],
  },
  {
    id: "efi", nome: "Efí (Gerencianet)", codigo: "364", psp: 8, metodo: "ConfigPSPGerenciaNet", tipoCobranca: null, jurosNoBoleto: false,
    campos: ["client_id", "client_secret", "cert_pfx"], camposBoleto: [], extrato: false, pagfor: false, debito: false,
    dificuldade: "fácil", tempo: "uns 15 minutos", emTeste: true, gerente: false,
    passos: ["Na conta Efí, vá em API > Aplicações, crie uma aplicação com Pix e baixe o certificado (.p12).", "Cole aqui o Client ID e o Client Secret e envie o certificado."],
  },
];

/** O que o banco oferece, em palavras simples (cartão da tela e catálogo). */
export function servicosDoBanco(b: Banco): { pix: boolean; boleto: "api" | "arquivo" | null; extrato: boolean; pagfor: boolean; debito: boolean } {
  return { pix: b.psp !== null, boleto: b.tipoCobranca !== null ? "api" : b.camposBoleto.length || b.id === "ailos" ? "arquivo" : null, extrato: b.extrato, pagfor: b.pagfor, debito: b.debito };
}

export function bancoDe(id: string | null | undefined): Banco | null {
  return BANCOS.find((b) => b.id === id) ?? null;
}

/** Tipo da chave Pix no código da NeXT (p_TipoChave). */
export const TIPO_CHAVE_NEXT: Record<string, number> = { email: 1, cpf: 2, cnpj: 3, telefone: 4, aleatoria: 5 };

/** Carta pronta para o lojista mandar ao gerente (bancos que liberam a API pelo gerente). */
export function cartaGerente(banco: Banco, empresa: { nome: string; documento: string | null }): string {
  return [
    `Olá! Sou da ${empresa.nome}${empresa.documento ? ` (CNPJ/CPF ${empresa.documento})` : ""}.`,
    `Preciso que liberem para a nossa conta no ${banco.nome} ${[banco.psp !== null && "a API Pix (cobranças Pix com QR Code e consulta de Pix recebidos)", banco.tipoCobranca !== null && "a API de Cobrança (registro e consulta de boletos)", banco.extrato && "a API de Extrato"].filter(Boolean).join(", ")} para integração com o nosso sistema de vendas (Gesthor).`,
    "Precisamos do Client ID, do Client Secret e do certificado da aplicação de produção.",
    "Obrigado!",
  ].join("\n");
}

/**
 * Como perguntar ao banco quais boletos foram pagos (spec 81 item 58, tabela "Filtros por banco" da NeXT): cada banco
 * aceita uma situação e um período diferente. Devolve as consultas a fazer para cobrir de..ate (AAAA-MM-DD).
 * situacao: 2 = baixados/liquidados; 0 = sem filtro (o pago sai do retorno: ValorPago > 0 com data de crédito/baixa).
 */
export function consultasDeBaixa(banco: BancoId, de: string, ate: string): { de: string; ate: string; situacao: 0 | 2 }[] {
  const dias: string[] = [];
  for (let t = Date.parse(`${de}T12:00:00Z`); t <= Date.parse(`${ate}T12:00:00Z`); t += 86_400_000) dias.push(new Date(t).toISOString().slice(0, 10));
  if (!dias.length) return [];
  // Itaú: liquidações de um dia por chamada
  if (banco === "itau") return dias.map((d) => ({ de: d, ate: d, situacao: 2 }));
  // Sicoob: período de movimento de no máximo 2 dias
  if (banco === "sicoob") {
    const r: { de: string; ate: string; situacao: 2 }[] = [];
    for (let i = 0; i < dias.length; i += 2) r.push({ de: dias[i]!, ate: dias[Math.min(i + 1, dias.length - 1)]!, situacao: 2 });
    return r;
  }
  // a situação não é aplicada na consulta: vem tudo do período e o pago é lido no retorno
  if (banco === "bradesco" || banco === "caixa" || banco === "safra" || banco === "credisis" || banco === "asaas") return [{ de, ate, situacao: 0 }];
  // BB, Banrisul, Santander, Sicredi, Inter, C6, Cora, BTG, Cresol, Sisprime: baixados pelo período de movimento
  return [{ de, ate, situacao: 2 }];
}
