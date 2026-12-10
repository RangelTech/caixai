import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Desenvolvimento: as chamadas vão para o servidor local (apps/local) ou para a API indicada em CAIXAI_API.
const alvo = process.env.CAIXAI_API ?? "http://127.0.0.1:4517";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  base: "./",
  server: { port: 5180, proxy: { "/v1": { target: alvo, ws: true }, "/local": alvo } },
  build: { outDir: "dist", target: "es2022", sourcemap: true },
  test: { environment: "jsdom", setupFiles: ["test/preparar.ts"] },
});
