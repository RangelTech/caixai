/**
 * Senha e chamada (spec 85): o motor é um só para todos os ramos. Fila (onde espera) → ponto (para onde vai) → etapas.
 * Aqui ficam as regras puras: modelos prontos, código da senha, escolha da próxima pela prioridade e a estimativa de espera.
 */

export type Prioridade = "normal" | "preferencial" | "urgente";
export const PRIORIDADES: readonly Prioridade[] = ["normal", "preferencial", "urgente"];
export type StatusSenha = "aguardando" | "chamada" | "atendimento" | "encerrada" | "nao_veio" | "cancelada";

export interface ModeloSenha {
  id: string;
  nome: string;
  descricao: string;
  /** Painel em duas colunas "Preparando / Pronto" (food) em vez de "senha + lugar". */
  painelPedidos: boolean;
  filas: { nome: string; letra: string; pede_nome: boolean; descricao?: string }[];
  pontos: string[];
}

export const MODELOS_SENHA: readonly ModeloSenha[] = [
  {
    id: "clinica",
    nome: "Clínica e consultório",
    descricao: "A pessoa chega, faz o cadastro na recepção, pega a senha e é chamada para o consultório.",
    painelPedidos: false,
    filas: [
      { nome: "Recepção", letra: "R", pede_nome: true, descricao: "Chegada e cadastro" },
      { nome: "Consulta", letra: "C", pede_nome: true, descricao: "Aguardando o profissional" },
      { nome: "Exames", letra: "E", pede_nome: true },
    ],
    pontos: ["Recepção 1", "Recepção 2", "Consultório 1", "Consultório 2", "Sala de exames"],
  },
  {
    id: "hospital",
    nome: "Hospital e pronto atendimento",
    descricao: "Recepção, triagem com cor de prioridade e atendimento médico, mantendo o mesmo número em todas as etapas.",
    painelPedidos: false,
    filas: [
      { nome: "Recepção", letra: "A", pede_nome: true },
      { nome: "Triagem", letra: "T", pede_nome: true },
      { nome: "Atendimento médico", letra: "M", pede_nome: true },
    ],
    pontos: ["Guichê 1", "Guichê 2", "Sala de triagem", "Consultório 1", "Consultório 2", "Consultório 3"],
  },
  {
    id: "balcao",
    nome: "Balcão de vendas",
    descricao: "Autopeças, material de construção, loja: o cliente pega a senha e o próximo vendedor livre chama.",
    painelPedidos: false,
    filas: [
      { nome: "Vendas", letra: "V", pede_nome: false },
      { nome: "Retirada", letra: "R", pede_nome: false },
      { nome: "Trocas e garantia", letra: "T", pede_nome: false },
    ],
    pontos: ["Balcão 1", "Balcão 2", "Balcão 3", "Retirada"],
  },
  {
    id: "food",
    nome: "Food: retirada de pedido",
    descricao: "O pedido vira senha; a TV mostra quem está sendo preparado e quem já pode retirar.",
    painelPedidos: true,
    filas: [{ nome: "Pedidos", letra: "P", pede_nome: false }],
    pontos: ["Balcão de retirada"],
  },
  {
    id: "publico",
    nome: "Atendimento ao público",
    descricao: "Lotérica, escritório, cartório, órgão público: vários serviços e vários guichês.",
    painelPedidos: false,
    filas: [
      { nome: "Atendimento geral", letra: "A", pede_nome: false },
      { nome: "Pagamentos", letra: "P", pede_nome: false },
      { nome: "Documentos", letra: "D", pede_nome: false },
    ],
    pontos: ["Guichê 1", "Guichê 2", "Guichê 3", "Guichê 4"],
  },
  {
    id: "balcao_setor",
    nome: "Açougue e padaria",
    descricao: "Supermercado: uma senha por balcão de setor, sem cadastro.",
    painelPedidos: false,
    filas: [
      { nome: "Açougue", letra: "A", pede_nome: false },
      { nome: "Padaria", letra: "P", pede_nome: false },
      { nome: "Frios", letra: "F", pede_nome: false },
    ],
    pontos: ["Açougue", "Padaria", "Frios"],
  },
];

export function modeloSenha(id: string): ModeloSenha | null {
  return MODELOS_SENHA.find((m) => m.id === id) ?? null;
}

/** "A" + 15 → "A015" (número com 3 dígitos; passa de 999 sem cortar). */
export function codigoSenha(letra: string, numero: number): string {
  return `${letra.toUpperCase()}${String(numero).padStart(3, "0")}`;
}

/** Senha falada na TV: "Senha A, zero quinze, Guichê 2". */
export function textoChamada(codigo: string, ponto: string | null): string {
  const m = /^([A-Z]+)(\d+)$/.exec(codigo);
  const falado = m ? `${m[1]!.split("").join(" ")}, ${String(Number(m[2]))}` : codigo;
  return `Senha ${falado}${ponto ? `, ${ponto}` : ""}`;
}

export interface Aguardando {
  id: string;
  prioridade: Prioridade;
  /** Quando entrou nesta fila (na transferência, o momento da transferência). */
  entrou_fila_em: number;
}

/**
 * Próxima senha a chamar entre as que esperam nas filas do ponto:
 *  - urgente fura a fila (a mais antiga);
 *  - preferencial intercala com a normal: depois de `proporcao` chamadas preferenciais seguidas, vai uma normal (padrão 1:1,
 *    a normal nunca para); sem normal esperando, segue a preferencial;
 *  - dentro da mesma prioridade, quem chegou primeiro.
 * `ultimasPrioridades`: prioridades das últimas chamadas destas filas hoje, da mais recente para a mais antiga.
 */
export function escolherProxima(fila: readonly Aguardando[], ultimasPrioridades: readonly Prioridade[], proporcao = 1): Aguardando | null {
  if (!fila.length) return null;
  const porChegada = [...fila].sort((a, b) => a.entrou_fila_em - b.entrou_fila_em);
  const urgente = porChegada.find((s) => s.prioridade === "urgente");
  if (urgente) return urgente;
  const pref = porChegada.find((s) => s.prioridade === "preferencial");
  const normal = porChegada.find((s) => s.prioridade === "normal");
  if (!pref) return normal ?? null;
  if (!normal) return pref;
  let seguidas = 0;
  for (const p of ultimasPrioridades) {
    if (p === "preferencial") seguidas++;
    else if (p === "normal") break;
  }
  return seguidas >= Math.max(1, proporcao) ? normal : pref;
}

/**
 * Tempo estimado (minutos) até a vez: quantos estão na frente × tempo médio de atendimento ÷ pontos atendendo.
 * Sem histórico do dia, usa 5 minutos por pessoa.
 */
export function estimativaEspera(naFrente: number, mediaAtendimentoMin: number | null, pontosAtivos: number): number {
  const media = mediaAtendimentoMin && mediaAtendimentoMin > 0 ? mediaAtendimentoMin : 5;
  return Math.max(1, Math.round(((naFrente + 1) * media) / Math.max(1, pontosAtivos)));
}
