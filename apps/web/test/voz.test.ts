import { describe, expect, it } from "vitest";
import { juntarDitado, MSG_SEM_MICROFONE, MSG_VOZ_FORA, nomeGravacao, SessaoVoz, urlVoz, type DepsVoz, type EstadoVoz, type MicrofoneAberto, type SocketVoz } from "../src/ui/voz";

/** Websocket falso: o teste decide o que a ponte responde. */
class SocketFalso implements SocketVoz {
  readyState = 0;
  binaryType = "blob";
  enviados: (string | ArrayBuffer)[] = [];
  onopen: ((e: unknown) => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onclose: ((e: { code?: number }) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  aoCloseStream: (() => void) | null = null;
  send(d: string | ArrayBuffer) {
    this.enviados.push(d);
    if (typeof d === "string" && d.includes("CloseStream")) this.aoCloseStream?.();
  }
  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.({ code: 1000 });
  }
  abrir() {
    this.readyState = 1;
    this.onopen?.({});
  }
  receber(m: object) {
    this.onmessage?.({ data: JSON.stringify(m) });
  }
}

function micFalso(gravacao: Blob | null = new Blob([new Uint8Array(4000)], { type: "audio/webm;codecs=opus" })) {
  let fn: ((b: ArrayBuffer) => void) | null = null;
  const m: MicrofoneAberto & { falar(): void; parado: boolean } = {
    parado: false,
    aoPcm: (f) => (fn = f),
    nivel: () => 0.5,
    parar: async () => {
      m.parado = true;
      return gravacao;
    },
    falar: () => fn?.(new ArrayBuffer(3200)),
  };
  return m;
}

function montar(o: { socket?: SocketFalso | null; mic?: ReturnType<typeof micFalso> | "negado"; transcrever?: (b: Blob) => Promise<string> } = {}) {
  const estados: [EstadoVoz, string | undefined][] = [];
  const textos: string[] = [];
  const enviadosB: Blob[] = [];
  const socket = o.socket === undefined ? new SocketFalso() : o.socket;
  const mic = o.mic ?? micFalso();
  const deps: DepsVoz = {
    abrirSocket: () => {
      if (!socket) throw new Error("sem voz ao vivo");
      return socket;
    },
    abrirMicrofone: async () => {
      if (mic === "negado") throw new Error("NotAllowedError");
      return mic;
    },
    transcrever:
      o.transcrever ??
      (async (b) => {
        enviadosB.push(b);
        return " conta de luz de 230 reais ";
      }),
    token: () => "tk-1",
    esperar: async () => undefined,
  };
  const s = new SessaoVoz(deps, { estado: (e, m) => estados.push([e, m]), texto: (t) => textos.push(t) });
  return { s, socket, mic, estados, textos, enviadosB };
}

describe("ditado: sessão de voz (spec 89 §9)", () => {
  it("ao vivo: autentica pela 1ª mensagem, manda o PCM só depois do Pronto e o texto cai no campo", async () => {
    const t = montar();
    await t.s.iniciar();
    t.socket!.abrir();
    expect(JSON.parse(t.socket!.enviados[0] as string)).toEqual({ type: "Auth", token: "tk-1" });
    const mic = t.mic as ReturnType<typeof micFalso>;
    mic.falar(); // antes do Pronto: nada vai
    expect(t.socket!.enviados).toHaveLength(1);
    t.socket!.receber({ type: "Pronto", voz: "casa" });
    mic.falar();
    mic.falar();
    expect(t.socket!.enviados.filter((d) => d instanceof ArrayBuffer)).toHaveLength(2);
    t.socket!.receber({ type: "TranscriptText", data: "Sócio, lança" });
    t.socket!.receber({ type: "TranscriptText", data: "Sócio, lança a conta de luz" });
    t.socket!.aoCloseStream = () => {
      t.socket!.receber({ type: "TranscriptText", data: "Sócio, lança a conta de luz de 230 reais" });
      t.socket!.receber({ type: "TranscriptEndpoint" });
    };
    await t.s.parar();
    expect(t.textos.at(-1)).toBe("Sócio, lança a conta de luz de 230 reais");
    expect(t.estados.map((e) => e[0])).toEqual(["abrindo", "ouvindo", "parado"]);
    expect(t.enviadosB).toHaveLength(0); // não precisou do plano B
    expect(mic.parado).toBe(true);
    expect(t.socket!.readyState).toBe(3);
  });

  it("plano B: a voz ao vivo não abriu; a gravação inteira vira texto", async () => {
    const t = montar({ socket: null });
    await t.s.iniciar();
    await t.s.parar();
    expect(t.enviadosB).toHaveLength(1);
    expect(t.textos).toEqual(["conta de luz de 230 reais"]);
    expect(t.estados.map((e) => e[0])).toEqual(["abrindo", "ouvindo", "transcrevendo", "parado"]);
  });

  it("plano B: a ponte caiu antes do 1º texto", async () => {
    const t = montar();
    await t.s.iniciar();
    t.socket!.abrir();
    t.socket!.receber({ type: "Pronto", voz: "empresa" });
    t.socket!.close();
    await t.s.parar();
    expect(t.enviadosB).toHaveLength(1);
    expect(t.textos.at(-1)).toBe("conta de luz de 230 reais");
  });

  it("caiu depois do texto: fica o que já chegou, sem mandar a gravação", async () => {
    const t = montar();
    await t.s.iniciar();
    t.socket!.abrir();
    t.socket!.receber({ type: "Pronto", voz: "casa" });
    t.socket!.receber({ type: "TranscriptText", data: "troca de óleo" });
    t.socket!.close();
    await t.s.parar();
    expect(t.enviadosB).toHaveLength(0);
    expect(t.textos.at(-1)).toBe("troca de óleo");
  });

  it("cota do teste acabou: mostra o motivo e não manda a gravação", async () => {
    const t = montar();
    await t.s.iniciar();
    t.socket!.abrir();
    t.socket!.receber({ type: "Error", data: "Os minutos de voz do teste acabaram por hoje. Com o plano, a voz é à vontade." });
    t.socket!.close();
    await t.s.parar();
    expect(t.enviadosB).toHaveLength(0);
    expect(t.estados.at(-1)).toEqual(["erro", "Os minutos de voz do teste acabaram por hoje. Com o plano, a voz é à vontade."]);
  });

  it("microfone negado: avisa como liberar", async () => {
    const t = montar({ mic: "negado" });
    await t.s.iniciar();
    expect(t.estados.at(-1)).toEqual(["erro", MSG_SEM_MICROFONE]);
    await t.s.parar(); // não faz nada
    expect(t.estados).toHaveLength(2);
  });

  it("canal fora e plano B também: mensagem amigável; o campo não perde nada", async () => {
    const t = montar({ socket: null, transcrever: async () => Promise.reject(new TypeError("Failed to fetch")) });
    await t.s.iniciar();
    await t.s.parar();
    expect(t.estados.at(-1)).toEqual(["erro", MSG_VOZ_FORA]);
    expect(t.textos).toEqual([]);
  });

  it("silêncio (gravação vazia): volta parado sem chamar a transcrição", async () => {
    const t = montar({ socket: null, mic: micFalso(new Blob([new Uint8Array(100)])) });
    await t.s.iniciar();
    await t.s.parar();
    expect(t.enviadosB).toHaveLength(0);
    expect(t.estados.at(-1)).toEqual(["parado", undefined]);
  });

  it("cancelar (saiu da tela) não entrega texto", async () => {
    const t = montar();
    await t.s.iniciar();
    t.socket!.abrir();
    t.socket!.receber({ type: "Pronto", voz: "casa" });
    t.s.cancelar();
    t.socket!.receber({ type: "TranscriptText", data: "não deveria" });
    expect(t.textos).toEqual([]);
  });
});

describe("ditado: utilidades", () => {
  it("junta com o que já estava escrito, sem espaço duplo e sem apagar", () => {
    expect(juntarDitado("", " olá ")).toBe("olá");
    expect(juntarDitado("Cliente reclamou", "do barulho")).toBe("Cliente reclamou do barulho");
    expect(juntarDitado("Linha 1\n", "linha 2")).toBe("Linha 1\nlinha 2");
    expect(juntarDitado("mantém", "  ")).toBe("mantém");
  });
  it("endereço do websocket: mesma origem, base da nuvem e https vira wss", () => {
    expect(urlVoz("", "https://app.caixai.com.br")).toBe("wss://app.caixai.com.br/v1/voz");
    expect(urlVoz("http://127.0.0.1:4519", "tauri://localhost")).toBe("ws://127.0.0.1:4519/v1/voz");
  });
  it("nome do arquivo com a extensão do formato (iPhone grava mp4)", () => {
    expect(nomeGravacao("audio/mp4")).toBe("fala.mp4");
    expect(nomeGravacao("audio/webm;codecs=opus")).toBe("fala.webm");
    expect(nomeGravacao("")).toBe("fala.webm");
  });
});
