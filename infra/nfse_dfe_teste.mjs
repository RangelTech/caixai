// Consulta REAL da distribuição de DF-e da NFS-e no ADN (produção restrita), só leitura, com o A1 da empresa.
// Uso: node infra/nfse_dfe_teste.mjs <pfx> <.env com ECNPJ_A1_PFX_SENHA> [ultimoNsu]
// Medido em 26/11/2026: sem cnpjConsulta a produção restrita devolve 400 REJEICAO sem erro; com ele, 404 + E2220 quando não há nada.
import { readFileSync } from "node:fs";
import { consultarDfeNfse, lerPfx, resumoNfse } from "../packages/fiscal/dist/index.js";
const [pfxPath, envPath, nsu = "0"] = process.argv.slice(2);
const senha = /ECNPJ_A1_PFX_SENHA=(.*)/.exec(readFileSync(envPath, "utf8"))?.[1]?.trim();
const cert = lerPfx(readFileSync(pfxPath), senha);
const r = await consultarDfeNfse({ ambiente: 2, cnpj: cert.cnpj, ultimoNsu: Number(nsu), cert });
console.log(`${r.documentos.length} documento(s) depois do NSU ${nsu}`);
for (const d of r.documentos) console.log(d.nsu, d.tipo, d.tipoEvento ?? "", d.tipo === "NFSE" ? JSON.stringify(resumoNfse(d.xml)) : d.chave);
