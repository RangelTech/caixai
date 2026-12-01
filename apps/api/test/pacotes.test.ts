import { PACOTES } from "@caixai/core";
import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

const PIX2000 = PACOTES.find((p) => p.id === "pix_2000")!;
const BOLETOS = PACOTES.find((p) => p.id === "boletos_200")!;

describe("pacotes extra pela Cakto (spec 72 §2.3)", () => {
  let a: Armazem;
  let app: AppCaixai;
  const aviso = (event: string, pedido: string, email: string, produto: string) =>
    app.request("/v1/webhooks/cakto", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ secret: "seg", event, data: { id: pedido, amount: 49.9, product: { id: produto }, offer: { name: "Pacote" }, customer: { email, name: "Dono" } } }),
    });
  const cadastrar = async (empresa: string, email: string) =>
    (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa, nome: "Dono", email, senha: "senha-forte-1" }) })).json()).token as string;
  const uso = async (tk: string) => (await (await app.request("/v1/plano/uso", { headers: { authorization: `Bearer ${tk}` } })).json()) as { itens: { recurso: string; limite: number; pacote: number }[] };
  const doRecurso = async (tk: string, r: string) => (await uso(tk)).itens.find((i) => i.recurso === r)!;
  const darPlano = async (nome: string) => {
    const t = await a.semTenant((tx) => tx.selectFrom("tenant").select("id").where("nome", "=", nome).executeTakeFirstOrThrow());
    await a.semTenant((tx) => tx.updateTable("tenant").set({ plano: "essencial" }).where("id", "=", t.id).execute());
  };

  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => Date.UTC(2026, 11, 1, 15) });
    app = criarApp(a, { permiteCadastro: true, caktoSegredo: "seg" });
  });
  afterAll(async () => a.fechar());

  it("compra credita na hora, não duplica com o mesmo pedido, e o reembolso zera o saldo", async () => {
    const tk = await cadastrar("Loja Pacote", "dono@pacote.com");
    await darPlano("Loja Pacote");
    expect((await doRecurso(tk, "pix_banco")).pacote).toBe(0);
    expect((await (await aviso("purchase_approved", "ped-1", "Dono@Pacote.com", PIX2000.produtoCakto)).json()).aplicados).toBe(1);
    await aviso("purchase_approved", "ped-1", "dono@pacote.com", PIX2000.produtoCakto);
    expect((await doRecurso(tk, "pix_banco")).pacote).toBe(2000);
    await aviso("purchase_approved", "ped-2", "dono@pacote.com", BOLETOS.produtoCakto);
    expect((await doRecurso(tk, "boletos")).pacote).toBe(200);
    await aviso("refund", "ped-1", "dono@pacote.com", PIX2000.produtoCakto);
    expect((await doRecurso(tk, "pix_banco")).pacote).toBe(0);
    expect((await doRecurso(tk, "boletos")).pacote).toBe(200);
  });

  it("comprou antes de ter conta: fica pendente e entra quando a empresa é criada", async () => {
    expect((await (await aviso("purchase_approved", "ped-3", "novo@pacote.com", PIX2000.produtoCakto)).json()).aplicados).toBe(1);
    const tk = await cadastrar("Loja Nova", "novo@pacote.com");
    await darPlano("Loja Nova");
    expect((await doRecurso(tk, "pix_banco")).pacote).toBe(2000);
  });
});
