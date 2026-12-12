// O que o app carrega no Web Worker: a mesma API do Gesthor, o banco PGlite e a sincronização.
export { criarApp } from "@caixai/api";
export { criarArmazem, gerarDdl, kyselyPglite } from "@caixai/db";
export { criarHubLoja, sincronizar, transporteHttp } from "@caixai/sync";
export { PGlite } from "@electric-sql/pglite";
export { abrirAparelho, guardaOpfs, type Guarda, type ItemDiario } from "./aparelho.js";
export { criarServidorLocal, configEmMemoria } from "@caixai/local";
