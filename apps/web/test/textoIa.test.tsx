import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { TextoIa } from "../src/ia/TextoIa";

describe("resposta da IA com markdown simples", () => {
  it("negrito vira <strong>, listas viram lista e nada de asterisco aparece", () => {
    const { container } = render(<TextoIa texto={"**Total:** R$ 22.636,57\n\nPor operador:\n1. **Beatriz** R$ 7.977,97\n2. Ana R$ 7.479,37\n- item solto\n<script>x</script>"} />);
    expect(screen.getByText("Total:").tagName).toBe("STRONG");
    expect(container.querySelectorAll("ol li")).toHaveLength(2);
    expect(container.querySelectorAll("ul li")).toHaveLength(1);
    expect(container.textContent).not.toContain("**");
    // texto do modelo nunca vira HTML
    expect(container.querySelector("script")).toBeNull();
    expect(container.textContent).toContain("<script>x</script>");
  });

  it("tabela markdown vira tabela e o *negrito do WhatsApp* vira negrito", () => {
    const { container } = render(<TextoIa texto={"| Canal | Vendas | Total |\n|---|---|---|\n| **Mesas** | 83 | R$ 15.055,26 |\n| Delivery | 54 | R$ 4.106,60 |\nO iPhone está *R$ 5.299,00* à vista."} />);
    expect(container.querySelectorAll("table tbody tr")).toHaveLength(2);
    expect(container.querySelectorAll("th")).toHaveLength(3);
    expect(container.textContent).not.toContain("|");
    expect(screen.getByText("R$ 5.299,00").tagName).toBe("STRONG");
  });
});
