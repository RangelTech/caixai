/**
 * SEFAZ e Sefin Nacional SIMULADAS para empresa de demonstração (spec 73 §4). A nota percorre o fluxo inteiro do Gesthor
 * (XML, assinatura, numeração, DANFE, cancelamento, carta de correção), mas a resposta é montada aqui: nada sai para o fisco.
 * Só vale para tenant com `demonstracao = 1` (marcado por SQL). Ambiente sempre homologação: o DANFE sai "sem valor fiscal".
 */
import { gunzipSync, gzipSync } from "node:zlib";
import type { Transporte, TransporteGet, TransporteRest } from "@caixai/fiscal";

const prot = () => `1522${Date.now().toString().slice(-11)}`;

export const transporteDemo: Transporte = async (_url, soap) => {
  // CT-e (spec 73 §8.6): o envio vem zipado; o evento (cancelamento) vem em texto
  if (soap.includes("cteDadosMsg") && soap.includes("CTeRecepcaoEventoV4")) return `<Envelope><retEventoCTe versao="4.00"><infEvento><tpAmb>2</tpAmb><cStat>135</cStat><xMotivo>Evento registrado e vinculado a CT-e</xMotivo><nProt>${prot()}</nProt></infEvento></retEventoCTe></Envelope>`;
  if (soap.includes("cteDadosMsg")) {
    const b64 = /<cteDadosMsg[^>]*>([^<]+)<\/cteDadosMsg>/.exec(soap)?.[1] ?? "";
    const cte = b64 ? gunzipSync(Buffer.from(b64, "base64")).toString() : "";
    const chave = /Id="CTe(\d{44})"/.exec(cte)?.[1] ?? "";
    return `<Envelope><retCTe versao="4.00"><tpAmb>2</tpAmb><cStat>103</cStat><protCTe versao="4.00"><infProt><tpAmb>2</tpAmb><chCTe>${chave}</chCTe><dhRecbto>${new Date().toISOString().slice(0, 19)}-03:00</dhRecbto><nProt>${prot()}</nProt><cStat>100</cStat><xMotivo>Autorizado o uso do CT-e</xMotivo></infProt></protCTe></retCTe></Envelope>`;
  }
  if (soap.includes("<inutNFe")) return `<Envelope><retInutNFe versao="4.00"><infInut><tpAmb>2</tpAmb><cStat>102</cStat><xMotivo>Inutilizacao de numero homologado</xMotivo><nProt>${prot()}</nProt></infInut></retInutNFe></Envelope>`;
  if (soap.includes("<envEvento")) return `<Envelope><retEnvEvento><cStat>128</cStat><retEvento versao="1.00"><infEvento><tpAmb>2</tpAmb><cStat>135</cStat><xMotivo>Evento registrado e vinculado a NF-e</xMotivo><nProt>${prot()}</nProt></infEvento></retEvento></retEnvEvento></Envelope>`;
  const chave = /Id="NFe(\d{44})"/.exec(soap)?.[1] ?? "";
  return `<Envelope><retEnviNFe><cStat>104</cStat><protNFe versao="4.00"><infProt><tpAmb>2</tpAmb><chNFe>${chave}</chNFe><dhRecbto>${new Date().toISOString().slice(0, 19)}-03:00</dhRecbto><nProt>${prot()}</nProt><cStat>100</cStat><xMotivo>Autorizado o uso da NF-e</xMotivo></infProt></protNFe></retEnviNFe></Envelope>`;
};

export const transporteNfseDemo: TransporteRest = async (url, corpo) => {
  if (url.endsWith("/eventos")) {
    const ped = gunzipSync(Buffer.from(JSON.parse(corpo).pedidoRegistroEventoXmlGZipB64, "base64")).toString();
    return { status: 201, corpo: JSON.stringify({ eventoXmlGZipB64: gzipSync(`<evento xmlns="http://www.sped.fazenda.gov.br/nfse">${ped}</evento>`).toString("base64") }) };
  }
  const dps = gunzipSync(Buffer.from(JSON.parse(corpo).dpsXmlGZipB64, "base64")).toString();
  const cMun = /<cLocEmi>(\d{7})<\/cLocEmi>/.exec(dps)?.[1] ?? "5208707";
  const n = /<nDPS>(\d+)<\/nDPS>/.exec(dps)?.[1] ?? "1";
  const cnpj = /<prest>\s*<CNPJ>(\d{14})<\/CNPJ>/.exec(dps)?.[1] ?? "00000000000000";
  const chave = (cMun + "2" + cnpj + n.padStart(13, "0") + Date.now().toString()).slice(0, 50).padEnd(50, "0");
  const vServ = /<vServ>([\d.]+)<\/vServ>/.exec(dps)?.[1] ?? "0.00";
  const nfse = `<NFSe xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.01"><infNFSe Id="NFS${chave}"><xLocEmi>Goiania</xLocEmi><nNFSe>${n}</nNFSe><dhProc>${new Date().toISOString().slice(0, 19)}-03:00</dhProc><emit><CNPJ>${cnpj}</CNPJ></emit><valores><vLiq>${vServ}</vLiq></valores>${dps.replace(/^<\?xml[^>]*>/, "")}</infNFSe></NFSe>`;
  return { status: 201, corpo: JSON.stringify({ chaveAcesso: chave, nfseXmlGZipB64: gzipSync(nfse).toString("base64") }) };
};

export const transporteAdnDemo: TransporteGet = async (url) => {
  if (url.includes("/DFe/")) return { status: 404, corpo: JSON.stringify({ StatusProcessamento: "NENHUM_DOCUMENTO_LOCALIZADO" }) };
  if (url.endsWith("/convenio")) return { status: 200, corpo: JSON.stringify({ parametrosConvenio: { aderenteAmbienteNacional: 1, aderenteEmissorNacional: 1 } }) };
  return { status: 200, corpo: JSON.stringify({ aliquotas: { [url.split("/")[5] ?? "x"]: [{ Incidencia: "SIM", Aliq: 3, DtIni: "2025-12-31T00:00:00" }] } }) };
};
