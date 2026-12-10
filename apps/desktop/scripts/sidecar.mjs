// Compila o servidor local (apps/local) num executável único com Bun, com o nome que o Tauri exige:
//   src-tauri/binaries/caixai-local-<alvo-rust>[.exe]
// Uso: node scripts/sidecar.mjs [alvo-rust]   (sem alvo: o do computador atual)
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Alvo do Rust (Tauri) → alvo do `bun build --compile`. */
export const ALVOS = {
  "x86_64-pc-windows-msvc": "bun-windows-x64",
  "aarch64-pc-windows-msvc": "bun-windows-arm64",
  "x86_64-apple-darwin": "bun-darwin-x64",
  "aarch64-apple-darwin": "bun-darwin-arm64",
  "x86_64-unknown-linux-gnu": "bun-linux-x64",
  "aarch64-unknown-linux-gnu": "bun-linux-arm64",
};

export function alvoAtual(plataforma = process.platform, arq = process.arch) {
  const a = arq === "arm64" ? "aarch64" : "x86_64";
  if (plataforma === "win32") return `${a}-pc-windows-msvc`;
  if (plataforma === "darwin") return `${a}-apple-darwin`;
  return `${a}-unknown-linux-gnu`;
}

/**
 * Ícone e dados do executável no Windows (nome, editor, versão): sem eles o servidor local aparece como "Bun"
 * (com o mascote do Bun) nas propriedades do arquivo e na Bamboo.
 */
export function metadadosWindows(alvoRust, versao, icone) {
  if (!alvoRust.includes("windows")) return [];
  return [`--windows-icon=${icone}`, "--windows-title=Gesthor", "--windows-publisher=Rangel Tech", `--windows-version=${versao}.0`, "--windows-description=Gesthor - servidor local do caixa", "--windows-copyright=Rangel Tech"];
}

export function nomeDoBinario(alvoRust) {
  if (!ALVOS[alvoRust]) throw new Error(`alvo não suportado: ${alvoRust}`);
  return `caixai-local-${alvoRust}${alvoRust.includes("windows") ? ".exe" : ""}`;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const alvo = process.argv[2] ?? alvoAtual();
  const raiz = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
  const saida = join(raiz, "apps", "desktop", "src-tauri", "binaries", nomeDoBinario(alvo));
  mkdirSync(dirname(saida), { recursive: true });
  const bun = process.env.BUN ?? "bun";
  const versao = JSON.parse(readFileSync(join(raiz, "apps", "desktop", "src-tauri", "tauri.conf.json"), "utf8")).version;
  // a thread do TEF (DLL da PayGo e do SiTef) entra como segunda entrada do executável
  execFileSync(bun, ["build", join(raiz, "apps", "local", "src", "main.ts"), join(raiz, "apps", "local", "src", "tef", "worker.ts"), "--compile", "--minify", `--target=${ALVOS[alvo]}`, ...metadadosWindows(alvo, versao, join(raiz, "apps", "desktop", "src-tauri", "icons", "icon.ico")), "--outfile", saida], { stdio: "inherit" });
  console.log(`sidecar: ${saida} (${Math.round(statSync(saida).size / 1e6)} MB)`);
  // Windows: assina já aqui (o Tauri empacota o sidecar como está); sem a chave, segue sem assinar
  if (alvo.includes("windows")) execFileSync("node", [join(raiz, "apps", "desktop", "scripts", "assinar.mjs"), saida], { stdio: "inherit" });
}
