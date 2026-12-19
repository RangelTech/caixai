import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { RAMOS } from "./src/site/ramos";
import { CONTEUDO } from "./src/site/conteudoRamo";

/** SEO (19/12/2026): o site usa rotas por #, que o Google e os buscadores de IA mal leem. O build grava seo.json com o texto de
 * cada ramo; a API devolve /solucoes/<ramo> e a página inicial já com esse texto no HTML (ver apps/api/src/seo.ts). */
function seo(): Plugin {
  return {
    name: "gesthor-seo",
    generateBundle() {
      const ramos = RAMOS.map((r) => ({
        id: r.id, nome: r.nome, titulo: r.titulo, chamada: r.chamada, destaques: r.destaques, solucao: !!r.solucao, foto: r.fotos[0] ?? "",
        pessoas: r.pessoas.map((p) => ({ quem: p.quem, frase: p.frase, passos: p.passos.map((x) => ({ titulo: x.titulo, texto: x.texto })) })),
        ia: r.ia.frase,
        numeros: CONTEUDO[r.id]?.numeros ?? [],
        recursos: (CONTEUDO[r.id]?.recursos ?? []).map((x) => ({ grupo: x.grupo, itens: x.itens })),
      }));
      this.emitFile({ type: "asset", fileName: "seo.json", source: JSON.stringify({ ramos }) });
    },
  };
}

// Desenvolvimento: as chamadas vão para o servidor local (apps/local) ou para a API indicada em CAIXAI_API.
const alvo = process.env.CAIXAI_API ?? "http://127.0.0.1:4517";

export default defineConfig({
  plugins: [react(), tailwindcss(), seo()],
  base: "./",
  server: { port: 5180, proxy: { "/v1": { target: alvo, ws: true }, "/local": alvo } },
  build: { outDir: "dist", target: "es2022", sourcemap: true },
  test: { environment: "jsdom", setupFiles: ["test/preparar.ts"] },
});
