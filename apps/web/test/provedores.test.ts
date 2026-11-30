import { CATALOGO_IA, OAUTH_CODIGO, OAUTH_DISPOSITIVO } from "@caixai/core";
import { describe, expect, it } from "vitest";
import { codigoDoRetorno, filtrarCatalogo, statusConexao, textoUso } from "../src/ia/Provedores";

describe("IA > Provedores (igual ao Cérebro Pro)", () => {
  it("situação da conexão em palavras de quem usa", () => {
    expect(statusConexao({ isActive: false, testStatus: "active" })).toEqual(["", "Desativado"]);
    expect(statusConexao({ testStatus: "active" })).toEqual(["ok", "Conectado"]);
    expect(statusConexao({ testStatus: "error", lastError: "401 invalid key" })).toEqual(["err", "401 invalid key"]);
    expect(statusConexao({ testStatus: null })[1]).toBe("Não testado");
  });
  it("uso do mês", () => {
    expect(textoUso({ perguntas: 1, tokens: 10, fonte: "9router" })).toBe("1 pergunta este mês");
    expect(textoUso({ perguntas: 1234, tokens: 10, fonte: "9router" })).toBe("1.234 perguntas este mês");
    expect(textoUso({ perguntas: null, tokens: null, fonte: "sem_roteador" })).toMatch(/indisponível/);
  });
  it("catálogo inteiro do 9Router, com assinatura (OAuth), chave e gratuitos", () => {
    expect(CATALOGO_IA.length).toBeGreaterThan(60);
    const oauth = filtrarCatalogo(CATALOGO_IA, "", "oauth").map((p) => p.id);
    expect(oauth).toEqual(expect.arrayContaining(["claude", "codex", "github", "antigravity", "kimi"]));
    expect(filtrarCatalogo(CATALOGO_IA, "", "chave").map((p) => p.id)).toEqual(expect.arrayContaining(["openai", "anthropic", "deepseek"]));
    expect(filtrarCatalogo(CATALOGO_IA, "", "gratis").map((p) => p.id)).toEqual(expect.arrayContaining(["gemini-cli", "openrouter"]));
    expect(filtrarCatalogo(CATALOGO_IA, "claude", "todos").map((p) => p.id)).toContain("claude");
    for (const id of [...OAUTH_CODIGO, ...OAUTH_DISPOSITIVO].filter((x) => x !== "iflow")) expect(CATALOGO_IA.some((p) => p.id === id), id).toBe(true);
  });
  it("código do endereço de retorno colado", () => {
    expect(codigoDoRetorno("http://localhost:8080/callback?code=abc&state=xyz")).toEqual({ code: "abc", state: "xyz" });
    expect(codigoDoRetorno(" http://localhost:8080/callback?code=abc ")).toEqual({ code: "abc", state: null });
    expect(codigoDoRetorno("nada")).toBeNull();
    expect(codigoDoRetorno("http://localhost:8080/callback?error=denied")).toBeNull();
  });
});
