import { X509Certificate } from "node:crypto";

import { casSefaz, enviarDpsComRepeticao } from "../src/index.js";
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
    expect(xml.startsWith('<DPS xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.00">')).toBe(true);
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

  it("em produção o NBS vai depois da descrição", () => {
    const { xml } = gerarDps(dps({ ambiente: 1, servico: { cMunPrestacao: "5208707", cTribNac: "010701", cNBS: "115080000", descricao: "Suporte" } }));
    expect(xml).toContain("<cServ><cTribNac>010701</cTribNac><xDescServ>Suporte</xDescServ><cNBS>115080000</cNBS></cServ>");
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

describe("distribuição de DF-e da NFS-e (ADN)", () => {
  const nfse = `<NFSe xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.01"><infNFSe Id="NFS${"5208707".padEnd(50, "2")}"><nNFSe>42</nNFSe><dhProc>2026-11-20T10:00:00-03:00</dhProc><emit><CNPJ>11222333000181</CNPJ><xNome>Contabilidade Silva</xNome></emit><valores><vLiq>350.00</vLiq></valores><DPS><infDPS><toma><CNPJ>65505647000110</CNPJ><xNome>Rangel</xNome></toma><serv><cServ><xDescServ>Honorarios contabeis</xDescServ></cServ></serv></infDPS></DPS></infNFSe></NFSe>`;
  it("lê o lote (gzip base64), ordena por NSU e manda cnpjConsulta", async () => {
    const { consultarDfeNfse, resumoNfse } = await import("../src/index.js");
    const { gzipSync } = await import("node:zlib");
    const urls: string[] = [];
    const r = await consultarDfeNfse({
      ambiente: 2, cnpj: "65505647000110", ultimoNsu: 7, cert: { pfx: Buffer.alloc(0), senha: "" },
      transporte: async (url) => (urls.push(url), { status: 200, corpo: JSON.stringify({ StatusProcessamento: "DOCUMENTOS_LOCALIZADOS", LoteDFe: [
        { NSU: 9, TipoDocumento: "EVENTO", TipoEvento: "CANCELAMENTO", ChaveAcesso: "x", ArquivoXml: gzipSync("<evento/>").toString("base64") },
        { NSU: 8, TipoDocumento: "NFSE", ChaveAcesso: "5208707".padEnd(50, "2"), ArquivoXml: gzipSync(nfse).toString("base64"), DataHoraGeracao: "2026-11-20T10:00:01" },
      ] }) }),
    });
    expect(urls[0]).toBe("https://adn.producaorestrita.nfse.gov.br/contribuintes/DFe/7?cnpjConsulta=65505647000110&lote=true");
    expect(r.documentos.map((d) => d.nsu)).toEqual([8, 9]);
    expect(r.documentos[1]).toMatchObject({ tipo: "EVENTO", tipoEvento: "CANCELAMENTO", xml: "<evento/>" });
    expect(resumoNfse(r.documentos[0]!.xml)).toEqual({ chave: "5208707".padEnd(50, "2"), numero: "42", prestadorDoc: "11222333000181", prestadorNome: "Contabilidade Silva", tomadorDoc: "65505647000110", emissao: "2026-11-20T10:00:00-03:00", valor: 35000, descricao: "Honorarios contabeis" });
  });
  it("sem documento novo (E2220, medido na produção restrita) é lista vazia; rejeição lança", async () => {
    const { consultarDfeNfse } = await import("../src/index.js");
    const cert = { pfx: Buffer.alloc(0), senha: "" };
    const vazio = await consultarDfeNfse({ ambiente: 2, cnpj: "1", ultimoNsu: 0, cert, transporte: async () => ({ status: 404, corpo: JSON.stringify({ StatusProcessamento: "NENHUM_DOCUMENTO_LOCALIZADO", Erros: [{ Codigo: "E2220", Descricao: "Nenhum documento localizado" }] }) }) });
    expect(vazio.documentos).toEqual([]);
    await expect(consultarDfeNfse({ ambiente: 2, cnpj: "1", ultimoNsu: 0, cert, transporte: async () => ({ status: 400, corpo: JSON.stringify({ StatusProcessamento: "REJEICAO", Erros: [] }) }) })).rejects.toThrow(/rejeitou/);
  });
});

describe("NFS-e Nacional: falha passageira da Sefin", () => {
  const dpsAssinada = "<DPS/>";
  const certificado = { pfx: Buffer.from(""), senha: "" };
  const revogacao = JSON.stringify({ erros: [{ Codigo: "E0715", Descricao: "Certificado Digital da assinatura inválido.", Complemento: "RevocationStatusUnknown" }] });
  const b64 = gzipSync(Buffer.from("<NFSe/>")).toString("base64");
  const base = { ambiente: 1 as const, cert: certificado, dpsAssinada, idDps: "DPS1", esperaMs: 0 };

  it("repete a mesma DPS até a Sefin aceitar", async () => {
    let n = 0;
    const r = await enviarDpsComRepeticao({ ...base, transporte: async () => (++n < 3 ? { status: 400, corpo: revogacao } : { status: 201, corpo: JSON.stringify({ chaveAcesso: "123", nfseXmlGZipB64: b64 }) }), transporteGet: async () => ({ status: 404, corpo: "{}" }) });
    expect([r.ok, r.chaveAcesso, n]).toEqual([true, "123", 3]);
  });

  it("resposta perdida: acha a NFS-e pelo identificador da DPS em vez de emitir outra", async () => {
    let envios = 0;
    const r = await enviarDpsComRepeticao({ ...base, transporte: async () => (envios++, { status: 502, corpo: "<html>" }), transporteGet: async (u) => (u.includes("/dps/") ? { status: 200, corpo: JSON.stringify({ chaveAcesso: "999" }) } : { status: 200, corpo: JSON.stringify({ nfseXmlGZipB64: b64 }) }) });
    expect([r.ok, r.chaveAcesso, r.nfseXml, envios]).toEqual([true, "999", "<NFSe/>", 1]);
  });

  it("recusa de conteúdo volta na hora; instabilidade até o fim vira erro (nota pendente)", async () => {
    let n = 0;
    const r = await enviarDpsComRepeticao({ ...base, transporte: async () => (n++, { status: 400, corpo: JSON.stringify({ erros: [{ Codigo: "E1235", Descricao: "esquema" }] }) }) });
    expect([r.ok, r.erros[0]!.codigo, n]).toEqual([false, "E1235", 1]);
    await expect(enviarDpsComRepeticao({ ...base, tentativas: 2, transporte: async () => ({ status: 500, corpo: "x" }), transporteGet: async () => ({ status: 404, corpo: "{}" }) })).rejects.toThrow(/instável/);
  });
});

describe("conexão com a SEFAZ", () => {
  it("leva as raízes da ICP-Brasil (o Linux não traz)", () => {
    const nomes = casSefaz().map((c) => new X509Certificate(c).subject);
    expect(nomes.some((x) => x.includes("Raiz Brasileira v10"))).toBe(true);
    expect(nomes.some((x) => x.includes("Raiz Brasileira v5"))).toBe(true);
  });
});
