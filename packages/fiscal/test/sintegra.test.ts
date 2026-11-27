import { describe, expect, it } from "vitest";
import { gerarNota, gerarSintegra, type DadosNota } from "../src/index.js";
import { notaDeCompra } from "./compra.js";

const end = { logradouro: "Av Rio Grande do Sul", numero: "343", bairro: "Setor Campinas", cMun: "5208707", municipio: "Goiania", uf: "GO", cep: "74520070" };
const empresa: DadosNota["emitente"] = { cnpj: "65505647000110", razao: "Mercadinho Ltda", ie: "101234567", regime: "presumido", endereco: end };
const pao = { codigo: "P01", descricao: "Pão francês", unidade: "KG", entrada: { ncm: "19052090", origem: 0, quantidade: 1500, valor_unitario: 1000, perfil: { icms: "tributado" as const, aliq_icms_bp: 1900, pis_cofins: "tributado" as const } } };
const nfe = gerarNota({ ambiente: 2, modelo: 55, serie: 1, numero: 3, cNF: 7, dhEmi: "2026-11-12T10:00:00-03:00", emitente: empresa, destinatario: { cnpj: "11222333000181", nome: "Bar", indIEDest: 1, ie: "101112223", endereco: end }, itens: [pao], pagamentos: [{ tPag: "15", valor: 1500 }] });
const nfce = gerarNota({ ambiente: 2, modelo: 65, serie: 1, numero: 10, cNF: 5, dhEmi: "2026-11-10T10:00:00-03:00", emitente: empresa, itens: [pao], pagamentos: [{ tPag: "01", valor: 1500 }] });
const cancelada = gerarNota({ ambiente: 2, modelo: 55, serie: 1, numero: 4, cNF: 8, dhEmi: "2026-11-13T10:00:00-03:00", emitente: empresa, destinatario: { cnpj: "11222333000181", nome: "Bar", indIEDest: 9, endereco: end }, itens: [pao], pagamentos: [{ tPag: "15", valor: 1500 }] });

describe("Sintegra", () => {
  const txt = gerarSintegra({
    empresa: { nome: "Mercadinho Ltda", cnpj: "65505647000110", uf: "GO", ie: "101234567", cMun: "5208707", municipio: "Goiânia", cep: "74520070", endereco: "Av Rio Grande do Sul", numero: "343", bairro: "Setor Campinas", fone: "62984181172" },
    de: "2026-11-01",
    ate: "2026-11-30",
    documentos: [
      { xml: nfe.xml, tipo: "saida" },
      { xml: nfce.xml, tipo: "saida" },
      { xml: cancelada.xml, tipo: "saida", cancelada: true },
      { xml: notaDeCompra().xml, tipo: "entrada", dataEntrada: "2026-11-21", itens: { 1: { codigo: "7894900011517", descricao: "Refrigerante lata", unidade: "UN", ncm: "22021000" } } },
    ],
  });
  const linhas = txt.trimEnd().split("\r\n");

  it("toda linha tem 126 posições e só ASCII", () => {
    for (const l of linhas) {
      expect(l, l).toHaveLength(126);
      expect(/^[\x20-\x7E]+$/.test(l)).toBe(true);
    }
    expect(linhas[0]).toBe(`1065505647000110101234567     MERCADINHO LTDA${" ".repeat(20)}GOIANIA${" ".repeat(23)}GO00000000002026110120261130331`);
  });

  it("registro 50: saída e entrada, cancelada com situação S, NFC-e fora", () => {
    const r50 = linhas.filter((l) => l.startsWith("50"));
    expect(r50.map((l) => l.slice(45, 51))).toEqual(["000003", "000004", "008812", "008812"]);
    const saida = r50[0]!;
    expect(saida.slice(2, 16)).toBe("11222333000181");
    expect(saida.slice(30, 38)).toBe("20261112");
    expect(saida.slice(51, 55)).toBe("5102");
    expect(saida.slice(55, 56)).toBe("P");
    // total 15,00; base 15,00; ICMS 19% = 2,85; alíquota 1900; situação N
    expect(saida.slice(56, 69)).toBe("0000000001500");
    expect(saida.slice(82, 95)).toBe("0000000000285");
    expect(saida.slice(121, 125)).toBe("1900");
    expect(saida.at(-1)).toBe("N");
    expect(r50[1]!.at(-1)).toBe("S");
    const entrada = r50.find((l) => l.slice(51, 55) === "1403")!;
    expect(entrada.slice(55, 56)).toBe("T");
    expect(entrada.slice(30, 38)).toBe("20261121");
  });

  it("54 com o nosso código e 75 dos produtos; 90 confere as contagens", () => {
    const r54 = linhas.filter((l) => l.startsWith("54"));
    expect(r54).toHaveLength(3);
    expect(r54.map((l) => l.slice(37, 51).trim())).toEqual(["P01", "7894900011517", "ARZ5"]);
    expect(r54[0]!.slice(51, 62)).toBe("00000001500");
    const r75 = linhas.filter((l) => l.startsWith("75"));
    expect(r75.map((l) => l.slice(18, 32).trim())).toEqual(["7894900011517", "ARZ5", "P01"]);
    const r90 = linhas.filter((l) => l.startsWith("90"));
    expect(r90).toHaveLength(1);
    const corpo = r90[0]!.slice(30, 125);
    expect(corpo).toContain("5000000004");
    expect(corpo).toContain("5400000003");
    expect(corpo).toContain("7500000003");
    expect(corpo).toContain(`99${String(linhas.length).padStart(8, "0")}`);
    expect(r90[0]!.at(-1)).toBe("1");
  });
});

