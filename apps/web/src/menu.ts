import { GRUPOS, TELAS, type Grupo, type Tela } from "@caixai/core";

/** Telas que já têm página nesta versão, e o caminho de cada uma. */
export const ROTAS_PRONTAS: Partial<Record<Tela, string>> = {
  pdv: "/pdv",
  balcao: "/balcao",
  totem: "/totem",
  equipe: "/equipe",
  ponto: "/ponto",
  folha: "/folha",
  vendas: "/vendas",
  fechamentos_caixa: "/fechamentos",
  pedidos: "/pedidos",
  forca_vendas: "/vendedor",
  mesas_comandas: "/mesas",
  cozinha: "/cozinha",
  delivery: "/delivery",
  loja_online: "/loja-online",
  ordens_servico: "/os",
  reparador: "/reparador",
  consultorio: "/consultorio",
  campo: "/campo",
  campo_despacho: "/campo/despacho",
  ficha_clientes: "/fichas",
  // a mais específica primeiro: /senhas/configurar exige senhas_config, não senhas
  senhas_config: "/senhas/configurar",
  senhas: "/senhas",
  agenda: "/agenda",
  // escola: as mais específicas primeiro
  escola_horario: "/escola/horario",
  escola_diario: "/escola/diario",
  escola_recados: "/escola/recados",
  escola: "/escola",
  contratos: "/contratos",
  relatorios: "/relatorios",
  canais: "/canais",
  contas_receber: "/receber",
  contas_pagar: "/pagar",
  fluxo_caixa: "/fluxo",
  notas: "/notas",
  empresa_lojas: "/empresa",
  produtos: "/produtos",
  veiculos: "/veiculos",
  estoque: "/estoque",
  clientes: "/clientes",
  fornecedores: "/fornecedores",
  usuarios_perfis: "/usuarios",
  terminais: "/terminais",
  perifericos: "/perifericos",
  config_pagamentos: "/pagamentos",
};

/**
 * Jeito de atender da loja (spec 82): o menu mostra as telas do jeito escolhido em Agenda › Configurar.
 * As outras continuam no perfil (o link direto abre); só saem do menu. Sem a configuração (sem a tela da agenda), nada sai.
 */
export function ocultasDoJeito(modo: "saude" | "beleza" | null | undefined): Tela[] {
  if (modo === undefined) return [];
  if (modo === "saude") return ["ordens_servico", "campo", "campo_despacho"];
  if (modo === "beleza") return ["consultorio", "ordens_servico", "campo", "campo_despacho"];
  return ["consultorio"];
}

export interface ItemMenu {
  tela: Tela;
  nome: string;
  caminho: string;
}

export interface GrupoMenu {
  grupo: Grupo;
  nome: string;
  itens: ItemMenu[];
}

/** Menu = telas que o usuário tem ∩ telas prontas, menos as que o dono escondeu, agrupadas. Grupo vazio some. */
export function montarMenu(telasDoUsuario: readonly string[], prontas: Partial<Record<Tela, string>> = ROTAS_PRONTAS, ocultas: readonly string[] = []): GrupoMenu[] {
  const fora = new Set(ocultas.filter((t) => t !== "empresa_lojas"));
  const tem = new Set(telasDoUsuario.filter((t) => !fora.has(t)));
  const grupos: GrupoMenu[] = [];
  for (const g of Object.keys(GRUPOS) as Grupo[]) {
    const itens: ItemMenu[] = [];
    for (const [tela, def] of Object.entries(TELAS) as [Tela, (typeof TELAS)[Tela]][]) {
      const caminho = prontas[tela];
      if (def.grupo === g && caminho && tem.has(tela)) itens.push({ tela, nome: def.nome, caminho });
    }
    if (itens.length) grupos.push({ grupo: g, nome: GRUPOS[g], itens });
  }
  return grupos;
}

/** Qual tela o caminho exige (para bloquear acesso direto pelo endereço). */
export function telaDoCaminho(caminho: string, prontas: Partial<Record<Tela, string>> = ROTAS_PRONTAS): Tela | null {
  for (const [tela, c] of Object.entries(prontas) as [Tela, string][]) if (caminho === c || caminho.startsWith(`${c}/`)) return tela;
  return null;
}
