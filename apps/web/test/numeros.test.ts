import { describe, expect, it } from "vitest";
import { formatarDocumento, formatarTelefone } from "../src/telas/Pessoas";
import { textoMargem } from "../src/telas/Produtos";
import { lerDinheiro, lerQuantidade, reais } from "../src/ui/numeros";

describe("números das telas", () => {
  it.each([
    ["3", 3000],
    ["2,5", 2500],
    ["0,347", 347],
    ["1.250", 1250000],
    ["", null],
    ["2,5555", null],
    ["abc", null],
  ])("quantidade %s", (t, m) => expect(lerQuantidade(t)).toBe(m));
  it("dinheiro", () => {
    expect(lerDinheiro("12,90")).toBe(1290);
    expect(lerDinheiro("")).toBeNull();
    expect(lerDinheiro("12.90")).toBeNull();
    expect(reais(123456)).toBe("R$ 1.234,56");
    expect(reais(null)).toBe("—");
  });
  it("margem", () => {
    expect(textoMargem(1000, 600)).toBe("40%");
    expect(textoMargem(899, 540)).toBe("39,9%");
    expect(textoMargem(1000, null)).toBeNull();
  });
  it("documento e telefone", () => {
    expect(formatarDocumento("52998224725")).toBe("529.982.247-25");
    expect(formatarDocumento("11222333000181")).toBe("11.222.333/0001-81");
    expect(formatarTelefone("11987654321")).toBe("(11) 98765-4321");
    expect(formatarTelefone("1134567890")).toBe("(11) 3456-7890");
  });
});

import { intervalo } from "../src/telas/Vendas";
describe("período das vendas", () => {
  const agora = new Date(2026, 10, 25, 15, 30);
  it("hoje, ontem e 7 dias", () => {
    const h = intervalo("hoje", agora);
    expect(new Date(h.de).getHours()).toBe(0);
    expect(h.ate - h.de).toBe(86_400_000 - 1);
    expect(intervalo("ontem", agora).ate).toBe(h.de - 1);
    expect(intervalo("7", agora).de).toBe(h.de - 6 * 86_400_000);
  });
});

import { textoWhatsApp } from "../src/telas/Pedidos";
describe("orçamento pelo WhatsApp", () => {
  it("texto com itens, total e validade", () => {
    const t = textoWhatsApp({ numero: 7, tipo: "orcamento", empresa: "Depósito Forte", total: 107820, validade: "2026-12-02", itens: [{ produto_id: "x", descricao: "Cimento 50kg", unidade: "UN", quantidade: 20000, preco_unitario: 3990, desconto: 0, total: 79800 }] });
    expect(t).toContain("*Depósito Forte*");
    expect(t).toContain("Orçamento nº 7");
    expect(t).toContain("• 20 UN Cimento 50kg — R$ 798,00");
    expect(t).toContain("*Total: R$ 1.078,20*");
    expect(t).toContain("Válido até 02/12/2026");
  });
});

import { periodoFluxo } from "../src/telas/Fluxo";
describe("períodos do fluxo", () => {
  const h = new Date(2026, 10, 25);
  it("30 dias, este mês e mês que vem (dezembro tem 31)", () => {
    expect(periodoFluxo("30", h)).toEqual({ de: "2026-11-25", ate: "2026-12-24" });
    expect(periodoFluxo("mes", h)).toEqual({ de: "2026-11-01", ate: "2026-11-30" });
    expect(periodoFluxo("proximo", h)).toEqual({ de: "2026-12-01", ate: "2026-12-31" });
  });
});

import { bpParaPercentual, chaveEmBlocos, percentualParaBp } from "../src/telas/Notas";
describe("percentuais dos modelos tributários", () => {
  it("lê e escreve em pontos-base", () => {
    expect(percentualParaBp("18")).toBe(1800);
    expect(percentualParaBp("1,65")).toBe(165);
    expect(percentualParaBp("7,6%")).toBe(760);
    expect(percentualParaBp("")).toBeUndefined();
    expect(percentualParaBp("abc")).toBeNull();
    expect(percentualParaBp("101")).toBeNull();
    expect(bpParaPercentual(165)).toBe("1,65");
    expect(bpParaPercentual(undefined)).toBe("");
    expect(chaveEmBlocos("52261165505647000110650010000000421123456785")).toBe("5226 1165 5056 4700 0110 6500 1000 0000 4211 2345 6785");
  });
});

import { enderecoParaApi } from "../src/telas/Pessoas";
describe("endereço do cliente", () => {
  it("vazio vira null; UF maiúscula; opcionais vazios null", () => {
    expect(enderecoParaApi({})).toBeNull();
    expect(enderecoParaApi({ logradouro: " ", uf: "" })).toBeNull();
    expect(enderecoParaApi({ logradouro: "Rua A", numero: "1", bairro: "Centro", municipio: "Goiania", uf: "go", cep: "74000-000", cMun: "5208707" })).toEqual({
      logradouro: "Rua A", numero: "1", complemento: null, bairro: "Centro", municipio: "Goiania", uf: "GO", cep: "74000-000", cMun: "5208707", ie: null,
    });
  });
});

import { lerFator, textoEntrada } from "../src/telas/EntradaXml";
describe("entrada por XML", () => {
  it("fator e quantidade que entra", () => {
    expect(lerFator("12")).toBe(12000);
    expect(lerFator("0,5")).toBe(500);
    expect(lerFator("")).toBe(1000);
    expect(lerFator("abc")).toBe(1000);
    expect(textoEntrada(10000, 12000, "UN")).toBe("120 UN");
    expect(textoEntrada(2500, 1000, "KG")).toBe("2,5 KG");
  });
});

import { mesesRecentes } from "../src/telas/Notas";
describe("arquivos fiscais", () => {
  it("meses recentes atravessam o ano", () => {
    expect(mesesRecentes(3, new Date(2026, 0, 15))).toEqual(["2026-01", "2025-12", "2025-11"]);
  });
});

import { nomeModelo } from "../src/telas/Notas";
describe("modelos de nota", () => {
  it("nome pelo modelo", () => {
    expect([nomeModelo(65), nomeModelo(55), nomeModelo(0)]).toEqual(["NFC-e", "NF-e", "NFS-e"]);
  });
});
