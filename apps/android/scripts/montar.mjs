// Monta a pasta www do app: telas do Gesthor (apps/web/dist) + ponte + motor (api-local + PGlite).
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const aqui = (p) => fileURLToPath(new URL(p, import.meta.url));
const www = aqui("../www/");
const web = aqui("../../web/dist/");
const motorDist = aqui("../../../packages/api-local/dist/");
for (const [p, o] of [[web, "apps/web (pnpm --filter @caixai/web build)"], [motorDist + "api-local.js", "packages/api-local (node scripts/empacotar.mjs --min)"]]) if (!existsSync(p)) throw new Error(`Falta ${o}`);
rmSync(www, { recursive: true, force: true });
cpSync(web, www, { recursive: true });
mkdirSync(www + "motor", { recursive: true });
for (const f of ["api-local.js", "pglite.wasm", "pglite.data", "initdb.wasm", "banco-vazio.bin"]) cpSync(motorDist + f, www + "motor/" + f);
// versão do app (GESTHOR_VERSAO no build): vai para a sincronização, a nuvem recusa abaixo da mínima (spec 97 T18)
const versao = process.env.GESTHOR_VERSAO ?? "";
if (versao && !/^\d+\.\d+\.\d+$/.test(versao)) throw new Error(`GESTHOR_VERSAO inválida: ${versao}`);
writeFileSync(www + "motor/motor.worker.js", (versao ? `self.GESTHOR_VERSAO = ${JSON.stringify(versao)};
` : "") + readFileSync(aqui("../ponte/motor.worker.js"), "utf8"));
cpSync(aqui("../ponte/ponte.js"), www + "ponte.js");
// a ponte carrega antes do Gesthor
const idx = readFileSync(www + "index.html", "utf8");
if (!idx.includes("ponte.js")) writeFileSync(www + "index.html", idx.replace("<head>", '<head><script src="./ponte.js"></script>'));
// o service worker do site não serve no app (as telas já estão dentro do APK)
rmSync(www + "sw.js", { force: true });
console.log("www montado");
