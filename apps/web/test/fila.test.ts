import { describe, expect, it } from "vitest";
import { ErroApi } from "../src/api";
import { enviarPendentes, guardar, lerFila, type Armazenamento } from "../src/pedidos/fila";

const memoria = (): Armazenamento => {
  let v: string | null = null;
  return { ler: () => v, gravar: (x) => void (v = x) };
};

describe("fila do vendedor sem sinal", () => {
  it("guarda e envia quando a internet volta, com o id gerado no aparelho", async () => {
    const arm = memoria();
    guardar({ id: "a", tipo: "pedido", corpo: { itens: [1] } }, arm);
    guardar({ id: "b", tipo: "orcamento", corpo: { itens: [2] } }, arm);
    const enviados: unknown[] = [];
    const r = await enviarPendentes(async (tipo, corpo) => void enviados.push([tipo, corpo]), arm);
    expect(r).toEqual({ enviados: 2, restantes: 0 });
    expect(enviados).toEqual([["pedido", { itens: [1], id: "a" }], ["orcamento", { itens: [2], id: "b" }]]);
    expect(lerFila(arm)).toEqual([]);
  });
  it("sem conexão para e mantém tudo", async () => {
    const arm = memoria();
    guardar({ id: "a", tipo: "pedido", corpo: {} }, arm);
    guardar({ id: "b", tipo: "pedido", corpo: {} }, arm);
    const r = await enviarPendentes(async () => {
      throw new ErroApi(0, "sem_conexao", "sem rede");
    }, arm);
    expect(r).toEqual({ enviados: 0, restantes: 2 });
  });
  it("erro de regra fica marcado e não trava os outros", async () => {
    const arm = memoria();
    guardar({ id: "ruim", tipo: "pedido", corpo: {} }, arm);
    guardar({ id: "bom", tipo: "pedido", corpo: {} }, arm);
    const r = await enviarPendentes(async (_t, c) => {
      if (c.id === "ruim") throw new ErroApi(422, "produto_inexistente", "Produto inativo.");
    }, arm);
    expect(r).toEqual({ enviados: 1, restantes: 1 });
    expect(lerFila(arm)[0]).toMatchObject({ id: "ruim", tentativas: 1, ultimoErro: "Produto inativo." });
  });
  it("guardar de novo o mesmo id substitui (sem duplicar)", () => {
    const arm = memoria();
    guardar({ id: "a", tipo: "pedido", corpo: { v: 1 } }, arm);
    guardar({ id: "a", tipo: "pedido", corpo: { v: 2 } }, arm);
    expect(lerFila(arm)).toHaveLength(1);
    expect(lerFila(arm)[0]!.corpo).toEqual({ v: 2 });
  });
});
