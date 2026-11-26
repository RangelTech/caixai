// Consulta o status da SEFAZ com o A1 da empresa. Uso: node infra/sefaz_status.mjs <pfx> <arquivo .env com ECNPJ_A1_PFX_SENHA> [UF] [ambiente]
import { readFileSync } from "node:fs";
import { diasParaVencer, lerPfx, statusServico } from "../packages/fiscal/dist/index.js";
const [pfxPath, envPath, uf = "GO", amb = "2"] = process.argv.slice(2);
const senha = /ECNPJ_A1_PFX_SENHA=(.*)/.exec(readFileSync(envPath, "utf8"))?.[1]?.trim();
if (!senha) throw new Error("senha não encontrada no .env");
const cert = lerPfx(readFileSync(pfxPath), senha);
console.log("titular:", cert.titular, "| cnpj:", cert.cnpj, "| vence em", diasParaVencer(cert), "dias");
const t0 = Date.now();
const r = await statusServico({ uf, ambiente: Number(amb), cert });
console.log(`SEFAZ ${uf} amb ${amb}: cStat ${r.cStat} - ${r.xMotivo} (tMed ${r.tMed}s, ${Date.now() - t0} ms)`);
if (!r.cStat) console.log(r.bruto.slice(0, 800));
