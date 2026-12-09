import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/app";
import { Entrar } from "../src/telas/Entrar";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const resposta = (status: number, corpo: unknown) => new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/json" } });

describe("tela Entrar", () => {
  it("mostra a mensagem do servidor quando a senha não confere", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(resposta(401, { erro: "credenciais", mensagem: "E-mail ou senha não conferem." }));
    render(
      <App>
        <Entrar podeCriarEmpresa aoEntrar={() => {}} />
      </App>,
    );
    fireEvent.change(screen.getByLabelText("E-mail"), { target: { value: "a@b.com" } });
    fireEvent.change(screen.getByLabelText("Senha"), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Entrar" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("E-mail ou senha não conferem.");
  });

  it("e-mail em duas empresas: pede para escolher e entra na escolhida", async () => {
    const f = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(resposta(409, { erro: "escolher_empresa", mensagem: "Escolha", detalhe: [{ id: "t1", nome: "Padaria" }, { id: "t2", nome: "Mercado" }] }))
      .mockResolvedValueOnce(resposta(201, { token: "cx1.tok" }));
    const aoEntrar = vi.fn();
    render(
      <App>
        <Entrar podeCriarEmpresa aoEntrar={aoEntrar} />
      </App>,
    );
    fireEvent.change(screen.getByLabelText("E-mail"), { target: { value: "a@b.com" } });
    fireEvent.change(screen.getByLabelText("Senha"), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Entrar" }));
    fireEvent.click(await screen.findByRole("button", { name: "Mercado" }));
    await waitFor(() => expect(aoEntrar).toHaveBeenCalled());
    expect(JSON.parse(String(f.mock.calls[1]![1]!.body))).toMatchObject({ tenant_id: "t2" });
  });

  it("no app instalado não oferece criar empresa", () => {
    render(
      <App>
        <Entrar podeCriarEmpresa={false} aoEntrar={() => {}} />
      </App>,
    );
    expect(screen.queryByText("Cadastre sua empresa")).toBeNull();
  });
});

describe("modo instalado", () => {
  it("resposta HTML (servidor de telas) não é confundida com o app instalado", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) =>
      String(url).includes("/local/status") ? new Response("<html></html>", { status: 200, headers: { "content-type": "text/html" } }) : resposta(401, { erro: "nao_autenticado", mensagem: "Entre." }),
    );
    render(<App />);
    // na nuvem, sem login, a raiz mostra a página de venda (não a ativação do computador)
    expect(await screen.findByRole("heading", { level: 1, name: /Precisa de um sócio/ })).toBeInTheDocument();
    expect(screen.queryByText("Ativar este computador")).toBeNull();
  });
});
