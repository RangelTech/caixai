import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const resposta = { operadores: [] as { id: string; nome: string; tem_pin: boolean }[] };
vi.mock("../src/api", () => ({
  api: vi.fn(async () => ({ tenant_id: "t", operadores: resposta.operadores })),
  token: { gravar: vi.fn() },
  ErroApi: class extends Error {},
}));

const { QuemUsa } = await import("../src/pdv/operadores");

const montar = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <QuemUsa tela="mesas_comandas" atual="u1" nome="Celular do salão">
        <div>Mesas</div>
      </QuemUsa>
    </QueryClientProvider>,
  );

describe("aparelho compartilhado: quem está usando? (spec 73 §9.1)", () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => cleanup());

  it("uma pessoa só na tela: entra direto", async () => {
    resposta.operadores = [{ id: "u1", nome: "Rafael", tem_pin: true }];
    montar();
    expect(await screen.findByText("Mesas")).toBeTruthy();
  });

  it("dois garçons: pede o nome e o PIN antes de mostrar as mesas", async () => {
    resposta.operadores = [
      { id: "u1", nome: "João", tem_pin: true },
      { id: "u2", nome: "Ana", tem_pin: true },
    ];
    montar();
    expect(await screen.findByText("Quem está usando?")).toBeTruthy();
    expect(screen.queryByText("Mesas")).toBeNull();
    expect(screen.getByRole("button", { name: /Ana/ })).toBeTruthy();
  });

  it("quem acabou de digitar o PIN não digita de novo ao recarregar", async () => {
    resposta.operadores = [
      { id: "u1", nome: "João", tem_pin: true },
      { id: "u2", nome: "Ana", tem_pin: true },
    ];
    sessionStorage.setItem("caixai.pin_ok", JSON.stringify({ u: "u1", ate: Date.now() + 10_000 }));
    montar();
    expect(await screen.findByText("Mesas")).toBeTruthy();
  });
});
