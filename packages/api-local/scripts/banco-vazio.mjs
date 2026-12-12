// Banco vazio do Gesthor já com as tabelas (cópia compactada do PGlite): a primeira abertura do app só carrega
// (1-3 s) em vez de criar ~200 tabelas no aparelho (1-2 min no emulador). Mesma versão do PGlite do app.
import { PGlite } from "@electric-sql/pglite";
import { gerarDdl } from "@caixai/db";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const pg = new PGlite();
await pg.waitReady;
const ddl = gerarDdl("postgres");
for (let i = 0; i < ddl.length; i += 40) await pg.exec(ddl.slice(i, i + 40).join(";\n"));
const blob = await pg.dumpDataDir("gzip");
const destino = fileURLToPath(new URL("../dist/banco-vazio.tar.gz", import.meta.url));
writeFileSync(destino, Buffer.from(await blob.arrayBuffer()));
await pg.close();
console.log("banco vazio:", Math.round(blob.size / 1024), "KB,", ddl.length, "comandos");
