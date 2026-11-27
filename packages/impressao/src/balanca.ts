/**
 * Balança de checkout (spec 67 §6.3): Toledo (Prix, protocolo P03), Filizola e Urano.
 * Toledo e Filizola respondem a um ENQ (0x05) com STX + peso + ETX; o peso vem em gramas (5 ou 6 dígitos).
 * Letras no lugar dos dígitos dizem a situação: I = instável, S = sobrecarga, N = negativo.
 * Urano manda texto contínuo ("PESO L: 1,250 kg"). Liga por serial (COM) ou rede (conversor serial-ethernet).
 */
import { connect } from "node:net";

export type ProtocoloBalanca = "toledo" | "filizola" | "urano";

export interface LeituraBalanca {
  /** Peso em milésimos de kg (gramas); null quando instável, negativo ou acima do limite. */
  peso: number | null;
  situacao: "estavel" | "instavel" | "sobrecarga" | "negativo" | "sem_resposta";
}

export class ErroBalanca extends Error {
  constructor(mensagem: string) {
    super(mensagem);
    this.name = "ErroBalanca";
  }
}

export const ENQ = 0x05;
const STX = 0x02;
const ETX = 0x03;

/** Lê a resposta crua de qualquer um dos três protocolos. */
export function lerRespostaBalanca(bytes: Uint8Array): LeituraBalanca {
  const txt = Buffer.from(bytes).toString("latin1");
  const i = txt.lastIndexOf(String.fromCharCode(STX));
  const f = i >= 0 ? txt.indexOf(String.fromCharCode(ETX), i) : -1;
  if (i >= 0 && f > i) {
    const corpo = txt.slice(i + 1, f).trim();
    if (/^I+$/i.test(corpo)) return { peso: null, situacao: "instavel" };
    if (/^S+$/i.test(corpo)) return { peso: null, situacao: "sobrecarga" };
    if (/^N+$/i.test(corpo)) return { peso: null, situacao: "negativo" };
    const m = corpo.match(/^(\d{5,6})/);
    if (m) return { peso: Number(m[1]), situacao: "estavel" };
  }
  // Urano e afins: texto com vírgula ou ponto e "kg"; o último valor é o mais novo
  const urano = [...txt.matchAll(/(-?)\s*(\d{1,3})[.,](\d{3})\s*kg/gi)].at(-1);
  if (urano) {
    if (urano[1] === "-") return { peso: null, situacao: "negativo" };
    const linha = txt.slice(
      txt.lastIndexOf("\n", urano.index ?? 0) + 1,
      urano.index,
    );
    if (/inst|movi/i.test(linha)) return { peso: null, situacao: "instavel" };
    return {
      peso: Number(urano[2]) * 1000 + Number(urano[3]),
      situacao: "estavel",
    };
  }
  return { peso: null, situacao: "sem_resposta" };
}

export function textoSituacao(l: LeituraBalanca): string {
  switch (l.situacao) {
    case "instavel":
      return "Peso ainda balançando. Espere parar e leia de novo.";
    case "sobrecarga":
      return "Peso acima do limite da balança.";
    case "negativo":
      return "Balança com peso negativo: tire tudo do prato e zere (tara).";
    case "sem_resposta":
      return "A balança não respondeu. Confira o cabo, a porta e o protocolo.";
    default:
      return `${(l.peso! / 1000).toFixed(3).replace(".", ",")} kg`;
  }
}

