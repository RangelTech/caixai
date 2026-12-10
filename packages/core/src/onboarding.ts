/**
 * Onboarding e teste grátis (spec 89). Regras puras, iguais na API e na tela:
 *  - ramos do negócio, sugestão do ramo pela atividade (CNAE) do CNPJ;
 *  - perguntas de cada ramo e quais telas elas ligam; telas que ficam fora do menu;
 *  - primeiros passos de cada ramo;
 *  - normalização de e-mail para a trava do teste grátis (+tag e pontos do Gmail);
 *  - prazo e cota do teste.
 */
import { TODAS_TELAS, type Tela } from "./permissoes/telas.js";

export const RAMOS_ONBOARDING = ["food", "mercado", "atacado", "moda", "farmacia", "auto", "clinica", "beleza", "academia", "eletronicos", "campo", "escola", "outro"] as const;
export type RamoOnboarding = (typeof RAMOS_ONBOARDING)[number];

export const NOME_RAMO: Record<RamoOnboarding, string> = {
  food: "Restaurante, lanchonete e delivery",
  mercado: "Mercado e mercearia",
  atacado: "Atacado e distribuidora",
  moda: "Roupas e calçados",
  farmacia: "Farmácia",
  auto: "Oficina, autopeças e veículos",
  clinica: "Clínica e consultório",
  beleza: "Salão, barbearia e estética",
  academia: "Academia e estúdio",
  eletronicos: "Eletrônicos e assistência",
  campo: "Serviços na casa do cliente",
  escola: "Escola, faculdade e cursos",
  outro: "Outro tipo de negócio",
};

/** Começo da atividade (CNAE, só números) → ramo. Sem par: não sugere. */
const CNAE_RAMO: [string, RamoOnboarding][] = [
  ["5611", "food"], ["5612", "food"], ["5620", "food"], ["1091", "food"],
  ["4711", "mercado"], ["4712", "mercado"], ["4721", "mercado"], ["4722", "mercado"], ["4723", "mercado"], ["4724", "mercado"], ["4729", "mercado"],
  ["4631", "atacado"], ["4632", "atacado"], ["4633", "atacado"], ["4634", "atacado"], ["4635", "atacado"], ["4637", "atacado"], ["4639", "atacado"], ["4691", "atacado"], ["4693", "atacado"],
  ["4781", "moda"], ["4782", "moda"], ["4755", "moda"],
  ["4771", "farmacia"],
  ["4511", "auto"], ["4520", "auto"], ["4530", "auto"], ["4541", "auto"], ["4543", "auto"],
  ["8610", "clinica"], ["8630", "clinica"], ["8640", "clinica"], ["8650", "clinica"], ["7500", "clinica"],
  ["9602", "beleza"],
  ["9313", "academia"], ["8591", "academia"],
  // educação: infantil, fundamental, médio, superior, técnico, idiomas, arte e cursos livres
  ["8511", "escola"], ["8512", "escola"], ["8513", "escola"], ["8520", "escola"], ["8531", "escola"], ["8532", "escola"], ["8533", "escola"], ["8541", "escola"], ["8542", "escola"], ["8592", "escola"], ["8593", "escola"], ["8599", "escola"],
  ["4751", "eletronicos"], ["4752", "eletronicos"], ["4753", "eletronicos"], ["9511", "eletronicos"], ["9512", "eletronicos"], ["9521", "eletronicos"],
  ["4321", "campo"], ["4322", "campo"], ["8121", "campo"], ["4329", "campo"], ["4330", "campo"],
];

export function ramoDoCnae(cnae: string | null | undefined): RamoOnboarding | null {
  const d = (cnae ?? "").replace(/\D/g, "");
  if (d.length < 4) return null;
  return CNAE_RAMO.find(([p]) => d.startsWith(p))?.[1] ?? null;
}

export interface PerguntaRamo {
  id: string;
  texto: string;
  /** Telas que o "sim" liga. */
  liga: Tela[];
}

