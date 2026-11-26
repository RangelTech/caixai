// DPS de teste da NFS-e Nacional: gera, assina, salva para o validador XSD oficial e (com --enviar) manda para a
// produção restrita da Sefin Nacional (homologação) com o A1 da empresa.
// Uso: node infra/nfse_teste.mjs <pfx|teste> <.env com ECNPJ_A1_PFX_SENHA|-> <saida.xml> [--enviar]
import { readFileSync, writeFileSync } from "node:fs";
import { assinarXml, certificadoDeTeste, enviarDps, gerarDps, lerPfx } from "../packages/fiscal/dist/index.js";

const [pfxPath, envPath, saida, flag] = process.argv.slice(2);
const cert = pfxPath === "teste" ? lerPfx(certificadoDeTeste(), "teste") : lerPfx(readFileSync(pfxPath), /ECNPJ_A1_PFX_SENHA=(.*)/.exec(readFileSync(envPath, "utf8"))[1].trim());
const agora = new Date(Date.now() - 3 * 3600_000 - 60_000).toISOString().slice(0, 19) + "-03:00";
const numero = Math.floor(Date.now() / 1000) % 900_000_000;
const { xml, id } = gerarDps({
  ambiente: 2,
  dhEmi: agora,
  competencia: agora.slice(0, 10),
  serie: 900,
  numero,
  cMunEmissor: "5208707",
  prestador: { cnpj: cert.cnpj ?? "65505647000110", opSimpNac: 3, regApTribSN: 1, regEspTrib: 0, email: "contato@rangeltech.net" },
  tomador: { cnpj: "11222333000181", nome: "Cliente de Teste Ltda" },
  servico: { cMunPrestacao: "5208707", cTribNac: "010101", descricao: "Desenvolvimento de software sob encomenda - teste de homologacao" },
  valor: 10000,
});
const assinada = assinarXml(xml, "infDPS", cert);
writeFileSync(saida, assinada);
console.log("DPS", id);
if (flag === "--enviar") {
  const r = await enviarDps({ ambiente: 2, cert, dpsAssinada: assinada });
  console.log("HTTP", r.status, "| chave", r.chaveAcesso);
  if (r.nfseXml) {
    const { writeFileSync: w } = await import("node:fs");
    w(saida.replace(/\.xml$/, "") + "_nfse.xml", r.nfseXml);
    console.log("NFS-e salva em", saida.replace(/\.xml$/, "") + "_nfse.xml");
  }
  for (const e of r.erros) console.log("ERRO", e.codigo, "-", e.descricao, e.complemento ?? "");
  for (const e of r.alertas) console.log("ALERTA", e.codigo, "-", e.descricao);
  if (!r.erros.length && !r.ok) console.log(r.bruto.slice(0, 800));
}
