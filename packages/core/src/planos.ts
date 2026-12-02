/**
 * Planos do Caixaí (spec 72 §2). Todo plano tem TODAS as funções; o plano limita porte e volume.
 * IA da casa: SEM limite em todos os planos (decisão do Lucas, 30/11).
 * A "verba do banco" (R$) é só repasse do custo da API NeXT (Pix, boleto, conciliação), sem lucro.
 * Fonte única: API (limites), landing (preços) e a tela "Meu plano e uso".
 */

export type PlanoId = "essencial" | "pro" | "avancado" | "empresa";

/** Recursos medidos por mês (zeram todo dia 1). */
export type RecursoMensal = "pix_banco" | "boletos";
/** Recursos de porte (contados agora). */
export type RecursoPorte = "lojas" | "caixas" | "usuarios" | "contas_banco" | "contas_conciliadas";
export type Recurso = RecursoMensal | RecursoPorte;

export interface Plano {
  id: PlanoId;
  nome: string;
  para: string;
  /** Centavos. */
  mensal: number;
  /** Centavos, à vista no ano (2 meses grátis). */
  anual: number;
  /** Verba embutida para o banco (centavos), só repasse. */
  verbaBanco: number;
  destaque: boolean;
  /** Infinity = sem limite. */
  limites: Record<Recurso, number>;
}

const SEM = Number.POSITIVE_INFINITY;

export const PLANOS: readonly Plano[] = [
  {
    id: "essencial",
    nome: "Essencial",
    para: "MEI e quem toca o negócio sozinho",
    mensal: 12990,
    anual: 129900,
    verbaBanco: 1000,
    destaque: false,
    limites: { lojas: 1, caixas: 1, usuarios: 3, contas_banco: 1, contas_conciliadas: 1, pix_banco: 550, boletos: 150 },
  },
  {
    id: "pro",
    nome: "Pro",
    para: "Loja com movimento e equipe",
    mensal: 34990,
    anual: 349900,
    verbaBanco: 2000,
    destaque: true,
    limites: { lojas: 1, caixas: 3, usuarios: 10, contas_banco: 2, contas_conciliadas: 2, pix_banco: 1100, boletos: 300 },
  },
  {
    id: "avancado",
    nome: "Avançado",
    para: "Loja grande ou até 3 lojas",
    mensal: 84990,
    anual: 849900,
    verbaBanco: 5000,
    destaque: false,
    limites: { lojas: 3, caixas: 10, usuarios: 30, contas_banco: 4, contas_conciliadas: 4, pix_banco: 2800, boletos: 750 },
  },
  {
    id: "empresa",
    nome: "Empresa",
    para: "Rede, atacado e alto volume",
    mensal: 129990,
    anual: 1299900,
    verbaBanco: 10000,
    destaque: false,
    limites: { lojas: SEM, caixas: SEM, usuarios: SEM, contas_banco: 8, contas_conciliadas: 8, pix_banco: 5600, boletos: 1500 },
  },
];

/**
 * Servidor exclusivo (spec 74): adicional por plano. Instalação só da empresa, horas de ajuste no mês, acesso de
 * leitura ao banco e chave de API. Vendido na Cakto como produto próprio (assinatura do plano com servidor, mensal ou
 * anual, sem teste grátis):
 * a compra paga cria a máquina sozinha. Centavos; horas por mês.
 */
export const SERVIDOR_EXCLUSIVO: Record<PlanoId, { mensal: number; total: number; totalAnual: number; horasAjuste: number; produtoCakto: string; oferta: string; ofertaAnual: string }> = {
  // total = plano mensal + servidor; totalAnual = 10x o total (os mesmos 2 meses grátis do plano anual)
  essencial: { mensal: 15000, total: 27990, totalAnual: 279900, horasAjuste: 4, produtoCakto: "93275fde-3c93-4829-9962-2f08f6ea3d75", oferta: "3czn7pq", ofertaAnual: "h9bhunf" },
  pro: { mensal: 25000, total: 59990, totalAnual: 599900, horasAjuste: 8, produtoCakto: "3a3a9608-3608-4395-a3f5-54b4388e9d1c", oferta: "8mwmcum", ofertaAnual: "3eb9tw9" },
  avancado: { mensal: 38000, total: 122990, totalAnual: 1229900, horasAjuste: 16, produtoCakto: "079195d6-aa07-4a2c-bd6f-79fb71a17234", oferta: "67htrip", ofertaAnual: "36zhkn2" },
  empresa: { mensal: 50000, total: 179990, totalAnual: 1799900, horasAjuste: 30, produtoCakto: "4b3a39d3-af35-4a6e-a457-595c81f321dc", oferta: "d3qddsf", ofertaAnual: "3ezvueu" },
};

