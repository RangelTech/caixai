// Spec 99 §4.3: conferência da expedição: a lista traz os códigos de barras; só confere quando bate item a item.
import { abrirSqliteNode, criarArmazem } from "@caixai/db";
import { describe, expect, it } from "vitest";
import { criarApp } from "../src/index.js";

describe("conferência do pedido", () => {
  it("lista com códigos, recusa divergência e grava quando bate", async () => {
    const a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem" });
    const app = criarApp(a, { permiteCadastro: true });
    const tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Distribuidora", nome: "Sandra", email: "s@d.com", senha: "senha-forte-1" }) })).json()).token;
    const req = async (m: string, c: string, b?: unknown) => {
      const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(b ? { body: JSON.stringify(b) } : {}) });
      return { status: r.status, json: await r.json() };
    };
    const agua = (await req("POST", "/v1/produtos", { descricao: "Água 12un", preco: 3000, codigos: ["7891234567895"] })).json.id;
    const suco = (await req("POST", "/v1/produtos", { descricao: "Suco 1L", preco: 900 })).json.id;
    const cli = (await req("POST", "/v1/clientes", { nome: "Mercado Bom" })).json.id;
    const p = (await req("POST", "/v1/pedidos", { cliente_id: cli, itens: [{ produto_id: agua, quantidade: 3000 }, { produto_id: suco, quantidade: 2000 }] })).json;
    await req("POST", `/v1/pedidos/${p.id}/status`, { para: "em_separacao" });
    const lista = (await req("GET", `/v1/pedidos/${p.id}/conferencia`)).json;
    expect(lista.itens.find((i: { produto_id: string }) => i.produto_id === agua).codigos).toContain("7891234567895");
    const errado = await req("POST", `/v1/pedidos/${p.id}/conferencia`, { itens: [{ produto_id: agua, quantidade: 2000 }, { produto_id: suco, quantidade: 2000 }] });
    expect([errado.status, errado.json.erro]).toEqual([422, "conferencia_divergente"]);
    expect(errado.json.mensagem).toMatch(/Água 12un \(pedido 3, lido 2\)/);
    const ok = await req("POST", `/v1/pedidos/${p.id}/conferencia`, { itens: [{ produto_id: agua, quantidade: 3000 }, { produto_id: suco, quantidade: 2000 }] });
    expect(ok.json.conferido).toBe(true);
    expect((await req("GET", `/v1/pedidos/${p.id}/conferencia`)).json.conferido_em).toBeGreaterThan(0);
    await a.fechar();
  });
});
