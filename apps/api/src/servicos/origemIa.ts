/**
 * Gravação feita pela IA (laço do Sócio ou agente) vai marcada `pela_ia` na auditoria (spec 86 §8.3). As chamadas
 * internas da IA levam um cabeçalho com uma marca sorteada no início do processo: o navegador não consegue imitar.
 * O pedido roda num contexto assíncrono que o `auditar` consulta, sem precisar passar nada pelas rotas.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";

export const CABECALHO_IA = "x-caixai-ia";
export const MARCA_IA = randomBytes(16).toString("hex");

let contexto: AsyncLocalStorage<{ pelaIa: true }> | null = null;
try {
  contexto = new AsyncLocalStorage();
} catch {
  contexto = null; // app no aparelho (sem async_hooks): a IA roda na nuvem, não aqui
}

export function rodarComoIa<T>(fn: () => T): T {
  return contexto ? contexto.run({ pelaIa: true }, fn) : fn();
}
export const pelaIaAgora = (): boolean => contexto?.getStore()?.pelaIa === true;
