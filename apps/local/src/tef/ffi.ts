/**
 * Ligação real com as DLLs do TEF pelo `bun:ffi` (o servidor do app instalado é um binário `bun build --compile`).
 * Só carrega dentro do Bun; no Node (testes) quem entra é a DLL falsa. Assinaturas pelos headers oficiais:
 * PGWebLib.h (v4.1.50) e CliSiTef (64 bits). AINDA NÃO TESTADO com a DLL real: depende do kit da PayGo (chamado
 * SCP-5050) e da Fiserv. Textos em Latin-1, terminados em zero.
 */
import type { PgwebBinding } from "./pgweb.js";
import type { PassoSitef, SitefBinding } from "./clisitef.js";

type Ffi = {
  dlopen: (caminho: string, simbolos: Record<string, { args: string[]; returns: string }>) => { symbols: Record<string, (...a: unknown[]) => number> };
  ptr: (b: Uint8Array) => number;
};

export const noBun = () => typeof (globalThis as { Bun?: unknown }).Bun !== "undefined";

async function ffi(): Promise<Ffi> {
  const nome = "bun:ffi";
  return (await import(/* @vite-ignore */ nome)) as unknown as Ffi;
}

const cstr = (s: string) => {
  const b = Buffer.from(`${s}\0`, "latin1");
  return new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
};
const lerCstr = (b: Uint8Array) => {
  const fim = b.indexOf(0);
  return Buffer.from(b.subarray(0, fim < 0 ? b.length : fim)).toString("latin1");
};

const FUNCOES_PINPAD: Record<string, string> = {
  GetCard: "PW_iPPGetCard",
  GetPIN: "PW_iPPGetPIN",
  GetData: "PW_iPPGetData",
  GoOnChip: "PW_iPPGoOnChip",
  FinishChip: "PW_iPPFinishChip",
  ConfirmData: "PW_iPPConfirmData",
  RemoveCard: "PW_iPPRemoveCard",
  GenericCMD: "PW_iPPGenericCMD",
  PositiveConfirmation: "PW_iPPPositiveConfirmation",
  TestKey: "PW_iPPTestKey",
};

export async function carregarPgweb(caminhoDll: string): Promise<PgwebBinding> {
  const { dlopen, ptr } = await ffi();
  const i16 = "i16";
  const { symbols: f } = dlopen(caminhoDll, {
    PW_iInit: { args: ["ptr"], returns: i16 },
    PW_iNewTransac: { args: ["u8"], returns: i16 },
    PW_iAddParam: { args: ["u16", "ptr"], returns: i16 },
    PW_iExecTransac: { args: ["ptr", "ptr"], returns: i16 },
    PW_iGetResult: { args: ["i16", "ptr", "u32"], returns: i16 },
    PW_iConfirmation: { args: ["u32", "ptr", "ptr", "ptr", "ptr", "ptr"], returns: i16 },
    PW_iPPAbort: { args: [], returns: i16 },
    PW_iPPEventLoop: { args: ["ptr", "u32"], returns: i16 },
    ...Object.fromEntries(Object.values(FUNCOES_PINPAD).map((n) => [n, { args: ["u16"], returns: i16 }])),
  });
  const NOTHING = -2493;
  const DISPLAY = -2495;
  return {
    init: (pasta) => f.PW_iInit!(ptr(cstr(pasta))),
    newTransac: (op) => f.PW_iNewTransac!(op),
    addParam: (info, v) => f.PW_iAddParam!(info, ptr(cstr(v))),
    execTransac: (buf, max) => {
      const n = new Int16Array([max]);
      const ret = f.PW_iExecTransac!(ptr(buf), ptr(new Uint8Array(n.buffer)));
      return { ret, n: n[0]! };
    },
    getResult: (info) => {
      const b = new Uint8Array(10000);
      return f.PW_iGetResult!(info, ptr(b), b.length) === 0 ? lerCstr(b) : null;
    },
    confirmation: (st, a, b, c, d, e) => f.PW_iConfirmation!(st, ptr(cstr(a)), ptr(cstr(b)), ptr(cstr(c)), ptr(cstr(d)), ptr(cstr(e))),
    abort: () => f.PW_iPPAbort!(),
    pinpad: (funcao, indice, aoMostrar, cancelou) => {
      let ret = f[FUNCOES_PINPAD[funcao] ?? ""]!(indice);
      if (ret !== 0) return ret;
      const disp = new Uint8Array(1000);
      // a doc pede o laço de eventos do pinpad a cada 100 ms ou mais
      for (;;) {
        ret = f.PW_iPPEventLoop!(ptr(disp), disp.length);
        if (ret === DISPLAY) aoMostrar(lerCstr(disp));
        else if (ret !== NOTHING) return ret;
        if (cancelou()) return f.PW_iPPAbort!();
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
      }
    },
  };
}

export async function carregarClisitef(caminhoDll: string): Promise<SitefBinding> {
  const { dlopen, ptr } = await ffi();
  const { symbols: f } = dlopen(caminhoDll, {
    ConfiguraIntSiTefInterativoEx: { args: ["ptr", "ptr", "ptr", "i16", "ptr"], returns: "i32" },
    IniciaFuncaoSiTefInterativo: { args: ["i32", "ptr", "ptr", "ptr", "ptr", "ptr", "ptr"], returns: "i32" },
    ContinuaFuncaoSiTefInterativo: { args: ["ptr", "ptr", "ptr", "ptr", "ptr", "i32", "i32"], returns: "i32" },
    FinalizaFuncaoSiTefInterativo: { args: ["i16", "ptr", "ptr", "ptr", "ptr"], returns: "void" },
  });
  const buffer = new Uint8Array(20000);
  return {
    configura: (ip, loja, term, par) => f.ConfiguraIntSiTefInterativoEx!(ptr(cstr(ip)), ptr(cstr(loja)), ptr(cstr(term)), 0, ptr(cstr(par))),
    inicia: (fn, valor, cupom, data, hora, op, par) => f.IniciaFuncaoSiTefInterativo!(fn, ptr(cstr(valor)), ptr(cstr(cupom)), ptr(cstr(data)), ptr(cstr(hora)), ptr(cstr(op)), ptr(cstr(par))),
    continua: (resposta, continua): PassoSitef => {
      const comando = new Int32Array(1);
      const tipo = new Int32Array(1);
      const min = new Int16Array(1);
      const max = new Int16Array(1);
      buffer.fill(0);
      buffer.set(cstr(resposta).subarray(0, buffer.length - 1));
      const ret = f.ContinuaFuncaoSiTefInterativo!(ptr(new Uint8Array(comando.buffer)), ptr(new Uint8Array(tipo.buffer)), ptr(new Uint8Array(min.buffer)), ptr(new Uint8Array(max.buffer)), ptr(buffer), buffer.length, continua);
      return { ret, comando: comando[0]!, tipoCampo: tipo[0]!, min: min[0]!, max: max[0]!, buffer: lerCstr(buffer) };
    },
    finaliza: (conf, cupom, data, hora, par) => void f.FinalizaFuncaoSiTefInterativo!(conf, ptr(cstr(cupom)), ptr(cstr(data)), ptr(cstr(hora)), ptr(cstr(par))),
  };
}
