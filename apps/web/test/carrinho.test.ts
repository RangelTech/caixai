import { describe, expect, it } from "vitest";
import { carrinhoVazio, corpoVenda, lerEntrada, reduzir, totais, type ProdutoCaixa } from "../src/pdv/carrinho";

const refri: ProdutoCaixa = { id: "r", codigo: "2", descricao: "Refri", unidade: "UN", por_peso: false, preco: 949 };
const pao: ProdutoCaixa = { id: "p", codigo: "1", descricao: "Pão", unidade: "KG", por_peso: true, preco: 1990 };

describe("carrinho", () => {
  it("mesmo produto por unidade soma na mesma linha e vai para o fim", () => {
    let c = carrinhoVazio("v1");
    c = reduzir(c, { tipo: "adicionar", produto: refri, quantidade: 1000 });
    c = reduzir(c, { tipo: "adicionar", produto: pao, quantidade: 347 });
    c = reduzir(c, { tipo: "adicionar", produto: refri, quantidade: 2000 });
    expect(c.itens.map((i) => [i.produto.id, i.quantidade])).toEqual([["p", 347], ["r", 3000]]);
  });
  it("por peso e etiqueta nunca somam", () => {
    let c = carrinhoVazio("v1");
    c = reduzir(c, { tipo: "adicionar", produto: pao, quantidade: 300 });
    c = reduzir(c, { tipo: "adicionar", produto: pao, quantidade: 200 });
    c = reduzir(c, { tipo: "adicionar", produto: pao, quantidade: 696, etiqueta: "2000010013858", totalFixo: 1385 });
    expect(c.itens).toHaveLength(3);
    expect(totais(c)!.total).toBe(597 + 398 + 1385);
  });
  it("totais com desconto, remover zera desconto quando esvazia", () => {
    let c = reduzir(carrinhoVazio("v"), { tipo: "adicionar", produto: refri, quantidade: 2000 });
    c = reduzir(c, { tipo: "desconto", valor: 98 });
    expect(totais(c)).toMatchObject({ subtotal: 1898, total: 1800 });
    c = reduzir(c, { tipo: "remover", chave: c.itens[0]!.chave });
    expect(totais(c)).toBeNull();
    expect(c.desconto).toBe(0);
  });
  it("desconto maior que a venda não quebra a tela", () => {
    const c = reduzir(reduzir(carrinhoVazio("v"), { tipo: "adicionar", produto: refri, quantidade: 1000 }), { tipo: "desconto", valor: 5000 });
    expect(totais(c)!.total).toBe(949);
  });
});

describe("entrada do código", () => {
  it.each([
    ["7894900011517", { codigo: "7894900011517", quantidade: 1000 }],
    ["3*7894900011517", { codigo: "7894900011517", quantidade: 3000 }],
    ["0,5*1", { codigo: "1", quantidade: 500 }],
    ["2 x 15", { codigo: "15", quantidade: 2000 }],
    ["  ", null],
    ["0*1", null],
  ])("%s", (t, r) => expect(lerEntrada(t)).toEqual(r));
});

describe("corpo da venda", () => {
  it("etiqueta vai como etiqueta; resto com quantidade; cliente e cpf opcionais", () => {
    let c = reduzir(carrinhoVazio("v9"), { tipo: "adicionar", produto: refri, quantidade: 2000 });
    c = reduzir(c, { tipo: "adicionar", produto: pao, quantidade: 696, etiqueta: "2000010013858", totalFixo: 1385 });
    const corpo = corpoVenda(c, [{ forma: "dinheiro", valor: 5000 }]);
    expect(corpo).toEqual({ id: "v9", itens: [{ produto_id: "r", quantidade: 2000 }, { produto_id: "p", etiqueta: "2000010013858" }], desconto: 0, pagamentos: [{ forma: "dinheiro", valor: 5000 }] });
  });
});

describe("adicionais no caixa", () => {
  it("mesma escolha soma na linha; outra escolha vira outra linha; corpo leva os adicionais", () => {
    const combo: ProdutoCaixa = { id: "c", codigo: "9", descricao: "Combo + Bolo", unidade: "UN", por_peso: false, preco: 1200 };
    let c = reduzir(carrinhoVazio("v1"), { tipo: "adicionar", produto: combo, quantidade: 1000, extras: ["b"] });
    c = reduzir(c, { tipo: "adicionar", produto: combo, quantidade: 1000, extras: ["b"] });
    c = reduzir(c, { tipo: "adicionar", produto: { ...combo, descricao: "Combo + Pão", preco: 1000 }, quantidade: 1000, extras: ["p"] });
    expect(c.itens.map((i) => [i.produto.descricao, i.quantidade])).toEqual([["Combo + Bolo", 2000], ["Combo + Pão", 1000]]);
    expect(totais(c)!.total).toBe(3400);
    expect(corpoVenda(c, []).itens).toEqual([{ produto_id: "c", quantidade: 2000, adicionais: ["b"] }, { produto_id: "c", quantidade: 1000, adicionais: ["p"] }]);
  });
});
