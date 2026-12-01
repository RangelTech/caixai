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
});
