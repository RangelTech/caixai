// Teste do TEF por DLL de verdade (spec 88 §2.6): compila a PGWebLib e a CliSiTef de teste (zig cc), roda o teste do
// bun:ffi e o do executável compilado com a thread do TEF.  Uso: node apps/local/test/dll/rodar.mjs
// Precisa de Bun (BUN ou ~/.bun/bin/bun) e Zig (ZIG ou zig no PATH).
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const aqui = dirname(fileURLToPath(import.meta.url));
const local = join(aqui, "..", "..");
const exe = process.platform === "win32" ? ".exe" : "";
const bun = process.env.BUN ?? (existsSync(join(homedir(), ".bun", "bin", `bun${exe}`)) ? join(homedir(), ".bun", "bin", `bun${exe}`) : "bun");
const zig = process.env.ZIG ?? "zig";
const rodar = (cmd, args, cwd = local) => execFileSync(cmd, args, { cwd, stdio: "inherit" });

for (const [c, dll] of [["pgweblib_teste.c", "PGWebLib.dll"], ["clisitef_teste.c", "CliSiTef64I.dll"]]) rodar(zig, ["cc", "-shared", "-O2", "-target", "x86_64-windows-gnu", "-o", dll, c], aqui);
rodar(bun, ["test/dll/ffi.bun.ts"]);
const saida = join(tmpdir(), `caixai-tef-compilado${exe}`);
rodar(bun, ["build", "test/dll/compilado.bun.ts", "src/tef/worker.ts", "--compile", "--outfile", saida]);
rodar(saida, [join(aqui, "PGWebLib.dll")]);
