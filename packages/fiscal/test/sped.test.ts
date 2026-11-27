import { describe, expect, it } from "vitest";
import { cfopEntrada, gerarEfd, gerarNota, type DadosNota } from "../src/index.js";
import { notaDeCompra } from "./compra.js";

const end = { logradouro: "Av Rio Grande do Sul", numero: "343", bairro: "Setor Campinas", cMun: "5208707", municipio: "Goiania", uf: "GO", cep: "74520070" };
const empresa: DadosNota["emitente"] = { cnpj: "65505647000110", razao: "Mercadinho Ltda", ie: "101234567", regime: "presumido", endereco: end };
const pao = { codigo: "P01", descricao: "Pao", unidade: "KG", entrada: { ncm: "19052090", origem: 0, quantidade: 1000, valor_unitario: 1000, perfil: { icms: "tributado" as const, aliq_icms_bp: 1900, pis_cofins: "tributado" as const } } };

const nfce = gerarNota({ ambiente: 2, modelo: 65, serie: 1, numero: 10, cNF: 5, dhEmi: "2026-11-10T10:00:00-03:00", emitente: empresa, itens: [pao, pao], pagamentos: [{ tPag: "01", valor: 2000 }] });
const nfe = gerarNota({
  ambiente: 2, modelo: 55, serie: 1, numero: 3, cNF: 7, dhEmi: "2026-11-12T10:00:00-03:00", emitente: empresa,
  destinatario: { cnpj: "11222333000181", nome: "Bar", indIEDest: 1, ie: "101112223", endereco: end }, itens: [pao], pagamentos: [{ tPag: "15", valor: 1000 }],
});
const cancelada = gerarNota({ ambiente: 2, modelo: 65, serie: 1, numero: 11, cNF: 6, dhEmi: "2026-11-10T11:00:00-03:00", emitente: empresa, itens: [pao], pagamentos: [{ tPag: "01", valor: 1000 }] });
const compra = notaDeCompra();

// quantidade de campos (sem contar o REG) de cada registro, pelo Guia Prático
const CAMPOS: Record<string, number> = { "0000": 14, "0001": 1, "0005": 9, "0100": 13, "0150": 12, "0190": 2, "0200": 12, "0990": 1, C100: 28, C170: 37, C190: 11, E110: 14, "1010": 13, "9900": 2 };

