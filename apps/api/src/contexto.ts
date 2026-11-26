import type { Tela, UsuarioAcesso } from "@caixai/core";
import type { Armazem } from "@caixai/db";
import type { Context } from "hono";
import type { z } from "zod";

export interface Sessao {
  tenantId: string;
  usuarioId: string;
  sessaoId: string;
  /** Sessão de um terminal instalado (só ela sincroniza). */
  terminalId: string | null;
  acesso: UsuarioAcesso;
}

export type Env = { Variables: { sessao: Sessao } };

/** Quem pode chamar a rota: pública, qualquer usuário logado, ou quem tem a tela. */
export type Guarda = { publica: true } | { autenticado: true } | { tela: Tela };

export type Metodo = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/** O que um módulo de rotas recebe para registrar as suas. */
export interface Contexto {
  a: Armazem;
  rota: (metodo: Metodo, caminho: string, guarda: Guarda, fn: (c: Context<Env>) => Promise<Response>) => void;
  corpo: <T extends z.ZodType>(c: Context<Env>, esquema: T) => Promise<z.infer<T>>;
  idDaRota: (c: Context<Env>, nome?: string) => string;
  /** Terminal deste computador (no instalado); null na nuvem. */
  terminalLocal: () => string | null;
}
