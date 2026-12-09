import { describe, expect, it } from "vitest";
import type { DadosVitrine } from "../src/loja/dados";
import { textoPrivacidade } from "../src/loja/Vitrine";

describe("privacidade da loja online (spec 89 §7.3 item 5)", () => {
  it("avisa que o atendimento pode ser automático e que dá para falar com uma pessoa", () => {
    const t = textoPrivacidade({ loja: { razao_social: "Mercadinho da Rita LTDA", cnpj: null } } as unknown as DadosVitrine);
    expect(t).toContain("Mercadinho da Rita LTDA");
    expect(t).toContain("podem ser automáticas");
    expect(t).toContain("falar com uma pessoa");
    expect(t).toContain("LGPD");
  });
});
