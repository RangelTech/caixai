/**
 * Onboarding com o Sócio (spec 94 §6): o sistema ficou grande; o cliente não pode cair de paraquedas nele.
 *  - módulos do dia a dia por ramo (cada um liga um grupo de telas): "dia a dia", "experimentar" ou "agora não";
 *  - checklist "Montar com o Sócio": o básico para o negócio ficar pronto, cada item com o pedido pronto para o Sócio,
 *    o caminho para fazer sozinho e o tutorial;
 *  - tutoriais por tarefa (a central "Aprender", spec 94 §7).
 * Regras puras: a tela, a API e o Sócio usam a mesma fonte.
 */
import type { Tela } from "./permissoes/telas.js";
import type { RamoOnboarding } from "./onboarding.js";

export type UsoModulo = "dia_a_dia" | "experimentar" | "nao";
export const USOS_MODULO = ["dia_a_dia", "experimentar", "nao"] as const;

export interface Modulo {
  id: string;
  nome: string;
  /** o problema que ele resolve, na língua do dono */
  resolve: string;
  telas: Tela[];
  /** módulo sem o qual o ramo não funciona: não dá para marcar "agora não" */
  essencial?: boolean;
}

const M = {
  caixa: { id: "caixa", nome: "Caixa", resolve: "Vender rápido, com a maquininha que você já tem, até sem internet.", telas: ["pdv", "caixa_sessao", "fechamentos_caixa", "perifericos"] },
  nota: { id: "nota", nome: "Nota fiscal", resolve: "A nota sai sozinha na venda, sem pagar emissor à parte.", telas: ["notas", "config_fiscal"] },
  estoque: { id: "estoque", nome: "Estoque", resolve: "Saber o que tem, o que está acabando e o que comprar.", telas: ["estoque", "fornecedores", "etiquetas"] },
  financeiro: { id: "financeiro", nome: "Contas e lucro", resolve: "O que entra, o que sai e se sobrou, em reais.", telas: ["contas_receber", "contas_pagar", "fluxo_caixa", "relatorios"] },
  whatsapp: { id: "whatsapp", nome: "WhatsApp com o Sócio", resolve: "O Sócio responde o cliente, faz o pedido e manda o Pix.", telas: ["canais"] },
  loja_online: { id: "loja_online", nome: "Loja online", resolve: "Vender pela internet com a sua marca, enquanto você dorme.", telas: ["loja_online"] },
  delivery: { id: "delivery", nome: "Delivery", resolve: "Pedido pelo seu link, sem marketplace ficando com parte.", telas: ["delivery", "pedidos"] },
  mesas: { id: "mesas", nome: "Mesas e comandas", resolve: "Garçom no celular, pedido certo na cozinha.", telas: ["mesas_comandas", "cozinha"] },
  totem: { id: "totem", nome: "Totem de autoatendimento", resolve: "O cliente escolhe e paga sozinho, no Pix ou no cartão, sem fila no caixa.", telas: ["totem"] },
  senhas: { id: "senhas", nome: "Senha e chamada", resolve: "Fila organizada no balcão, com painel na TV.", telas: ["senhas", "senhas_config"] },
  agenda: { id: "agenda", nome: "Agenda", resolve: "O cliente marca sozinho pelo link e recebe o lembrete.", telas: ["agenda", "agenda_equipe"] },
  os: { id: "os", nome: "Ordem de serviço", resolve: "Orçamento aprovado pelo WhatsApp e serviço sob controle.", telas: ["ordens_servico", "reparador"] },
  equipe: { id: "equipe", nome: "Equipe e ponto", resolve: "Quem trabalha, quando e quanto ganha de comissão.", telas: ["equipe", "ponto"] },
  vendedores: { id: "vendedores", nome: "Vendedores na rua", resolve: "Pedido do vendedor chega na hora, com a tabela de preço certa.", telas: ["forca_vendas", "pedidos_equipe"] },
  contratos: { id: "contratos", nome: "Contratos", resolve: "O Sócio escreve, o cliente assina pelo celular.", telas: ["contratos", "contratos_assinar"] },
  clinica: { id: "clinica", nome: "Consultório", resolve: "Prontuário digital e paciente que não falta.", telas: ["consultorio", "ficha_clientes"] },
  ficha: { id: "ficha", nome: "Ficha do cliente", resolve: "Histórico de cada cliente na mão, sem caderno.", telas: ["ficha_clientes"] },
  campo: { id: "campo", nome: "Equipe na rua", resolve: "A OS vai para o celular do técnico, com rota e assinatura.", telas: ["campo", "campo_despacho"] },
  veiculos: { id: "veiculos", nome: "Venda de veículos", resolve: "Estoque de carros, FIPE e proposta num lugar só.", telas: ["veiculos"] },
  escola: { id: "escola", nome: "Secretaria e turmas", resolve: "Matrícula, turmas, horário e mensalidade sem papel.", telas: ["escola", "escola_horario"] },
  diario: { id: "diario", nome: "Diário e família", resolve: "Professor lança no celular e a família acompanha.", telas: ["escola_diario", "escola_recados"] },
} satisfies Record<string, Modulo>;

