import type { LinhaSync, ResultadoLinha } from "./replicacao.js";
import type { Transporte } from "./cliente.js";
import type { Mudancas } from "./servidor.js";

export class ErroTransporte extends Error {
  constructor(
    public readonly status: number,
    public readonly codigo: string,
    mensagem: string,
  ) {
    super(mensagem);
    this.name = "ErroTransporte";
  }
}

export interface OpcoesHttp {
  base: string;
  token: string;
  fetch?: typeof fetch;
  /** Recebe a diferença entre o relógio da nuvem e o local (ms), para avisar relógio errado. */
  aoMedirRelogio?: (diferencaMs: number) => void;
  /** Cabeçalhos extras em toda chamada (ex.: x-gesthor-app: android/0.1.12, para a nuvem recusar versão velha). */
  cabecalhos?: Record<string, string>;
}

/** Transporte do app instalado: fala com /v1/sync/* da nuvem (ou do servidor da loja). */
export function transporteHttp(o: OpcoesHttp): Transporte {
  const f = o.fetch ?? fetch;
  const base = o.base.replace(/\/$/, "");
  const chamar = async <T>(caminho: string, init?: RequestInit): Promise<T> => {
    const inicio = Date.now();
    const r = await f(`${base}${caminho}`, {
      ...init,
      headers: { "content-type": "application/json", authorization: `Bearer ${o.token}`, ...(o.cabecalhos ?? {}), ...(init?.headers ?? {}) },
    });
    const corpo = (await r.json().catch(() => ({}))) as { erro?: string; mensagem?: string; agora?: number };
    if (!r.ok) throw new ErroTransporte(r.status, corpo.erro ?? "http", corpo.mensagem ?? `HTTP ${r.status}`);
    if (typeof corpo.agora === "number" && o.aoMedirRelogio) {
      const meio = inicio + (Date.now() - inicio) / 2;
      o.aoMedirRelogio(corpo.agora - meio);
    }
    return corpo as T;
  };
  return {
    async enviar(linhas: LinhaSync[]): Promise<ResultadoLinha[]> {
      const r = await chamar<{ resultados: ResultadoLinha[] }>("/v1/sync/linhas", { method: "POST", body: JSON.stringify({ linhas }) });
      return r.resultados;
    },
    async buscar(cursor: string): Promise<Mudancas> {
      return chamar<Mudancas>(`/v1/sync/mudancas?desde=${encodeURIComponent(cursor)}&os=1`);
    },
  };
}
