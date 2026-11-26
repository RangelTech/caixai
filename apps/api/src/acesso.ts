import type { Perfil, Tela, UsuarioAcesso } from "@caixai/core";
import { ehTela } from "@caixai/core";
import type { Tx } from "@caixai/db";

/** Monta o acesso do usuário (perfis, telas e lojas) a partir do banco. */
export async function carregarAcesso(tx: Tx, tenantId: string, usuarioId: string): Promise<UsuarioAcesso | null> {
  const u = await tx
    .selectFrom("usuario")
    .select(["id", "ativo", "dono"])
    .where("tenant_id", "=", tenantId)
    .where("id", "=", usuarioId)
    .where("apagado_em", "is", null)
    .executeTakeFirst();
  if (!u) return null;

  const linhas = await tx
    .selectFrom("usuario_perfil as up")
    .innerJoin("perfil as p", "p.id", "up.perfil_id")
    .leftJoin("perfil_tela as pt", (j) => j.onRef("pt.perfil_id", "=", "p.id").on("pt.apagado_em", "is", null))
    .select(["p.id as perfil_id", "p.nome", "p.padrao", "pt.tela"])
    .where("up.tenant_id", "=", tenantId)
    .where("up.usuario_id", "=", usuarioId)
    .where("up.apagado_em", "is", null)
    .where("p.apagado_em", "is", null)
    .execute();

  const perfis = new Map<string, { id: string; nome: string; padrao: boolean; telas: Tela[] }>();
  for (const l of linhas) {
    const p = perfis.get(l.perfil_id) ?? { id: l.perfil_id, nome: l.nome, padrao: l.padrao === 1, telas: [] };
    if (l.tela && ehTela(l.tela)) p.telas.push(l.tela);
    perfis.set(l.perfil_id, p);
  }

  const lojas = await tx
    .selectFrom("usuario_loja")
    .select("loja_id")
    .where("tenant_id", "=", tenantId)
    .where("usuario_id", "=", usuarioId)
    .where("apagado_em", "is", null)
    .execute();

  return {
    id: u.id,
    ativo: u.ativo === 1,
    dono: u.dono === 1,
    perfis: [...perfis.values()] satisfies Perfil[],
    lojas: lojas.map((l) => l.loja_id),
  };
}
