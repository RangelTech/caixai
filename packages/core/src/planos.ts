/**
 * Planos do Gesthor (spec 72 §2). Todo plano tem TODAS as funções; o plano limita porte e volume.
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
    para: "Loja grande ou até 2 lojas",
    mensal: 84990,
    anual: 849900,
    verbaBanco: 5000,
    destaque: false,
    // limite global (02/12/2026): 2 lojas e 5 caixas somados; passou, loja adicional a 80% do plano
    limites: { lojas: 2, caixas: 5, usuarios: 30, contas_banco: 4, contas_conciliadas: 4, pix_banco: 2800, boletos: 750 },
  },
  {
    id: "empresa",
    nome: "Empresa",
    para: "Rede, atacado e alto volume",
    mensal: 129990,
    anual: 1299900,
    verbaBanco: 10000,
    destaque: false,
    // limite global (02/12/2026): 2 lojas e 10 caixas somados; rede maior paga loja adicional (80% do plano por loja)
    limites: { lojas: 2, caixas: 10, usuarios: SEM, contas_banco: 8, contas_conciliadas: 8, pix_banco: 5600, boletos: 1500 },
  },
];

/**
 * Loja adicional (02/12/2026): passou do limite de lojas ou caixas do plano, cada loja a mais custa 80% do plano por mês
 * (no anual, 80% do anual). Cada uma libera 1 loja e os caixas dela. Vendida na Cakto como assinatura própria por plano.
 */
export const LOJA_ADICIONAL: Record<PlanoId, { mensal: number; anual: number; caixas: number; produtoCakto: string | null; oferta: string | null; ofertaAnual: string | null }> = {
  essencial: { mensal: 10392, anual: 103920, caixas: 1, produtoCakto: "aeb3f3e1-f131-460b-afd1-522e759262aa", oferta: "8ks9n2r", ofertaAnual: "3do4gwg" },
  pro: { mensal: 27992, anual: 279920, caixas: 3, produtoCakto: "fb0e99b3-a4c8-47d0-820d-418edeb7acd1", oferta: "sgztvjt", ofertaAnual: "39vo38w" },
  avancado: { mensal: 67992, anual: 679920, caixas: 3, produtoCakto: "46b46060-0295-444b-9385-531c71bc8ea5", oferta: "zmj9cp6", ofertaAnual: "38wvzth" },
  empresa: { mensal: 103992, anual: 1039920, caixas: 5, produtoCakto: "b85b3136-29ce-43e9-9bdf-98e6265f19d6", oferta: "3g2eftk", ofertaAnual: "3boqtj4" },
};

/**
 * Desconto de rede (02/12/2026): da 10ª loja em diante (contando as do plano), cada loja adicional custa 40% do plano
 * (60% de desconto na mensalidade). Mesmo produto da Cakto da loja adicional, outra oferta: o webhook não muda.
 */
export const DESCONTO_REDE = { aPartirDaLoja: 10, percentualDoPlano: 40 } as const;
export const LOJA_ADICIONAL_REDE: Record<PlanoId, { mensal: number; anual: number; oferta: string; ofertaAnual: string }> = {
  essencial: { mensal: 5196, anual: 51960, oferta: "j56jjgk", ofertaAnual: "32ircc9" },
  pro: { mensal: 13996, anual: 139960, oferta: "di75fx9", ofertaAnual: "4du9pz6" },
  avancado: { mensal: 33996, anual: 339960, oferta: "dfpjm9x", ofertaAnual: "jhpnt5d" },
  empresa: { mensal: 51996, anual: 519960, oferta: "puvj6r8", ofertaAnual: "678rbii" },
};

/** Preço da próxima loja adicional: quem já tem `adicionais` e vai contratar mais uma. Da 10ª loja em diante, preço de rede. */
export function proximaLojaAdicional(plano: Plano, adicionais: number): { mensal: number; anual: number; caixas: number; oferta: string | null; ofertaAnual: string | null; rede: boolean } {
  const numeroDaLoja = plano.limites.lojas + Math.max(0, Math.floor(adicionais)) + 1;
  const base = LOJA_ADICIONAL[plano.id];
  if (numeroDaLoja >= DESCONTO_REDE.aPartirDaLoja) return { ...LOJA_ADICIONAL_REDE[plano.id], caixas: base.caixas, rede: true };
  return { mensal: base.mensal, anual: base.anual, caixas: base.caixas, oferta: base.oferta, ofertaAnual: base.ofertaAnual, rede: false };
}

/** Mensalidade total de uma rede com `lojas` lojas (plano + lojas adicionais, com o desconto de rede). Centavos. */
export function mensalidadeRede(plano: Plano, lojas: number): number {
  let total = plano.mensal;
  for (let n = plano.limites.lojas + 1; n <= lojas; n++) total += n >= DESCONTO_REDE.aPartirDaLoja ? LOJA_ADICIONAL_REDE[plano.id].mensal : LOJA_ADICIONAL[plano.id].mensal;
  return total;
}

/** Produto e ofertas da implantação na Cakto (R$ 500, 750 e 1.000 por local). */
export const IMPLANTACAO_CAKTO = { produto: "a6fd7f14-46ab-4372-a7ad-6ac1e86efb93", ofertas: { 50000: "wt22ewu", 75000: "6ep5a9g", 100000: "qwkjtm7" } as Record<number, string> };

/** Implantação (uso interno, não vai na landing): piso por local físico; o valor real é orçado por cliente (caixas, balanças, migração, deslocamento). Essencial e Pro podem se implantar sozinhos, sem custo. */
export const IMPLANTACAO: Record<PlanoId, { porLocal: number; autoImplantacao: boolean }> = {
  essencial: { porLocal: 50000, autoImplantacao: true },
  pro: { porLocal: 50000, autoImplantacao: true },
  avancado: { porLocal: 75000, autoImplantacao: false },
  empresa: { porLocal: 100000, autoImplantacao: false },
};

/** Limite de porte com as lojas adicionais contratadas. */
export function limitesComAdicionais(plano: Plano, adicionais: number): Record<Recurso, number> {
  const n = Math.max(0, Math.floor(adicionais));
  return { ...plano.limites, lojas: plano.limites.lojas + n, caixas: plano.limites.caixas + n * LOJA_ADICIONAL[plano.id].caixas };
}

/** Plano da loja adicional pelo produto da Cakto (null se não for um deles). */
export function planoAdicionalDoProduto(produtoCakto: string | null | undefined): PlanoId | null {
  return (Object.entries(LOJA_ADICIONAL).find(([, v]) => v.produtoCakto && v.produtoCakto === produtoCakto)?.[0] as PlanoId | undefined) ?? null;
}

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
/**
 * Teste grátis com cartão (spec 89 §2.1): oferta mensal com 3 dias de teste na Cakto; no 4º dia o cartão é cobrado.
 * Vazio = ainda não criada (o botão "testar com cartão" não aparece).
 */
/** Criadas na Cakto em 09/12/2026 (oferta mensal com trial_days = 3, não padrão; checkout conferido). */
export const OFERTAS_TESTE_CARTAO: Record<PlanoId, string | null> = { essencial: "6fk89bo", pro: "6cthk3k", avancado: "33qwjia", empresa: "nzyxyxj" };

export const OFERTAS_PLANO: Record<PlanoId, { mensal: string; anual: string }> = {
  essencial: { mensal: "copquj9", anual: "is27evt" },
  pro: { mensal: "32xg2tb", anual: "hatkgov" },
  avancado: { mensal: "cntjwbv", anual: "9j4j6ub" },
  empresa: { mensal: "3d95npf", anual: "bjnw5kg" },
};
