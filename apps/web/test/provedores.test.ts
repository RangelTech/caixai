import { describe, expect, it } from "vitest";
import { situacaoProvedor, textoUso } from "../src/ia/Provedores";

describe("IA > Provedores", () => {
  it("situação em palavras de quem usa", () => {
    expect(situacaoProvedor({ situacao: "unavailable", erro: "O provedor recusou a chave." })).toEqual({ texto: "Com problema", tom: "alerta" });
    expect(situacaoProvedor({ situacao: "active", erro: null })).toEqual({ texto: "Funcionando", tom: "marca" });
    expect(situacaoProvedor({ situacao: null, erro: null }).texto).toBe("Ligado");
  });
  it("uso do mês", () => {
    expect(textoUso({ perguntas: 1, tokens: 10, fonte: "9router" })).toBe("1 pergunta este mês");
    expect(textoUso({ perguntas: 1234, tokens: 10, fonte: "9router" })).toBe("1.234 perguntas este mês");
    expect(textoUso({ perguntas: null, tokens: null, fonte: "sem_roteador" })).toMatch(/indisponível/);
  });
});
