import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

// Loja de roupa: um modelo vira um produto por cor e tamanho (pedido do Lucas, 29/11).
describe("cadastro em grade", () => {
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
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Moda", nome: "Lia", email: "lia@m.com", senha: "senha-forte-1" }) })).json()).token;
  });
  afterAll(async () => a.fechar());

  it("2 cores x 3 tamanhos = 6 produtos com nome, referência e código próprios", async () => {
    const r = await req("POST", "/v1/produtos/grade", { base: { descricao: "Camiseta básica", preco: 5990, referencia: "cam01", ncm: "61091000" }, cores: ["Azul", "Preta"], tamanhos: ["P", "M", "G", "M"] });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    expect(r.json.criados.map((x: { descricao: string }) => x.descricao)).toEqual([
      "Camiseta básica Azul P", "Camiseta básica Azul M", "Camiseta básica Azul G",
      "Camiseta básica Preta P", "Camiseta básica Preta M", "Camiseta básica Preta G",
    ]);
    expect(new Set(r.json.criados.map((x: { codigo: string }) => x.codigo)).size).toBe(6);
    const um = (await req("GET", `/v1/produtos/${r.json.criados[4].id}`)).json;
    expect(um).toMatchObject({ referencia: "CAM01-PRETA-M", preco: 5990, ncm: "61091000", controla_estoque: true });
    const busca = (await req("GET", "/v1/produtos?q=preta%20m")).json as { descricao: string }[];
    expect(busca.map((p) => p.descricao)).toContain("Camiseta básica Preta M");
  });

  it("só tamanhos também vale; vazio e grande demais são recusados", async () => {
    const r = await req("POST", "/v1/produtos/grade", { base: { descricao: "Calça jeans", preco: 15990 }, tamanhos: ["38", "40"] });
    expect(r.json.criados.map((x: { descricao: string }) => x.descricao)).toEqual(["Calça jeans 38", "Calça jeans 40"]);
    expect((await req("POST", "/v1/produtos/grade", { base: { descricao: "Meia", preco: 990 } })).json.erro).toBe("grade_vazia");
    const muitos = Array.from({ length: 11 }, (_, i) => `T${i}`);
    expect((await req("POST", "/v1/produtos/grade", { base: { descricao: "Meia", preco: 990 }, tamanhos: muitos, cores: muitos })).json.erro).toBe("grade_grande");
  });

  it("a busca do PDV traz a miniatura da foto", async () => {
    const JPEG = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==";
    const id = (await req("POST", "/v1/produtos", { descricao: "Cerveja lata 350ml", preco: 429 })).json.id;
    expect((await req("PUT", `/v1/produtos/${id}/foto`, { imagem: JPEG })).status).toBe(204);
    const r = (await req("GET", "/v1/pdv/produtos?q=cerveja")).json as { id: string; foto: string | null }[];
    expect(r.find((p) => p.id === id)!.foto).toMatch(/^\/v1\/publico\/fotos\/.+\.jpg$/);
  });
});
