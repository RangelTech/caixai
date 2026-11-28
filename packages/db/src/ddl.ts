import { ESQUEMA, colunasDe, type Coluna, type NomeTabela, type Tabela } from "./esquema.js";

export type Dialeto = "postgres" | "sqlite";

/** Papel do Postgres usado pela API. RLS forçado: nem o dono da tabela escapa. */
export const PAPEL_APP = "caixai_app";

function tipoSql(col: Coluna, d: Dialeto): string {
  switch (col.tipo) {
    case "uuid":
      return d === "postgres" ? "uuid" : "text";
    case "texto":
    case "json":
      return "text";
    case "inteiro":
    case "momento":
      return d === "postgres" ? "bigint" : "integer";
    case "booleano":
      return d === "postgres" ? "smallint" : "integer";
  }
}

function q(nome: string): string {
  return `"${nome}"`;
}

function definicaoColuna(nome: string, col: Coluna, d: Dialeto): string {
  const partes = [q(nome), tipoSql(col, d)];
  if (nome === "id") partes.push("PRIMARY KEY");
  else if (!col.nulo) partes.push("NOT NULL");
  if (col.padrao !== undefined) partes.push(`DEFAULT ${typeof col.padrao === "number" ? col.padrao : `'${col.padrao}'`}`);
  if (col.tipo === "booleano") partes.push(`CHECK (${q(nome)} IN (0, 1))`);
  return partes.join(" ");
}

export function ddlTabela(nome: NomeTabela, d: Dialeto): string[] {
  const t: Tabela = ESQUEMA[nome];
  const cols = colunasDe(nome);
  const linhas = Object.entries(cols).map(([n, c]) => "  " + definicaoColuna(n, c, d));
  for (const u of t.unicos ?? []) linhas.push(`  UNIQUE (${u.map(q).join(", ")})`);
  const sql = [`CREATE TABLE IF NOT EXISTS ${q(nome)} (\n${linhas.join(",\n")}\n)`];
  if (d === "postgres") {
    // coluna nova em tabela que já existe (o CREATE acima não mexe em tabela existente)
    for (const [n, c] of Object.entries(cols)) {
      if (n === "id") continue;
      const padrao = c.padrao !== undefined ? ` DEFAULT ${typeof c.padrao === "number" ? c.padrao : `'${c.padrao}'`}` : "";
      sql.push(`ALTER TABLE ${q(nome)} ADD COLUMN IF NOT EXISTS ${q(n)} ${tipoSql(c, d)}${padrao}`);
    }
  }
  const indices = [...(t.indices ?? []), ...(t.controle ? [t.porTenant ? ["tenant_id", "sinc"] : ["sinc"]] : [])];
  for (const idx of indices) {
    sql.push(`CREATE INDEX IF NOT EXISTS ${q(`ix_${nome}_${idx.join("_")}`)} ON ${q(nome)} (${idx.map(q).join(", ")})`);
  }
  if (d === "postgres" && t.porTenant) {
    sql.push(`ALTER TABLE ${q(nome)} ENABLE ROW LEVEL SECURITY`);
    sql.push(`ALTER TABLE ${q(nome)} FORCE ROW LEVEL SECURITY`);
    sql.push(`DROP POLICY IF EXISTS ${q(`tenant_${nome}`)} ON ${q(nome)}`);
    sql.push(
      `CREATE POLICY ${q(`tenant_${nome}`)} ON ${q(nome)} FOR ALL TO ${PAPEL_APP} ` +
        `USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) ` +
        `WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)`,
    );
  }
  if (d === "postgres") sql.push(`GRANT SELECT, INSERT, UPDATE, DELETE ON ${q(nome)} TO ${PAPEL_APP}`);
  return sql;
}

/**
 * Visão só-leitura para o painel da Rangel Tech (painel.rangeltech.net, papel `painel_leitura`): uma linha por empresa, no formato
 * que o painel lê dos outros produtos (id, email, criado e ativo_ate em segundos, plano). Sem senha, sem dado de venda.
 * O e-mail é o do primeiro login da empresa (o dono). Assinatura ativa vale até a última renovação + o período.
 */
export function ddlPainel(): string[] {
  return [
    `CREATE SCHEMA IF NOT EXISTS painel`,
    `CREATE OR REPLACE VIEW painel.usuarios AS
SELECT t.id::text AS id,
  (SELECT li.email FROM login_indice li WHERE li.tenant_id = t.id ORDER BY li.criado_em LIMIT 1) AS email,
  t.nome AS empresa,
  (t.criado_em / 1000)::bigint AS criado,
  coalesce((SELECT a.plano || CASE WHEN a.status = 'teste' THEN ' (teste)' ELSE '' END FROM assinatura a WHERE a.tenant_id = t.id ORDER BY a.atualizado_em DESC LIMIT 1), 'sem assinatura') AS plano,
  coalesce((SELECT max(a.valido_ate / 1000) FROM assinatura a WHERE a.tenant_id = t.id AND a.status <> 'cancelada'), 0)::bigint AS ativo_ate
FROM tenant t WHERE t.apagado_em IS NULL`,
    `DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'painel_leitura') THEN
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO painel_leitura', current_database());
  GRANT USAGE ON SCHEMA painel TO painel_leitura;
  GRANT SELECT ON painel.usuarios TO painel_leitura;
END IF; END $$`,
  ];
}

/** DDL completo e idempotente (pode rodar várias vezes). */
export function gerarDdl(d: Dialeto): string[] {
  const sql: string[] = [];
  if (d === "postgres") {
    sql.push(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${PAPEL_APP}') THEN CREATE ROLE ${PAPEL_APP} NOLOGIN; END IF; END $$`);
  }
  for (const nome of Object.keys(ESQUEMA) as NomeTabela[]) sql.push(...ddlTabela(nome, d));
  if (d === "postgres") {
    // tenant não tem RLS (a API só o lê por id); a policy acima cobre o resto.
    sql.push(`GRANT SELECT ON "tenant" TO ${PAPEL_APP}`);
    sql.push(...ddlPainel());
  }
  return sql;
}
