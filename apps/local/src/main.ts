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
import { aparelhosEmArquivo, bloqueioEmArquivo, configEmArquivo, kitEmArquivo, redeEmArquivo, redeLojaEmArquivo } from "./config.js";
import { servirEstaticos } from "@caixai/api";
import { criarServidorLocal } from "./servidor.js";
import { iniciarCatracas } from "./catracas.js";
import { criarRelayVozLocal } from "./vozLocal.js";

const dados = resolve(process.env.CAIXAI_DADOS ?? "./dados");
const porta = Number(process.env.CAIXAI_PORTA ?? 4517);
const rede = redeEmArquivo(join(resolve(process.env.CAIXAI_DADOS ?? "./dados"), "rede.json"));
// servidor da loja (tela Aparelhos): escuta na rede; senão só neste computador. A variável de ambiente ainda manda.
const host = process.env.CAIXAI_HOST ?? (rede.ler().servidor_loja ? "0.0.0.0" : "127.0.0.1");

mkdirSync(dados, { recursive: true });
const config = configEmArquivo(join(dados, "config.json"));
const { db, nativo } = await abrirSqlite(join(dados, "caixai.db"));
// nó do relógio: o id do terminal; antes de ativar, um aleatório (dois computadores novos nunca colidem)
const no = config.ler()?.terminal_id.replace(/-/g, "") ?? `pre${randomBytes(6).toString("hex")}`;
const armazem = criarArmazem("sqlite", db, { no });
const kit = kitEmArquivo(join(dados, "contingencia.bin"), () => config.ler()?.chave_privada ?? null);
const bloqueio = bloqueioEmArquivo(join(dados, "trava.json"));
// fraude: cópia consistente do banco antes de limpar (VACUUM INTO), na pasta de cópias
const copiarBanco = async () => {
  const pasta = join(dados, "copias");
  mkdirSync(pasta, { recursive: true });
  const destino = join(pasta, `caixai-${new Date().toISOString().replace(/[:.]/g, "-")}.db`);
  nativo.exec(`VACUUM INTO '${destino.replace(/'/g, "''")}'`);
  return destino;
};
const { app, sincronizador, transmitirContingencias, verificarLicenca, cicloAtualizacao } = criarServidorLocal({ armazem, config, kit, bloqueio, copiarBanco, aparelhos: aparelhosEmArquivo(join(dados, "aparelhos.json")), rede, redeLoja: redeLojaEmArquivo(join(dados, "rede-loja.json")), escuta: { host, porta }, versaoApp: process.env.CAIXAI_VERSAO ?? "dev" });
// notas emitidas sem internet sobem sozinhas quando a rede volta
const timerContingencia = setInterval(() => void transmitirContingencias().catch(() => 0), 120_000);
// licença: na abertura e a cada 10 minutos (a nuvem diz se a empresa pode usar e se este computador é conhecido)
void verificarLicenca().catch(() => "sem_rede");
const timerLicenca = setInterval(() => void verificarLicenca().catch(() => "sem_rede"), 10 * 60_000);
// catracas da loja: lista para dentro da catraca a cada 5 minutos; as de modo online ficam conectadas (sem internet também)
const catracas = iniciarCatracas(armazem, () => config.ler());
void catracas.rodada().catch(() => 0);
const timerCatraca = setInterval(() => void catracas.rodada().catch(() => 0), 5 * 60_000);
// atualização automática: 3 min depois de abrir e a cada 30 min (baixa em segundo plano; aplica com o caixa fechado)
const primeiraAtualizacao = setTimeout(() => void cicloAtualizacao().catch(() => "erro"), 3 * 60_000);
const timerAtualizacao = setInterval(() => void cicloAtualizacao().catch(() => "erro"), 30 * 60_000);

const estaticos = servirEstaticos(resolve(process.env.CAIXAI_WEB ?? join(dados, "..", "web")));
app.get("*", (c, next) => (c.req.path.startsWith("/v1/") || c.req.path.startsWith("/local/") ? next() : (estaticos(c.req.path) ?? next())));

// ditado (spec 89 §9): /v1/voz é websocket; o caixa repassa à nuvem com o token do terminal
const vozLocal = criarRelayVozLocal({
  conferirSessao: async (t) => (await app.request("/v1/eu", { headers: { authorization: `Bearer ${t}` } })).status === 200,
  nuvem: () => {
    const c = config.ler();
    return c?.nuvem_url && c.token_terminal ? { url: c.nuvem_url, token: c.token_terminal } : null;
  },
});
type SocketBun = { send(d: string | ArrayBuffer | Uint8Array): unknown; close(code?: number, motivo?: string): unknown };
type ServidorBun = { upgrade(req: Request): boolean };
const bun = (globalThis as {
  Bun?: {
    serve(o: {
      fetch(req: Request, server: ServidorBun): Response | Promise<Response> | undefined;
      port: number;
      hostname: string;
      websocket: { open(ws: SocketBun): void; message(ws: SocketBun, m: string | Uint8Array): void; close(ws: SocketBun): void };
    }): unknown;
  };
}).Bun;
if (bun)
  bun.serve({
    fetch(req, server) {
      if (new URL(req.url).pathname === "/v1/voz" && req.headers.get("upgrade")?.toLowerCase() === "websocket" && server.upgrade(req)) return undefined;
      return app.fetch(req);
    },
    port: porta,
    hostname: host,
    websocket: {
      open: (ws) => vozLocal.abrir(ws),
      message: (ws, m) => void vozLocal.mensagem(ws, m),
      close: (ws) => vozLocal.fechar(ws),
    },
  });
else serve({ fetch: app.fetch, port: porta, hostname: host });

sincronizador.iniciar();
console.log(`caixai local em http://${host}:${porta} (dados: ${dados})`);

const sair = async () => {
  sincronizador.parar();
  clearInterval(timerContingencia);
  clearInterval(timerLicenca);
  clearInterval(timerCatraca);
  clearTimeout(primeiraAtualizacao);
  clearInterval(timerAtualizacao);
  catracas.parar();
  await armazem.fechar();
  process.exit(0);
};
process.on("SIGINT", sair);
process.on("SIGTERM", sair);
