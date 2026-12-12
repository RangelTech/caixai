/**
 * Modo app (spec 97 §4): o Gesthor rodando dentro do app Android (a ponte cria window.__gesthorApp).
 * Cada perfil abre na sua tela e tem uma barra inferior com as telas que mais usa.
 */
export const noApp = typeof window !== "undefined" && "__gesthorApp" in window;

export interface AbaApp {
  caminho: string;
  nome: string;
  tela: string;
}

/** Em ordem de prioridade: a primeira que o perfil tiver é a tela inicial. */
const PRINCIPAIS: AbaApp[] = [
  { tela: "mesas_comandas", caminho: "/mesas", nome: "Mesas" },
  { tela: "forca_vendas", caminho: "/vendedor", nome: "Carteira" },
  { tela: "campo", caminho: "/campo", nome: "Serviços" },
  { tela: "ordens_servico", caminho: "/os", nome: "OS" },
  { tela: "pdv", caminho: "/pdv", nome: "Caixa" },
];
/** Complementos para a barra, também em ordem de prioridade. */
const COMPLEMENTOS: AbaApp[] = [
  { tela: "pedidos", caminho: "/pedidos", nome: "Pedidos" },
  { tela: "cozinha", caminho: "/cozinha", nome: "Cozinha" },
  { tela: "clientes", caminho: "/clientes", nome: "Clientes" },
  { tela: "agenda", caminho: "/agenda", nome: "Agenda" },
  { tela: "vendas", caminho: "/vendas", nome: "Vendas" },
  { tela: "produtos", caminho: "/produtos", nome: "Produtos" },
  { tela: "estoque", caminho: "/estoque", nome: "Estoque" },
];

/** Para onde o app abre depois do login: a tela do perfil; o dono (que vê tudo) cai no Início. */
export function telaInicialNoApp(telas: readonly string[], dono: boolean): string {
  if (dono) return "/";
  return PRINCIPAIS.find((a) => telas.includes(a.tela))?.caminho ?? "/";
}

/** Até 3 telas do perfil na barra inferior (a 4ª posição é o Menu, com o resto). */
export function abasDoApp(telas: readonly string[], dono: boolean): AbaApp[] {
  const inicio: AbaApp = { tela: "inicio", caminho: "/", nome: "Início" };
  const tem = (a: AbaApp) => telas.includes(a.tela);
  const lista = dono ? [inicio, ...[...PRINCIPAIS, ...COMPLEMENTOS].filter(tem)] : [...PRINCIPAIS.filter(tem), ...COMPLEMENTOS.filter(tem)];
  const unicas = lista.filter((a, i) => lista.findIndex((b) => b.caminho === a.caminho) === i);
  return (unicas.length ? unicas : [inicio]).slice(0, 3);
}