const ess = (m: Modulo): Modulo => ({ ...m, essencial: true });

/** Módulos que cada ramo pode usar, na ordem em que aparecem. */
export const MODULOS_RAMO: Record<RamoOnboarding, Modulo[]> = {
  food: [ess(M.caixa), M.mesas, M.delivery, M.senhas, M.totem, M.whatsapp, M.nota, M.estoque, M.financeiro, M.equipe],
  mercado: [ess(M.caixa), M.estoque, M.nota, M.financeiro, M.whatsapp, M.delivery, M.loja_online, M.totem, M.equipe],
  atacado: [ess(M.caixa), M.vendedores, M.estoque, M.nota, M.financeiro, M.whatsapp, M.loja_online],
  moda: [ess(M.caixa), M.estoque, M.loja_online, M.whatsapp, M.nota, M.financeiro, M.totem, M.equipe],
  farmacia: [ess(M.caixa), M.estoque, M.nota, M.delivery, M.whatsapp, M.financeiro, M.totem],
  auto: [ess(M.os), M.caixa, M.estoque, M.veiculos, M.whatsapp, M.nota, M.financeiro, M.contratos],
  clinica: [ess(M.agenda), M.clinica, M.whatsapp, M.financeiro, M.nota, M.senhas, M.contratos],
  beleza: [ess(M.agenda), M.caixa, M.ficha, M.equipe, M.whatsapp, M.financeiro, M.nota],
  academia: [ess(M.financeiro), M.agenda, M.whatsapp, M.equipe, M.caixa, M.nota, M.contratos],
  eletronicos: [ess(M.os), M.caixa, M.estoque, M.loja_online, M.whatsapp, M.nota, M.financeiro, M.totem],
  campo: [ess(M.campo), M.agenda, M.whatsapp, M.financeiro, M.nota, M.contratos],
  escola: [ess(M.escola), M.diario, M.financeiro, M.whatsapp, M.agenda, M.contratos, M.loja_online],
  outro: [ess(M.caixa), M.estoque, M.financeiro, M.whatsapp, M.nota, M.loja_online, M.agenda, M.os, M.contratos],
};

