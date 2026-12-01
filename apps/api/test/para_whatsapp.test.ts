import { describe, expect, it } from "vitest";
import { paraWhatsApp } from "../src/rotas/canais";

describe("resposta do atendente no formato do WhatsApp", () => {
  it("troca **negrito** por *negrito* e desmonta título e tabela", () => {
    const t = paraWhatsApp("### Preços\nO iPhone 15 está **R$ 5.299,00** à vista.\n| Item | Preço |\n|---|---|\n| Capa | R$ 59,90 |");
    expect(t).not.toContain("**");
    expect(t).not.toContain("#");
    expect(t).not.toContain("|");
    expect(t).toContain("*R$ 5.299,00*");
    expect(t).toContain("Capa · R$ 59,90");
  });
});
