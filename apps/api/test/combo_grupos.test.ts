import { uuidv7 } from "@caixai/core";
import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";
import { textoLimite } from "../src/servicos/adicionais.js";

describe("combo montável (estilo iFood): grupos com mínimo e máximo", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  let burger: string;
  const ids: Record<string, string> = {};
  const req = async (m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const t = await r.text();
    return { status: r.status, json: t ? JSON.parse(t) : null };
  };
  const vender = (adicionais: string[]) => req("POST", "/v1/vendas", { id: uuidv7(), itens: [{ produto_id: burger, adicionais }], pagamentos: [{ forma: "dinheiro", valor: 10000 }] });

  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem" });
    app = criarApp(a, { permiteCadastro: true });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Burger", nome: "Lu", email: "lu@b.com", senha: "senha-forte-1" }) })).json()).token;
    burger = (await req("POST", "/v1/produtos", { descricao: "Combo Burger", preco: 3000, controla_estoque: false })).json.id;
    const r = await req("PUT", `/v1/produtos/${burger}/adicionais`, {
      adicionais: [
        { nome: "Coca", preco: 0, grupo: "Bebida" },
        { nome: "Suco", preco: 200, grupo: "Bebida" },
        { nome: "Ketchup", preco: 0, grupo: "Molhos" },
        { nome: "Maionese", preco: 0, grupo: "Molhos" },
        { nome: "Barbecue", preco: 100, grupo: "Molhos" },
        { nome: "Bacon", preco: 500, grupo: null },
      ],
      grupos: [{ nome: "Molhos", minimo: 0, maximo: 2 }],
    });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    for (const x of (await req("GET", `/v1/produtos/${burger}/adicionais`)).json) ids[x.nome] = x.id;
    await req("POST", "/v1/caixa/abrir", { valor_abertura: 0 });
  });
  afterAll(async () => a.fechar());

  it("os limites voltam na leitura; Bebida sem limite = escolha 1", async () => {
    const l = (await req("GET", `/v1/produtos/${burger}/adicionais`)).json;
    expect(l.find((x: { nome: string }) => x.nome === "Ketchup")).toMatchObject({ grupo_min: 0, grupo_max: 2 });
    expect(l.find((x: { nome: string }) => x.nome === "Coca")).toMatchObject({ grupo_min: null, grupo_max: null });
  });

  it("valida na venda: bebida obrigatória, molhos opcionais até 2, extras livres", async () => {
    expect((await vender([ids.Ketchup!])).json.erro).toBe("escolha_obrigatoria");
    expect((await vender([ids.Coca!, ids.Suco!])).json.erro).toBe("escolha_demais");
    expect((await vender([ids.Suco!, ids.Ketchup!, ids.Maionese!, ids.Barbecue!])).json.erro).toBe("escolha_demais");
    const ok = await vender([ids.Suco!, ids.Ketchup!, ids.Barbecue!, ids.Bacon!]);
    expect(ok.status, JSON.stringify(ok.json)).toBe(201);
    expect(ok.json.itens[0]).toMatchObject({ descricao: "Combo Burger + Suco, Ketchup, Barbecue, Bacon", preco_unitario: 3800 });
    expect((await vender([ids.Coca!])).status).toBe(201); // molhos é opcional
  });

  it("mínimo maior que o máximo é recusado", async () => {
    const r = await req("PUT", `/v1/produtos/${burger}/adicionais`, { adicionais: [{ nome: "A", preco: 0, grupo: "X" }], grupos: [{ nome: "X", minimo: 3, maximo: 1 }] });
    expect(r.json.erro).toBe("limite_invalido");
  });

  it("texto da regra para o cliente", () => {
    expect(textoLimite({ minimo: 1, maximo: 1 })).toBe("escolha 1");
    expect(textoLimite({ minimo: 0, maximo: 2 })).toBe("até 2");
    expect(textoLimite({ minimo: 1, maximo: 3 })).toBe("escolha de 1 a 3");
    expect(textoLimite({ minimo: 0, maximo: 0 })).toBe("opcional");
  });
});
