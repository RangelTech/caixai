// Emite uma NF-e de teste em HOMOLOGAÇÃO (sem valor fiscal) com o A1 da empresa e mostra o retorno.
// Uso: node infra/sefaz_nfe_teste.mjs <pfx> <.env com ECNPJ_A1_PFX_SENHA> [IE do emitente] [regime]
import { readFileSync, writeFileSync } from "node:fs";
import { assinarXml, autorizar, gerarNota, lerPfx, sortearCNF } from "../packages/fiscal/dist/index.js";
const [pfxPath, envPath, ie = "", regime = "simples"] = process.argv.slice(2);
const senha = /ECNPJ_A1_PFX_SENHA=(.*)/.exec(readFileSync(envPath, "utf8"))?.[1]?.trim();
const cert = lerPfx(readFileSync(pfxPath), senha);
const agora = new Date(Date.now() - 3 * 3600_000 - 60_000).toISOString().slice(0, 19) + "-03:00";
const numero = Math.floor(Date.now() / 1000) % 900_000_000;
const end = { logradouro: "Av Rio Grande do Sul", numero: "343", complemento: "Sala 03", bairro: "Setor Campinas", cMun: "5208707", municipio: "Goiania", uf: "GO", cep: "74520070" };
const nota = gerarNota({
  ambiente: 2, modelo: 55, serie: Number(process.env.SERIE ?? 1), numero, cNF: sortearCNF(numero), dhEmi: agora,
  emitente: { cnpj: cert.cnpj, razao: "RANGEL TECHNOLOGIA E INFORMACAO LTDA", fantasia: "RANGEL TECH", ie, regime, endereco: end },
  destinatario: { cnpj: "99999999000191", nome: "x", indIEDest: 9, endereco: end },
  itens: [{ codigo: "T1", descricao: "Produto de teste", unidade: "UN", entrada: { ncm: "84713012", origem: 0, quantidade: 1000, valor_unitario: 1000, perfil: { icms: "tributado", aliq_icms_bp: 1900, pis_cofins: "tributado" } } }],
  pagamentos: [{ tPag: "01", valor: 1000 }],
  respTec: { cnpj: cert.cnpj, contato: "Rangel Tech", email: "contato@rangeltech.net", fone: "62984181172" },
});
const ass = assinarXml(nota.xml, "infNFe", cert);
writeFileSync(process.env.SAIDA ?? "nfe_teste.xml", ass);
const r = await autorizar({ uf: "GO", ambiente: 2, cert }, ass, numero);
console.log("chave", nota.chave, "| cStat", r.cStat, "-", r.xMotivo, "| protocolo", r.protocolo);
if (!r.cStat) console.log(r.bruto.slice(0, 1500));
