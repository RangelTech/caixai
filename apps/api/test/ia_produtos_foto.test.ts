import { describe, expect, it } from "vitest";
import { atalhoProdutos } from "../src/servicos/atalhoProdutos.js";
import type { ModeloIa } from "../src/servicos/ia.js";

const fila = (...r: string[]): ModeloIa => ({ async *responder() { yield r.shift() ?? "{}"; } });
function api() {
  const gravou: unknown[] = [];
  const chamar = (async (c: string, m = "GET", corpo?: unknown) => {
    if (m === "POST") { gravou.push(corpo); return { status: 201, json: { id: "x" } }; }
    if (c.startsWith("/v1/produtos?")) return { status: 200, json: c.includes("Coca") ? [{ descricao: "Refrigerante Coca-Cola lata 350 ml" }] : [] };
    if (c.startsWith("/v1/fiscal/ncm?")) return { status: 200, json: { itens: [{ codigo: "18063210", nome: "Chocolate", apelido: "chocolate" }] } };
    return { status: 200, json: {} };
  }) as never;
  return { gravou, chamar };
}
const foto = [{ nome: "prateleira.jpg", base64: Buffer.from([0xff, 0xd8, 0xff, 0xe0]).toString("base64") }];
const LIDO = JSON.stringify({ produtos: [{ nome: "Chocolate KitKat ao leite 41,5 g", codigo_barras: "7891000248768", preco: null }, { nome: "Wafer Trento 32 g", codigo_barras: null, preco: null }, { nome: "Refrigerante Coca-Cola lata 350 ml", codigo_barras: null, preco: null }], duvidas: [] });

describe("cadastro de produtos pela foto", () => {
  const g = api();
  const o = { quem: "t:u:c", chamar: g.chamar, agora: 1 };
  it("lista o que viu, marca o que já existe e pede os preços", async () => {
    const r = await atalhoProdutos({ ...o, mensagem: "cadastra esses produtos", arquivos: foto, modelo: fila(LIDO) });
    expect(r!.texto).toContain("Vi 3 produtos");
    expect(r!.texto).toMatch(/Coca-Cola.*já cadastrado/);
    expect(r!.texto).toContain("Qual o preço");
    expect(g.gravou).toHaveLength(0);
  });
  it("aplica os preços que a pessoa digitou e pede o sim", async () => {
    const r = await atalhoProdutos({ ...o, mensagem: "kitkat 5, trento 4,50", arquivos: [], modelo: fila(JSON.stringify({ assunto: "lista", produtos: [{ n: 1, preco: 5 }, { n: 2, preco: 4.5 }, { n: 3 }] })) });
    expect(r!.texto).toMatch(/R\$\s5,00[\s\S]*R\$\s4,50/);
    expect(r!.texto).toContain("Posso cadastrar os 2?");
  });
  it("no sim cadastra só os novos, com NCM e código de barras", async () => {
    const r = await atalhoProdutos({ ...o, mensagem: "sim", arquivos: [], modelo: fila() });
    expect(r!.texto).toContain("Cadastrei 2 produtos");
    expect(g.gravou).toEqual([
      { descricao: "Chocolate KitKat ao leite 41,5 g", preco: 500, ncm: "18063210", codigos: ["7891000248768"], controla_estoque: true },
      { descricao: "Wafer Trento 32 g", preco: 450, ncm: "18063210", controla_estoque: true },
    ]);
    expect(await atalhoProdutos({ ...o, mensagem: "sim", arquivos: [], modelo: fila() })).toBeNull();
  });
  it("foto de nota ou de caderno não é com ele", async () => {
    expect(await atalhoProdutos({ ...o, mensagem: "lança essa nota", arquivos: foto, modelo: fila(LIDO) })).toBeNull();
  });
});
