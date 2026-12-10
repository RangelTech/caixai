/** Módulo da thread nos testes: o motor real (pgweb + bun:ffi) com a PGWebLib de teste. */
import type { ParametrosTef } from "@caixai/api";
import { carregarPgweb } from "../../src/tef/ffi.js";
import { criarFabricaPgweb } from "../../src/tef/pgweb.js";

export function criarMotor(p: ParametrosTef) {
  return criarFabricaPgweb((x) => carregarPgweb(x.parametros.dll!), { nome: "Caixai", versao: "teste", empresa: "Rangel Tech" })(p);
}
