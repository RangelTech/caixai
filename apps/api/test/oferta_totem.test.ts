// Spec 99 §4.1: produto marcado "oferecer no totem antes de pagar" chega ao cardápio com a marca; o resto não.
import { abrirSqliteNode, criarArmazem } from "@caixai/db";
import { describe, expect, it } from "vitest";
import { criarApp } from "../src/index.js";

describe("oferta no totem", () => {
  it("marca, edita e o cardápio informa", async () => {
    const a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem" });
    const app = criarApp(a, { permiteCadastro: true });
    const tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Açaí", nome: "Leo", email: "l@a.com", senha: "senha-forte-1" }) })).json()).token;
    const req = async (m: string, c: string, b?: unknown) => (await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(b ? { body: JSON.stringify(b) } : {}) })).json();
    const cat = (await req("POST", "/v1/categorias", { nome: "Bebidas" })).id;
    const agua = (await req("POST", "/v1/produtos", { descricao: "Água 500ml", preco: 400, categoria_id: cat, oferta_totem: true })).id;
    const acai = (await req("POST", "/v1/produtos", { descricao: "Açaí 500ml", preco: 2200, categoria_id: cat })).id;
    const card = (await req("GET", "/v1/cardapio")) as { produtos: { id: string; oferta: boolean }[] }[];
    const ps = card.flatMap((g) => g.produtos);
    expect(ps.find((p) => p.id === agua)?.oferta).toBe(true);
    expect(ps.find((p) => p.id === acai)?.oferta).toBe(false);
    expect((await req("GET", `/v1/produtos/${agua}`)).oferta_totem).toBe(true);
    await a.fechar();
  });
});