/** Sugestão de uso de cada módulo a partir das respostas do ramo (o dono só confirma). */
export function usoSugerido(ramo: RamoOnboarding, respostas: Record<string, boolean>): Record<string, UsoModulo> {
  const r: Record<string, UsoModulo> = {};
  const liga: Record<string, string> = { mesas: "mesas", delivery: "delivery", senha: "senhas", loja_online: "loja_online", os: "os", agenda: "agenda", vendedores: "vendedores", despacho: "campo", veiculos: "veiculos", equipe: "equipe", ponto: "equipe" };
  const ligadosPelaResposta = new Set(Object.entries(respostas).filter(([, v]) => v).map(([k]) => liga[k]).filter(Boolean));
  const perguntados = new Set(Object.keys(respostas).map((k) => liga[k]).filter(Boolean));
  for (const m of MODULOS_RAMO[ramo]) {
    if (m.essencial || ligadosPelaResposta.has(m.id)) r[m.id] = "dia_a_dia";
    else if (perguntados.has(m.id)) r[m.id] = "nao";
    else if (["nota", "financeiro", "whatsapp"].includes(m.id)) r[m.id] = "dia_a_dia";
    else if (m.id === "totem") r[m.id] = "nao"; // equipamento à parte: só liga quem tem
    else r[m.id] = "experimentar";
  }
  return r;
}

/**
 * Aplica os módulos sobre as telas visíveis do onboarding: "agora não" tira do menu as telas do módulo (menos as que
 * outro módulo em uso também precisa); "dia a dia" e "experimentar" garantem as telas no menu.
 */
export function aplicarModulos(visiveis: readonly Tela[], ramo: RamoOnboarding, usos: Record<string, UsoModulo>): Tela[] {
  const v = new Set<Tela>(visiveis);
  const mods = MODULOS_RAMO[ramo];
  const usados = new Set<Tela>();
  for (const m of mods) if ((m.essencial ? "dia_a_dia" : usos[m.id] ?? "experimentar") !== "nao") for (const t of m.telas) usados.add(t);
  for (const m of mods) {
    const uso = m.essencial ? "dia_a_dia" : usos[m.id] ?? "experimentar";
    if (uso === "nao") {
      for (const t of m.telas) if (!usados.has(t)) v.delete(t);
    } else {
      for (const t of m.telas) v.add(t);
    }
  }
  return [...v];
}

// ---------------- checklist "Montar com o Sócio" ----------------

/** O que a API sabe da empresa para dizer se um item já está feito. */
export interface SinaisMontagem {
  produtos: number;
  pix: boolean;
  logo: boolean;
  loja_online: boolean;
  whatsapp: boolean;
  mesas: number;
  agenda: boolean;
  turmas: number;
  vendas: number;
  os: number;
}

export interface ItemMontagem {
  id: string;
  titulo: string;
  /** por que importa (uma linha) */
  porque: string;
  /** pedido pronto para o Sócio fazer junto */
  pedido_socio: string;
  /** onde fazer sozinho */
  caminho: string;
  tutorial: string;
  feito: boolean;
}

