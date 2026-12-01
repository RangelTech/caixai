import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apagarRascunho, guardarRascunho, lerRascunho, OfertaRascunho } from "../src/ui/rascunho";

describe("rascunho que não se perde (spec 73 §9.4)", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => cleanup());

  it("guarda por empresa e usuário, lê de volta e apaga", () => {
    guardarRascunho("emp1.u1", "produto", { descricao: "Picanha maturada" }, "Picanha maturada");
    expect(lerRascunho<{ descricao: string }>("emp1.u1", "produto")?.dados.descricao).toBe("Picanha maturada");
    expect(lerRascunho("emp1.u2", "produto")).toBeNull();
    apagarRascunho("emp1.u1", "produto");
    expect(lerRascunho("emp1.u1", "produto")).toBeNull();
  });

  it("rascunho de mais de 7 dias não é oferecido", () => {
    guardarRascunho("e.u", "cliente", { nome: "x" }, "x");
    expect(lerRascunho("e.u", "cliente", Date.now() + 8 * 86_400_000)).toBeNull();
  });

  it("a faixa oferece continuar com os dados guardados", () => {
    guardarRascunho("e.u", "produto", { descricao: "Picanha" }, "Picanha");
    const continuar = vi.fn();
    render(<OfertaRascunho<{ descricao: string }> escopo="e.u" tipo="produto" rotulo="cadastrando" aoContinuar={continuar} />);
    expect(screen.getByText(/Você estava cadastrando/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Continuar" }));
    expect(continuar).toHaveBeenCalledWith({ descricao: "Picanha" });
    expect(screen.queryByText(/Você estava cadastrando/)).toBeNull();
  });
});
