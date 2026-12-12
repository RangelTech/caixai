import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

describe("áreas de produção (cozinha, bar, cozinha 2...)", () => {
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
    // impressora da produção só se cadastra no computador instalado dono dela (spec 97 B1)
    app = criarApp(a, { permiteCadastro: true, terminalLocal: () => "pc-cozinha" });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Hamburgueria", nome: "Gil", email: "gil@h.com", senha: "senha-forte-1" }) })).json()).token;
  });
  afterAll(async () => a.fechar());

  it("cria, lista (com as que já estavam em uso), renomeia levando produtos e impressoras, apaga", async () => {
    // produto antigo com setor solto, de antes do cadastro de áreas
    const antigo = (await req("POST", "/v1/produtos", { descricao: "Chopp", preco: 1200, controla_estoque: false, setor: "Bar" })).json.id;
    expect((await req("GET", `/v1/produtos/${antigo}`)).json.setor).toBe("bar");
    const c2 = await req("POST", "/v1/areas-producao", { nome: "Cozinha 2" });
    expect(c2.status, JSON.stringify(c2.json)).toBe(201);
    expect(c2.json.chave).toBe("cozinha 2");
    expect((await req("POST", "/v1/areas-producao", { nome: "cozinha  2" })).json.erro).toBe("area_existe");
    const lista = (await req("GET", "/v1/areas-producao")).json;
    expect(lista.map((x: { nome: string }) => x.nome)).toEqual(["Cozinha 2", "Bar"]);
    expect(lista[1].id).toBeNull(); // em uso, ainda sem cadastro
    const burger = (await req("POST", "/v1/produtos", { descricao: "X-Burger", preco: 2500, controla_estoque: false, setor: "cozinha 2" })).json.id;
    const imp = await req("POST", "/v1/impressoras", { nome: "Cozinha fundos", tipo: "rede", endereco: "192.168.0.50:9100", setor: "cozinha 2" });
    expect(imp.status, JSON.stringify(imp.json)).toBe(201);
    expect((await req("PATCH", `/v1/areas-producao/${c2.json.id}`, { nome: "Chapa" })).status).toBe(200);
    expect((await req("GET", `/v1/produtos/${burger}`)).json.setor).toBe("chapa");
    expect((await req("GET", "/v1/impressoras")).json.find((i: { nome: string }) => i.nome === "Cozinha fundos").setor).toBe("chapa");
    expect((await req("DELETE", `/v1/areas-producao/${c2.json.id}`)).status).toBe(204);
    expect((await req("GET", `/v1/produtos/${burger}`)).json.setor).toBeNull();
    // o nome volta a ficar livre
    expect((await req("POST", "/v1/areas-producao", { nome: "Chapa" })).status).toBe(201);
  });
});