export function checklistMontagem(ramo: RamoOnboarding, usos: Record<string, UsoModulo>, s: SinaisMontagem): ItemMontagem[] {
  const usa = (id: string) => {
    const m = MODULOS_RAMO[ramo].find((x) => x.id === id);
    return !!m && (m.essencial || (usos[id] ?? "experimentar") !== "nao");
  };
  const itens: ItemMontagem[] = [];
  const add = (i: Omit<ItemMontagem, "feito">, feito: boolean) => itens.push({ ...i, feito });
  add({ id: "logo", titulo: "Pôr a sua logo", porque: "Ela aparece no recibo, na loja online e no WhatsApp.", pedido_socio: "Quero pôr a logo da minha empresa. Vou mandar a imagem.", caminho: "/empresa", tutorial: "logo" }, s.logo);
  if (ramo === "escola") {
    add({ id: "turmas", titulo: "Criar o ano letivo e as turmas", porque: "Tudo na escola parte das turmas.", pedido_socio: "Me ajude a criar o ano letivo e as turmas da escola. Vou te passar a lista.", caminho: "/escola/cadastros", tutorial: "turmas" }, s.turmas > 0);
  } else if (["clinica", "beleza", "academia"].includes(ramo)) {
    add({ id: "agenda", titulo: "Cadastrar os serviços e os horários", porque: "É o que o cliente vê no link para marcar.", pedido_socio: "Cadastre meus serviços com preço e duração e monte a agenda. Vou te passar a lista.", caminho: "/agenda", tutorial: "agenda" }, s.agenda);
  } else {
    add({ id: "produtos", titulo: ramo === "food" ? "Cadastrar o cardápio" : "Cadastrar os produtos", porque: "Sem produto não tem venda.", pedido_socio: ramo === "food" ? "Cadastre meu cardápio. Vou mandar uma foto do cardápio ou uma planilha." : ramo === "moda" ? "Cadastre meus produtos com tamanho e cor. Vou mandar uma planilha ou fotos das etiquetas." : "Cadastre meus produtos. Vou mandar uma planilha ou fotos.", caminho: "/produtos", tutorial: ramo === "moda" ? "produto_grade" : "produtos" }, s.produtos > 0);
  }
  add({ id: "pix", titulo: "Cadastrar a chave Pix", porque: "O cliente paga no QR e o dinheiro cai direto na sua conta.", pedido_socio: "Quero receber Pix pela minha chave. Me ajude a cadastrar.", caminho: "/pagamentos", tutorial: "pix" }, s.pix);
  if (ramo === "food" && usa("mesas")) add({ id: "mesas", titulo: "Montar as mesas", porque: "O garçom abre a comanda pelo número da mesa.", pedido_socio: "Crie as mesas do salão. Tenho __ mesas.", caminho: "/mesas", tutorial: "mesas" }, s.mesas > 0);
  if (usa("loja_online") || usa("delivery")) add({ id: "loja_online", titulo: ramo === "food" ? "Publicar o cardápio online" : "Pôr a loja online no ar", porque: "Vende pela internet com a sua marca, sem comissão.", pedido_socio: "Deixe minha loja online no ar com os meus produtos e a minha logo.", caminho: "/loja-online", tutorial: "loja_online" }, s.loja_online);
  if (usa("whatsapp")) add({ id: "whatsapp", titulo: "Conectar o WhatsApp", porque: "O Sócio responde o cliente e manda o Pix por você.", pedido_socio: "Quero conectar o WhatsApp da loja para você atender os clientes.", caminho: "/canais", tutorial: "whatsapp" }, s.whatsapp);
  if (usa("os")) add({ id: "os", titulo: "Abrir a primeira ordem de serviço", porque: "Para ver o caminho do orçamento à entrega.", pedido_socio: "Abra uma ordem de serviço de teste para eu ver como funciona.", caminho: "/os", tutorial: "os" }, s.os > 0);
  if (usa("caixa")) add({ id: "primeira_venda", titulo: "Fazer a primeira venda", porque: "Para ver o caixa funcionando de ponta a ponta.", pedido_socio: "Como eu faço a primeira venda no caixa?", caminho: "/pdv", tutorial: "primeira_venda" }, s.vendas > 0);
  return itens;
}

// ---------------- tutoriais (central "Aprender") ----------------

export interface Tutorial {
  id: string;
  titulo: string;
  /** ramos em que ele aparece primeiro (vazio = todos) */
  ramos: RamoOnboarding[];
  passos: string[];
  caminho: string;
  /** artigo da Central de Ajuda com os prints e o PowerPoint (abre em /ajuda/<guia>) */
  guia?: string;
}

