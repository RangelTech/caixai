/**
 * Ditado no caixa instalado (spec 89 §9.2): o navegador do app fala com o servidor local em `/v1/voz`; o caixa confere a
 * sessão local e abre a ponte de voz da nuvem com o token do terminal (a chave de voz nunca passa por aqui). Sem internet,
 * a voz não abre e a tela avisa que o ditado precisa de internet. Independe do runtime: o Bun liga os eventos do websocket.
 */

export const MSG_VOZ_SEM_INTERNET = "O ditado precisa de internet.";

/** Lado do navegador (o websocket do Bun serve). */
export interface LadoNavegador {
  send(d: string | ArrayBuffer | Uint8Array): unknown;
  close(code?: number, motivo?: string): unknown;
}

export interface OpcoesVozLocal {
  /** A sessão local é válida? */
  conferirSessao(token: string): Promise<boolean>;
  /** Endereço da nuvem e token do terminal (null: computador ainda não ativado). */
  nuvem(): { url: string; token: string } | null;
  WebSocketImpl?: typeof WebSocket;
  esperaAuthMs?: number;
}

export function urlVozNuvem(base: string): string {
  const u = new URL(base);
  u.protocol = u.protocol === "https:" ? "wss:" : "ws:";
  u.pathname = `${u.pathname.replace(/\/$/, "")}/v1/voz`;
  u.search = "";
  return u.toString();
}

interface Estado {
  up: WebSocket | null;
  fila: (string | ArrayBuffer | Uint8Array)[];
  autenticado: boolean;
  timer: ReturnType<typeof setTimeout>;
}

export function criarRelayVozLocal(o: OpcoesVozLocal) {
  const estados = new Map<LadoNavegador, Estado>();
  const erro = (cli: LadoNavegador, msg: string) => {
    try {
      cli.send(JSON.stringify({ type: "Error", data: msg }));
    } catch {
      /* já fechou */
    }
    cli.close(1008, "voz");
  };

  return {
    abrir(cli: LadoNavegador) {
      const timer = setTimeout(() => {
        if (!estados.get(cli)?.autenticado) erro(cli, "Sessão não informada.");
      }, o.esperaAuthMs ?? 5000);
      estados.set(cli, { up: null, fila: [], autenticado: false, timer });
    },

    async mensagem(cli: LadoNavegador, dado: string | ArrayBuffer | Uint8Array) {
      const e = estados.get(cli);
      if (!e) return;
      if (!e.autenticado) {
        if (typeof dado !== "string") return erro(cli, "Sessão não informada.");
        let m: { type?: string; token?: string } = {};
        try {
          m = JSON.parse(dado);
        } catch {
          return erro(cli, "Mensagem inválida.");
        }
        if (m.type !== "Auth" || !m.token) return erro(cli, "Sessão não informada.");
        e.autenticado = true;
        clearTimeout(e.timer);
        if (!(await o.conferirSessao(m.token).catch(() => false))) return erro(cli, "Entre novamente.");
        const n = o.nuvem();
        if (!n) return erro(cli, "Ative este computador primeiro.");
        const W = o.WebSocketImpl ?? globalThis.WebSocket;
        let up: WebSocket;
        try {
          up = new W(urlVozNuvem(n.url));
        } catch {
          return erro(cli, MSG_VOZ_SEM_INTERNET);
        }
        up.binaryType = "arraybuffer";
        e.up = up;
        let abriu = false;
        up.onopen = () => {
          abriu = true;
          up.send(JSON.stringify({ type: "Auth", token: n.token }));
          for (const d of e.fila) up.send(d);
          e.fila = [];
        };
        up.onmessage = (ev) => {
          if (typeof ev.data === "string") cli.send(ev.data);
        };
        up.onerror = () => undefined;
        up.onclose = () => {
          if (!estados.has(cli)) return;
          if (!abriu) erro(cli, MSG_VOZ_SEM_INTERNET);
          else cli.close(1000, "fim");
        };
        return;
      }
      const up = e.up;
      if (up && up.readyState === 1) up.send(dado);
      else if (e.fila.length < 300) e.fila.push(dado);
    },

    fechar(cli: LadoNavegador) {
      const e = estados.get(cli);
      if (!e) return;
      clearTimeout(e.timer);
      estados.delete(cli);
      const up = e.up;
      if (up && up.readyState === 1) {
        up.send(JSON.stringify({ type: "CloseStream" }));
        setTimeout(() => up.close(), 2000);
      } else up?.close();
    },

    get abertas() {
      return estados.size;
    },
  };
}
