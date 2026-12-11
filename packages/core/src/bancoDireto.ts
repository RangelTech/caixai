/**
 * Conexão DIRETA com a API do banco (spec 95): segunda opção ao lado da NeXT (spec 72), escolhida pelo lojista em
 * Pagamentos › Meu banco. A NeXT continua como está; aqui ficam os bancos que o Gesthor fala sem intermediário.
 * Pix segue o padrão do Banco Central (um núcleo só, perfil por banco); boleto, extrato e pagamentos são por banco.
 * Hosts, escopos e formatos conferidos na documentação dos bancos e no brbank (MIT, github.com/kmee/brbank).
 */
import type { BancoId } from "./bancos.js";

export type CapacidadeDireta = "pix" | "boleto" | "extrato" | "pagar";
/** Campos que a tela pede para a conexão direta (arquivos em base64). */
export type CampoDireto = "client_id" | "client_secret" | "cert_cer" | "cert_key" | "cert_pfx" | "senha_pfx" | "api_key" | "dev_app_key" | "conta_corrente";

export interface BancoDireto {
  id: BancoId;
  nome: string;
  codigo: string;
  capacidades: CapacidadeDireta[];
  /** Campos obrigatórios para conectar. Certificado: `cert_cer`+`cert_key` OU `cert_pfx`. */
  campos: CampoDireto[];
  certificado: boolean;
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
    id: "inter", nome: "Banco Inter", codigo: "077", capacidades: ["pix", "boleto", "extrato", "pagar"], campos: CERT, certificado: true, sandbox: true, gerente: false, dificuldade: "fácil", emTeste: true,
    portal: "https://developers.inter.co",
    passos: [
      "No Internet Banking PJ do Inter, abra Soluções para sua empresa › Nova Integração.",
      "Marque as permissões: Pix (cobrança e consulta), Boleto (emitir, consultar, cancelar), Extrato e saldo, Pagamentos (boleto e Pix).",
      "Baixe o certificado (.crt e .key) e copie o Client ID e o Client Secret.",
      "Cole aqui o Client ID e o Secret e suba o .crt e o .key.",
    ],
  },
  {
    id: "asaas", nome: "Asaas", codigo: "461", capacidades: ["pix", "boleto", "extrato", "pagar"], campos: ["api_key"], certificado: false, sandbox: true, gerente: false, dificuldade: "fácil", emTeste: true,
    portal: "https://docs.asaas.com",
    passos: [
      "No Asaas, abra Integrações › Chaves de API e gere uma chave.",
      "Cole a chave aqui. Pronto: Pix, boleto, extrato e pagamento de contas pela mesma chave.",
    ],
  },
  {
    id: "bb", nome: "Banco do Brasil", codigo: "001", capacidades: ["pix"], campos: [...CERT, "dev_app_key"], certificado: true, sandbox: true, gerente: false, dificuldade: "média", emTeste: true,
    portal: "https://developers.bb.com.br",
    passos: [
      "No Portal Developers BB, crie uma aplicação e adicione a API Pix.",
      "Peça a liberação para produção (aceite dos termos e aprovação do CNPJ).",
      "Copie o Client ID, o Client Secret e a Developer Application Key; gere o certificado da aplicação.",
    ],
  },
  {
    id: "sicoob", nome: "Sicoob", codigo: "756", capacidades: ["pix"], campos: ["client_id"], certificado: true, sandbox: true, gerente: false, dificuldade: "média", emTeste: true,
    portal: "https://developers.sicoob.com.br",
    passos: [
      "No portal Developers Sicoob, crie uma aplicação com a API Pix Recebimentos (cobrança, Pix recebidos e webhook).",
      "Use o certificado A1 (ICP-Brasil) do CNPJ, o mesmo da nota fiscal serve, e copie o Client ID.",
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

/** Confere os campos da conexão direta (certificado: par .crt/.key ou .pfx). Devolve o que falta. */
export function faltaParaDireto(b: BancoDireto, v: Partial<Record<CampoDireto, string | undefined>>): string[] {
  const nomes: Record<CampoDireto, string> = { client_id: "Client ID", client_secret: "Client Secret", cert_cer: "certificado (.crt)", cert_key: "chave do certificado (.key)", cert_pfx: "certificado (.pfx)", senha_pfx: "senha do certificado", api_key: "chave de API", dev_app_key: "Developer Application Key", conta_corrente: "conta corrente" };
  const falta = b.campos.filter((c) => !v[c]?.trim()).map((c) => nomes[c]);
  if (b.certificado && !v.cert_pfx && !(v.cert_cer && v.cert_key)) falta.push("certificado (.crt e .key, ou .pfx)");
  return falta;
}
