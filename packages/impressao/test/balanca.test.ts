import { describe, expect, it } from "vitest";
import {
  emuladorBalanca,
  enviarSerial,
  enviarWindows,
  lerBalancaRede,
  lerBalancaSerial,
  lerRespostaBalanca,
  listarImpressorasWindows,
  listarPortasSerie,
  textoSituacao,
  type Executor,
} from "../src/index.js";

const b = (s: string) => new Uint8Array(Buffer.from(s, "latin1"));

describe("protocolos de balança", () => {
  it("Toledo/Filizola: STX + gramas + ETX", () => {
    expect(lerRespostaBalanca(b("\x0201250\x03"))).toEqual({
      peso: 1250,
      situacao: "estavel",
    });
    expect(lerRespostaBalanca(b("lixo\x0200412\x03"))).toEqual({
      peso: 412,
      situacao: "estavel",
    });
    expect(lerRespostaBalanca(b("\x02012500\x03")).peso).toBe(12500);
    expect(lerRespostaBalanca(b("\x02IIIII\x03")).situacao).toBe("instavel");
    expect(lerRespostaBalanca(b("\x02SSSSS\x03")).situacao).toBe("sobrecarga");
    expect(lerRespostaBalanca(b("\x02NNNNN\x03")).situacao).toBe("negativo");
    expect(lerRespostaBalanca(b("")).situacao).toBe("sem_resposta");
  });
  it("Urano: texto com kg, a última leitura vale", () => {
    expect(
      lerRespostaBalanca(b("PESO L: 0,500 kg\r\nPESO L: 1,234 kg\r\n")),
    ).toEqual({ peso: 1234, situacao: "estavel" });
    expect(lerRespostaBalanca(b("PESO L: -0,120 kg")).situacao).toBe(
      "negativo",
    );
    expect(lerRespostaBalanca(b("MOVIMENTO PESO L: 0,000 kg")).situacao).toBe(
      "instavel",
    );
  });
  it("texto para o caixa", () => {
    expect(textoSituacao({ peso: 1250, situacao: "estavel" })).toBe("1,250 kg");
    expect(textoSituacao({ peso: null, situacao: "instavel" })).toContain(
      "balançando",
    );
  });
});

describe("balança pela rede com o emulador", () => {
  it("Toledo: pergunta e lê; muda o peso; instável", async () => {
    let p: number | "instavel" = 1875;
    const em = await emuladorBalanca(() => p);
    expect(await lerBalancaRede(`127.0.0.1:${em.porta}`, "toledo")).toEqual({
      peso: 1875,
      situacao: "estavel",
    });
    p = "instavel";
    expect(
      (await lerBalancaRede(`127.0.0.1:${em.porta}`, "filizola")).situacao,
    ).toBe("instavel");
    expect(em.perguntas()).toBe(2);
    await em.fechar();
  });
  it("Urano manda sozinha ao conectar", async () => {
    const em = await emuladorBalanca(() => 640, { protocolo: "urano" });
    expect(await lerBalancaRede(`127.0.0.1:${em.porta}`, "urano")).toEqual({
      peso: 640,
      situacao: "estavel",
    });
    await em.fechar();
  });
  it("balança desligada vira mensagem clara; muda = sem resposta", async () => {
    const em = await emuladorBalanca(() => 1);
    const porta = em.porta;
    await em.fechar();
    await expect(
      lerBalancaRede(`127.0.0.1:${porta}`, "toledo"),
    ).rejects.toThrow(/recusou/);
    const { createServer } = await import("node:net");
    const conexoes: import("node:net").Socket[] = [];
    const muda = createServer(
      (c) => (c.on("error", () => undefined), conexoes.push(c)),
    );
    await new Promise<void>((ok) => muda.listen(0, "127.0.0.1", ok));
    const pm = (muda.address() as { port: number }).port;
    expect(
      (await lerBalancaRede(`127.0.0.1:${pm}`, "toledo", 300)).situacao,
    ).toBe("sem_resposta");
    for (const c of conexoes) c.destroy();
    await new Promise((ok) => muda.close(ok));
  }, 20000);
});

describe("Windows: spooler e porta COM (PowerShell trocado)", () => {
  const exec =
    (
      saida: string,
      ver?: (script: string, entrada: string) => void,
    ): Executor =>
    async (script, entrada) => {
      ver?.(script, entrada);
      return { codigo: 0, saida, erro: "" };
    };
  it("impressora USB: manda nome e bytes em base64, erros em português", async () => {
    let entrada = "";
    await enviarWindows(
      "EPSON TM-T20 Receipt",
      new Uint8Array([27, 64, 65]),
      exec("ok", (_s, e) => (entrada = e)),
    );
    const [n, d] = entrada.split("|");
    expect(Buffer.from(n!, "base64").toString()).toBe("EPSON TM-T20 Receipt");
    expect([...Buffer.from(d!, "base64")]).toEqual([27, 64, 65]);
    await expect(
      enviarWindows("X", new Uint8Array([1]), exec("nao_achou")),
    ).rejects.toThrow(/não está instalada/);
  });
  it("serial: valida porta/velocidade e lê a balança", async () => {
    await expect(
      enviarSerial("COM3; rm", 9600, new Uint8Array([1]), exec("ok:")),
    ).rejects.toThrow(/Porta inválida/);
    await expect(
      enviarSerial("COM3", 1234, new Uint8Array([1]), exec("ok:")),
    ).rejects.toThrow(/Velocidade/);
    const r = await lerBalancaSerial(
      "com4",
      9600,
      "toledo",
      exec(
        "ok:" + Buffer.from("\x0200980\x03", "latin1").toString("base64"),
        (_s, e) => expect(e).toBe("COM4|9600|BQ==|ler"),
      ),
    );
    expect(r).toEqual({ peso: 980, situacao: "estavel" });
    await expect(
      lerBalancaSerial("COM9", 9600, "toledo", exec("ocupada")),
    ).rejects.toThrow(/em uso/);
  });
});

describe.runIf(process.platform === "win32")(
  "Windows de verdade (PowerShell real)",
  () => {
    it("lista impressoras e portas, e recusa impressora que não existe", async () => {
      const imps = await listarImpressorasWindows();
      expect(Array.isArray(imps)).toBe(true);
      expect(Array.isArray(await listarPortasSerie())).toBe(true);
      await expect(
        enviarWindows(
          "Impressora Que Nao Existe 123",
          new Uint8Array([27, 64]),
        ),
      ).rejects.toThrow(/não está instalada/);
      await expect(lerBalancaSerial("COM199", 9600, "toledo")).rejects.toThrow(
        /COM199/,
      );
    }, 60000);
  },
);
