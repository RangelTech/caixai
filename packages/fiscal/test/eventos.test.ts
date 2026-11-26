import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  CONDICAO_USO_CCE,
  assinarXml,
  assinaturaConfere,
  certificadoDeTeste,
  digestDaNota,
  enviarEvento,
  gerarEvento,
  gerarInutilizacao,
  inserirSupl,
  inutilizar,
  lerPfx,
  montarQrCode,
  type Transporte,
} from "../src/index.js";

const cert = lerPfx(certificadoDeTeste(), "teste");
const CHAVE = "52261165505647000110650010000000421123456785";
const base = { ambiente: 2 as const, cnpj: "65505647000110", chave: CHAVE, dhEvento: "2026-11-26T17:00:00-03:00" };

describe("eventos", () => {
  it("cancelamento: id, protocolo e justificativa", () => {
    const e = gerarEvento({ ...base, tipo: "cancelamento", protocolo: "152260000000001", texto: "Cliente desistiu da compra no caixa" });
    expect(e.id).toBe(`ID110111${CHAVE}01`);
    expect(e.xml).toContain("<cOrgao>52</cOrgao><tpAmb>2</tpAmb><CNPJ>65505647000110</CNPJ>");
    expect(e.xml).toContain("<descEvento>Cancelamento</descEvento><nProt>152260000000001</nProt><xJust>Cliente desistiu da compra no caixa</xJust>");
    expect(() => gerarEvento({ ...base, tipo: "cancelamento", texto: "Cliente desistiu da compra" })).toThrow(/protocolo/);
    expect(() => gerarEvento({ ...base, tipo: "cancelamento", protocolo: "152260000000001", texto: "curto" })).toThrow(/15 caracteres/);
  });

  it("carta de correção: sequência e condição de uso", () => {
    const e = gerarEvento({ ...base, tipo: "carta_correcao", seq: 3, texto: "Endereço de entrega: Rua 7, nº 12" });
    expect(e.id).toBe(`ID110110${CHAVE}03`);
    expect(e.xml).toContain("<nSeqEvento>3</nSeqEvento>");
    expect(e.xml).toContain(`<xCondUso>${CONDICAO_USO_CCE}</xCondUso>`);
    expect(e.xml).toContain("<xCorrecao>Endereco de entrega: Rua 7, no 12</xCorrecao>");
    expect(() => gerarEvento({ ...base, tipo: "carta_correcao", seq: 21, texto: "Correção qualquer longa" })).toThrow(/1 a 20/);
  });

  it("envia assinado e devolve o procEventoNFe", async () => {
    let enviado = "";
    const t: Transporte = async (_u, soap) => ((enviado = soap), `<Envelope><retEnvEvento><cStat>128</cStat><retEvento versao="1.00"><infEvento><cStat>135</cStat><xMotivo>Evento registrado e vinculado a NF-e</xMotivo><nProt>152260000000099</nProt></infEvento></retEvento></retEnvEvento></Envelope>`);
    const r = await enviarEvento({ uf: "GO", ambiente: 2, cert, transporte: t }, { ...base, tipo: "cancelamento", protocolo: "152260000000001", texto: "Cliente desistiu da compra no caixa" }, 7);
    expect(r).toMatchObject({ aceito: true, cStat: "135", protocolo: "152260000000099" });
    expect(r.procEvento).toContain("<procEventoNFe");
    expect(enviado).toContain("<idLote>7</idLote><evento");
    const evento = /<evento[\s\S]*<\/evento>/.exec(enviado)![0];
    expect(evento).toMatch(/<\/infEvento><Signature/);
    expect(assinaturaConfere(evento)).toBe(true);
  });
});

describe("inutilização", () => {
  it("id no formato da SEFAZ e retorno 102", async () => {
    const d = { ambiente: 2 as const, uf: "GO", cnpj: "65505647000110", ano: 2026, modelo: 65 as const, serie: 1, inicio: 10, fim: 12, justificativa: "Numeração pulada por falha do sistema" };
    expect(gerarInutilizacao(d).id).toBe("ID52266550564700011065001000000010000000012");
    expect(() => gerarInutilizacao({ ...d, fim: 5 })).toThrow(/faixa/);
    const t: Transporte = async () => `<Envelope><retInutNFe versao="4.00"><infInut><cStat>102</cStat><xMotivo>Inutilizacao de numero homologado</xMotivo><nProt>152260000000100</nProt></infInut></retInutNFe></Envelope>`;
    const r = await inutilizar({ uf: "GO", ambiente: 2, cert, transporte: t }, d);
    expect(r).toMatchObject({ aceito: true, protocolo: "152260000000100" });
    expect(r.procInut).toContain("<procInutNFe");
  });
});

describe("QR Code da NFC-e (v2)", () => {
  const csc = { id: "000001", token: "0123456789ABCDEF0123456789ABCDEF" };
  it("online: chave|2|amb|idToken|hash SHA1 com o CSC", () => {
    const q = montarQrCode({ uf: "GO", ambiente: 2, chave: CHAVE, csc });
    const p = `${CHAVE}|2|2|1`;
    const hash = createHash("sha1").update(p + csc.token).digest("hex").toUpperCase();
    expect(q.qrCode).toBe(`https://nfewebhomolog.sefaz.go.gov.br/nfeweb/sites/nfce/danfeNFCe?p=${p}|${hash}`);
    expect(q.qrCode).not.toContain(csc.token);
  });

  it("offline: dia, valor e digest em hexadecimal", () => {
    const q = montarQrCode({ uf: "GO", ambiente: 2, chave: CHAVE, csc, offline: { dhEmi: "2026-11-26T16:50:00-03:00", vNF: 1692, digestValue: "AbC=" } });
    expect(q.qrCode).toContain(`?p=${CHAVE}|2|2|26|16.92|4162433d|1|`);
  });

  it("infNFeSupl entra entre infNFe e Signature sem quebrar a assinatura", () => {
    const xml = `<NFe xmlns="http://www.portalfiscal.inf.br/nfe"><infNFe Id="NFe${CHAVE}" versao="4.00"><ide><cUF>52</cUF></ide></infNFe></NFe>`;
    const ass = assinarXml(xml, "infNFe", cert);
    const q = montarQrCode({ uf: "GO", ambiente: 2, chave: CHAVE, csc, offline: { dhEmi: "2026-11-26T16:50:00-03:00", vNF: 100, digestValue: digestDaNota(ass) } });
    const comSupl = inserirSupl(ass, q);
    expect(comSupl).toMatch(/<\/infNFe><infNFeSupl><qrCode><!\[CDATA\[https:.*\]\]><\/qrCode><urlChave>www.sefaz.go.gov.br\/nfce\/consulta<\/urlChave><\/infNFeSupl><Signature/);
    expect(assinaturaConfere(comSupl)).toBe(true);
  });
});
