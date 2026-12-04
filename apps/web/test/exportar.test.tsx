import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Exportar, htmlParaImprimir } from "../src/ui/Exportar";

describe("exportar listagem", () => {
  it("o PDF escapa o texto e alinha números à direita", () => {
    const h = htmlParaImprimir({ nome: "Clientes <teste>", colunas: ["Nome", "Limite"], linhas: [["Ana & Cia", 1500.5], ["<script>", 0]] });
    expect(h).toContain("Clientes &lt;teste&gt;");
    expect(h).toContain("Ana &amp; Cia");
    expect(h).not.toContain("<script>x");
    expect(h).toContain('<td class="n">1.500,5</td>');
    expect(h).toContain("2 linha(s)");
  });

  it("menu com Excel, PDF e CSV; o Excel baixa um .xlsx com o nome da lista", async () => {
    const criar = vi.fn(() => "blob:x");
    Object.assign(URL, { createObjectURL: criar, revokeObjectURL: vi.fn() });
    const cliques: string[] = [];
    const orig = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
      cliques.push(this.download);
    };
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <Exportar dados={() => ({ nome: "Clientes de São Paulo", colunas: ["Nome"], linhas: [["Lúcia"]] })} />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Exportar/ }));
    expect(screen.getAllByRole("menuitem").map((b) => b.textContent?.trim())).toEqual(["Excel (.xlsx)", "PDF (baixar)", "Imprimir", "CSV", "Enviar por e-mail"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Excel (.xlsx)" }));
    await vi.waitFor(() => expect(cliques).toHaveLength(1));
    expect(cliques[0]).toMatch(/^clientes-de-sao-paulo-\d{4}-\d{2}-\d{2}\.xlsx$/);
    HTMLAnchorElement.prototype.click = orig;
  });
});
