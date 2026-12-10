import { TODAS_TELAS, ehTela, type Tela } from "./telas.js";

export interface Perfil {
  id: string;
  nome: string;
  telas: readonly Tela[];
  /** Perfil de fábrica (copiável, não editável). */
  padrao?: boolean;
}

export interface UsuarioAcesso {
  id: string;
  ativo: boolean;
  perfis: readonly Perfil[];
  /** Lojas em que o usuário pode trabalhar. Vazio = nenhuma. */
  lojas: readonly string[];
  /** Dono da empresa: tem todas as telas, sempre, e não pode ficar sem acesso. */
  dono?: boolean;
}

export class SemPermissao extends Error {
  constructor(
    public readonly tela: Tela,
    public readonly motivo: "inativo" | "sem_tela" | "sem_loja",
  ) {
    super(
      motivo === "inativo"
        ? "Usuário desativado."
        : motivo === "sem_loja"
          ? "Usuário sem acesso a esta loja."
          : `Seu perfil não tem a tela "${tela}".`,
    );
    this.name = "SemPermissao";
  }
}

const P = (id: string, nome: string, telas: Tela[]): Perfil => ({ id, nome, telas, padrao: true });

/** Perfis prontos (spec 67 §9). O dono copia e edita. */
export const PERFIS_PADRAO: readonly Perfil[] = [
  P("padrao:dono", "Dono", [...TODAS_TELAS]),
  P("padrao:gerente", "Gerente", TODAS_TELAS.filter((t) => !["usuarios_perfis", "assinatura", "config_fiscal", "config_pagamentos"].includes(t))),
  P("padrao:caixa", "Caixa", ["pdv", "caixa_sessao"]),
  P("padrao:balcao", "Balcão / farmacêutico", ["balcao", "clientes"]),
  P("padrao:garcom", "Garçom", ["mesas_comandas"]),
  P("padrao:cozinha", "Cozinha", ["cozinha"]),
  P("padrao:vendedor", "Vendedor", ["forca_vendas", "pedidos", "clientes", "agenda"]),
  P("padrao:tecnico", "Técnico", ["ordens_servico", "reparador", "clientes", "agenda"]),
  P("padrao:saude", "Profissional de saúde", ["consultorio", "ficha_clientes", "agenda", "clientes", "senhas"]),
  P("padrao:tecnico_campo", "Técnico de campo", ["campo", "clientes"]),
  P("padrao:despacho", "Despacho / Suporte", ["campo_despacho", "campo", "ordens_servico", "clientes", "agenda"]),
  P("padrao:recepcao", "Recepção", ["agenda", "agenda_equipe", "clientes", "ordens_servico", "senhas"]),
  P("padrao:profissional", "Profissional", ["agenda", "ordens_servico", "clientes", "ficha_clientes"]),
  P("padrao:professor", "Professor", ["escola_diario", "escola_recados"]),
  P("padrao:secretaria_escolar", "Secretaria escolar", ["escola", "escola_recados", "clientes", "contas_receber", "agenda", "contratos"]),
  P("padrao:coordenacao", "Coordenação", ["escola", "escola_horario", "escola_diario", "escola_recados", "clientes", "agenda"]),
  P("padrao:financeiro", "Financeiro", ["contas_receber", "contas_pagar", "fluxo_caixa", "relatorios", "fornecedores", "clientes", "fechamentos_caixa", "folha", "contratos"]),
];

export function telasDoUsuario(u: UsuarioAcesso): Set<Tela> {
  if (!u.ativo) return new Set();
  if (u.dono) return new Set(TODAS_TELAS);
  const s = new Set<Tela>();
  for (const p of u.perfis) for (const t of p.telas) s.add(t);
  return s;
}

export function podeAcessar(u: UsuarioAcesso, tela: Tela, lojaId?: string): boolean {
  try {
    exigirTela(u, tela, lojaId);
    return true;
  } catch (e) {
    if (e instanceof SemPermissao) return false;
    throw e;
  }
}

/** Usado pela API em todo endpoint (e pela IA, que herda as telas do usuário). */
export function exigirTela(u: UsuarioAcesso, tela: Tela, lojaId?: string): void {
  if (!u.ativo) throw new SemPermissao(tela, "inativo");
  if (lojaId !== undefined && !u.dono && !u.lojas.includes(lojaId)) throw new SemPermissao(tela, "sem_loja");
  if (!telasDoUsuario(u).has(tela)) throw new SemPermissao(tela, "sem_tela");
}

export interface ProblemaPerfil {
  campo: "nome" | "telas";
  mensagem: string;
}

export function validarPerfil(nome: string, telas: readonly unknown[]): ProblemaPerfil[] {
  const problemas: ProblemaPerfil[] = [];
  if (!nome.trim()) problemas.push({ campo: "nome", mensagem: "Dê um nome ao perfil." });
  if (telas.length === 0) problemas.push({ campo: "telas", mensagem: "Escolha pelo menos uma tela." });
  const invalidas = telas.filter((t) => !ehTela(t));
  if (invalidas.length) problemas.push({ campo: "telas", mensagem: `Telas desconhecidas: ${invalidas.join(", ")}` });
  if (new Set(telas).size !== telas.length) problemas.push({ campo: "telas", mensagem: "Tela repetida no perfil." });
  return problemas;
}

/**
 * Autorização no caixa por PIN de outra pessoa (spec 67 §9): quem autoriza
 * precisa ter a tela onde a ação mora. Devolve quem autorizou, para a auditoria.
 */
export function autorizarComOutroUsuario(autorizador: UsuarioAcesso, tela: Tela, lojaId: string): { autorizadoPor: string } {
  exigirTela(autorizador, tela, lojaId);
  return { autorizadoPor: autorizador.id };
}
