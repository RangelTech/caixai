/**
 * Conexão DIRETA com a API do banco (spec 95): segunda opção ao lado da NeXT (spec 72), escolhida pelo lojista em
 * Pagamentos › Meu banco. A NeXT continua como está; aqui ficam os bancos que o Gesthor fala sem intermediário.
 * Pix segue o padrão do Banco Central (um núcleo só, perfil por banco); boleto, extrato e pagamentos são por banco.
 * Hosts, escopos e formatos conferidos na documentação dos bancos e no brbank (MIT, github.com/kmee/brbank).
 */
import type { BancoId } from "./bancos.js";

export type CapacidadeDireta = "pix" | "boleto" | "extrato" | "pagar" | "pagar_pix";
/** Campos que a tela pede para a conexão direta (arquivos em base64). */
export type CampoDireto = "client_id" | "client_secret" | "cert_cer" | "cert_key" | "cert_pfx" | "senha_pfx" | "api_key" | "dev_app_key" | "conta_corrente" | "agencia" | "numero_cliente" | "convenio" | "carteira" | "variacao" | "token_estatico";

export interface BancoDireto {
  id: BancoId;
  nome: string;
  codigo: string;
  capacidades: CapacidadeDireta[];
  /** Campos obrigatórios para conectar. Certificado: `cert_cer`+`cert_key` OU `cert_pfx`. */
  campos: CampoDireto[];
  /** Campos a mais, por capacidade: sem eles o banco conecta, só fica sem aquela parte. */
  extras?: { para: CapacidadeDireta; campos: CampoDireto[] }[];
  /** Campos pedidos só no modo teste (ex.: o token fixo que o portal do Sicoob mostra). */
  camposSandbox?: CampoDireto[];
  certificado: boolean;
  /** No modo teste o banco não pede certificado */
  sandboxSemCertificado?: boolean;
  /** Sandbox pela própria tela (para testar antes de valer). */
  sandbox: boolean;
  /** Precisa do gerente para liberar a API em produção. */
  gerente: boolean;
  dificuldade: "fácil" | "média" | "difícil";
  passos: string[];
  /** Ainda não validado contra o banco de verdade: libera, mas o 1º cliente valida (como a spec 81 §O). */
  emTeste: boolean;
  portal: string;
}

const CERT: CampoDireto[] = ["client_id", "client_secret"];

export const BANCOS_DIRETOS: BancoDireto[] = [
  {
    id: "inter", nome: "Banco Inter", codigo: "077", capacidades: ["pix", "boleto", "extrato", "pagar", "pagar_pix"], campos: CERT, certificado: true, sandbox: true, gerente: false, dificuldade: "fácil", emTeste: true,
    portal: "https://developers.inter.co",
    passos: [
      "No Internet Banking PJ do Inter, abra Soluções para sua empresa › Nova Integração.",
      "Marque as permissões: Pix (cobrança e consulta), Boleto (emitir, consultar, cancelar), Extrato e saldo, Pagamentos (boleto e Pix).",
      "Baixe o certificado (.crt e .key) e copie o Client ID e o Client Secret.",
      "Cole aqui o Client ID e o Secret e suba o .crt e o .key.",
    ],
  },
  {
    id: "asaas", nome: "Asaas", codigo: "461", capacidades: ["pix", "boleto", "extrato", "pagar", "pagar_pix"], campos: ["api_key"], certificado: false, sandbox: true, gerente: false, dificuldade: "fácil", emTeste: true,
    portal: "https://docs.asaas.com",
    passos: [
      "No Asaas, abra Pix › Minhas chaves e confira se a conta tem uma chave Pix (sem chave, o Asaas não gera cobrança Pix).",
      "Abra Integrações › Chaves de API e gere uma chave. Para pagar contas e fazer Pix pelo Gesthor, marque \"Permitir operações de saque via API\".",
      "Cole a chave aqui. Pronto: Pix, boleto, extrato e pagamentos pela mesma chave.",
    ],
  },
  {
    id: "bb", nome: "Banco do Brasil", codigo: "001", capacidades: ["pix", "boleto", "extrato"], campos: [...CERT, "dev_app_key"], certificado: true, sandboxSemCertificado: true,
    extras: [{ para: "boleto", campos: ["convenio", "carteira", "variacao"] }, { para: "extrato", campos: ["agencia", "conta_corrente"] }], sandbox: true, gerente: false, dificuldade: "média", emTeste: true,
    portal: "https://developers.bb.com.br",
    passos: [
      "No Portal Developers BB, crie uma aplicação e adicione as APIs Pix, Cobrança e Extratos.",
      "Peça a liberação para produção (aceite dos termos e aprovação do CNPJ).",
      "Copie o Client ID, o Client Secret e a Developer Application Key; gere o certificado da aplicação.",
      "Para boleto, peça ao gerente o número do convênio de cobrança (7 dígitos), a carteira e a variação.",
    ],
  },
  {
    id: "sicoob", nome: "Sicoob", codigo: "756", capacidades: ["pix", "boleto", "extrato", "pagar_pix"], campos: ["client_id"], certificado: true, sandboxSemCertificado: true, camposSandbox: ["token_estatico"],
    extras: [{ para: "boleto", campos: ["numero_cliente", "conta_corrente"] }, { para: "extrato", campos: ["conta_corrente"] }, { para: "pagar_pix", campos: ["agencia", "conta_corrente"] }], sandbox: true, gerente: false, dificuldade: "média", emTeste: true,
    portal: "https://developers.sicoob.com.br",
    passos: [
      "No portal Developers Sicoob, crie uma aplicação com as APIs Pix Recebimentos, Cobrança Bancária e Conta Corrente.",
      "Use o certificado A1 (ICP-Brasil) do CNPJ, o mesmo da nota fiscal serve, e copie o Client ID.",
      "Para boleto, informe o número do cliente (contrato de cobrança) e a conta corrente com o dígito.",
      "Para pagar contas por Pix, inclua a API Pix Pagamentos na aplicação e informe a cooperativa (agência) e a conta.",
    ],
  },
  {
    id: "sicredi", nome: "Sicredi", codigo: "748", capacidades: ["pix"], campos: CERT, certificado: true, sandbox: true, gerente: false, dificuldade: "média", emTeste: true,
    portal: "https://developer.sicredi.com.br",
    passos: ["No portal Sicredi Developers, crie a aplicação Pix e abra o chamado para liberar as credenciais e o certificado."],
  },
  {
    id: "itau", nome: "Itaú", codigo: "341", capacidades: ["pix"], campos: CERT, certificado: true, sandbox: true, gerente: true, dificuldade: "difícil", emTeste: true,
    portal: "https://devportal.itau.com.br",
    passos: ["Peça ao gerente (área Cash) as credenciais da API Pix Recebimentos para integrar com o sistema.", "Ative o certificado no primeiro acesso e cole aqui o Client ID e o Secret."],
  },
  {
    id: "bradesco", nome: "Bradesco", codigo: "237", capacidades: ["pix"], campos: CERT, certificado: true, sandbox: true, gerente: true, dificuldade: "difícil", emTeste: true,
    portal: "https://developers.bradesco.com.br",
    passos: ["Peça ao gerente a API Pix (geração de QR Code).", "Use certificado A1 ICP-Brasil com a razão social e o CNPJ no nome."],
  },
  {
    id: "santander", nome: "Santander", codigo: "033", capacidades: ["pix"], campos: CERT, certificado: true, sandbox: true, gerente: true, dificuldade: "difícil", emTeste: true,
    portal: "https://developer.santander.com.br",
    passos: ["Peça ao gerente (Cash Management) a API Pix.", "Use certificado A1 com mais de 30 dias de validade."],
  },
  {
    id: "efi", nome: "Efí (Gerencianet)", codigo: "364", capacidades: ["pix"], campos: CERT, certificado: true, sandbox: true, gerente: false, dificuldade: "fácil", emTeste: true,
    portal: "https://dev.efipay.com.br",
    passos: ["No painel da Efí, abra API › Aplicações, crie uma com a API Pix e gere o certificado (.p12).", "Cole o Client ID e o Secret e suba o certificado."],
  },
];