describe("EFD ICMS/IPI", () => {
  const efd = gerarEfd({
    empresa: { nome: "Mercadinho Ltda", cnpj: "65505647000110", uf: "GO", ie: "101234567", cMun: "5208707", cep: "74520070", endereco: "Av Rio Grande do Sul", numero: "343", bairro: "Setor Campinas" },
    contador: { nome: "Fulano Contador", cpf: "52998224725", crc: "GO-012345/O" },
    de: "2026-11-01",
    ate: "2026-11-30",
    documentos: [
      { xml: nfce.xml, tipo: "saida" },
      { xml: nfe.xml, tipo: "saida" },
      { xml: cancelada.xml, tipo: "saida", cancelada: true },
      { xml: compra.xml, tipo: "entrada", itens: { 1: { codigo: "7894900011517", descricao: "Refrigerante lata", unidade: "UN", ncm: "22021000", ean: "7894900011517" } } },
    ],
  });
  const linhas = efd.trimEnd().split("\r\n");
  const regs = linhas.map((l) => l.split("|")[1]!);

  it("linhas no formato |REG|...| e campos na quantidade do leiaute", () => {
    for (const l of linhas) {
      expect(l.startsWith("|") && l.endsWith("|"), l).toBe(true);
      const partes = l.split("|");
      const r = partes[1]!;
      if (CAMPOS[r] !== undefined) expect(partes.length - 3, `${r}: ${l}`).toBe(CAMPOS[r]);
    }
    expect(linhas[0]).toBe("|0000|020|0|01112026|30112026|Mercadinho Ltda|65505647000110||GO|101234567|5208707|||A|1|");
  });

  it("blocos na ordem e contagens do bloco 9 batem", () => {
    const blocos = [...new Set(regs.map((r) => r[0]))].join("");
    expect(blocos).toBe("0BCDEGHK19");
    expect(linhas.at(-1)).toBe(`|9999|${linhas.length}|`);
    for (const l of linhas.filter((x) => x.startsWith("|9900|"))) {
      const [, , r, n] = l.split("|");
      expect(regs.filter((x) => x === r).length, r).toBe(Number(n));
    }
    for (const b of ["0", "B", "C", "D", "E", "G", "H", "K", "1"]) {
      const fim = linhas.find((l) => l.startsWith(`|${b}990|`))!;
      expect(Number(fim.split("|")[2]), b).toBe(regs.filter((r) => r[0] === b).length);
    }
  });

  it("documentos: participantes, cancelada só identificada, C170 só nas entradas com o NOSSO código", () => {
    expect(linhas.filter((l) => l.startsWith("|0150|")).map((l) => l.split("|")[2])).toEqual(["11222333000181"]);
    const c100 = linhas.filter((l) => l.startsWith("|C100|"));
    expect(c100).toHaveLength(4);
    const canc = c100.find((l) => l.split("|")[6] === "02")!;
    expect(canc.split("|")[9]).toHaveLength(44);
    expect(canc.split("|").slice(10).every((x) => x === "")).toBe(true);
    const c170 = linhas.filter((l) => l.startsWith("|C170|"));
    expect(c170).toHaveLength(2);
    expect(c170[0]!.split("|")[3]).toBe("7894900011517");
    expect(c170[0]!.split("|")[11]).toBe("1403"); // 5405 do fornecedor vira 1403 na entrada
    expect(c170[1]!.split("|")[3]).toBe("ARZ5"); // sem casamento: código do fornecedor
    expect(linhas.filter((l) => l.startsWith("|0200|")).map((l) => l.split("|")[2])).toEqual(["7894900011517", "ARZ5"]);
  });

  it("apuração: débito das saídas menos crédito das entradas", () => {
    // saídas: NFC-e 2 x 1,90 + NF-e 1,90 = 5,70; entrada: arroz 458,00 x 12% = 54,96 de crédito
    const e110 = linhas.find((l) => l.startsWith("|E110|"))!.split("|");
    expect(e110[2]).toBe("5,70");
    expect(e110[6]).toBe("54,96");
    expect(e110[13]).toBe("0,00");
    expect(e110[14]).toBe("49,26");
    const c190 = linhas.filter((l) => l.startsWith("|C190|"));
    expect(c190.some((l) => l.startsWith("|C190|000|5102|19,00|20,00|20,00|3,80|"))).toBe(true);
  });

  it("CFOP de entrada", () => {
    expect(cfopEntrada("5102")).toBe("1102");
    expect(cfopEntrada("6101")).toBe("2102");
    expect(cfopEntrada("5405")).toBe("1403");
    expect(cfopEntrada("5910")).toBe("1910");
  });
});

describe("EFD: regras medidas no PVA oficial 6.2.0", () => {
  const efd = gerarEfd({
    empresa: { nome: "Mercadinho Ltda", cnpj: "65505647000110", uf: "GO", ie: "101234567", cMun: "5208707", cep: "74520070", endereco: "Av Rio Grande do Sul", numero: "343", bairro: "Setor Campinas" },
    contador: null,
    de: "2026-11-01",
    ate: "2026-11-30",
    documentos: [{ xml: nfce.xml, tipo: "saida" }],
    inutilizadas: [{ modelo: 65, serie: 1, inicio: 15, fim: 17, data: "2026-11-26" }],
  });
  const linhas = efd.trimEnd().split("\r\n");
  it("numeração inutilizada não vira C100 (o PVA recusa COD_SIT 05)", () => {
    expect(linhas.filter((l) => l.startsWith("|C100|") && l.split("|")[6] === "05")).toEqual([]);
  });
  it("NFC-e: C100 sem participante e com ST, IPI, PIS e COFINS em branco", () => {
    const c = linhas.find((l) => l.startsWith("|C100|"))!.split("|");
    expect(c[4]).toBe("");
    expect(c.slice(23, 30)).toEqual(["", "", "", "", "", "", ""]);
    expect(c.length - 3).toBe(28);
  });
});
