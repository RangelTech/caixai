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

describe("999 intermitente da SEFAZ-GO", () => {
  it("reenvia o evento até a SEFAZ aceitar e para no primeiro aceito", async () => {
    const { enviarEvento } = await import("../src/index.js");
    const cert = lerPfx(certificadoDeTeste(), "teste");
    let chamadas = 0;
    const transporte: Transporte = async () => {
      chamadas++;
      const st = chamadas < 3 ? "999" : "135";
      return `<retEnvEvento><cStat>128</cStat><retEvento><infEvento><cStat>${st}</cStat><xMotivo>x</xMotivo><nProt>152260000000777</nProt></infEvento></retEvento></retEnvEvento>`;
    };
    const r = await enviarEvento({ uf: "GO", ambiente: 1, cert, transporte, repetir999: { tentativas: 4, esperaMs: 1 } }, { tipo: "cancelamento", ambiente: 1, cnpj: "65505647000110", chave, dhEvento: "2026-12-02T07:00:00-03:00", protocolo: "152260000000123", texto: "Nota de teste emitida por engano" }, 1);
    expect(chamadas).toBe(3);
    expect(r.aceito).toBe(true);
  });

  it("desiste depois das tentativas e devolve o 999", async () => {
    const { inutilizar } = await import("../src/index.js");
    const cert = lerPfx(certificadoDeTeste(), "teste");
    let chamadas = 0;
    const transporte: Transporte = async () => { chamadas++; return `<retInutNFe><infInut><cStat>999</cStat><xMotivo>Erro nao catalogado</xMotivo></infInut></retInutNFe>`; };
    const r = await inutilizar({ uf: "GO", ambiente: 1, cert, transporte, repetir999: { tentativas: 2, esperaMs: 1 } }, { uf: "GO", ambiente: 1, cnpj: "65505647000110", ano: 2026, modelo: 65, serie: 880, inicio: 8, fim: 8, justificativa: "Numeracao pulada por falha do sistema" });
    expect(chamadas).toBe(2);
    expect(r.cStat).toBe("999");
  });
});