/** Plano do produto "plano + servidor exclusivo" da Cakto (null se não for um deles). */
export function planoExclusivoDoProduto(produtoCakto: string | null | undefined): PlanoId | null {
  return (Object.entries(SERVIDOR_EXCLUSIVO).find(([, v]) => v.produtoCakto === produtoCakto)?.[0] as PlanoId | undefined) ?? null;
}

/** Planos antigos que ainda podem estar gravados em `tenant.plano`. */
const APELIDOS: Record<string, PlanoId> = { negocio: "pro" };

/** Plano pelo id gravado (aceita os antigos). null = sem plano/teste (sem limite: o caixa instalado e os testes). */
export function planoDe(id: string | null | undefined): Plano | null {
  if (!id) return null;
  const real = APELIDOS[id] ?? id;
  return PLANOS.find((p) => p.id === real) ?? null;
}

export const NOME_RECURSO: Record<Recurso, string> = {
  lojas: "lojas",
  caixas: "caixas",
  usuarios: "usuários",
  contas_banco: "contas bancárias",
  contas_conciliadas: "contas conciliadas",
  pix_banco: "Pix pelo banco no mês",
  boletos: "boletos no mês",
};

/** O plano de cima (para o botão "mudar de plano"). */
export function planoAcima(id: PlanoId | null): Plano | null {
  const i = PLANOS.findIndex((p) => p.id === id);
  return i >= 0 && i < PLANOS.length - 1 ? PLANOS[i + 1]! : null;
}

/** Mês de referência (AAAA-MM) no fuso de Brasília. */
export function mesReferencia(agoraMs: number): string {
  const d = new Date(agoraMs - 3 * 3_600_000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** Situação de um medidor: livre, aviso (≥ 80%) ou esgotado (≥ 100%). */
export function situacaoUso(usado: number, limite: number): "livre" | "aviso" | "esgotado" {
  if (!Number.isFinite(limite)) return "livre";
  if (usado >= limite) return "esgotado";
  if (usado >= limite * 0.8) return "aviso";
  return "livre";
}

/** Pacote extra pré-pago (spec 72 §2.3): produto avulso na Cakto; o webhook credita; vale 12 meses. */
export interface PacoteExtra {
  id: string;
  nome: string;
  recurso: RecursoMensal;
  quantidade: number;
  /** Centavos. */
  preco: number;
  /** Produto da Cakto (UUID) que o webhook reconhece. */
  produtoCakto: string;
  /** Link de pagamento (oferta padrão). */
  checkout: string;
}

export const PACOTES: readonly PacoteExtra[] = [
  { id: "pix_2000", nome: "+2.000 Pix pelo banco", recurso: "pix_banco", quantidade: 2000, preco: 4990, produtoCakto: "a76613a7-1241-4667-90ed-247616702a7c", checkout: "https://pay.cakto.com.br/323xq43" },
  { id: "pix_10000", nome: "+10.000 Pix pelo banco", recurso: "pix_banco", quantidade: 10000, preco: 19990, produtoCakto: "4ac9fb3d-41b6-43ce-98ad-ce492dc8e5cc", checkout: "https://pay.cakto.com.br/3cyzrkx" },
  { id: "boletos_200", nome: "+200 boletos", recurso: "boletos", quantidade: 200, preco: 3990, produtoCakto: "6378c99d-dfef-499b-b87f-a8e648b71baa", checkout: "https://pay.cakto.com.br/38mpewr" },
];

export const VALIDADE_PACOTE_DIAS = 365;

export function pacoteDoProduto(produtoCakto: string | null | undefined): PacoteExtra | null {
  return PACOTES.find((p) => p.produtoCakto === produtoCakto) ?? null;
}

/** Ofertas da Cakto de cada plano (o código do link pay.cakto.com.br/<oferta>); usadas pelo checkout transparente e pela landing. */
export const OFERTAS_PLANO: Record<PlanoId, { mensal: string; anual: string }> = {
  essencial: { mensal: "copquj9", anual: "is27evt" },
  pro: { mensal: "32xg2tb", anual: "hatkgov" },
  avancado: { mensal: "cntjwbv", anual: "9j4j6ub" },
  empresa: { mensal: "3d95npf", anual: "bjnw5kg" },
};
