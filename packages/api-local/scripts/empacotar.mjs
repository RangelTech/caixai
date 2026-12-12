// Empacota a API para o app (navegador/Web Worker): troca os módulos do Node por calços (spec 97 §4.11).
import { build } from "esbuild";
import { builtinModules } from "node:module";
import { fileURLToPath } from "node:url";

const raiz = fileURLToPath(new URL("..", import.meta.url));
const calco = (f) => fileURLToPath(new URL(`../src/calcos/${f}`, import.meta.url));
const BUILTINS = new Set(builtinModules.flatMap((m) => [m, `node:${m}`]));
const SO_NUVEM = /^(pg|pg-[a-z-]+|nodemailer|undici|ws|@hono\/node-server|better-sqlite3)(\/.*)?$/;

const calcos = {
  name: "calcos-node",
  setup(b) {
    b.onResolve({ filter: /.*/ }, (a) => {
      const nome = a.path.replace(/^node:/, "");
      if (nome === "crypto") return { path: calco("crypto.ts") };
      if (nome === "buffer") return undefined; // o pacote "buffer" do npm
      if (BUILTINS.has(a.path) || SO_NUVEM.test(a.path)) return { path: calco("soNaNuvem.cjs") };
      return undefined;
    });
  },
};

const r = await build({
  entryPoints: [`${raiz}/src/index.ts`],
  bundle: true,
  platform: "browser",
  format: "esm",
  target: "es2022",
  outfile: `${raiz}/dist/api-local.js`,
  inject: [calco("globais.ts")],
  plugins: [calcos],
  metafile: true,
  loader: { ".wasm": "file", ".data": "file", ".tar.gz": "file" },
  assetNames: "[name]",
  minify: process.argv.includes("--min"),
  logLevel: "warning",
  define: { "process.env.NODE_ENV": '"production"' },
}).catch((e) => {
  console.error(`falhou: ${e.errors?.length ?? 0} erros`);
  process.exit(1);
});
for (const [k, v] of Object.entries(r.metafile.outputs)) console.log(k, Math.round(v.bytes / 1024), "KB");

// arquivos do PGlite que ele baixa ao abrir (ao lado do pacote)
import { copyFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
const dirPglite = dirname(createRequire(import.meta.url).resolve("@electric-sql/pglite"));
for (const f of ["pglite.wasm", "pglite.data", "initdb.wasm"]) copyFileSync(join(dirPglite, f), `${raiz}/dist/${f}`);
console.log("PGlite: pglite.wasm, pglite.data, initdb.wasm copiados");