export const bancoDireto = (id: string) => BANCOS_DIRETOS.find((b) => b.id === id) ?? null;

export const NOME_CAMPO_DIRETO: Record<CampoDireto, string> = {
  client_id: "Client ID", client_secret: "Client Secret", cert_cer: "certificado (.crt)", cert_key: "chave do certificado (.key)", cert_pfx: "certificado (.pfx)", senha_pfx: "senha do certificado",
  api_key: "Chave de API", dev_app_key: "Developer Application Key", conta_corrente: "Conta corrente (com dígito)", agencia: "Agência (sem dígito)", numero_cliente: "Número do cliente (contrato de cobrança)",
  convenio: "Convênio de cobrança", carteira: "Carteira", variacao: "Variação da carteira", token_estatico: "Token de teste do portal",
};

/** Confere os campos da conexão direta (certificado: par .crt/.key ou .pfx). Devolve o que falta. */
export function faltaParaDireto(b: BancoDireto, v: Partial<Record<CampoDireto, string | undefined>>, ambiente: "sandbox" | "producao" = "producao"): string[] {
  const teste = ambiente === "sandbox";
  const falta = [...b.campos, ...(teste ? (b.camposSandbox ?? []) : [])].filter((c) => !v[c]?.trim()).map((c) => NOME_CAMPO_DIRETO[c]);
  if (b.certificado && !(teste && b.sandboxSemCertificado) && !v.cert_pfx && !(v.cert_cer && v.cert_key)) falta.push("certificado (.crt e .key, ou .pfx)");
  // metade dos campos de uma parte extra preenchida = esqueceu o resto
  for (const x of b.extras ?? []) {
    const tem = x.campos.filter((c) => v[c]?.trim());
    if (x.para === "boleto" && tem.length && tem.length < x.campos.length && tem.some((c) => c !== "conta_corrente")) falta.push(...x.campos.filter((c) => !v[c]?.trim()).map((c) => NOME_CAMPO_DIRETO[c]));
  }
  return [...new Set(falta)];
}

/** O que a conexão faz com os campos informados (as partes extras só entram com os dados delas). */
export function capacidadesDiretas(b: BancoDireto, v: Partial<Record<CampoDireto, string | undefined>>): CapacidadeDireta[] {
  return b.capacidades.filter((c) => {
    const x = b.extras?.find((e) => e.para === c);
    return !x || x.campos.every((k) => v[k]?.trim());
  });
}
