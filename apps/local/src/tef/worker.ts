/**
 * Thread do TEF (spec 88 §2.3): a DLL (PGWebLib, CliSiTef) roda aqui, fora da thread do servidor do caixa. A chamada da
 * DLL trava esta thread enquanto o cliente digita a senha; o servidor continua respondendo. O cancelamento vem por
 * memória compartilhada (a thread não lê mensagens enquanto está presa na DLL).
 * workerData: { modulo } = módulo que exporta `criarMotor(parametros)` (o real usa bun:ffi; os testes, uma DLL falsa).
 */
import { parentPort, workerData } from "node:worker_threads";
import type { MotorTef, ParametrosTef } from "@caixai/api";

interface Entrada {
  modulo?: string;
  cancelar: SharedArrayBuffer;
}

const { modulo, cancelar } = workerData as Entrada;
const flag = new Int32Array(cancelar);
const respostas = new Map<number, (r: string | null) => void>();
let seq = 0;
let motor: MotorTef | null = null;
const enviar = (m: unknown) => parentPort!.postMessage(m);

async function motorDe(p: ParametrosTef): Promise<MotorTef> {
  // sem módulo informado: o motor real (import estático, para o bun build --compile levar junto)
  motor ??= (modulo ? ((await import(modulo)) as { criarMotor: (p: ParametrosTef) => MotorTef }) : await import("./motorDll.js")).criarMotor(p);
  return motor;
}

parentPort!.on("message", async (m: { tipo: string; n?: number; valor?: string | null; p?: ParametrosTef; pedido?: unknown; conf?: Record<string, string> | null; ok?: boolean; motivo?: string }) => {
  if (m.tipo === "resposta") {
    respostas.get(m.n!)?.(m.valor ?? null);
    respostas.delete(m.n!);
    return;
  }
  try {
    const mt = await motorDe(m.p!);
    if (m.tipo === "iniciar") {
      Atomics.store(flag, 0, 0);
      const r = await mt.iniciar(m.pedido as Parameters<MotorTef["iniciar"]>[0], {
        mostrar: (t) => enviar({ tipo: "mostrar", t }),
        qrcode: (t) => enviar({ tipo: "qrcode", t }),
        log: (t) => enviar({ tipo: "log", t }),
        cancelou: () => Atomics.load(flag, 0) === 1,
        perguntar: (p) =>
          new Promise((ok) => {
            const n = ++seq;
            respostas.set(n, ok);
            enviar({ tipo: "perguntar", n, p });
          }),
      });
      enviar({ tipo: "fim", r });
    } else if (m.tipo === "finalizar") {
      await mt.finalizar(m.conf ?? null, !!m.ok, (m.motivo ?? "outro") as Parameters<MotorTef["finalizar"]>[2]);
      enviar({ tipo: "fim", r: null });
    } else if (m.tipo === "pendencias") {
      enviar({ tipo: "fim", r: await mt.pendencias() });
    }
  } catch (e) {
    enviar({ tipo: "erro", mensagem: String(e instanceof Error ? e.message : e) });
  }
});
