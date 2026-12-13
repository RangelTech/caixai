import { SemPermissao } from "@caixai/core";
import type { Context } from "hono";
import { ZodError } from "zod";

export class ErroApi extends Error {
  constructor(
    public readonly status: 400 | 401 | 403 | 404 | 409 | 422 | 426 | 429 | 503,
    public readonly codigo: string,
    mensagem: string,
    public readonly detalhe?: unknown,
  ) {
    super(mensagem);
    this.name = "ErroApi";
  }
}

export const naoEncontrado = (o = "Registro") => new ErroApi(404, "nao_encontrado", `${o} não encontrado.`);

/** Respostas de erro sempre no mesmo formato, com mensagem em português pronta para a tela. */
export function tratarErro(e: Error, c: Context): Response {
  if (e instanceof ErroApi) return c.json({ erro: e.codigo, mensagem: e.message, detalhe: e.detalhe }, e.status);
  if (e instanceof SemPermissao) return c.json({ erro: "sem_permissao", mensagem: e.message, tela: e.tela }, 403);
  if (e instanceof ZodError) {
    return c.json(
      { erro: "dados_invalidos", mensagem: "Confira os campos destacados.", campos: e.issues.map((i) => ({ campo: i.path.join("."), mensagem: i.message })) },
      422,
    );
  }
  console.error(e);
  return c.json({ erro: "interno", mensagem: "Algo deu errado. Tente de novo em instantes." }, 500);
}
