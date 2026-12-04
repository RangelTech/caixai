import { describe, expect, it } from "vitest";
import { montarMenu, ocultasDoJeito } from "../src/menu";

describe("menu pelo jeito de atender (spec 82)", () => {
  const telas = ["agenda", "ordens_servico", "consultorio", "campo", "ficha_clientes"];
  const nomes = (modo: "saude" | "beleza" | null | undefined) => montarMenu(telas, undefined, ocultasDoJeito(modo)).flatMap((g) => g.itens.map((i) => i.tela));
  it("clínica vê o consultório e não a OS; salão não vê nenhum dos dois; oficina vê OS e campo", () => {
    expect(nomes("saude")).toEqual(expect.arrayContaining(["consultorio", "ficha_clientes"]));
    expect(nomes("saude")).not.toContain("ordens_servico");
    expect(nomes("beleza")).not.toContain("consultorio");
    expect(nomes("beleza")).toContain("ficha_clientes");
    expect(nomes(null)).toEqual(expect.arrayContaining(["ordens_servico", "campo"]));
    expect(nomes(null)).not.toContain("consultorio");
    expect(nomes(undefined)).toContain("consultorio");
  });
});
