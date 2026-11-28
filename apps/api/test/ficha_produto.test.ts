import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

// JPEG de 1x1 (o menor que existe): basta para conferir que a foto vai e volta inteira
const JPEG = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACv/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AN//Z";

describe("ficha do produto: foto, cardápio, estoque na lista", () => {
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
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Lanche Bom", nome: "Ana", email: "ana@l.com", senha: "senha-forte-1" }) })).json()).token;
  });
  afterAll(async () => a.fechar());

  it("foto: grava, aparece na ficha e no cardápio por endereço público; trocar muda o endereço; tirar some", async () => {
    const x = (await req("POST", "/v1/produtos", { descricao: "X-Salada", preco: 2500, controla_estoque: false, setor: "cozinha" })).json.id;
    expect((await req("PUT", `/v1/produtos/${x}/foto`, { imagem: "data:text/html;base64,AAAA" })).status).toBe(422);
    expect((await req("PUT", `/v1/produtos/${x}/foto`, { imagem: JPEG })).status).toBe(204);
    const ficha = (await req("GET", `/v1/produtos/${x}`)).json;
    expect(ficha).toMatchObject({ foto: JPEG, setor: "cozinha", no_cardapio: true });
    expect((await req("GET", "/v1/produtos?q=salada")).json[0]).toMatchObject({ tem_foto: true });
    const cardapio = (await req("GET", "/v1/cardapio")).json;
    const url = cardapio.flatMap((g: { produtos: { id: string; foto: string | null }[] }) => g.produtos).find((p: { id: string }) => p.id === x).foto as string;
    expect(url).toMatch(/^\/v1\/publico\/fotos\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.jpg$/);
    const img = await app.request(url); // sem login: o QR da mesa e o totem abrem assim
    expect(img.status).toBe(200);
    expect(img.headers.get("content-type")).toBe("image/jpeg");
    expect(Buffer.from(await img.arrayBuffer()).toString("base64")).toBe(JPEG.split(",")[1]);
    await req("PUT", `/v1/produtos/${x}/foto`, { imagem: JPEG });
    const url2 = (await req("GET", "/v1/cardapio")).json.flatMap((g: { produtos: { id: string; foto: string | null }[] }) => g.produtos).find((p: { id: string }) => p.id === x).foto;
    expect(url2).not.toBe(url);
    expect((await app.request(url)).status).toBe(404);
    expect((await req("DELETE", `/v1/produtos/${x}/foto`)).status).toBe(204);
    expect((await req("GET", `/v1/produtos/${x}`)).json.foto).toBeNull();
  });

  it("aparece no cardápio: desligado fica só no caixa", async () => {
    const sacola = (await req("POST", "/v1/produtos", { descricao: "Sacola", preco: 10, controla_estoque: false, no_cardapio: false })).json.id;
    const nomes = () => req("GET", "/v1/cardapio").then((r) => r.json.flatMap((g: { produtos: { descricao: string }[] }) => g.produtos.map((p) => p.descricao)));
    expect(await nomes()).not.toContain("Sacola");
    await req("PATCH", `/v1/produtos/${sacola}`, { no_cardapio: true });
    expect(await nomes()).toContain("Sacola");
    // PATCH de outro campo não mexe no cardápio
    await req("PATCH", `/v1/produtos/${sacola}`, { no_cardapio: false });
    await req("PATCH", `/v1/produtos/${sacola}`, { preco: 20 });
    expect(await nomes()).not.toContain("Sacola");
  });

  it("saldo do estoque vem na lista e na ficha (só de quem controla)", async () => {
    const refri = (await req("POST", "/v1/produtos", { descricao: "Refri lata", preco: 600, controla_estoque: true, estoque_minimo: 12000 })).json.id;
    const e = await req("POST", "/v1/estoque/movimentos", { tipo: "entrada", itens: [{ produto_id: refri, quantidade: 5000, custo_unitario: 300 }] });
    expect(e.status, JSON.stringify(e.json)).toBe(201);
    expect((await req("GET", "/v1/produtos?q=refri")).json[0]).toMatchObject({ saldo: 5000, estoque_minimo: 12000 });
    expect((await req("GET", `/v1/produtos/${refri}`)).json.saldo).toBe(5000);
    expect((await req("GET", "/v1/produtos?q=salada")).json[0].saldo).toBeNull();
  });
});