describe("Sintegra: numeração inutilizada", () => {
  it("registro 50 situação 4 para cada NF-e inutilizada (NFC-e fica fora)", () => {
    const txt = gerarSintegra({
      empresa: { nome: "Mercadinho Ltda", cnpj: "65505647000110", uf: "GO", ie: "101234567", cMun: "5208707", municipio: "Goiânia", cep: "74520070", endereco: "Av Rio Grande do Sul", numero: "343", bairro: "Setor Campinas" },
      de: "2026-11-01",
      ate: "2026-11-30",
      documentos: [],
      inutilizadas: [
        { modelo: 55, serie: 1, inicio: 7, fim: 8, data: "2026-11-26" },
        { modelo: 65, serie: 1, inicio: 15, fim: 17, data: "2026-11-26" },
      ],
    });
    const r50 = txt.trimEnd().split("\r\n").filter((l) => l.startsWith("50"));
    expect(r50).toHaveLength(2);
    expect(r50[0]).toBe(`5065505647000110101234567     20261126GO551  0000070000P${"0".repeat(69)}4`);
    for (const l of r50) expect(l).toHaveLength(126);
  });
});

describe("Sintegra: ordem exigida pelo validador oficial 5.4.0", () => {
  it("registros agrupados por tipo: 10, 11, todos os 50, todos os 54, 75, 90", async () => {
    const { gerarSintegra } = await import("../src/index.js");
    const txt = gerarSintegra({
      empresa: { nome: "Mercadinho Ltda", cnpj: "65505647000110", uf: "GO", ie: "101234567", cMun: "5208707", municipio: "Goiania", cep: "74520070", endereco: "Av Rio Grande do Sul", numero: "343", bairro: "Setor Campinas" },
      de: "2026-11-01",
      ate: "2026-11-30",
      documentos: [{ xml: nfe.xml, tipo: "saida" }, { xml: notaDeCompra().xml, tipo: "entrada", dataEntrada: "2026-11-21" }],
    });
    const tipos = txt.trimEnd().split(/\r?\n/).map((l) => l.slice(0, 2));
    const ordem = tipos.filter((t, i) => t !== tipos[i - 1]);
    expect(ordem).toEqual(["10", "11", "50", "54", "75", "90"]);
  });
});
