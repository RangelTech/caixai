import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

describe("clientes: filtros escondidos e paginação (spec 73 §8)", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  const req = async (m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    return { status: r.status, json: await r.json().catch(() => null) };
  };
  const end = (municipio: string, uf: string, bairro = "Centro") => ({ logradouro: "Rua A", numero: "1", bairro, cMun: "5208707", municipio, uf, cep: "74000-000" });
  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => Date.UTC(2026, 11, 1, 15) });
    app = criarApp(a, { permiteCadastro: true });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Loja", nome: "Dono", email: "dono@l.com", senha: "senha-forte-1" }) })).json()).token;
    for (const [nome, cidade, uf, email] of [
      ["Leandro Souza", "São Paulo", "SP", "l@x.com"],
      ["Luz Mercearia", "Goiânia", "GO", ""],
      ["Ana Lima", "Campinas", "SP", ""],
      ["Lúcia Rocha", "Santos", "SP", ""],
    ] as const)
      expect((await req("POST", "/v1/clientes", { nome, email, endereco: end(cidade, uf) })).status).toBe(201);
  });
  afterAll(async () => a.fechar());

  const nomes = (r: { json: { nome: string }[] }) => r.json.map((c) => c.nome).sort((x, y) => x.localeCompare(y, "pt-BR"));

  it("clientes que começam com L, região de SP e cidade sem acento", async () => {
    expect(nomes(await req("GET", "/v1/clientes?inicial=l"))).toEqual(["Leandro Souza", "Lúcia Rocha", "Luz Mercearia"]);
    expect(nomes(await req("GET", "/v1/clientes?inicial=l&uf=SP"))).toEqual(["Leandro Souza", "Lúcia Rocha"]);
    expect(nomes(await req("GET", "/v1/clientes?cidade=sao%20paulo"))).toEqual(["Leandro Souza"]);
    expect(nomes(await req("GET", "/v1/clientes?com_email=1"))).toEqual(["Leandro Souza"]);
  });

  it("paginação com e sem filtro", async () => {
    expect((await req("GET", "/v1/clientes?limite=2&pagina=1")).json).toHaveLength(2);
    expect((await req("GET", "/v1/clientes?uf=SP&limite=2&pagina=1")).json).toHaveLength(1);
  });
});
