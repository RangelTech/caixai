import { describe, expect, it } from "vitest";
import { confirmarAutorizada, gerarEvento, lerPfx, certificadoDeTeste, type Transporte } from "../src/index.js";

const chave = "52261265505647000110650010000000151123456780";
const substituta = "52261265505647000110655010000000011987654321";

describe("cancelamento por substituição (110112) e confirmação de nota já autorizada", () => {
  it("evento 110112 leva a chave da NFC-e substituta e o autor", () => {
    const { id, xml } = gerarEvento({ tipo: "cancelamento_substituicao", ambiente: 2, cnpj: "65505647000110", chave, dhEvento: "2026-12-01T22:00:00-03:00", protocolo: "152260000000123", texto: "Venda emitida em contingencia por falta de resposta", chaveSubstituta: substituta });
    expect(id).toBe(`ID110112${chave}01`);
    expect(xml).toContain("<descEvento>Cancelamento por substituicao</descEvento><cOrgaoAutor>52</cOrgaoAutor><tpAutor>1</tpAutor>");
    expect(xml).toContain(`<chNFeRef>${substituta}</chNFeRef>`);
    expect(() => gerarEvento({ tipo: "cancelamento_substituicao", ambiente: 2, cnpj: "65505647000110", chave, dhEvento: "2026-12-01T22:00:00-03:00", protocolo: "152260000000123", texto: "Venda emitida em contingencia por falta de resposta", chaveSubstituta: chave.replace("65001", "55001") })).toThrow(/substituta/);
  });

  it("confirma só quando o digVal do protocolo é o da nossa nota", async () => {
    const cert = lerPfx(certificadoDeTeste(), "teste");
    const nossa = `<NFe><infNFe Id="NFe${chave}"/><Signature><SignedInfo><Reference><DigestValue>ABC=</DigestValue></Reference></SignedInfo></Signature></NFe>`;
    const resposta = (dig: string): Transporte => async () => `<retConsSitNFe><cStat>100</cStat><protNFe versao="4.00"><infProt><chNFe>${chave}</chNFe><nProt>152260000000999</nProt><digVal>${dig}</digVal><cStat>100</cStat><xMotivo>Autorizado</xMotivo></infProt></protNFe></retConsSitNFe>`;
    const ok = await confirmarAutorizada({ uf: "GO", ambiente: 2, cert, transporte: resposta("ABC=") }, chave, nossa);
    expect(ok?.protocolo).toBe("152260000000999");
    expect(ok?.nfeProc).toContain("<nfeProc");
    expect(await confirmarAutorizada({ uf: "GO", ambiente: 2, cert, transporte: resposta("OUTRA=") }, chave, nossa)).toBeNull();
  });
});
