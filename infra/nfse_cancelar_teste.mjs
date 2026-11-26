// Cancela uma NFS-e na produção restrita da Sefin Nacional (homologação) e guarda o pedido e o evento devolvido.
// Uso: node infra/nfse_cancelar_teste.mjs <pfx> <.env> <chave50> <saida.xml>
import { readFileSync, writeFileSync } from "node:fs";
import { assinarXml, enviarEventoNfse, gerarCancelamentoNfse, lerPfx } from "../packages/fiscal/dist/index.js";

const [pfxPath, envPath, chave, saida] = process.argv.slice(2);
const cert = lerPfx(readFileSync(pfxPath), /ECNPJ_A1_PFX_SENHA=(.*)/.exec(readFileSync(envPath, "utf8"))[1].trim());
const agora = new Date(Date.now() - 3 * 3600_000 - 60_000).toISOString().slice(0, 19) + "-03:00";
const { xml, id } = gerarCancelamentoNfse({ ambiente: 2, dhEvento: agora, cnpjAutor: cert.cnpj, chave, cMotivo: 1, xMotivo: "Nota de teste de homologacao do Caixai" });
const assinado = assinarXml(xml, "infPedReg", cert);
writeFileSync(saida, assinado);
console.log("pedido", id);
const r = await enviarEventoNfse({ ambiente: 2, cert, chave, pedidoAssinado: assinado });
console.log("HTTP", r.status, r.ok ? "| evento registrado" : "");
for (const e of r.erros) console.log("ERRO", e.codigo, "-", e.descricao, e.complemento ?? "");
if (r.eventoXml) {
  writeFileSync(saida.replace(/\.xml$/, "") + "_evento.xml", r.eventoXml);
  console.log("evento salvo em", saida.replace(/\.xml$/, "") + "_evento.xml");
}
if (!r.ok && !r.erros.length) console.log(r.bruto.slice(0, 600));
