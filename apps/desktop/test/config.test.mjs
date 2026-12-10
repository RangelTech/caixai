import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { ALVOS, alvoAtual, nomeDoBinario } from "../scripts/sidecar.mjs";

const aqui = dirname(fileURLToPath(import.meta.url));
const tauri = join(aqui, "..", "src-tauri");
const conf = JSON.parse(readFileSync(join(tauri, "tauri.conf.json"), "utf-8"));

test("nome do sidecar segue o padrão do Tauri", () => {
  assert.equal(nomeDoBinario("x86_64-pc-windows-msvc"), "caixai-local-x86_64-pc-windows-msvc.exe");
  assert.equal(nomeDoBinario("aarch64-apple-darwin"), "caixai-local-aarch64-apple-darwin");
  assert.throws(() => nomeDoBinario("sparc-sun-solaris"));
  assert.equal(alvoAtual("win32", "x64"), "x86_64-pc-windows-msvc");
  assert.equal(alvoAtual("darwin", "arm64"), "aarch64-apple-darwin");
  assert.equal(alvoAtual("linux", "x64"), "x86_64-unknown-linux-gnu");
});

test("todo alvo do CI tem alvo do Bun", () => {
  const ci = readFileSync(join(aqui, "..", "..", "..", ".github", "workflows", "desktop.yml"), "utf-8");
  const alvos = [...ci.matchAll(/rust:\s*([\w-]+)/g)].map((m) => m[1]);
  assert.ok(alvos.length >= 4, "matriz do CI sem os 4 alvos");
  for (const a of alvos) assert.ok(ALVOS[a], `alvo sem Bun: ${a}`);
});

test("configuração do Tauri: sidecar, telas e ícones", () => {
  assert.deepEqual(conf.bundle.externalBin, ["binaries/caixai-local"]);
  assert.equal(conf.bundle.resources["../../web/dist/"], "web/");
  for (const i of conf.bundle.icon) assert.ok(existsSync(join(tauri, i)), `ícone faltando: ${i}`);
  assert.ok(existsSync(join(tauri, conf.build.frontendDist, "index.html")), "página de erro faltando");
  assert.match(conf.identifier, /^[a-z]+(\.[a-z0-9]+)+$/);
});

test("a porta do Rust é a mesma que o servidor local usa por padrão", () => {
  const rs = readFileSync(join(tauri, "src", "main.rs"), "utf-8");
  const main = readFileSync(join(aqui, "..", "..", "local", "src", "main.ts"), "utf-8");
  const portaRs = /const PORTA: u16 = (\d+);/.exec(rs)?.[1];
  const portaTs = /CAIXAI_PORTA \?\? (\d+)/.exec(main)?.[1];
  assert.ok(portaRs && portaRs === portaTs, `${portaRs} != ${portaTs}`);
});

test("assinatura: nome fixo de cada peça (a Bamboo conta vagas por app) e dados do executável no Windows", async () => {
  const { nomeFixo } = await import("../scripts/assinar.mjs");
  assert.equal(nomeFixo("C:/x/target/release/caixai.exe"), "caixai.exe");
  assert.equal(nomeFixo("C:/x/bundle/nsis/Caixai_0.1.60_x64-setup.exe"), "caixai-setup.exe");
  assert.equal(nomeFixo("C:/x/binaries/caixai-local-x86_64-pc-windows-msvc.exe"), "caixai-local.exe");
  const { metadadosWindows } = await import("../scripts/sidecar.mjs");
  const m = metadadosWindows("x86_64-pc-windows-msvc", "0.1.60", "icon.ico");
  assert.ok(m.includes("--windows-title=Gesthor") && m.includes("--windows-publisher=Rangel Tech") && m.includes("--windows-version=0.1.60.0"));
  assert.deepEqual(metadadosWindows("aarch64-apple-darwin", "0.1.60", "icon.ico"), []);
  assert.deepEqual(conf.bundle.windows.signCommand, { cmd: "node", args: ["../scripts/assinar.mjs", "%1"] });
});

test("microfone liberado sozinho no WebView2 (ditado, spec 89 §9.4) sem perder os argumentos padrão do Tauri", () => {
  const rs = readFileSync(new URL("../src-tauri/src/main.rs", import.meta.url), "utf8");
  assert.match(rs, /additional_browser_args\("--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --use-fake-ui-for-media-stream"\)/);
  assert.match(rs, /#\[cfg\(windows\)\]\s*\{\s*janela = janela\.additional_browser_args/);
});
