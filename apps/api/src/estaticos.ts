import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize, sep } from "node:path";

const TIPOS: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json",
  ".woff2": "font/woff2",
  ".map": "application/json",
  ".wasm": "application/wasm",
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".webmanifest": "application/manifest+json",
};

/**
 * Serve as telas compiladas (apps/web/dist) pelo próprio servidor local, igual no Node e no Bun.
 * Caminho fora da pasta é recusado; o que não existe cai no index.html (as rotas são por hash).
 */
export function servirEstaticos(pasta: string) {
  const raiz = normalize(pasta);
  const temIndex = existsSync(join(raiz, "index.html"));
  return (caminho: string): Response | null => {
    if (!temIndex) return null;
    const relativo = decodeURIComponent(caminho.split("?")[0] ?? "/").replace(/^\/+/, "") || "index.html";
    const alvo = normalize(join(raiz, relativo));
    if (alvo !== raiz && !alvo.startsWith(raiz + sep)) return new Response("não encontrado", { status: 404 });
    const arquivo = existsSync(alvo) && statSync(alvo).isFile() ? alvo : join(raiz, "index.html");
    const ext = extname(arquivo);
    return new Response(readFileSync(arquivo), {
      headers: {
        "content-type": TIPOS[ext] ?? "application/octet-stream",
        // arquivos com hash no nome podem ficar em cache; o index nunca
        "cache-control": ext === ".html" ? "no-cache" : "public, max-age=31536000, immutable",
      },
    });
  };
}
