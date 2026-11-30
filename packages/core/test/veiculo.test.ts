import { describe, expect, it } from "vitest";
import { chassiValido, descricaoVeiculo, formatarPlaca, placaValida, problemasVeiculo, renavamValido, valorFipe, type FichaVeiculo } from "../src/index.js";

describe("veículo", () => {
  it("placa antiga e Mercosul", () => {
    expect(placaValida("ABC-1234")).toBe(true);
    expect(placaValida("abc1d23")).toBe(true);
    expect(placaValida("AB12345")).toBe(false);
    expect(formatarPlaca("abc1234")).toBe("ABC-1234");
    expect(formatarPlaca("ABC1D23")).toBe("ABC1D23");
  });
  it("chassi: 17, sem I O Q", () => {
    expect(chassiValido("9BWZZZ377VT004251")).toBe(true);
    expect(chassiValido("9BWZZZ377VT00425")).toBe(false);
    expect(chassiValido("9BWZZZ377VT00425O")).toBe(false);
  });
  it("renavam com dígito", () => {
    expect(renavamValido("00639884962")).toBe(true);
    expect(renavamValido("639884962")).toBe(true);
    expect(renavamValido("00639884963")).toBe(false);
    expect(renavamValido("11111111111")).toBe(false);
  });
  it("descrição e problemas", () => {
    const v: FichaVeiculo = { tipo_veiculo: "carros", marca: "VW", modelo: "Amarok", versao: "Highline 2.0", ano_fabricacao: 2014, ano_modelo: 2015, cor: "Prata", situacao: "seminovo", km: 98000, placa: "ABC1D23" };
    expect(descricaoVeiculo(v)).toBe("VW Amarok Highline 2.0 2014/2015 Prata");
    expect(problemasVeiculo(v, 2026)).toEqual([]);
    expect(problemasVeiculo({ ...v, ano_modelo: 2017 }, 2026).join()).toMatch(/ano do modelo/);
    expect(problemasVeiculo({ ...v, situacao: "novo" }, 2026).join()).toMatch(/0 km/);
    expect(problemasVeiculo({ ...v, placa: "X" }, 2026).join()).toMatch(/Placa/);
  });
  it("valor FIPE em centavos", () => {
    expect(valorFipe("R$ 85.386,00")).toBe(8538600);
    expect(valorFipe(null)).toBeNull();
  });
});
