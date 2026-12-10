/**
 * Motor de TEF que roda numa thread própria (worker.ts): o servidor do caixa conversa com ela por mensagens e repassa
 * mensagens, perguntas e QR Code para a sessão do TEF. Uma thread por TEF configurado (a PGWebLib é single-thread).
 */
import type { FabricaMotorTef, MotorTef } from "@caixai/api";
import { Worker } from "node:worker_threads";

type Saida = { tipo: "mostrar" | "qrcode" | "log"; t: string } | { tipo: "perguntar"; n: number; p: never } | { tipo: "fim"; r: unknown } | { tipo: "erro"; mensagem: string };

export function fabricaEmThread(o: { worker: URL | string; modulo?: string; execArgv?: string[] }): FabricaMotorTef {
  return (p) => {
    const cancelar = new SharedArrayBuffer(4);
    const flag = new Int32Array(cancelar);
    let w: Worker | null = null;
    let fila = Promise.resolve();
    const thread = () => (w ??= new Worker(o.worker, { workerData: { ...(o.modulo ? { modulo: o.modulo } : {}), cancelar }, ...(o.execArgv ? { execArgv: o.execArgv } : {}) }));
    /** Uma chamada por vez (a DLL não aceita duas transações ao mesmo tempo). */
    const chamar = <T>(msg: object, aoEvento?: (e: Saida, w: Worker) => void, vigiar?: () => boolean): Promise<T> => {
      const exec = () =>
        new Promise<T>((ok, falha) => {
          const t = thread();
          const relogio = vigiar ? setInterval(() => vigiar() && Atomics.store(flag, 0, 1), 200) : null;
          const ouvir = (e: Saida) => {
            if (e.tipo === "fim" || e.tipo === "erro") {
              t.off("message", ouvir);
              t.off("error", erro);
              if (relogio) clearInterval(relogio);
              return e.tipo === "fim" ? ok(e.r as T) : falha(new Error(e.mensagem));
            }
            aoEvento?.(e, t);
          };
          const erro = (err: Error) => {
            if (relogio) clearInterval(relogio);
            w = null; // a thread morreu: a próxima chamada cria outra
            falha(err);
          };
          t.on("message", ouvir);
          t.once("error", erro);
          t.postMessage({ ...msg, p });
        });
      const r = fila.then(exec, exec);
      fila = r.then(
        () => undefined,
        () => undefined,
      );
      return r;
    };
    const motor: MotorTef = {
      iniciar: (pedido, io) =>
        chamar(
          { tipo: "iniciar", pedido },
          (e, t) => {
            if (e.tipo === "mostrar") io.mostrar(e.t);
            else if (e.tipo === "qrcode") io.qrcode(e.t);
            else if (e.tipo === "log") io.log(e.t);
            else if (e.tipo === "perguntar") void io.perguntar(e.p).then((valor) => t.postMessage({ tipo: "resposta", n: e.n, valor }));
          },
          () => io.cancelou(),
        ),
      finalizar: (conf, ok, motivo) => chamar({ tipo: "finalizar", conf, ok, motivo }),
      pendencias: () => chamar({ tipo: "pendencias" }),
    };
    return motor;
  };
}
