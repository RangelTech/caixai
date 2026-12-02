// Inutilização direto na SEFAZ (homologação) para depurar retorno. Uso:
// node infra/sefaz_inut_teste.mjs <pfx> <env com SENHA ou MAHE_PFX_SENHA> <cnpj> <uf> <modelo> <serie> <ini> <fim> [ano]
import { readFileSync } from "node:fs";
import { assinarXml, chamarSefaz, gerarInutilizacao, lerPfx } from "../packages/fiscal/dist/index.js";

const [pfx, env, cnpj, uf, modelo, serie, ini, fim, ano] = process.argv.slice(2);
const senha = readFileSync(env, "utf8").split(/\r?\n/).map((l) => /^(?:MAHE_PFX_SENHA|SENHA|ECNPJ_SENHA)=(.*)$/.exec(l)?.[1]).find(Boolean)?.replace(/^"|"$/g, "");
const cert = lerPfx(readFileSync(pfx), senha);
const { xml } = gerarInutilizacao({ uf, ambiente: 2, cnpj, modelo: Number(modelo), serie: Number(serie), inicio: Number(ini), fim: Number(fim), ano: Number(ano ?? new Date().getFullYear()), justificativa: "Numeracao pulada por falha do sistema" });
const assinado = assinarXml(xml, "infInut", cert);
console.log("ENVIADO:", assinado.replace(/<Signature[\s\S]*<\/Signature>/, "<Signature/>"));
const r = await chamarSefaz({ uf, ambiente: 2, cert }, "NFeInutilizacao4", assinado);
console.log("RESPOSTA:", r.replace(/<\?xml[^>]*>/, "").slice(0, 1500));
