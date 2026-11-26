import { gunzipSync, gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { assinarXml, assinaturaConfere, certificadoDeTeste, enviarDps, gerarDps, idDps, lerPfx, type DadosDps, type TransporteRest } from "../src/index.js";

const cert = lerPfx(certificadoDeTeste(), "teste");
const dps = (extra: Partial<DadosDps> = {}): DadosDps => ({
  ambiente: 2,
  dhEmi: "2026-11-26T10:00:00-03:00",
  competencia: "2026-11-26",
  serie: 1,
  numero: 42,
  cMunEmissor: "5208707",
  prestador: { cnpj: "65.505.647/0001-10", opSimpNac: 3, regApTribSN: 1 },
  tomador: { cnpj: "11222333000181", nome: "Cliente & Filhos" },
  servico: { cMunPrestacao: "5208707", cTribNac: "010101", descricao: "Desenvolvimento de software" },
  valor: 150000,
  ...extra,
});

describe("NFS-e Nacional: DPS", () => {
  it("id com município, tipo de inscrição, CNPJ, série e número", () => {
    expect(idDps("5208707", "65505647000110", 1, 42)).toBe("DPS520870726550564700011000001000000000000042");
    expect(idDps("5208707", "52998224725", 900, 1)).toBe("DPS" + "5208707" + "1" + "00052998224725" + "00900" + "000000000000001");
    expect(() => idDps("52087", "65505647000110", 1, 1)).toThrow(/IBGE/);
  });

  it("segue o leiaute vigente da Sefin (finNFSe depois de tpEmit, indDest depois de toma)", () => {
    const { xml, id } = gerarDps(dps());
    expect(xml.startsWith('<DPS xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.01">')).toBe(true);
    expect(xml).toContain(`<infDPS Id="${id}">`);
    expect(xml).toMatch(/<tpEmit>1<\/tpEmit><finNFSe>0<\/finNFSe><cLocEmi>5208707<\/cLocEmi><prest>/);
    expect(xml).toMatch(/<\/toma><indDest>0<\/indDest><serv>/);
    expect(xml).toContain("<regTrib><opSimpNac>3</opSimpNac><regApTribSN>1</regApTribSN><regEspTrib>0</regEspTrib></regTrib>");
    expect(xml).toContain("<xNome>Cliente &amp; Filhos</xNome>");
    expect(xml).toContain("<cServ><cTribNac>010101</cTribNac><xDescServ>Desenvolvimento de software</xDescServ></cServ>");
    expect(xml).toContain("<vServPrest><vServ>1500.00</vServ></vServPrest>");
    // ME/EPP do Simples: percentual aproximado (E0712 proíbe o indicador)
    expect(xml).toContain("<totTrib><pTotTribSN>0.00</pTotTribSN></totTrib>");
    expect(gerarDps(dps({ prestador: { cnpj: "65505647000110", opSimpNac: 1 } })).xml).toContain("<totTrib><indTotTrib>0</indTotTrib></totTrib>");
    expect(gerarDps(dps({ pTotTribSNBp: 600 })).xml).toContain("<pTotTribSN>6.00</pTotTribSN>");
  });

  it("recusa código de serviço e valor inválidos", () => {
    expect(() => gerarDps(dps({ servico: { cMunPrestacao: "5208707", cTribNac: "0101", descricao: "x" } }))).toThrow(/6 dígitos/);
    expect(() => gerarDps(dps({ valor: 0 }))).toThrow(/maior que zero/);
  });

  it("assina o infDPS", () => {
    const ass = assinarXml(gerarDps(dps()).xml, "infDPS", cert);
    expect(ass).toMatch(/<\/infDPS><Signature/);
    expect(assinaturaConfere(ass)).toBe(true);
  });
});

describe("NFS-e Nacional: envio à Sefin (transporte falso)", () => {
  it("manda a DPS em gzip+base64 com declaração UTF-8 e lê a NFS-e devolvida", async () => {
    let enviado: { url: string; corpo: string } | null = null;
    const nfse = '<NFSe xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.01"><infNFSe/></NFSe>';
    const t: TransporteRest = async (url, corpo) => {
      enviado = { url, corpo };
      return { status: 201, corpo: JSON.stringify({ chaveAcesso: "5".repeat(50), nfseXmlGZipB64: gzipSync(nfse).toString("base64"), alertas: [{ Codigo: "A1", Descricao: "aviso" }] }) };
    };
    const r = await enviarDps({ ambiente: 2, cert, dpsAssinada: "<DPS/>", transporte: t });
    expect(enviado!.url).toBe("https://sefin.producaorestrita.nfse.gov.br/SefinNacional/nfse");
    const dpsEnviada = gunzipSync(Buffer.from(JSON.parse(enviado!.corpo).dpsXmlGZipB64, "base64")).toString();
    expect(dpsEnviada).toBe('<?xml version="1.0" encoding="UTF-8"?><DPS/>');
    expect(r).toMatchObject({ ok: true, status: 201, chaveAcesso: "5".repeat(50), nfseXml: nfse, erros: [], alertas: [{ codigo: "A1", descricao: "aviso" }] });
  });

  it("devolve os erros da Sefin", async () => {
    const t: TransporteRest = async () => ({ status: 400, corpo: JSON.stringify({ erros: [{ Codigo: "E0244", Descricao: "Município do tomador diferente do cadastro" }] }) });
    const r = await enviarDps({ ambiente: 1, cert, dpsAssinada: "<DPS/>", transporte: t });
    expect(r).toMatchObject({ ok: false, status: 400, chaveAcesso: null, erros: [{ codigo: "E0244" }] });
  });
});

describe("NFS-e Nacional: cancelamento (e101101)", () => {
  it("monta o pedido com Id PRE + chave + tipo e exige motivo", async () => {
    const { gerarCancelamentoNfse } = await import("../src/index.js");
    const chave = "52087072265505647000110000000000000226111791036770";
    const p = gerarCancelamentoNfse({ ambiente: 2, dhEvento: "2026-11-26T18:00:00-03:00", cnpjAutor: "65.505.647/0001-10", chave, cMotivo: 1, xMotivo: "Nota de teste de homologação" });
    expect(p.id).toBe(`PRE${chave}101101`);
    expect(p.xml).toContain('<pedRegEvento xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.01">');
    expect(p.xml).toContain(`<CNPJAutor>65505647000110</CNPJAutor><chNFSe>${chave}</chNFSe><e101101><xDesc>Cancelamento de NFS-e</xDesc><cMotivo>1</cMotivo>`);
    expect(() => gerarCancelamentoNfse({ ambiente: 2, dhEvento: "2026-11-26T18:00:00-03:00", cnpjAutor: "65505647000110", chave, cMotivo: 9, xMotivo: "curto" })).toThrow(/15 letras/);
    expect(() => gerarCancelamentoNfse({ ambiente: 2, dhEvento: "2026-11-26T18:00:00-03:00", cnpjAutor: "65505647000110", chave: "123", cMotivo: 9, xMotivo: "motivo comprido suficiente" })).toThrow(/50 dígitos/);
  });
});

describe("NFS-e Nacional: regime normal e reforma", () => {
  it("PIS/COFINS, retenções, ISS retido, NBS antes da descrição e IBS/CBS no fim do infDPS", () => {
    const { xml } = gerarDps(
      dps({
        prestador: { cnpj: "65505647000110", opSimpNac: 1 },
        servico: { cMunPrestacao: "5208707", cTribNac: "010101", cNBS: "115021000", descricao: "Consultoria" },
        tpRetISSQN: 2,
        aliqIssBp: 500,
        federal: { pisCofins: { cst: "01", base: 150000, aliqPisBp: 165, aliqCofinsBp: 760, vPis: 2475, vCofins: 11400 }, vRetIRRF: 2250 },
        ibscbs: { cst: "000", cClassTrib: "000001", indFinal: 0 },
      }),
    );
    expect(xml).toContain("<cTribNac>010101</cTribNac><cNBS>115021000</cNBS><xDescServ>Consultoria</xDescServ>");
    expect(xml).toContain("<tpRetISSQN>2</tpRetISSQN><pAliq>5.00</pAliq>");
    expect(xml).toContain("<tribFed><piscofins><CST>01</CST><vBCPisCofins>1500.00</vBCPisCofins><pAliqPis>1.65</pAliqPis><pAliqCofins>7.60</pAliqCofins><vPis>24.75</vPis><vCofins>114.00</vCofins></piscofins><vRetIRRF>22.50</vRetIRRF></tribFed>");
    expect(xml).toMatch(/<\/valores><IBSCBS><indFinal>0<\/indFinal><valores><trib><CST>000<\/CST><cClassTrib>000001<\/cClassTrib><\/trib><\/valores><\/IBSCBS><\/infDPS>/);
    expect(() => gerarDps(dps({ ibscbs: { cst: "0", cClassTrib: "1" } }))).toThrow(/IBS\/CBS/);
  });
});

describe("DANFSe", () => {
  it("lê a NFS-e devolvida pela Sefin e gera o PDF", async () => {
    const { dadosDanfse, gerarDanfsePdf } = await import("../src/index.js");
    const { readFileSync } = await import("node:fs");
    const xml = readFileSync(new URL("../../../infra/validacoes/nfse_prodrestrita_20261126_nfse.xml", import.meta.url), "utf8");
    const d = dadosDanfse(xml);
    expect(d).toMatchObject({ chave: "52087072265505647000110000000000000226111791036770", numero: "2", homologacao: true, municipio: "Goiânia" });
    expect(d.emitente).toMatchObject({ nome: "RANGEL TECHNOLOGIA E INFORMACAO LTDA", doc: "65505647000110" });
    expect(d.servico).toMatchObject({ codigo: "010101", descricaoCodigo: "Análise e desenvolvimento de sistemas." });
    expect(d.valores).toMatchObject({ servico: 10000, liquido: 10000, issRetido: false });
    const pdf = await gerarDanfsePdf(xml);
    expect(Buffer.from(pdf.subarray(0, 5)).toString()).toBe("%PDF-");
  });
});

describe("parâmetros municipais (ADN)", () => {
  it("código do serviço no formato do ADN e leitura da alíquota", async () => {
    const { codigoServicoAdn, consultarAliquotaIss } = await import("../src/index.js");
    expect(codigoServicoAdn("010101")).toBe("01.01.01.000");
    expect(codigoServicoAdn("140101", "2")).toBe("14.01.01.002");
    let url = "";
    const r = await consultarAliquotaIss({ cMun: "5208707", cTribNac: "010101", competencia: "2026-11-26", cert, transporte: async (u) => ((url = u), { status: 200, corpo: '{"aliquotas":{"01.01.01.000":[{"Incidencia":"SIM","Aliq":5.00,"DtIni":"2025-12-31T00:00:00"}]}}' }) });
    expect(url).toBe("https://adn.nfse.gov.br/parametrizacao/5208707/01.01.01.000/2026-11-26/aliquota");
    expect(r).toEqual({ aliquotaBp: 500, incidencia: true, desde: "2025-12-31" });
    expect(await consultarAliquotaIss({ cMun: "3550308", cTribNac: "010101", competencia: "2026-11-26", cert, transporte: async () => ({ status: 404, corpo: "" }) })).toBeNull();
  });
});
