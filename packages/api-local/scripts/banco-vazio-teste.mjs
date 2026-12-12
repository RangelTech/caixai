import { PGlite } from "@electric-sql/pglite";
import { gerarDdl } from "@caixai/db";
import { writeFileSync } from "node:fs";
const pg = new PGlite(); await pg.waitReady;
const ddl = gerarDdl("postgres"); for (let i = 0; i < ddl.length; i += 40) await pg.exec(ddl.slice(i, i + 40).join(";\n"));
for (const c of ["gzip", "none"]) { const b = await pg.dumpDataDir(c); writeFileSync(process.argv[2] + "/banco-" + c + ".bin", Buffer.from(await b.arrayBuffer())); console.log(c, Math.round(b.size / 1024), "KB"); }
await pg.close();
