// Assina um executável do Windows pela Bamboo Deploy (spec 67 §27.7).
// Uso: node scripts/assinar.mjs <arquivo>   (o Tauri chama para o app e o instalador; o build chama para o servidor local)
//
// - Sem BAMBOO_API_KEY (build no computador de alguém): não assina e segue.
// - Com a chave: envia com NOME FIXO (a Bamboo conta vagas por app; versão nova do mesmo arquivo não abre vaga nova),
//   espera a assinatura e devolve o arquivo assinado no mesmo lugar. Falhou: o build PARA (nunca publica sem assinatura).
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

const CLI = "github:bamboodeploy/cli#v1.2.0";

/** Nome fixo de cada peça: caixai.exe (app), caixai-setup.exe (instalador), caixai-local.exe (servidor local). */
export function nomeFixo(arquivo) {
  const b = basename(arquivo).toLowerCase();
  if (b.includes("caixai-local")) return "caixai-local.exe";
  if (b.includes("setup") || b.includes("installer")) return "caixai-setup.exe";
  if (b.includes("uninstall")) return "caixai-desinstalar.exe";
  if (b.endsWith(".msi")) return "caixai.msi";
  return "caixai.exe";
}

if (process.argv[1] && basename(process.argv[1]) === "assinar.mjs") {
  const arquivo = process.argv[2];
  if (!arquivo) {
    console.error("uso: node scripts/assinar.mjs <arquivo>");
    process.exit(2);
  }
  if (!process.env.BAMBOO_API_KEY) {
    console.log(`assinatura: sem BAMBOO_API_KEY, ${basename(arquivo)} fica sem assinar (build local)`);
    process.exit(0);
  }
  const pasta = mkdtempSync(join(tmpdir(), "caixai-assinar-"));
  const copia = join(pasta, nomeFixo(arquivo));
  copyFileSync(arquivo, copia);
  const t0 = Date.now();
  try {
    // a CLI envia (inclusive arquivo grande, em partes), espera o escaneamento e a assinatura e troca o arquivo no lugar.
    // Cada versão nova passa por revisão humana na Bamboo ("operator_review"): medido 2 h (0.1.62) e 5 h20 (0.1.63).
    // Espera até 170 min por arquivo (sidecar + instalador cabem nas 6 h do job do GitHub); ASSINAR_ESPERA_MIN muda.
    // no Windows o npx é um .cmd (precisa do shell): o caminho vai entre aspas
    const win = process.platform === "win32";
    const espera = Math.max(5, Number(process.env.ASSINAR_ESPERA_MIN) || 170);
    execFileSync(win ? "npx.cmd" : "npx", ["-y", CLI, "sign", win ? `"${copia}"` : copia, "--timeout", String(espera * 60), "--interval", "30"], { stdio: "inherit", shell: win, env: process.env, timeout: (espera + 10) * 60_000 });
    copyFileSync(copia, arquivo);
    console.log(`assinatura: ${basename(arquivo)} assinado como ${basename(copia)} (${Math.round(statSync(arquivo).size / 1e6)} MB, ${Math.round((Date.now() - t0) / 1000)} s)`);
  } catch (e) {
    console.error(`assinatura: FALHOU para ${basename(arquivo)}: ${e?.message ?? e}`);
    process.exit(1);
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
}