/** Duas ou três perguntas de sim/não por ramo (spec 89 §3.2 passo 6). */
export const PERGUNTAS_RAMO: Record<RamoOnboarding, PerguntaRamo[]> = {
  food: [
    { id: "mesas", texto: "Atende em mesas?", liga: ["mesas_comandas"] },
    { id: "delivery", texto: "Faz delivery?", liga: ["delivery", "loja_online"] },
    { id: "senha", texto: "Chama o cliente por senha no balcão?", liga: ["senhas", "senhas_config"] },
  ],
  mercado: [
    { id: "fiado", texto: "Vende fiado (crediário)?", liga: ["contas_receber"] },
    { id: "delivery", texto: "Entrega em casa?", liga: ["delivery", "pedidos"] },
  ],
  atacado: [
    { id: "vendedores", texto: "Tem vendedores na rua?", liga: ["forca_vendas", "pedidos_equipe"] },
    { id: "boleto", texto: "Vende para empresas com boleto?", liga: ["contas_receber"] },
  ],
  moda: [
    { id: "loja_online", texto: "Quer vender também pela internet?", liga: ["loja_online"] },
    { id: "fiado", texto: "Vende no crediário?", liga: ["contas_receber"] },
  ],
  farmacia: [{ id: "delivery", texto: "Entrega em casa?", liga: ["delivery"] }],
  auto: [
    { id: "os", texto: "Faz serviço (ordem de serviço)?", liga: ["ordens_servico", "reparador"] },
    { id: "veiculos", texto: "Vende veículos?", liga: ["veiculos"] },
  ],
  clinica: [
    { id: "agenda", texto: "Atende com hora marcada?", liga: ["agenda", "agenda_equipe"] },
    { id: "senha", texto: "Chama o paciente pelo painel?", liga: ["senhas", "senhas_config"] },
  ],
  beleza: [
    { id: "agenda", texto: "Atende com hora marcada?", liga: ["agenda", "agenda_equipe"] },
    { id: "equipe", texto: "Tem mais de um profissional?", liga: ["equipe"] },
  ],
  academia: [
    { id: "agenda", texto: "Tem aulas com horário marcado?", liga: ["agenda"] },
    { id: "ponto", texto: "Quer o ponto da equipe?", liga: ["ponto"] },
  ],
  eletronicos: [
    { id: "os", texto: "Faz conserto (ordem de serviço)?", liga: ["ordens_servico"] },
    { id: "loja_online", texto: "Quer vender pela internet?", liga: ["loja_online"] },
  ],
  campo: [
    { id: "despacho", texto: "Tem técnicos indo à casa do cliente?", liga: ["campo", "campo_despacho"] },
    { id: "agenda", texto: "Marca horário com o cliente?", liga: ["agenda"] },
  ],
  escola: [
    { id: "reunioes", texto: "Quer que os alunos marquem reunião pela agenda?", liga: ["agenda"] },
    { id: "loja_online", texto: "Vende material ou uniforme pela internet?", liga: ["loja_online"] },
  ],
  outro: [],
};

/** Telas que todo negócio vê no começo. */
const BASE: Tela[] = ["vendas", "clientes", "produtos", "estoque", "contas_receber", "contas_pagar", "fluxo_caixa", "relatorios", "ia", "canais", "empresa_lojas", "usuarios_perfis", "terminais", "config_pagamentos", "assinatura", "equipe"];

/** Telas de cada ramo, independentes das respostas. */
const DO_RAMO: Record<RamoOnboarding, Tela[]> = {
  food: ["pdv", "caixa_sessao", "fechamentos_caixa", "cozinha", "pedidos", "notas", "config_fiscal", "perifericos"],
  mercado: ["pdv", "caixa_sessao", "fechamentos_caixa", "fornecedores", "etiquetas", "notas", "config_fiscal", "perifericos"],
  atacado: ["pdv", "pedidos", "fornecedores", "notas", "config_fiscal"],
  moda: ["pdv", "caixa_sessao", "fechamentos_caixa", "etiquetas", "notas", "config_fiscal", "perifericos"],
  farmacia: ["pdv", "balcao", "caixa_sessao", "fechamentos_caixa", "fornecedores", "notas", "config_fiscal", "perifericos"],
  auto: ["pdv", "fornecedores", "notas", "config_fiscal"],
  clinica: ["consultorio", "ficha_clientes", "notas", "config_fiscal"],
  beleza: ["pdv", "ficha_clientes", "notas", "config_fiscal"],
  academia: ["notas", "config_fiscal", "perifericos"],
  eletronicos: ["pdv", "notas", "config_fiscal"],
  campo: ["notas", "config_fiscal"],
  escola: ["escola", "escola_horario", "escola_diario", "escola_recados", "notas", "config_fiscal"],
  outro: ["pdv", "caixa_sessao", "notas", "config_fiscal", "pedidos"],
};

/** Perfil sem CNPJ (CPF): sem nota fiscal de produto (NFC-e e NF-e exigem CNPJ e IE). */
const SEM_CNPJ_TIRA: Tela[] = ["notas", "config_fiscal"];

/** Telas visíveis no menu depois do onboarding. */
export function telasVisiveisDoOnboarding(ramo: RamoOnboarding, respostas: Record<string, boolean>, perfil: "pessoa" | "empresa"): Tela[] {
  const v = new Set<Tela>([...BASE, ...DO_RAMO[ramo]]);
  for (const p of PERGUNTAS_RAMO[ramo]) if (respostas[p.id]) for (const t of p.liga) v.add(t);
  if (perfil === "pessoa") for (const t of SEM_CNPJ_TIRA) v.delete(t);
  return TODAS_TELAS.filter((t) => v.has(t));
}