export const TUTORIAIS: Tutorial[] = [
  { id: "logo", guia: "guia-primeiros-passos-com-o-socio", titulo: "Pôr a logo da empresa", ramos: [], caminho: "/empresa", passos: ["Abra Empresa.", "Toque na logo (ou no quadrado vazio) e escolha a imagem.", "Pronto: ela já sai no recibo, na loja online e nas mensagens."] },
  { id: "produtos", guia: "guia-estoque-e-compras", titulo: "Cadastrar produtos", ramos: ["mercado", "atacado", "farmacia", "eletronicos", "outro"], caminho: "/produtos", passos: ["Abra Produtos e toque em Novo.", "Nome, preço e código de barras (o leitor preenche).", "Muitos produtos? Mande a planilha ou fotos para o Sócio: ele cadastra e você confere."] },
  { id: "produto_grade", guia: "guia-estoque-e-compras", titulo: "Cadastrar produto com tamanho e cor", ramos: ["moda"], caminho: "/produtos", passos: ["Abra Produtos e toque em Novo.", "Em Variações, marque os tamanhos e as cores.", "Cada combinação ganha o seu estoque e o seu código.", "Atalho: mande a planilha ou as fotos das etiquetas para o Sócio."] },
  { id: "cardapio", guia: "guia-delivery-e-cardapio", titulo: "Montar o cardápio", ramos: ["food"], caminho: "/produtos", passos: ["Mande uma foto do cardápio para o Sócio.", "Ele cria as categorias, os itens e os preços.", "Confira e ajuste adicionais e combos em Produtos."] },
  { id: "pix", guia: "guia-bancos-pix-boleto-extrato-e-pagar-contas", titulo: "Receber Pix pela sua chave", ramos: [], caminho: "/pagamentos", passos: ["Abra Pagamentos.", "Em Pix, cole a sua chave e o nome de quem recebe.", "O QR aparece no caixa e no link; o dinheiro cai direto na sua conta."] },
  { id: "loja_online", guia: "guia-loja-online", titulo: "Pôr a loja online no ar", ramos: ["moda", "mercado", "eletronicos", "food"], caminho: "/loja-online", passos: ["Abra Loja online e escolha o endereço.", "Escolha o tema e as cores (ou peça ao Sócio).", "Defina retirada e frete e toque em Publicar."] },
  { id: "whatsapp", guia: "guia-ia-no-seu-negocio", titulo: "Conectar o WhatsApp", ramos: [], caminho: "/canais", passos: ["Abra Canais e toque em WhatsApp.", "Leia o QR com o celular da loja.", "Ligue o Sócio quando quiser que ele responda por você."] },
  { id: "mesas", guia: "jornada-restaurante-bar-e-delivery", titulo: "Montar as mesas", ramos: ["food"], caminho: "/mesas", passos: ["Abra Mesas e crie as mesas (ou peça ao Sócio: \"crie 12 mesas\").", "Imprima o QR de cada mesa para o cliente pedir sozinho."] },
  { id: "agenda", guia: "guia-agendamento", titulo: "Montar a agenda", ramos: ["clinica", "beleza", "academia", "campo"], caminho: "/agenda", passos: ["Cadastre os serviços com preço e duração.", "Marque os horários de cada profissional.", "Mande o link de agendamento para os clientes."] },
  { id: "os", guia: "jornada-oficina-mecanica-e-autopecas", titulo: "Ordem de serviço do orçamento à entrega", ramos: ["auto", "eletronicos", "campo"], caminho: "/os", passos: ["Abra a OS com o cliente e o aparelho ou veículo.", "Monte o orçamento e mande pelo WhatsApp para aprovar.", "Quando ficar pronto, o cliente recebe o aviso e paga no Pix."] },
  { id: "primeira_venda", guia: "guia-frente-de-caixa", titulo: "Fazer a primeira venda", ramos: ["food", "mercado", "moda", "farmacia", "eletronicos", "outro"], caminho: "/pdv", passos: ["Abra o Caixa.", "Leia o código ou busque o produto.", "Escolha o pagamento e finalize. A nota sai sozinha, se estiver ligada."] },
  { id: "turmas", guia: "jornada-escola-faculdade-e-cursos", titulo: "Ano letivo, turmas e professores", ramos: ["escola"], caminho: "/escola/cadastros", passos: ["Crie o ano letivo e as séries.", "Crie as turmas e ligue os professores às disciplinas.", "Gere o horário e matricule os alunos."] },
];

export function tutoriaisDoRamo(ramo: RamoOnboarding | null): Tutorial[] {
  const doRamo = TUTORIAIS.filter((t) => !ramo || t.ramos.length === 0 || t.ramos.includes(ramo));
  const resto = TUTORIAIS.filter((t) => !doRamo.includes(t));
  return [...doRamo, ...resto];
}
