import { describe, expect, it } from "vitest";
import { montarMenu, telaDoCaminho } from "../src/menu";
import { quandoVisto } from "../src/telas/Terminais";

describe("menu por tela", () => {
  it("mostra só o que o usuário tem e o que já existe", () => {
    expect(montarMenu(["caixa_sessao"])).toEqual([]);
    const g = montarMenu(["usuarios_perfis", "terminais"]);
    expect(g.map((x) => x.nome)).toEqual(["Configuração"]);
    expect(montarMenu(["pdv"])[0]!.itens.map((i) => i.nome)).toEqual(["Frente de caixa"]);
    expect(g[0]!.itens.map((i) => i.nome)).toEqual(["Usuários e perfis", "Computadores"]);
  });
  it("respeita a ordem do catálogo e esconde grupo vazio", () => {
    const prontas = { pdv: "/pdv", usuarios_perfis: "/usuarios" } as const;
    expect(montarMenu(["usuarios_perfis", "pdv"], prontas).map((g) => g.grupo)).toEqual(["vendas", "configuracao"]);
  });
  it("caminho exige a tela certa, inclusive subpáginas", () => {
    expect(telaDoCaminho("/usuarios")).toBe("usuarios_perfis");
    expect(telaDoCaminho("/usuarios/perfis")).toBe("usuarios_perfis");
    expect(telaDoCaminho("/")).toBeNull();
    expect(telaDoCaminho("/usuariosx")).toBeNull();
  });
});

describe("quando o computador sincronizou", () => {
  const agora = 1_764_000_000_000;
  it.each([
    [null, "nunca sincronizou"],
    [agora - 30_000, "sincronizou agora"],
    [agora - 15 * 60_000, "sincronizou há 15 min"],
    [agora - 5 * 3_600_000, "sincronizou há 5 h"],
    [agora - 4 * 86_400_000, "sincronizou há 4 dias"],
  ])("%s", (ms, texto) => expect(quandoVisto(ms, agora)).toBe(texto));
});
