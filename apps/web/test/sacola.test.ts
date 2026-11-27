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
