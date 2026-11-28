import { describe, expect, it } from "vitest";
import { buscarNcm, ncmPorCodigo, vigenciaNcm } from "../src/servicos/ncm.js";

describe("tabela oficial de NCM", () => {
  it("tem a vigência e acha pelo código completo", () => {
    expect(vigenciaNcm()).toMatch(/Vigente/);
    expect(ncmPorCodigo("2203.00.00")).toMatchObject({ codigo: "22030000", nome: "Cervejas de malte" });
    expect(ncmPorCodigo("99999999")).toBeNull();
  });

  it("busca pelo começo do código", () => {
    const r = buscarNcm("8708");
    expect(r.length).toBeGreaterThan(5);
    expect(r.every((x) => x.codigo.startsWith("8708"))).toBe(true);
  });

  it.each([
    ["cerveja", "2203"], // bar, distribuidora de bebidas
    ["biscoitos", "1905"], // padaria, distribuidora de alimentos
    ["pastilha freio", "6813"], // autopeças (guarnições de fricção)
    ["amortecedor", "8708"], // autopeças
    ["queijo", "0406"], // laticínio, lanchonete
    ["pão", "1905"], // padaria (com acento)
  ])("busca por nome: %s → posição %s entre os primeiros", (q, pos) => {
    const r = buscarNcm(q);
    expect(r.slice(0, 8).some((x) => x.codigo.startsWith(pos)), JSON.stringify(r.slice(0, 5))).toBe(true);
    expect(r.every((x) => x.nome.length > 0)).toBe(true);
  });
});
