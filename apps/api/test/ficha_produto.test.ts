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

  it("nichos: marca e referência na busca; atacado no caixa e no pedido; regras do atacado", async () => {
    expect((await req("POST", "/v1/produtos", { descricao: "X", preco: 1000, preco_atacado: 800 })).json.erro).toBeTruthy();
    expect((await req("POST", "/v1/produtos", { descricao: "Pastilha", preco: 1000, preco_atacado: 1200, atacado_min: 6000 })).json.erro).toBe("atacado_caro");
    const pastilha = (await req("POST", "/v1/produtos", { descricao: "Pastilha de freio dianteira", preco: 12000, controla_estoque: false, marca: "Bosch", referencia: "0986BB0578", localizacao: "Corredor 3", embalagem_qtd: 4 })).json.id;
    expect((await req("GET", "/v1/produtos?q=0986bb0578")).json[0]).toMatchObject({ id: pastilha, marca: "Bosch", localizacao: "Corredor 3" });
    expect((await req("GET", "/v1/produtos?q=bosch")).json[0].id).toBe(pastilha);
    const agua = (await req("POST", "/v1/produtos", { descricao: "Água 500 ml", preco: 300, controla_estoque: false, preco_atacado: 200, atacado_min: 12000 })).json.id;
    await req("POST", "/v1/caixa/abrir", { valor_abertura: 0 });
    const v1 = await req("POST", "/v1/vendas", { id: crypto.randomUUID(), itens: [{ produto_id: agua, quantidade: 11000 }], pagamentos: [{ forma: "dinheiro", valor: 3300 }] });
    expect(v1.status, JSON.stringify(v1.json)).toBe(201);
    expect(v1.json.total).toBe(3300);
    const v2 = await req("POST", "/v1/vendas", { id: crypto.randomUUID(), itens: [{ produto_id: agua, quantidade: 12000 }], pagamentos: [{ forma: "dinheiro", valor: 2400 }] });
    expect(v2.json.total).toBe(2400);
    const ped = await req("POST", "/v1/pedidos", { id: crypto.randomUUID(), itens: [{ produto_id: agua, quantidade: 24000 }] });
    expect(ped.status, JSON.stringify(ped.json)).toBe(201);
    expect(ped.json.total).toBe(4800);
  });

  it("categorias: ordem do cardápio, renomear, apagar deixa o produto sem categoria e libera o nome", async () => {
    const lanches = (await req("POST", "/v1/categorias", { nome: "Lanches" })).json.id;
    const bebidas = (await req("POST", "/v1/categorias", { nome: "Bebidas" })).json.id;
    const p = (await req("POST", "/v1/produtos", { descricao: "Suco", preco: 800, controla_estoque: false, categoria_id: bebidas })).json.id;
    expect((await req("PUT", "/v1/categorias-ordem", { ids: [bebidas, lanches] })).status).toBe(204);
    const cats = (await req("GET", "/v1/categorias")).json.map((c: { nome: string }) => c.nome);
    expect(cats.indexOf("Bebidas")).toBeLessThan(cats.indexOf("Lanches"));
    const nomesCard = (await req("GET", "/v1/cardapio")).json.map((g: { nome: string }) => g.nome);
    expect(nomesCard.indexOf("Bebidas")).toBeLessThan(nomesCard.indexOf("Lanches") === -1 ? 99 : nomesCard.indexOf("Lanches"));
    expect((await req("DELETE", `/v1/categorias/${bebidas}`)).status).toBe(204);
    expect((await req("GET", `/v1/produtos/${p}`)).json.categoria_id).toBeNull();
    expect((await req("GET", "/v1/categorias")).json.map((c: { nome: string }) => c.nome)).not.toContain("Bebidas");
    expect((await req("POST", "/v1/categorias", { nome: "Bebidas" })).status).toBe(201);
  });

  it("posição do estoque: valor a custo e a venda, abaixo do mínimo e sem custo", async () => {
    const r = (await req("GET", "/v1/relatorios/estoque-posicao")).json;
    const refri = r.itens.find((x: { descricao: string }) => x.descricao === "Refri lata");
    expect(refri).toMatchObject({ saldo: 5000, abaixo_minimo: true, valor_venda: 3000, custo: 300, valor_custo: 1500 });
    expect(r.totais.abaixo_minimo).toBeGreaterThanOrEqual(1);
    expect(r.totais.valor_custo).toBeGreaterThanOrEqual(1500);
    expect(r.totais.valor_venda).toBeGreaterThanOrEqual(3000);
  });
});
