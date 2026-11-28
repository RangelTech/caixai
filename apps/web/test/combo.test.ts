import { describe, expect, it } from "vitest";
import { alternarEscolha, faltando, gruposDe, textoLimite } from "../src/food/combo";

const todos = [
  { id: "coca", nome: "Coca", preco: 0, grupo: "Bebida" },
  { id: "suco", nome: "Suco", preco: 200, grupo: "Bebida" },
  { id: "k", nome: "Ketchup", preco: 0, grupo: "Molhos", grupo_min: 0, grupo_max: 2 },
  { id: "m", nome: "Maionese", preco: 0, grupo: "Molhos", grupo_min: 0, grupo_max: 2 },
  { id: "b", nome: "Barbecue", preco: 100, grupo: "Molhos", grupo_min: 0, grupo_max: 2 },
  { id: "bacon", nome: "Bacon", preco: 500, grupo: null },
];

describe("combo montável na tela", () => {
  it("grupos com a regra em português", () => {
    expect(gruposDe(todos).map((g) => [g.nome, textoLimite(g.limite)])).toEqual([
      ["Bebida", "escolha 1"],
      ["Molhos", "opcional, até 2"],
    ]);
  });

  it("bebida troca; molhos param no máximo; extras livres; botão trava até escolher a bebida", () => {
    let s: string[] = [];
    expect(faltando(todos, s)).toEqual(["Bebida"]);
    s = alternarEscolha(todos, s, "coca");
    s = alternarEscolha(todos, s, "suco");
    expect(s).toEqual(["suco"]);
    for (const id of ["k", "m", "b"]) s = alternarEscolha(todos, s, id);
    expect(s).toEqual(["suco", "k", "m"]);
    s = alternarEscolha(todos, s, "bacon");
    s = alternarEscolha(todos, s, "k");
    expect(s).toEqual(["suco", "m", "bacon"]);
    expect(faltando(todos, s)).toEqual([]);
  });
});