/** O que vai para `tenant.telas_ocultas` (o menu esconde; o acesso pelo perfil continua). */
export function telasOcultasDoOnboarding(ramo: RamoOnboarding, respostas: Record<string, boolean>, perfil: "pessoa" | "empresa"): Tela[] {
  const v = new Set(telasVisiveisDoOnboarding(ramo, respostas, perfil));
  return TODAS_TELAS.filter((t) => !v.has(t));
}

export interface PassoInicial {
  id: string;
  titulo: string;
  caminho: string;
}

/** Primeiros passos do ramo (aparecem no Início). */
export function primeirosPassosDoRamo(ramo: RamoOnboarding, respostas: Record<string, boolean>): PassoInicial[] {
  const p: PassoInicial[] = [{ id: "dados_loja", titulo: "Dados da loja", caminho: "/empresa" }];
  const add = (id: string, titulo: string, caminho: string) => p.push({ id, titulo, caminho });
  if (ramo === "escola") {
    add("escola_cadastros", "Cadastrar o ano letivo, as turmas e os professores", "/escola/cadastros");
    add("escola_avaliacao", "Escolher nota ou conceito", "/escola/avaliacao");
    add("escola_horario", "Gerar o horário de aula", "/escola/horario");
    add("escola_matricula", "Matricular os alunos", "/escola");
  } else if (["clinica", "beleza", "academia"].includes(ramo)) add("servicos", "Cadastrar os serviços e os horários", "/agenda");
  else add("produtos", ramo === "food" ? "Cadastrar o cardápio" : "Cadastrar os produtos", "/produtos");
  if (ramo === "food" && respostas.mesas) add("mesas", "Montar as mesas", "/mesas");
  if (ramo === "food") add("cozinha", "Ligar a impressora da cozinha", "/perifericos");
  if (respostas.delivery) add("delivery", "Publicar o link de delivery", "/delivery");
  if (respostas.agenda) add("agenda", "Publicar o link de agendamento", "/agenda");
  if (respostas.os) add("os", "Abrir a primeira ordem de serviço", "/os");
  if (["food", "mercado", "moda", "farmacia", "outro"].includes(ramo)) add("primeira_venda", "Fazer a primeira venda", "/pdv");
  add("pix", "Cadastrar a chave Pix da loja", "/pagamentos");
  add("socio", "Pedir algo ao Sócio", "/ia");
  return p;
}

// ---------------- teste grátis ----------------

export const DIAS_TESTE_GRATIS = 3;

/** Cota do Sócio no teste grátis (spec 89 §4.2, aprovada pelo Lucas). */
export const COTA_TESTE = { socioPedidosDia: 30, tarefasAgente: 1, vozMinutosDia: 10 } as const;

const PROVEDORES_SEM_PONTO = new Set(["gmail.com", "googlemail.com"]);
const DESCARTAVEIS = new Set([
  "mailinator.com", "guerrillamail.com", "10minutemail.com", "tempmail.com", "temp-mail.org", "yopmail.com", "trashmail.com",
  "sharklasers.com", "getnada.com", "dispostable.com", "maildrop.cc", "fakeinbox.com", "throwawaymail.com", "emailondeck.com",
  "mohmal.com", "mintemail.com", "tempr.email", "discard.email", "burnermail.io", "moakt.com",
]);

/** E-mail canônico para a trava (um teste por pessoa): minúsculo, sem +tag; no Gmail, sem pontos e googlemail = gmail. */
export function emailCanonico(email: string): string {
  const e = email.trim().toLowerCase();
  const at = e.lastIndexOf("@");
  if (at < 1) return e;
  let local = e.slice(0, at).split("+")[0]!;
  let dominio = e.slice(at + 1);
  if (PROVEDORES_SEM_PONTO.has(dominio)) {
    local = local.replace(/\./g, "");
    dominio = "gmail.com";
  }
  return `${local}@${dominio}`;
}

export function emailDescartavel(email: string): boolean {
  const dominio = email.trim().toLowerCase().split("@")[1] ?? "";
  return DESCARTAVEIS.has(dominio);
}

/** Telefone canônico (só dígitos, com 55): (62) 98561-3482 e +55 62 985613482 viram o mesmo. */
export function telefoneCanonico(tel: string): string {
  const d = tel.replace(/\D/g, "");
  return d.length === 10 || d.length === 11 ? `55${d}` : d;
}