/** Balança pela rede (conversor serial-ethernet ou emulador): manda ENQ e junta a resposta até o ETX. */
export function lerBalancaRede(
  endereco: string,
  protocolo: ProtocoloBalanca,
  tempoMs = 2500,
): Promise<LeituraBalanca> {
  const [host, portaTxt] = endereco.includes(":")
    ? endereco.split(":")
    : [endereco, "4001"];
  const porta = Number(portaTxt);
  if (!host || !Number.isInteger(porta) || porta <= 0 || porta > 65535)
    return Promise.reject(new ErroBalanca(`Endereço inválido: ${endereco}`));
  return new Promise((ok, erro) => {
    const partes: Buffer[] = [];
    const s = connect({ host, port: porta });
    let feito = false;
    let conectou = false;
    const terminar = () => {
      if (feito) return;
      feito = true;
      s.destroy();
      if (!conectou)
        erro(
          new ErroBalanca(
            `A balança ${endereco} não respondeu. Confira se está ligada e na mesma rede.`,
          ),
        );
      else ok(lerRespostaBalanca(Buffer.concat(partes)));
    };
    s.setTimeout(tempoMs, terminar);
    s.once("error", (e: NodeJS.ErrnoException) => {
      if (feito) return;
      feito = true;
      s.destroy();
      erro(
        new ErroBalanca(
          e.code === "ECONNREFUSED"
            ? `A balança ${endereco} recusou a conexão.`
            : `Não foi possível falar com a balança ${endereco} (${e.code ?? e.message}).`,
        ),
      );
    });
    s.on("data", (d: Buffer) => {
      partes.push(d);
      const tudo = Buffer.concat(partes);
      // Toledo/Filizola: chegou o ETX depois de um STX; Urano: chegou uma linha com kg
      if (
        (tudo.includes(STX) && tudo.lastIndexOf(ETX) > tudo.lastIndexOf(STX)) ||
        (protocolo === "urano" && /kg/i.test(tudo.toString("latin1")))
      )
        terminar();
    });
    s.once("connect", () => {
      conectou = true;
      if (protocolo !== "urano") s.write(Buffer.from([ENQ]));
    });
  });
}

/**
 * Emulador de balança (desenvolvimento, testes e demonstração): responde ao ENQ como uma Toledo/Filizola,
 * ou manda a linha da Urano ao conectar. O peso é lido de `peso()` a cada pergunta.
 */
export async function emuladorBalanca(
  peso: () => number | "instavel" | "sobrecarga" | "negativo",
  o: { porta?: number; protocolo?: ProtocoloBalanca; host?: string } = {},
): Promise<{
  porta: number;
  perguntas: () => number;
  fechar: () => Promise<void>;
}> {
  const { createServer } = await import("node:net");
  let perguntas = 0;
  const resposta = () => {
    const p = peso();
    if (o.protocolo === "urano") {
      if (typeof p !== "number")
        return Buffer.from(
          p === "negativo"
            ? "PESO L: -0,120 kg\r\n"
            : "MOVIMENTO PESO L: 0,000 kg\r\n",
          "latin1",
        );
      return Buffer.from(
        `PESO L: ${(p / 1000).toFixed(3).replace(".", ",")} kg\r\n`,
        "latin1",
      );
    }
    const corpo =
      p === "instavel"
        ? "IIIII"
        : p === "sobrecarga"
          ? "SSSSS"
          : p === "negativo"
            ? "NNNNN"
            : String(p).padStart(5, "0");
    return Buffer.concat([
      Buffer.from([STX]),
      Buffer.from(corpo, "latin1"),
      Buffer.from([ETX]),
    ]);
  };
  const srv = createServer((s) => {
    s.on("error", () => undefined);
    if (o.protocolo === "urano") {
      perguntas++;
      s.write(resposta());
      return;
    }
    s.on("data", (d: Buffer) => {
      if (d.includes(ENQ)) {
        perguntas++;
        s.write(resposta());
      }
    });
  });
  await new Promise<void>((ok) =>
    srv.listen(o.porta ?? 0, o.host ?? "127.0.0.1", ok),
  );
  const end = srv.address();
  return {
    porta: typeof end === "object" && end ? end.port : (o.porta ?? 0),
    perguntas: () => perguntas,
    fechar: () => new Promise((ok) => srv.close(() => ok())),
  };
}
