/**
 * Função do computador (spec 81 itens 12 a 14). Cada computador com o Gesthor instalado tem uma função: abre direto na
 * tela dela, no modo de janela dela, e pede o PIN de um gerente para sair dela. "Livre" é o computador do gerente
 * (abre no início, como sempre). Fonte única: API (validação), tela de Computadores, servidor local e janela do app.
 */

export const FUNCOES_COMPUTADOR = ["livre", "caixa", "balcao", "totem", "ponto", "cozinha", "garcom", "mesa"] as const;
export type FuncaoComputador = (typeof FUNCOES_COMPUTADOR)[number];

export interface InfoFuncao {
  nome: string;
  descricao: string;
  /** Tela onde o app abre. */
  rota: string;
  /** Tela cheia sem bordas (modo quiosque). */
  quiosque: boolean;
  /** Abre sozinho quando o computador liga (padrão; o dono pode desligar). */
  iniciaComSistema: boolean;
  /** Sair da tela (ou fechar o app) pede o PIN de um gerente. */
  sairComPin: boolean;
}

export const INFO_FUNCAO: Record<FuncaoComputador, InfoFuncao> = {
  livre: { nome: "Livre", descricao: "Computador do gerente: abre no início, com o menu inteiro.", rota: "/", quiosque: false, iniciaComSistema: false, sairComPin: false },
  caixa: { nome: "Caixa", descricao: "Frente de caixa: abre direto na venda.", rota: "/pdv", quiosque: false, iniciaComSistema: true, sairComPin: true },
  balcao: { nome: "Balcão", descricao: "Pré-venda no balcão: o caixa só puxa e recebe.", rota: "/balcao", quiosque: false, iniciaComSistema: true, sairComPin: true },
  totem: { nome: "Totem", descricao: "Autoatendimento: o cliente pede sozinho, em tela cheia.", rota: "/totem", quiosque: true, iniciaComSistema: true, sairComPin: true },
  ponto: { nome: "Ponto", descricao: "Relógio de ponto da equipe, em tela cheia.", rota: "/ponto", quiosque: true, iniciaComSistema: true, sairComPin: true },
  cozinha: { nome: "Cozinha", descricao: "Tela da cozinha (pedidos do setor), em tela cheia.", rota: "/cozinha", quiosque: true, iniciaComSistema: true, sairComPin: true },
  // app Android (spec 97 §3 item 6): aparelho da loja
  garcom: { nome: "Garçom", descricao: "Celular ou tablet do garçom: abre nas mesas; cada garçom entra com o PIN dele.", rota: "/mesas", quiosque: false, iniciaComSistema: true, sairComPin: true },
  mesa: { nome: "Mesa (autoatendimento)", descricao: "Tablet na mesa: o cliente vê o cardápio e pede direto, sem ler QR Code. Escolha a mesa depois em Aparelhos.", rota: "/m", quiosque: true, iniciaComSistema: true, sairComPin: true },
};

/** Valor gravado (ou nulo) para a função; qualquer coisa desconhecida vira "livre". */
export function funcaoDe(v: string | null | undefined): FuncaoComputador {
  return (FUNCOES_COMPUTADOR as readonly string[]).includes(v ?? "") ? (v as FuncaoComputador) : "livre";
}

/** Num computador com função, só a tela dela (e o que fica embaixo dela, como /cozinha/chapa) fica aberta sem PIN. */
export function caminhoPermitidoNaFuncao(funcao: FuncaoComputador, caminho: string): boolean {
  const info = INFO_FUNCAO[funcao];
  if (!info.sairComPin) return true;
  const c = caminho.split("?")[0] ?? "/";
  return c === info.rota || c.startsWith(`${info.rota}/`);
}

/** Erros no PIN de saída antes de travar, e por quanto tempo trava. */
export const PIN_SAIDA_TENTATIVAS = 5;
export const PIN_SAIDA_TRAVA_MS = 5 * 60_000;

/**
 * Tentativas erradas de PIN para sair da função (por computador): 5 erros nos últimos 5 minutos travam até 5 minutos
 * depois do último erro.
 */
export function situacaoPinSaida(erros: readonly number[], agora: number): { travado: boolean; liberaEm: number | null } {
  const recentes = erros.filter((t) => t <= agora && agora - t < PIN_SAIDA_TRAVA_MS);
  if (recentes.length < PIN_SAIDA_TENTATIVAS) return { travado: false, liberaEm: null };
  return { travado: true, liberaEm: Math.max(...recentes) + PIN_SAIDA_TRAVA_MS };
}
