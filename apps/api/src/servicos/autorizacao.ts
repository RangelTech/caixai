import { autorizarComOutroUsuario, podeAcessar } from "@caixai/core";
import type { Tx } from "@caixai/db";
import { carregarAcesso } from "../acesso.js";
import type { Sessao } from "../contexto.js";
import { ErroApi } from "../erros.js";
import { conferirSenha } from "../seguranca.js";

/** Desconto acima disto (em % do subtotal) pede autorização de quem tem a tela "Autorizações do caixa". */
export const TETO_DESCONTO_PB = 1000; // 10%

/** Quem está logado tem a tela de autorizações, ou outra pessoa autoriza com o PIN dela. Devolve quem autorizou (null = o próprio). */
export async function autorizar(tx: Tx, s: Sessao, loja: string, aut: { usuario_id: string; pin: string } | undefined, oque: string): Promise<string | null> {
  if (podeAcessar(s.acesso, "autorizacoes_caixa", loja)) return null;
  if (!aut) throw new ErroApi(403, "autorizacao_necessaria", `${oque} precisa da autorização de um gerente.`);
  const u = await tx.selectFrom("usuario").select(["id", "pin_hash", "ativo"]).where("tenant_id", "=", s.tenantId).where("id", "=", aut.usuario_id).where("apagado_em", "is", null).executeTakeFirst();
  if (!u || u.ativo !== 1 || !(await conferirSenha(aut.pin, u.pin_hash))) throw new ErroApi(403, "autorizacao_invalida", "PIN de autorização não confere.");
  const acesso = await carregarAcesso(tx, s.tenantId, u.id);
  if (!acesso || !podeAcessar(acesso, "autorizacoes_caixa", loja)) throw new ErroApi(403, "autorizacao_invalida", "Essa pessoa não pode autorizar.");
  autorizarComOutroUsuario(acesso, "autorizacoes_caixa", loja);
  return u.id;
}
