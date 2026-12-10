/** Módulo carregado pela thread do TEF (worker.ts): cria o motor da DLL configurada (PayGo ou SiTef) pelo bun:ffi. */
import type { MotorTef, ParametrosTef } from "@caixai/api";
import { criarFabricaClisitef } from "./clisitef.js";
import { carregarClisitef, carregarPgweb } from "./ffi.js";
import { criarFabricaPgweb } from "./pgweb.js";

export function criarMotor(p: ParametrosTef): MotorTef {
  if (p.provedor === "sitef_dll") return criarFabricaClisitef((x) => carregarClisitef(x.parametros.dll || "C:/CliSiTef/CliSiTef64I.dll"))(p);
  return criarFabricaPgweb((x) => carregarPgweb(x.parametros.dll || "C:/ProgramData/PayGo/PGWebLib/PGWebLib.dll"), { nome: "Caixai", versao: p.parametros.versao_app || "dev", empresa: "Rangel Tech" })(p);
}
