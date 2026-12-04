import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { acaoSoap, distribuicaoPorNsu, gerarManifestacao, lerRetornoDistribuicao } from "../src/index.js";

const zip = (x: string) => gzipSync(Buffer.from(x)).toString("base64");
const CH = "52261212345678000190550010000184381000000017";
const RES = `<resNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.01"><chNFe>${CH}</chNFe><CNPJ>12345678000190</CNPJ><xNome>ATACADAO CENTRAL LTDA</xNome><dhEmi>2026-12-01T10:00:00-03:00</dhEmi><vNF>24636.37</vNF><cSitNFe>1</cSitNFe></resNFe>`;
const PROC = `<nfeProc><NFe><infNFe Id="NFe${CH}"><ide><serie>1</serie><nNF>18438</nNF><dhEmi>2026-12-01T10:00:00-03:00</dhEmi></ide><emit><CNPJ>12345678000190</CNPJ><xNome>ATACADAO CENTRAL LTDA</xNome></emit><total><ICMSTot><vNF>24636.37</vNF></ICMSTot></total></infNFe></NFe></nfeProc>`;
const RET = `<retDistDFeInt xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.01"><tpAmb>1</tpAmb><cStat>138</cStat><xMotivo>Documento localizado</xMotivo><ultNSU>000000000000012</ultNSU><maxNSU>000000000000012</maxNSU><loteDistDFeInt><docZip NSU="000000000000011" schema="resNFe_v1.01">${zip(RES)}</docZip><docZip NSU="000000000000012" schema="procNFe_v4.00">${zip(PROC)}</docZip></loteDistDFeInt></retDistDFeInt>`;

describe("notas contra o CNPJ pela SEFAZ (spec 81 item 40)", () => {
  it("lê resumo e nota completa compactados", () => {
    const r = lerRetornoDistribuicao(`<soap:Envelope><soap:Body>${RET}</soap:Body></soap:Envelope>`);
    expect(r).toMatchObject({ cStat: "138", ultNSU: "000000000000012", maxNSU: "000000000000012" });
    expect(r.documentos[0]).toMatchObject({ nsu: "000000000000011", tipo: "resumo", chave: CH, emitenteCnpj: "12345678000190", emitenteNome: "ATACADAO CENTRAL LTDA", valor: 2463637, emissao: "2026-12-01", situacao: "1" });
    expect(r.documentos[1]).toMatchObject({ tipo: "completa", chave: CH, numero: 18438, serie: 1, valor: 2463637 });
  });
  it("pergunta pelo último NSU no Ambiente Nacional, com a ação certa", async () => {
    let enviado = "";
    let url = "";
    const r = await distribuicaoPorNsu({ uf: "GO", ambiente: 1, cert: { pfx: Buffer.from(""), senha: "", chavePem: "", certPem: "" }, transporte: async (u, soap) => ((url = u), (enviado = soap), RET) }, "11.222.333/0001-81", "11");
    expect(url).toContain("www1.nfe.fazenda.gov.br/NFeDistribuicaoDFe");
    expect(enviado).toContain("<cUFAutor>52</cUFAutor><CNPJ>11222333000181</CNPJ><distNSU><ultNSU>000000000000011</ultNSU>");
    expect(acaoSoap(enviado)).toBe("http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe/nfeDistDFeInteresse");
    expect(r.documentos).toHaveLength(2);
  });
  it("manifestação: ciência e operação não realizada (justificativa)", () => {
    const m = gerarManifestacao({ tipo: "ciencia", ambiente: 1, cnpj: "11222333000181", chave: CH, dhEvento: "2026-12-04T10:00:00-03:00" });
    expect(m.id).toBe(`ID210210${CH}01`);
    expect(m.xml).toContain("<cOrgao>91</cOrgao>");
    expect(m.xml).toContain("<descEvento>Ciencia da Operacao</descEvento>");
    expect(() => gerarManifestacao({ tipo: "nao_realizada", ambiente: 1, cnpj: "11222333000181", chave: CH, dhEvento: "x", justificativa: "curta" })).toThrow(/15 caracteres/);
  });
});
