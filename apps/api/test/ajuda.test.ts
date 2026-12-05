import { abrirSqliteNode, criarArmazem } from "@caixai/db";
import { describe, expect, it } from "vitest";
import { criarApp } from "../src/index.js";

describe("Central de Ajuda: tipo de negócio pelo uso", () => {
  it("empresa nova é comércio; com mesa vira food; sem login, 401", async () => {
    const a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => Date.UTC(2026, 11, 5, 12) });
    const app = criarApp(a, { permiteCadastro: true });
    const tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Bar", nome: "Ana", email: "ana@b.com", senha: "senha-forte-1" }) })).json()).token;
    const h = { authorization: `Bearer ${tk}`, "content-type": "application/json" };
    expect((await (await app.request("/v1/ajuda/perfil", { headers: h })).json()).ramo).toBe("supermercado");
    expect((await app.request("/v1/mesas", { method: "POST", headers: h, body: JSON.stringify({ de: 1, ate: 2, area: "Salão" }) })).status).toBeLessThan(300);
    expect((await (await app.request("/v1/ajuda/perfil", { headers: h })).json()).ramo).toBe("food");
    expect((await app.request("/v1/ajuda/perfil")).status).toBe(401);
    await a.fechar();
  });
});
