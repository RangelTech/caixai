import { describe, expect, it } from "vitest";
import { contarItens, filtrarCardapio, haQuanto, itensParaApi, obsDe, quantidadeDe, somar, totalSacola, type ProdutoCardapio } from "../src/food/sacola";

const chopp: ProdutoCardapio = { id: "a", descricao: "Chopp 300ml", preco: 1200, unidade: "UN", por_peso: false };
const burger: ProdutoCardapio = { id: "b", descricao: "X-Búrguer", preco: 3200, unidade: "UN", por_peso: false };

describe("sacola", () => {
  it("soma, junta a mesma combinação e tira quando zera", () => {
    let s = somar([], chopp);
    s = somar(s, chopp);
    s = somar(s, burger);
    expect(s.map((x) => [x.produto.id, x.qtd])).toEqual([["a", 2], ["b", 1]]);
    expect(totalSacola(s)).toBe(5600);
    expect(contarItens(s)).toBe(3);
    s = somar(s, burger, -1);
    expect(s).toHaveLength(1);
    expect(somar([], chopp, -1)).toEqual([]);
  });
  it("observação separa a linha e vai para a API em milésimos", () => {
    let s = somar([], burger);
    s = somar(s, burger, 1, "sem cebola");
    expect(quantidadeDe(s, "b")).toBe(2);
    s = obsDe(s, 0, "bem passado");
    expect(itensParaApi(s)).toEqual([
      { produto_id: "b", quantidade: 1000, obs: "bem passado" },
      { produto_id: "b", quantidade: 1000, obs: "sem cebola" },
    ]);
  });
  it("busca sem acento e tempo decorrido", () => {
    const g = [{ id: "1", nome: "Lanches", produtos: [burger] }, { id: "2", nome: "Bebidas", produtos: [chopp] }];
    expect(filtrarCardapio(g, "burguer").map((x) => x.nome)).toEqual(["Lanches"]);
    expect(filtrarCardapio(g, "")).toBe(g);
    const agora = Date.UTC(2026, 10, 27, 20, 0);
    expect(haQuanto(agora - 30_000, agora)).toBe("agora");
    expect(haQuanto(agora - 7 * 60_000, agora)).toBe("há 7 min");
    expect(haQuanto(agora - 75 * 60_000, agora)).toBe("há 1h15");
  });
});

describe("adicionais na sacola", () => {
  it("mesma combinação junta; combinação diferente vira outra linha; preço e nome somados; API leva os ids", async () => {
    const { somar, comAdicionais, itensParaApi, totalSacola, tirarUm, quantidadeDe } = await import("../src/food/sacola");
    const xb = { id: "p1", descricao: "X-Burguer", preco: 3200, unidade: "UN", por_peso: false, adicionais: [{ id: "a1", nome: "Bacon", preco: 400 }, { id: "a2", nome: "Ovo", preco: 300 }] };
    let s = somar([], comAdicionais(xb, ["a1"]), 1, "", ["a1"]);
    s = somar(s, comAdicionais(xb, ["a1"]), 1, "", ["a1"]);
    s = somar(s, comAdicionais(xb, ["a2", "a1"]), 1, "", ["a2", "a1"]);
    s = somar(s, xb);
    expect(s.map((x) => [x.produto.descricao, x.qtd])).toEqual([["X-Burguer + Bacon", 2], ["X-Burguer + Bacon, Ovo", 1], ["X-Burguer", 1]]);
    expect(totalSacola(s)).toBe(2 * 3600 + 3900 + 3200);
    expect(itensParaApi(s)[1]).toEqual({ produto_id: "p1", quantidade: 1000, adicionais: ["a2", "a1"] });
    expect(itensParaApi(s)[2]).toEqual({ produto_id: "p1", quantidade: 1000 });
    expect(quantidadeDe(s, "p1")).toBe(4);
    expect(quantidadeDe(tirarUm(s, "p1"), "p1")).toBe(3);
  });
});
