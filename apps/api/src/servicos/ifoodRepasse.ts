/**
 * iFood no servidor exclusivo (spec 88 §8.4, spec 97 §1.3): a chave do app iFood fica SÓ na nuvem central. O exclusivo
 * usa um ClienteIfood "por repasse": cada chamada vai à central (POST /v1/exclusivo/ifood, chave de instalação), que
 * chama o iFood com a chave dela e só devolve o que é das lojas daquele servidor.
 */
import type { ClienteIfood } from "./ifood.js";

/** Métodos que o exclusivo pode pedir (o resto da central nunca é exposto). */
export const METODOS_REPASSE = ["polling", "ack", "pedido", "acao", "motivosCancelamento", "cancelar", "lojas", "statusLoja", "catalogos", "categorias", "criarCategoria", "gravarItem", "statusItem", "reservar"] as const;
export type MetodoRepasse = (typeof METODOS_REPASSE)[number];

export class ErroRepasse extends Error {
  constructor(
    readonly status: number,
    readonly codigo: string,
    mensagem: string,
  ) {
    super(mensagem);
  }
}

export type ClienteRepasse = ClienteIfood & { reservar(merchantId: string): Promise<void> };

export function criarClienteRepasse(o: { url: string; chave: string; fetch?: typeof fetch }): ClienteRepasse {
  const f = o.fetch ?? fetch;
  const base = o.url.replace(/\/$/, "");
  const chamar = async <T>(metodo: MetodoRepasse, ...args: unknown[]): Promise<T> => {
    const r = await f(`${base}/v1/exclusivo/ifood`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${o.chave}` }, body: JSON.stringify({ metodo, args }) });
    const j = (await r.json().catch(() => ({}))) as { valor?: T; erro?: string; mensagem?: string };
    if (!r.ok) throw new ErroRepasse(r.status, j.erro ?? "repasse", j.mensagem ?? `A central do iFood respondeu ${r.status}.`);
    return j.valor as T;
  };
  const c = <K extends MetodoRepasse>(m: K) => (...args: unknown[]) => chamar(m, ...args);
  return {
    polling: c("polling"),
    ack: c("ack"),
    pedido: c("pedido"),
    acao: c("acao"),
    motivosCancelamento: c("motivosCancelamento"),
    cancelar: c("cancelar"),
    lojas: c("lojas"),
    statusLoja: c("statusLoja"),
    catalogos: c("catalogos"),
    categorias: c("categorias"),
    criarCategoria: c("criarCategoria"),
    gravarItem: c("gravarItem"),
    statusItem: c("statusItem"),
    reservar: c("reservar"),
  } as ClienteRepasse;
}
