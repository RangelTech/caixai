// Spec 97 T8: dois garçons offline na mesma mesa: os itens dos dois entram numa comanda só.
import { PGlite } from "@electric-sql/pglite";
import { uuidv7, type UsuarioAcesso } from "@caixai/core";
import { abrirSqliteNode, criarArmazem, gerarDdl, kyselyPglite, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { JANELA_MS, aplicarLinhas, mudancasDesde, sincronizar, type Transporte } from "../src/index.js";

let agora = 1_766_000_000_000;
const TENANT = uuidv7();
const LOJA = uuidv7();
const MESA = uuidv7();
const PROD = uuidv7();
const dono: UsuarioAcesso = { id: "dono", ativo: true, dono: true, perfis: [], lojas: [] };
let nuvem: Armazem, celA: Armazem, celB: Armazem;
const transporte: Transporte = { enviar: (l) => aplicarLinhas(nuvem, TENANT, dono, l), buscar: (c) => mudancasDesde(nuvem, TENANT, c) };
const sync = (cel: Armazem, id: string) => ((agora += JANELA_MS + 1), sincronizar(cel, TENANT, id, transporte));
const lancar = async (a: Armazem, descricao: string) => {
  const cm = uuidv7();
  await a.emTenant(TENANT, async (tx) => {
    await tx.insertInto("comanda").values({ id: cm, tenant_id: TENANT, loja_id: LOJA, mesa_id: MESA, numero: 1, status: "aberta", canal: "garcom", pessoas: null, garcom_id: null, cliente_nome: null, aberta_em: agora, fechada_em: null, venda_id: null, cartao: null, ...a.controle() }).execute();
    await tx.insertInto("comanda_item").values({ id: uuidv7(), tenant_id: TENANT, comanda_id: cm, produto_id: PROD, descricao, unidade: "UN", quantidade: 1000, preco_unitario: 1000, total: 1000, obs: null, setor: null, status: "pendente", canal: "garcom", usuario_id: null, momento: agora, ...a.controle() } as never).execute();
  });
  return cm;
};
const abertas = (a: Armazem) => a.emTenant(TENANT, (tx) => tx.selectFrom("comanda as c").innerJoin("comanda_item as i", "i.comanda_id", "c.id").select(["c.id", "i.descricao"]).where("c.mesa_id", "=", MESA).where("c.status", "in", ["aberta", "conta"]).orderBy("i.descricao").execute());

beforeAll(async () => {
  const pgl = new PGlite();
  for (const s of gerarDdl("postgres")) await pgl.exec(s);
  nuvem = criarArmazem("postgres", kyselyPglite(pgl), { no: "nuvem", agora: () => agora });
  celA = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "celA", agora: () => agora });
  celB = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "celB", agora: () => agora });
  await nuvem.semTenant((tx) => tx.insertInto("tenant").values({ id: TENANT, nome: "Bar", documento: null, plano: null, ativo: 1, demonstracao: 0, ...nuvem.controle() }).execute());
});
afterAll(async () => Promise.all([nuvem.fechar(), celA.fechar(), celB.fechar()]));

describe("dois garçons offline na mesma mesa", () => {
  it("cada um abre a sua comanda; na nuvem viram uma só com os itens dos dois, e os aparelhos convergem", async () => {
    const a = await lancar(celA, "Cerveja (garçom A)");
    const b = await lancar(celB, "Porção (garçom B)");
    expect((await sync(celA, "celA")).aceitas).toBe(2);
    expect((await sync(celB, "celB")).aceitas).toBe(2);
    const naNuvem = await abertas(nuvem);
    expect(naNuvem.map((x) => x.descricao)).toEqual(["Cerveja (garçom A)", "Porção (garçom B)"]);
    expect(new Set(naNuvem.map((x) => x.id))).toEqual(new Set([a]));
    const unida = await nuvem.emTenant(TENANT, (tx) => tx.selectFrom("comanda").select("status").where("id", "=", b).executeTakeFirst());
    expect(unida?.status).toBe("unida");
    await sync(celA, "celA");
    await sync(celB, "celB");
    for (const cel of [celA, celB]) expect((await abertas(cel)).map((x) => x.descricao)).toEqual(["Cerveja (garçom A)", "Porção (garçom B)"]);
  });
});
