import { describe, expect, it } from "vitest";
import { decodificar, montarDanfce, type DadosDanfce } from "../src/index.js";

const d: DadosDanfce = {
  emitente: { razao: "Padaria Sao Joao Ltda", cnpj: "65505647000110", ie: "101234567", endereco: "Av. Rio Grande do Sul, 343, Setor Campinas, Goiania - GO" },
  itens: [
    { codigo: "789", descricao: "Refrigerante lata 350ml", quantidade: "2", unidade: "UN", unitario: 550, total: 1100 },
    { codigo: "P01", descricao: "Pao frances", quantidade: "0,35", unidade: "KG", unitario: 1690, total: 592 },
  ],
  vProd: 1692,
  vDesc: 0,
  vNF: 1692,
  pagamentos: [{ tPag: "01", valor: 2000 }],
  troco: 308,
  vTotTrib: 512,
  chave: "52261165505647000110650010000000421123456785",
  urlChave: "www.sefaz.go.gov.br/nfce/consulta",
  qrCode: "https://nfewebhomolog.sefaz.go.gov.br/nfeweb/sites/nfce/danfeNFCe?p=52261165505647000110650010000000421123456785|2|2|1|ABC",
  numero: 42,
  serie: 1,
  dhEmi: "2026-11-26T16:50:00-03:00",
  protocolo: "152260000000123",
  dhRecbto: "2026-11-26T16:50:03-03:00",
  consumidor: null,
  homologacao: true,
  contingencia: false,
};

describe("DANFCE", () => {
  it("segue as divisões do manual e imprime o QR Code", () => {
    const r = decodificar(montarDanfce(d, 48));
    const t = r.linhas.join("\n");
    const u = r.linhas.join(" ");
    expect(t).toContain("CNPJ: 65.505.647/0001-10  IE: 101234567");
    expect(t).toContain("Documento Auxiliar da Nota Fiscal de Consumidor");
    expect(u).toContain("EMITIDA EM AMBIENTE DE HOMOLOGAÇÃO - SEM VALOR FISCAL");
    expect(t).toMatch(/Qtde\. total de itens\s+2/);
    expect(t).toMatch(/Valor a Pagar R\$\s+16,92/);
    expect(t).toMatch(/Dinheiro\s+20,00/);
    expect(t).toMatch(/Troco R\$\s+3,08/);
    expect(u).toContain("5226 1165 5056 4700 0110 6500 1000 0000 4211 2345 6785");
    expect(t).toContain("CONSUMIDOR NÃO IDENTIFICADO");
    expect(t).toContain("NFC-e nº 000000042 Série 001");
    expect(t).toContain("26/11/2026 16:50:00");
    expect(t).toContain("152260000000123");
    expect(u).toContain("Lei Federal 12.741/2012): R$ 5,12");
    expect(r.qrs).toEqual([d.qrCode]);
    expect(r.cortes).toBe(1);
    expect(r.linhas.every((l) => l.length <= 48)).toBe(true);
  });

  it("contingência e 58 mm", () => {
    const r = decodificar(montarDanfce({ ...d, contingencia: true, homologacao: false, protocolo: null, dhRecbto: null, consumidor: "52998224725" }, 32));
    const t = r.linhas.join("\n");
    const u = r.linhas.join(" ");
    expect(u).toContain("EMITIDA EM CONTINGÊNCIA");
    expect(t).not.toContain("HOMOLOGAÇÃO");
    expect(u).toContain("CPF/CNPJ 529.982.247-25");
    expect(r.linhas.every((l) => l.length <= 32)).toBe(true);
  });
});
