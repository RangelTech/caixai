import { describe, expect, it } from "vitest";
import { criarRelayVozLocal, MSG_VOZ_SEM_INTERNET, urlVozNuvem, type LadoNavegador } from "../src/vozLocal.js";

/** Websocket da nuvem falso (o teste abre, responde e derruba). */
class NuvemFalsa {
  static ultima: NuvemFalsa | null = null;
  readyState = 0;
  binaryType = "blob";
  enviados: unknown[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) {
    NuvemFalsa.ultima = this;
  }
  send(d: unknown) {
    this.enviados.push(d);
  }
  close() {
    this.readyState = 3;
    this.onclose?.();
  }
  abrir() {
    this.readyState = 1;
    this.onopen?.();
  }
}

function navegador() {
  const n = { recebidos: [] as string[], fechado: null as number | null, send: (d: unknown) => void n.recebidos.push(String(d)), close: (c?: number) => void (n.fechado = c ?? 1000) };
  return n as typeof n & LadoNavegador;
}

const relay = (o: { sessao?: boolean; ativado?: boolean } = {}) =>
  criarRelayVozLocal({
    conferirSessao: async (t) => (o.sessao ?? true) && t === "tk-local",
    nuvem: () => ((o.ativado ?? true) ? { url: "https://caixai.rangeltech.net", token: "tk-terminal" } : null),
    WebSocketImpl: NuvemFalsa as unknown as typeof WebSocket,
    esperaAuthMs: 50,
  });

describe("ditado no caixa instalado: repasse do websocket à nuvem", () => {
  it("confere a sessão local e abre a voz da nuvem com o token do terminal (nunca o do usuário)", async () => {
    const r = relay();
    const nav = navegador();
    r.abrir(nav);
    await r.mensagem(nav, JSON.stringify({ type: "Auth", token: "tk-local" }));
    const up = NuvemFalsa.ultima!;
    expect(up.url).toBe("wss://caixai.rangeltech.net/v1/voz");
    up.abrir();
    expect(up.enviados[0]).toBe(JSON.stringify({ type: "Auth", token: "tk-terminal" }));
    up.onmessage?.({ data: JSON.stringify({ type: "Pronto", voz: "casa" }) });
    await r.mensagem(nav, new Uint8Array(3200));
    expect(up.enviados[1]).toBeInstanceOf(Uint8Array);
    up.onmessage?.({ data: JSON.stringify({ type: "TranscriptText", data: "dois pães" }) });
    expect(nav.recebidos).toEqual([JSON.stringify({ type: "Pronto", voz: "casa" }), JSON.stringify({ type: "TranscriptText", data: "dois pães" })]);
    r.fechar(nav);
    expect(up.enviados.at(-1)).toBe(JSON.stringify({ type: "CloseStream" }));
    expect(r.abertas).toBe(0);
  });

  it("sem internet: a nuvem não abre e a tela recebe o aviso", async () => {
    const r = relay();
    const nav = navegador();
    r.abrir(nav);
    await r.mensagem(nav, JSON.stringify({ type: "Auth", token: "tk-local" }));
    NuvemFalsa.ultima!.close();
    expect(JSON.parse(nav.recebidos[0]!)).toEqual({ type: "Error", data: MSG_VOZ_SEM_INTERNET });
    expect(nav.fechado).toBe(1008);
  });

  it("sessão local inválida, sem Auth ou computador não ativado: recusa", async () => {
    const a = navegador();
    const r1 = relay();
    r1.abrir(a);
    await r1.mensagem(a, JSON.stringify({ type: "Auth", token: "outro" }));
    expect(JSON.parse(a.recebidos[0]!).data).toBe("Entre novamente.");

    const b = navegador();
    r1.abrir(b);
    await r1.mensagem(b, new Uint8Array(10));
    expect(JSON.parse(b.recebidos[0]!).data).toBe("Sessão não informada.");

    const c = navegador();
    const r2 = relay({ ativado: false });
    r2.abrir(c);
    await r2.mensagem(c, JSON.stringify({ type: "Auth", token: "tk-local" }));
    expect(JSON.parse(c.recebidos[0]!).data).toBe("Ative este computador primeiro.");

    const d = navegador();
    r2.abrir(d);
    await new Promise((x) => setTimeout(x, 80));
    expect(JSON.parse(d.recebidos[0]!).data).toBe("Sessão não informada.");
  });

  it("endereço: http vira ws, https vira wss", () => {
    expect(urlVozNuvem("http://127.0.0.1:8099")).toBe("ws://127.0.0.1:8099/v1/voz");
    expect(urlVozNuvem("https://caixai.rangeltech.net/")).toBe("wss://caixai.rangeltech.net/v1/voz");
  });
});
