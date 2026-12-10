/**
 * Teste do executável compilado (bun build --compile com a thread do TEF como segunda entrada), como o sidecar do app:
 *   bun build test/dll/compilado.bun.ts src/tef/worker.ts --compile --outfile <exe>  &&  <exe> <caminho da PGWebLib.dll>
 * No executável o caminho da thread é relativo à raiz das entradas (aqui apps/local).
 */
import { fabricaEmThread } from "../../src/tef/emThread.js";

const dll = process.argv[2]!;
const motor = fabricaEmThread({ worker: "./src/tef/worker.ts" })({ provedor: "paygo_dll", ambiente: "homologacao", segredos: {}, parametros: { dll } });
const msgs: string[] = [];
const r = await motor.iniciar(
  { operacao: "venda", valor: 1000, forma: "credito", referencia: "compilado-1" },
  { mostrar: (t) => void msgs.push(t), qrcode: () => undefined, log: () => undefined, cancelou: () => false, perguntar: async () => "0" },
);
await motor.finalizar(r.confirmacao ?? null, true, "outro");
const ok = r.aprovada && msgs.includes("PROCESSANDO");
console.log(ok ? `COMPILADO OK nsu=${r.nsu}` : `FALHA ${JSON.stringify({ r, msgs })}`);
process.exit(ok ? 0 : 1);
