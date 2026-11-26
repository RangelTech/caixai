import { connect } from "node:net";

export class ErroImpressora extends Error {
  constructor(mensagem: string) {
    super(mensagem);
    this.name = "ErroImpressora";
  }
}

/**
 * Envia bytes para uma impressora de rede (porta RAW 9100). Funciona no Node e no Bun.
 * Erro de rede vira mensagem clara para o caixa ("impressora desligada ou fora da rede").
 */
export function enviarRede(endereco: string, dados: Uint8Array, tempoMs = 5000): Promise<void> {
  const [host, portaTxt] = endereco.includes(":") ? endereco.split(":") : [endereco, "9100"];
  const porta = Number(portaTxt);
  if (!host || !Number.isInteger(porta) || porta <= 0 || porta > 65535) return Promise.reject(new ErroImpressora(`Endereço inválido: ${endereco}`));
  return new Promise((ok, erro) => {
    const s = connect({ host, port: porta });
    const falhar = (m: string) => {
      s.destroy();
      erro(new ErroImpressora(m));
    };
    s.setTimeout(tempoMs, () => falhar(`A impressora ${endereco} não respondeu. Confira se está ligada e na mesma rede.`));
    s.once("error", (e: NodeJS.ErrnoException) =>
      falhar(e.code === "ECONNREFUSED" ? `A impressora ${endereco} recusou a conexão.` : `Não foi possível falar com a impressora ${endereco} (${e.code ?? e.message}).`),
    );
    s.once("connect", () => {
      s.end(Buffer.from(dados), () => ok());
    });
  });
}

/** Emulador de impressora de rede para desenvolvimento e testes: guarda tudo o que recebe. */
export async function emuladorImpressora(porta = 0): Promise<{ porta: number; recebidos: Uint8Array[]; fechar: () => Promise<void> }> {
  const { createServer } = await import("node:net");
  const recebidos: Uint8Array[] = [];
  const srv = createServer((s) => {
    const partes: Buffer[] = [];
    s.on("data", (d) => partes.push(d));
    s.on("end", () => recebidos.push(new Uint8Array(Buffer.concat(partes))));
  });
  await new Promise<void>((ok) => srv.listen(porta, "127.0.0.1", ok));
  const endereco = srv.address();
  return {
    porta: typeof endereco === "object" && endereco ? endereco.port : porta,
    recebidos,
    fechar: () => new Promise((ok) => srv.close(() => ok())),
  };
}
