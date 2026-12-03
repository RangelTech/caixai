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
export type Guarda = { publica: true } | { autenticado: true } | { tela: Tela } | { telas: readonly Tela[] };

export type Metodo = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/** O que um módulo de rotas recebe para registrar as suas. */
export interface Contexto {
  a: Armazem;
  rota: (metodo: Metodo, caminho: string, guarda: Guarda, fn: (c: Context<Env>) => Promise<Response>) => void;
  corpo: <T extends z.ZodType>(c: Context<Env>, esquema: T) => Promise<z.infer<T>>;
  idDaRota: (c: Context<Env>, nome?: string) => string;
  /** Terminal deste computador (no instalado); null na nuvem. */
  terminalLocal: () => string | null;
  /** Envia bytes à impressora. Só existe no instalado (a nuvem não alcança a impressora da loja). */
  imprimir: ((impressora: { tipo: string; endereco: string }, dados: Uint8Array) => Promise<void>) | null;
  /** Periféricos do computador do caixa (só no instalado): balança e listas do Windows. */
  perifericos: PerifericosLocais | null;
  /** Cobrança: o que exige assinatura em dia (desligada nos testes e no caixa instalado). */
  assinatura: import("./servicos/assinatura.js").ControleAssinatura;
  /** E-mail automático ao cliente da loja (comercial@rangeltech.net). null = não envia (testes, caixa instalado). */
  correio: import("./servicos/email.js").Correio | null;
  /** Aviso pelo WhatsApp da loja (só com o WhatsApp conectado e conversa com o cliente). Preenchido pelos canais. */
  whatsapp: {
    avisar(tenantId: string, clienteId: string | null, telefone: string | null, texto: string, anexos?: import("./servicos/canais.js").AnexoGateway[]): Promise<boolean>;
    conectado(tenantId: string): Promise<boolean>;
  };
  /** Avisos entre módulos (preenchidos por quem trata): pagamento de pedido confirmado (a loja online avisa o cliente). */
  ganchos: { pedidoPago(tenantId: string, pedidoId: string): void; notaAutorizada(tenantId: string, notaId: string): void };
}

export interface PerifericosLocais {
  lerBalanca: (b: { protocolo: string; tipo: string; endereco: string; baud: number }) => Promise<{ peso: number | null; situacao: string }>;
  listar: () => Promise<{ impressoras: { nome: string; porta: string; driver: string }[]; portas: string[] }>;
}
