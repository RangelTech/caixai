import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

describe("painel interno do Caixaí (spec 80)", () => {
  let a: Armazem;
  let app: AppCaixai;
  let dono: string;
  const req = async (m: string, c: string, corpo?: unknown, auth?: string) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", ...(auth ? { authorization: auth } : {}) }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const x = await r.text();
    return { status: r.status, json: x ? JSON.parse(x) : null };
  };
  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem" });
    app = criarApp(a, { permiteCadastro: true, painel: { usuario: "socio", senha: "senha-do-painel", maquinasCasa: [{ nome: "VPS central", papel: "nuvem", custo: 150 }] } });
    dono = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Oficina do Zé", nome: "Zé", email: "ze@of.com", senha: "senha-forte-1" }) })).json()).token;
    await app.request("/v1/os", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${dono}` }, body: JSON.stringify({ cliente_nome: "Paulo Lima", equipamento: "Gol", defeito: "Freio" }) });
  });
  afterAll(async () => a.fechar());

  it("só entra com o login dos sócios; mostra o raio-x de cada empresa e as máquinas com custo", async () => {
    expect((await req("GET", "/v1/painel/clientes")).status).toBe(401);
    expect((await req("POST", "/v1/painel/entrar", { usuario: "socio", senha: "errada" })).status).toBe(401);
    const tk = (await req("POST", "/v1/painel/entrar", { usuario: "socio", senha: "senha-do-painel" })).json.token as string;
    const auth = `Painel ${tk}`;
    expect((await req("GET", "/v1/painel/clientes", undefined, `Bearer ${dono}`)).status).toBe(401);
    const cs = (await req("GET", "/v1/painel/clientes", undefined, auth)).json;
    expect(cs[0]).toMatchObject({ empresa: "Oficina do Zé", dono: "Zé", email: "ze@of.com", lojas: 1, usuarios: 1, segmento: "Oficina e assistência", maquina: { tipo: "nuvem (SaaS)" } });
    const r = (await req("GET", "/v1/painel/resumo", undefined, auth)).json;
    expect(r).toMatchObject({ total_empresas: 1, custo_maquinas: 150, maquinas: [{ nome: "VPS central", custo: 150 }] });
  });
});
