import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

describe("entrada de nota sem XML", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  const req = async (m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const t = await r.text();
    return { status: r.status, json: t ? JSON.parse(t) : null };
  };
  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem" });
    app = criarApp(a, { permiteCadastro: true });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Mercearia", nome: "Lia", email: "lia@m.com", senha: "senha-forte-1" }) })).json()).token;
  });
  afterAll(async () => a.fechar());

  it("lança estoque, custo e as parcelas; não deixa lançar a mesma nota duas vezes; soma das parcelas confere", async () => {
    const f = (await req("POST", "/v1/fornecedores", { nome: "Distribuidora Boa" })).json.id;
    const arroz = (await req("POST", "/v1/produtos", { descricao: "Arroz 5kg", preco: 3000, controla_estoque: true })).json.id;
    const sacola = (await req("POST", "/v1/produtos", { descricao: "Sacola", preco: 10, controla_estoque: false })).json.id;
    const base = { fornecedor_id: f, numero: 123, emissao: "2026-11-28", itens: [{ produto_id: arroz, quantidade: 10000, custo_unitario: 2000 }, { produto_id: sacola, quantidade: 100000, custo_unitario: 5 }], acrescimos: 1000 };
    expect((await req("POST", "/v1/entradas/manual", { ...base, parcelas: [{ vencimento: "2026-12-28", valor: 100 }] })).json.erro).toBe("parcelas_diferentes");
    const r = await req("POST", "/v1/entradas/manual", { ...base, parcelas: [{ vencimento: "2026-12-28", valor: 10750 }, { vencimento: "2027-01-27", valor: 10750 }] });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    expect(r.json).toMatchObject({ total: 21500, contas_a_pagar: 2 });
    expect((await req("GET", "/v1/produtos?q=arroz")).json[0]).toMatchObject({ saldo: 10000, custo: 2000 });
    expect((await req("GET", "/v1/produtos?q=sacola")).json[0]).toMatchObject({ saldo: null, custo: 5 });
    expect((await req("POST", "/v1/entradas/manual", { ...base, parcelas: [] })).json.erro).toBe("ja_lancada");
    const pagar = (await req("GET", "/v1/pagar")).json;
    expect(JSON.stringify(pagar)).toContain("NF 123/1");
  });
});
