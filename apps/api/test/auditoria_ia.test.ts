// Spec 86 §8.3: o que a IA grava fica marcado pela_ia na auditoria; o navegador não consegue imitar a marca.
import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";
import { CABECALHO_IA, MARCA_IA } from "../src/servicos/origemIa.js";

let a: Armazem, app: AppCaixai, tk = "", tenant = "";
const criar = async (nome: string, extra: Record<string, string> = {}) =>
  (await (await app.request("/v1/clientes", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${tk}`, ...extra }, body: JSON.stringify({ nome }) })).json()).id as string;
const marca = (id: string) => a.emTenant(tenant, (tx) => tx.selectFrom("auditoria").select("pela_ia").where("entidade_id", "=", id).executeTakeFirst());

beforeAll(async () => {
  a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem" });
  app = criarApp(a, { permiteCadastro: true });
  const e = await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Loja", nome: "Ana", email: "ana@l.com", senha: "senha-forte-1" }) })).json();
  tk = e.token;
  tenant = e.tenantId;
});
afterAll(async () => a.fechar());

describe("auditoria pela IA", () => {
  it("chamada interna da IA marca pela_ia; usuário e cabeçalho forjado não", async () => {
    expect((await marca(await criar("Pelo usuário")))?.pela_ia).toBe(0);
    expect((await marca(await criar("Pela IA", { [CABECALHO_IA]: MARCA_IA })))?.pela_ia).toBe(1);
    expect((await marca(await criar("Forjado", { [CABECALHO_IA]: "0".repeat(32) })))?.pela_ia).toBe(0);
  });
});
