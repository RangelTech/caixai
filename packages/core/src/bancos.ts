/**
 * Bancos que o lojista conecta pela API NeXT (spec 72 §8). Para cada banco: o código do PSP na NeXT, os campos que o
 * banco pede, se tem extrato (conciliação), a dificuldade e o passo a passo que a tela mostra.
 * Passo a passo escrito a partir da documentação do Inter/Itaú e de guias de integradores (Sicoob, BB, Bradesco);
 * conferir no portal oficial de cada banco antes de liberar o banco para todos.
 */

export type BancoId = "inter" | "sicoob" | "bb" | "itau" | "bradesco";

/** Campos que a tela pede (os arquivos vão em base64). */
export type CampoBanco = "client_id" | "client_secret" | "cert_key" | "cert_cer" | "cert_pfx" | "senha_pfx" | "dev_app_key";

export interface Banco {
  id: BancoId;
  nome: string;
  codigo: string;
  /** Código do PSP na API NeXT (p_PSP). */
  psp: number;
  /** Método de configuração na NeXT (pix/ConfigPSP...). */
  metodo: string;
  /** p_TipoCobranca do boleto pela API do banco na NeXT (registro on-line). */
  tipoCobranca: number;
  /** Aceita juros de mora no INI? (todos os 5 conferidos no gerador da NeXT em 30/11 com CodigoMora=1). */
  jurosNoBoleto: boolean;
  campos: CampoBanco[];
  extrato: boolean;
  dificuldade: "fácil" | "média" | "difícil";
  tempo: string;
  /** Em teste: só libera para todos depois do 1º Pix real de um cliente desse banco. */
  emTeste: boolean;
  passos: string[];
  /** Precisa do gerente? (a tela oferece a carta pronta). */
  gerente: boolean;
}

export const BANCOS: readonly Banco[] = [
  {
    id: "inter",
    nome: "Banco Inter",
    codigo: "077",
    psp: 10,
    metodo: "ConfigPSPInter",
    tipoCobranca: 42,
    jurosNoBoleto: true,
    campos: ["client_id", "client_secret", "cert_key", "cert_cer"],
    extrato: true,
    dificuldade: "fácil",
    tempo: "uns 10 minutos, sem gerente",
    emTeste: false,
    gerente: false,
    passos: [
      "Entre no Internet Banking do Inter Empresas (pelo computador).",
      "Vá em Soluções para sua empresa > Nova integração (API Banking).",
      "Dê um nome (ex.: Caixaí) e marque as permissões de Pix: cobranças (ler e escrever), Pix recebidos e webhook.",
      "Conclua: o Inter baixa um arquivo .zip com o certificado (.crt e .key) e mostra o Client ID e o Client Secret.",
      "Volte aqui, cole o Client ID e o Client Secret e envie os dois arquivos do certificado.",
    ],
  },
  {
    id: "sicoob",
    nome: "Sicoob",
    codigo: "756",
    psp: 6,
    metodo: "ConfigPSPSicoob",
    tipoCobranca: 57,
    jurosNoBoleto: true,
    campos: ["client_id", "cert_key", "cert_cer"],
    extrato: true,
    dificuldade: "média",
    tempo: "uns 30 minutos, pode precisar da cooperativa",
    emTeste: true,
    gerente: false,
    passos: [
      "Entre em developers.sicoob.com.br com o usuário da conta da empresa.",
      "Crie um aplicativo do tipo \"Pix Recebimentos\" e marque os escopos de cobrança, Pix e webhook.",
      "Cadastre o certificado A1 ICP-Brasil da própria empresa (o mesmo da nota fiscal serve) e anote o Client ID.",
      "Se o portal pedir, a cooperativa libera o aplicativo para produção.",
      "Volte aqui, cole o Client ID e envie o certificado (.key e .cer).",
    ],
  },
  {
    id: "bb",
    nome: "Banco do Brasil",
    codigo: "001",
    psp: 2,
    metodo: "ConfigPSPBB",
    tipoCobranca: 36,
    jurosNoBoleto: true,
    campos: ["client_id", "client_secret", "dev_app_key", "cert_pfx", "senha_pfx"],
    extrato: true,
    dificuldade: "média",
    tempo: "de 1 a 3 dias",
    emTeste: true,
    gerente: false,
    passos: [
      "Entre em developers.bb.com.br (com o CPF do representante da empresa) e crie uma aplicação com a API Pix.",
      "Peça a passagem para produção: o representante da empresa assina o convênio da API no app/gerenciador financeiro do BB.",
      "Copie o Client ID, o Client Secret e a Developer Application Key da aba Credenciais.",
      "Envie o certificado (.pfx) cadastrado para a aplicação e a senha dele.",
    ],
  },
  {
    id: "itau",
    nome: "Itaú",
    codigo: "341",
    psp: 1,
    metodo: "ConfigPSPItau",
    tipoCobranca: 6,
    jurosNoBoleto: true,
    campos: ["client_id", "client_secret", "cert_key", "cert_cer"],
    extrato: false,
    dificuldade: "difícil",
    tempo: "de 2 a 7 dias, pelo gerente",
    emTeste: true,
    gerente: true,
    passos: [
      "Peça ao seu gerente do Itaú a liberação da \"API Pix Recebimentos\" para integrar com o seu sistema (a carta pronta está abaixo).",
      "O Itaú manda por e-mail o Client ID e um token temporário; com eles você gera o certificado no portal do Itaú.",
      "Volte aqui, cole o Client ID e o Client Secret e envie o certificado (.key e .cer).",
    ],
  },
  {
    id: "bradesco",
    nome: "Bradesco",
    codigo: "237",
    psp: 0,
    metodo: "ConfigPSPBradesco",
    tipoCobranca: 5,
    jurosNoBoleto: true,
    campos: ["client_id", "client_secret", "cert_pfx", "senha_pfx"],
    extrato: false,
    dificuldade: "difícil",
    tempo: "de 2 a 7 dias, pelo gerente",
    emTeste: true,
    gerente: true,
    passos: [
      "Peça ao seu gerente do Bradesco a liberação da \"API Pix\" para integrar com o seu sistema (a carta pronta está abaixo).",
      "No portal Bradesco Developers, gere as credenciais de produção (pode levar até 2 dias para aprovar).",
      "Use um certificado A1 (.pfx) da empresa com mais de 60 dias de validade.",
      "Volte aqui, cole o Client ID e o Client Secret e envie o .pfx com a senha.",
    ],
  },
];

export function bancoDe(id: string | null | undefined): Banco | null {
  return BANCOS.find((b) => b.id === id) ?? null;
}

/** Tipo da chave Pix no código da NeXT (p_TipoChave). */
export const TIPO_CHAVE_NEXT: Record<string, number> = { email: 1, cpf: 2, cnpj: 3, telefone: 4, aleatoria: 5 };

/** Carta pronta para o lojista mandar ao gerente (bancos que liberam a API pelo gerente). */
export function cartaGerente(banco: Banco, empresa: { nome: string; documento: string | null }): string {
  return [
    `Olá! Sou da ${empresa.nome}${empresa.documento ? ` (CNPJ/CPF ${empresa.documento})` : ""}.`,
    `Preciso que liberem para a nossa conta no ${banco.nome} a API Pix (cobranças Pix com QR Code e consulta de Pix recebidos) para integração com o nosso sistema de vendas (Caixaí).`,
    "Precisamos do Client ID, do Client Secret e do certificado da aplicação de produção.",
    "Obrigado!",
  ].join("\n");
}
