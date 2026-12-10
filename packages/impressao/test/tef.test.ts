import { describe, expect, it } from "vitest";
import { decodificar, montarComprovanteTef } from "../src/index.js";

describe("comprovante do TEF", () => {
  it("imprime cada via com título, quebra linhas longas e corta entre as vias", () => {
    const bytes = montarComprovanteTef(
      [
        { titulo: "VIA DO CLIENTE", texto: "SIMULADOR TEF\nCREDITO 2X\nVALOR R$ 25,90 NSU 100001 AUT 100001 TRANSACAO APROVADA COM SUCESSO" },
        { titulo: "VIA DA LOJA", texto: "SIMULADOR TEF\nVIA ESTABELECIMENTO" },
      ],
      32,
    );
    const d = decodificar(bytes);
    const t = d.linhas.join("\n");
    expect(d.linhas.every((l) => l.length <= 32)).toBe(true);
    expect(t).toContain("VIA DO CLIENTE");
    expect(t).toContain("VIA DA LOJA");
    expect(t).toContain("CREDITO 2X");
    expect(d.cortes).toBe(2); // uma por via
  });
});
