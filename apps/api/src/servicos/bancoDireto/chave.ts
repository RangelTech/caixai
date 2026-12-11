/** Chave Pix de SAÍDA no formato que os bancos pedem (telefone com +55, documento só números, aleatória minúscula). */
import { normalizarChavePix } from "@caixai/core";
import { ErroBanco } from "./http.js";

export type TipoChaveSaida = "cpf" | "cnpj" | "email" | "telefone" | "aleatoria";
export function chaveDeSaida(bruta: string): { chave: string; tipo: TipoChaveSaida } {
  const c = normalizarChavePix(bruta);
  if (!c) throw new ErroBanco("Chave Pix do fornecedor inválida.", 422);
  return { chave: c.chave, tipo: c.tipo as TipoChaveSaida };
}
