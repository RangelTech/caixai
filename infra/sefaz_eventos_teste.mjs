// Testa evento (CC-e numa chave de teste) e inutilização em HOMOLOGAÇÃO. Uso: node infra/sefaz_eventos_teste.mjs <pfx> <.env>
import { readFileSync } from "node:fs";
import { enviarEvento, inutilizar, lerPfx, montarChave } from "../packages/fiscal/dist/index.js";
const [pfxPath, envPath] = process.argv.slice(2);
const cert = lerPfx(readFileSync(pfxPath), /ECNPJ_A1_PFX_SENHA=(.*)/.exec(readFileSync(envPath, "utf8"))[1].trim());
const c = { uf: "GO", ambiente: 2, cert };
const agora = new Date(Date.now() - 3 * 3600_000 - 60_000).toISOString().slice(0, 19) + "-03:00";
const chave = montarChave({ uf: "GO", ano: 2026, mes: 11, cnpj: cert.cnpj, modelo: 55, serie: 1, numero: 1, tpEmis: 1, cNF: 12345678 });
const e = await enviarEvento(c, { tipo: "carta_correcao", ambiente: 2, cnpj: cert.cnpj, chave, dhEvento: agora, texto: "Teste de carta de correcao do Caixai" }, 1);
console.log("CC-e:", e.cStat, "-", e.xMotivo);
const i = await inutilizar(c, { ambiente: 2, uf: "GO", cnpj: cert.cnpj, ano: 2026, modelo: 55, serie: 1, inicio: 999990, fim: 999990, justificativa: "Teste de inutilizacao do Caixai em homologacao" });
console.log("Inutilização:", i.cStat, "-", i.xMotivo);
