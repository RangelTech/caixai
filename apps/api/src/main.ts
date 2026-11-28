/**
 * Servidor da nuvem (API + telas web).
 *   PG_URL         Postgres de produção (banco caixai). Sem ela: PGlite em CAIXAI_PGLITE (só desenvolvimento).
 *   CAIXAI_PORTA   porta (padrão 8080)
 *   CAIXAI_WEB     pasta das telas compiladas (apps/web/dist)
 */
import { clienteGateway } from "./servicos/canais.js";
import { serve } from "@hono/node-server";
import { criarArmazem, gerarDdl, kyselyPglite, kyselyPostgres, migrarPostgres, type Armazem } from "@caixai/db";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { criarApp } from "./app.js";
import { modeloOpenAi } from "./servicos/ia.js";
import { servirEstaticos } from "./estaticos.js";

const porta = Number(process.env.CAIXAI_PORTA ?? 8080);
let armazem: Armazem;
if (process.env.PG_URL) {
  const { db } = kyselyPostgres(process.env.PG_URL);
  await migrarPostgres(db);
  armazem = criarArmazem("postgres", db, { no: "nuvem" });
} else {
  // a nuvem multitenant é SEMPRE Postgres; PGlite (Postgres em WASM) só serve para desenvolvimento
  if (process.env.CAIXAI_AMBIENTE === "producao" || process.env.NODE_ENV === "production") throw new Error("Nuvem em produção exige Postgres: defina PG_URL.");
  // desenvolvimento: Postgres embutido em pasta (nunca em produção)
  const pasta = resolve(process.env.CAIXAI_PGLITE ?? "./dados-nuvem");
  const { PGlite } = await import("@electric-sql/pglite");
  const pgl = new PGlite(pasta);
  for (const s of gerarDdl("postgres")) await pgl.exec(s);
  armazem = criarArmazem("postgres", kyselyPglite(pgl), { no: "nuvem" });
  console.log(`(desenvolvimento) banco PGlite em ${pasta}`);
}

const chaveFiscal = process.env.CAIXAI_CHAVE_FISCAL;
if (chaveFiscal && !/^[0-9a-f]{64}$/i.test(chaveFiscal)) throw new Error("CAIXAI_CHAVE_FISCAL precisa ter 64 caracteres hexadecimais");
// IA: Hermes dos produtos (spec 67 §22.5). CAIXAI_IA_URL ex.: http://rt-hermes-produtos:8642/v1
const ia = process.env.CAIXAI_IA_URL && process.env.CAIXAI_IA_CHAVE ? modeloOpenAi({ url: process.env.CAIXAI_IA_URL, chave: process.env.CAIXAI_IA_CHAVE, modelo: process.env.CAIXAI_IA_MODELO ?? "hermes-produtos" }) : undefined;
// IA por empresa no 9Router multi-tenant (spec 67 §22.5): cada empresa vira um tenant com a IA da casa e chave própria
const chaveCofre = process.env.CAIXAI_CHAVE_COFRE ?? chaveFiscal;
const tokenRoteador = process.env.CAIXAI_ROTEADOR_TOKEN_FILE ? readFileSync(process.env.CAIXAI_ROTEADOR_TOKEN_FILE, "utf8").trim() : process.env.CAIXAI_ROTEADOR_TOKEN;
const roteador =
  process.env.CAIXAI_ROTEADOR_URL && tokenRoteador && process.env.CAIXAI_IA_CASA_URL && process.env.CAIXAI_IA_CASA_CHAVE && chaveCofre && /^[0-9a-f]{64}$/i.test(chaveCofre)
    ? {
        url: process.env.CAIXAI_ROTEADOR_URL,
        adminToken: tokenRoteador,
        casa: { url: process.env.CAIXAI_IA_CASA_URL, chave: process.env.CAIXAI_IA_CASA_CHAVE, modelo: process.env.CAIXAI_IA_CASA_MODELO ?? "hermes-produtos" },
        ...(process.env.CAIXAI_IA_URL ? { urlModelo: process.env.CAIXAI_IA_URL } : {}),
        chaveCofre: Buffer.from(chaveCofre, "hex"),
      }
    : undefined;
const downloads = {
  ...(process.env.CAIXAI_DOWNLOAD_VERSAO ? { versao: process.env.CAIXAI_DOWNLOAD_VERSAO } : {}),
  ...(process.env.CAIXAI_DOWNLOAD_WINDOWS ? { windows: process.env.CAIXAI_DOWNLOAD_WINDOWS } : {}),
  ...(process.env.CAIXAI_DOWNLOAD_MAC ? { mac: process.env.CAIXAI_DOWNLOAD_MAC } : {}),
  ...(process.env.CAIXAI_DOWNLOAD_LINUX ? { linux: process.env.CAIXAI_DOWNLOAD_LINUX } : {}),
};
// Mercado Pago: o token de cada loja fica cifrado com a chave do cofre; o aviso chega no endereço público da API
const pagamentos = chaveCofre && /^[0-9a-f]{64}$/i.test(chaveCofre) && process.env.CAIXAI_URL_PUBLICA ? { chave: Buffer.from(chaveCofre, "hex"), urlPublica: process.env.CAIXAI_URL_PUBLICA } : undefined;
// canais: gateway da casa (rt-canais) na rede interna; o aviso volta pelo endereço público da API
const canais =
  chaveCofre && /^[0-9a-f]{64}$/i.test(chaveCofre) && process.env.CAIXAI_URL_PUBLICA
    ? {
        gateway: process.env.CAIXAI_CANAIS_URL && process.env.CAIXAI_CANAIS_TOKEN ? clienteGateway({ url: process.env.CAIXAI_CANAIS_URL, token: process.env.CAIXAI_CANAIS_TOKEN }) : null,
        chave: Buffer.from(chaveCofre, "hex"),
        urlPublica: process.env.CAIXAI_URL_PUBLICA,
      }
    : undefined;
const app = criarApp(armazem, { ...(process.env.CAIXAI_CAKTO_SEGREDO ? { caktoSegredo: process.env.CAIXAI_CAKTO_SEGREDO } : {}), ...(pagamentos ? { pagamentos } : {}), ...(canais ? { canais } : {}), downloads, permiteCadastro: true, ...(chaveFiscal ? { fiscal: { chave: Buffer.from(chaveFiscal, "hex") } } : {}), ...(ia ? { ia } : {}), ...(roteador ? { roteador } : {}) });
const estaticos = servirEstaticos(resolve(process.env.CAIXAI_WEB ?? "../web/dist"));
app.get("*", async (c, next) => {
  // caminho de API nunca vira tela: senão o navegador recebe o index.html no lugar de um 404
  if (c.req.path.startsWith("/v1/") || c.req.path.startsWith("/local/")) return next();
  return estaticos(c.req.path) ?? next();
});

serve({ fetch: app.fetch, port: porta });
console.log(`caixai nuvem em http://127.0.0.1:${porta}`);
