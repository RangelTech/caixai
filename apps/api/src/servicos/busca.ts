/**
 * Busca de documentos (pedido, orçamento, venda, nota, OS) pelo que a pessoa lembra: número, nome do cliente,
 * nome ou código de um produto que estava nele. Cada palavra precisa aparecer em algum desses lugares.
 */
import { textoBusca } from "@caixai/core";
import { sql, type RawBuilder } from "kysely";

const escaparLike = (s: string) => s.replace(/[\\%_]/g, (m) => `\\${m}`);

export function palavrasDe(q: string | undefined): string[] {
  return textoBusca(q ?? "")
    .split(" ")
    .filter(Boolean)
    .slice(0, 6);
}

/**
 * Condição SQL para o documento `alias` (com `alias.id`, `alias.numero`, `alias.tenant_id`).
 * itens: tabela dos itens e a coluna que aponta para o documento (os itens têm produto_id).
 * cliente: alias de um LEFT JOIN em cliente (usa cliente.busca), ou uma coluna de texto com o nome.
 */
export function filtroBusca(
  palavras: string[],
  o: { alias: string; itens?: { tabela: string; fk: string; ref?: string }; clienteAlias?: string; textos?: string[] },
): RawBuilder<boolean> | null {
  if (!palavras.length) return null;
  const partes = palavras.map((w) => {
    const like = `%${escaparLike(w)}%`;
    // código de barras e código interno ficam guardados sem espaço, ponto e hífen
    const cod = w.replace(/[.\-]/g, "");
    const ou: RawBuilder<unknown>[] = [];
    // número curto (até 6 dígitos) é o número do documento ou um código exato, não "contém"
    const curto = /^\d{1,6}$/.test(w);
    if (/^\d{1,12}$/.test(w)) ou.push(sql`${sql.ref(`${o.alias}.numero`)} = ${Number(w)}`);
    if (o.clienteAlias && !curto) ou.push(sql`coalesce(${sql.ref(`${o.clienteAlias}.busca`)}, '') like ${like}`);
    for (const t of o.textos ?? []) ou.push(sql`lower(coalesce(${sql.ref(t)}, '')) like ${like}`);
    if (o.itens) {
      const ref = o.itens.ref ?? `${o.alias}.id`;
      ou.push(
        sql`exists (select 1 from ${sql.table(o.itens.tabela)} as bi join produto as bp on bp.id = bi.produto_id
          where ${sql.ref(`bi.${o.itens.fk}`)} = ${sql.ref(ref)} and bi.tenant_id = ${sql.ref(`${o.alias}.tenant_id`)}
          and (${curto ? sql`false` : sql`bp.busca like ${like}`} or lower(bp.codigo) = ${cod}
            or exists (select 1 from produto_codigo as bc where bc.produto_id = bp.id and lower(bc.codigo) = ${cod} and bc.apagado_em is null)))`,
      );
    }
    return sql`(${sql.join(ou, sql` or `)})`;
  });
  return sql<boolean>`(${sql.join(partes, sql` and `)})`;
}
