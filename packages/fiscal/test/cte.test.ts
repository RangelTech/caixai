import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { assinarXml, assinaturaConfere, certificadoDeTeste, chaveValida, corpoSincCte, envelopeCte, eventoCancelamentoCte, lerPfx, lerRetornoCte, montarCte, urlCte, type DadosCte } from "../src/index.js";

const cert = lerPfx(certificadoDeTeste(), "teste");
const end = (municipio: string, cMun: string, uf: string) => ({ logradouro: "Rua 1", numero: "100", bairro: "Centro", cMun, municipio, cep: "74000-000", uf });

const base: DadosCte = {
  ambiente: 2,
  serie: 1,
  numero: 15,
  emissao: Date.UTC(2026, 11, 1, 15),
  cCT: 12345678,
  cfop: "6353",
  natOp: "Prestação de serviço de transporte",
  emitente: { cnpj: "65505647000110", ie: "101234567", nome: "Transportadora Rangel", endereco: end("Goiânia", "5208707", "GO"), crt: 1, rntrc: "12345678" },
  remetente: { documento: "11222333000181", ie: "102030405", nome: "Distribuidora Goiás Alimentos", endereco: end("Goiânia", "5208707", "GO") },
  destinatario: { documento: "52998224725", nome: "Mercado Bom Preço", endereco: end("Uberlândia", "3170206", "MG") },
  tomador: 0,
  inicio: { cMun: "5208707", municipio: "Goiânia", uf: "GO" },
  fim: { cMun: "3170206", municipio: "Uberlândia", uf: "MG" },
  valorPrestacao: 85_000,
  componentes: [
    { nome: "Frete peso", valor: 80_000 },
    { nome: "Pedágio", valor: 5_000 },
  ],
  icms: { cst: "SN" },
  carga: { valor: 1_250_000, produto: "Alimentos", pesoKg: 3200, volumes: 120 },
  chavesNfe: ["52261165505647000110550010000000711000000716"],
  observacao: "Entrega em horário comercial",
};

describe("CT-e 4.00 rodoviário (spec 73 §8.6)", () => {
  it("monta a chave modelo 57 e o XML na ordem do leiaute", () => {
    const { xml, chave } = montarCte(base);
    expect(chave).toHaveLength(44);
    expect(chaveValida(chave)).toBe(true);
    expect(chave.slice(20, 22)).toBe("57");
    expect(chave.slice(0, 2)).toBe("52");
    const ordem = ["<ide>", "<compl>", "<emit>", "<rem>", "<dest>", "<vPrest>", "<imp>", "<infCTeNorm>"].map((t) => xml.indexOf(t));
    expect(ordem.every((p, i) => p > 0 && (i === 0 || p > ordem[i - 1]!))).toBe(true);
    expect(xml).toContain('<infCte versao="4.00" Id="CTe');
    expect(xml).toContain("<modal>01</modal><tpServ>0</tpServ>");
    expect(xml).toContain("<UFIni>GO</UFIni>");
    expect(xml).toContain("<UFFim>MG</UFFim>");
    expect(xml).toContain("<CPF>52998224725</CPF>");
    expect(xml).toContain("<ICMSSN><CST>90</CST><indSN>1</indSN></ICMSSN>");
    expect(xml).toContain("<infNFe><chave>52261165505647000110550010000000711000000716</chave></infNFe>");
    expect(xml).toContain("<RNTRC>12345678</RNTRC>");
    expect(xml).toContain(`qrCode?chCTe=${chave}&amp;tpAmb=2`);
    expect(xml.indexOf("</infCte><infCTeSupl>")).toBeGreaterThan(0);
  });

  it("assina como a NF-e, com a assinatura depois do infCTeSupl", () => {
    const { xml } = montarCte(base);
    const ass = assinarXml(xml, "infCte", cert, "infCTeSupl");
    expect(assinaturaConfere(ass)).toBe(true);
    expect(ass.indexOf("</infCTeSupl><Signature")).toBeGreaterThan(0);
  });

  it("envio síncrono: XML zipado em base64, no SVRS para GO", () => {
    const { xml } = montarCte(base);
    const corpo = corpoSincCte(`<?xml version="1.0"?>${xml}`);
    expect(gunzipSync(Buffer.from(corpo, "base64")).toString()).toBe(xml);
    expect(envelopeCte("CTeRecepcaoSincV4", corpo)).toContain('<cteDadosMsg xmlns="http://www.portalfiscal.inf.br/cte/wsdl/CTeRecepcaoSincV4">');
    expect(urlCte("GO", 2, "CTeRecepcaoSincV4")).toBe("https://cte-homologacao.svrs.rs.gov.br/ws/CTeRecepcaoSincV4/CTeRecepcaoSincV4.asmx");
    // 27 estados: SP, MG, PR, MS, MT e RS com servidor próprio; AP, PE e RR pela SVSP; o resto pela SVRS
    expect(urlCte("SP", 1, "CTeRecepcaoSincV4")).toBe("https://nfe.fazenda.sp.gov.br/CTeWS/WS/CTeRecepcaoSincV4.asmx");
    expect(urlCte("MG", 1, "CTeRecepcaoSincV4")).toBe("https://cte.fazenda.mg.gov.br/cte/services/CTeRecepcaoSincV4");
    expect(urlCte("PE", 1, "CTeRecepcaoSincV4")).toContain("fazenda.sp.gov.br");
    for (const uf of ["AC", "AL", "AM", "AP", "BA", "CE", "DF", "ES", "GO", "MA", "MG", "MS", "MT", "PA", "PB", "PE", "PI", "PR", "RJ", "RN", "RO", "RR", "RS", "SC", "SE", "SP", "TO"])
      for (const amb of [1, 2] as const) for (const s of ["CTeRecepcaoSincV4", "CTeRecepcaoEventoV4", "CTeStatusServicoV4"] as const) expect(urlCte(uf, amb, s), `${uf} ${amb} ${s}`).toMatch(/^https:\/\//);
  });

  it("recusa antes de gastar número: CFOP errado, componentes que não somam, chave ruim, RNTRC", () => {
    expect(() => montarCte({ ...base, cfop: "5353" })).toThrow(/entre estados/);
    expect(() => montarCte({ ...base, componentes: [{ nome: "Frete", valor: 1 }] })).toThrow(/somar/);
    expect(() => montarCte({ ...base, chavesNfe: ["123"] })).toThrow(/44/);
    expect(() => montarCte({ ...base, emitente: { ...base.emitente, rntrc: "1" } })).toThrow(/RNTRC/);
  });

  it("retorno autorizado e evento de cancelamento", () => {
    expect(lerRetornoCte("<retCTe><cStat>103</cStat><protCTe><infProt><nProt>152260000000123</nProt><cStat>100</cStat><xMotivo>Autorizado o uso do CT-e</xMotivo></infProt></protCTe></retCTe>")).toEqual({ cStat: "100", motivo: "Autorizado o uso do CT-e", protocolo: "152260000000123" });
    const { chave } = montarCte(base);
    const ev = eventoCancelamentoCte({ chave, cnpj: base.emitente.cnpj, ambiente: 2, protocolo: "152260000000123", justificativa: "Frete cancelado pelo cliente antes da coleta", momento: base.emissao });
    expect(ev).toContain(`Id="ID110111${chave}001"`);
    expect(ev).toContain("<tpEvento>110111</tpEvento>");
    expect(() => eventoCancelamentoCte({ chave, cnpj: base.emitente.cnpj, ambiente: 2, protocolo: "1", justificativa: "curto", momento: 0 })).toThrow(/15 letras/);
  });
});
