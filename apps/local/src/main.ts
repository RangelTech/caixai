/**
 * Ponto de entrada do servidor local (sidecar do Tauri).
 *   CAIXAI_DADOS  pasta de dados (banco e configuração)    padrão: ./dados
 *   CAIXAI_PORTA  porta local                               padrão: 4517
 *   CAIXAI_HOST   127.0.0.1 (só este computador); 0.0.0.0 quando for o servidor da loja
 *   CAIXAI_WEB    pasta das telas compiladas (apps/web/dist); o app abre http://127.0.0.1:<porta>
 */
import { serve } from "@hono/node-server";
import { abrirSqlite, criarArmazem } from "@caixai/db";
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { configEmArquivo, kitEmArquivo } from "./config.js";
import { servirEstaticos } from "@caixai/api";
import { criarServidorLocal } from "./servidor.js";

const dados = resolve(process.env.CAIXAI_DADOS ?? "./dados");
const porta = Number(process.env.CAIXAI_PORTA ?? 4517);
const host = process.env.CAIXAI_HOST ?? "127.0.0.1";

mkdirSync(dados, { recursive: true });
const config = configEmArquivo(join(dados, "config.json"));
const { db } = await abrirSqlite(join(dados, "caixai.db"));
// nó do relógio: o id do terminal; antes de ativar, um aleatório (dois computadores novos nunca colidem)
const no = config.ler()?.terminal_id.replace(/-/g, "") ?? `pre${randomBytes(6).toString("hex")}`;
const armazem = criarArmazem("sqlite", db, { no });
const kit = kitEmArquivo(join(dados, "contingencia.bin"), () => config.ler()?.chave_privada ?? null);
const { app, sincronizador, transmitirContingencias } = criarServidorLocal({ armazem, config, kit, versaoApp: process.env.CAIXAI_VERSAO ?? "dev" });
// notas emitidas sem internet sobem sozinhas quando a rede volta
const timerContingencia = setInterval(() => void transmitirContingencias().catch(() => 0), 120_000);

const estaticos = servirEstaticos(resolve(process.env.CAIXAI_WEB ?? join(dados, "..", "web")));
app.get("*", (c, next) => (c.req.path.startsWith("/v1/") || c.req.path.startsWith("/local/") ? next() : (estaticos(c.req.path) ?? next())));

const bun = (globalThis as { Bun?: { serve(o: { fetch: typeof app.fetch; port: number; hostname: string }): unknown } }).Bun;
if (bun) bun.serve({ fetch: app.fetch, port: porta, hostname: host });
else serve({ fetch: app.fetch, port: porta, hostname: host });

sincronizador.iniciar();
console.log(`caixai local em http://${host}:${porta} (dados: ${dados})`);

const sair = async () => {
  sincronizador.parar();
  clearInterval(timerContingencia);
  await armazem.fechar();
  process.exit(0);
};
process.on("SIGINT", sair);
process.on("SIGTERM", sair);
