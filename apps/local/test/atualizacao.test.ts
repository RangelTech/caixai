import { describe, expect, it } from "vitest";
import { OCIOSO_PARA_ATUALIZAR_MS, podeAplicarAtualizacao, scriptAtualizacaoWindows } from "../src/servidor.js";

const base = { preparada: true, caixaAberto: false, ociosoMs: OCIOSO_PARA_ATUALIZAR_MS, plataforma: "windows", ligada: true };

describe("atualização automática (spec 81 item 15)", () => {
  it("aplica com o arquivo pronto, caixa fechado e 10 min sem uso, no Windows", () => {
    expect(podeAplicarAtualizacao(base)).toBe(true);
  });
  it("nunca com o caixa aberto", () => {
    expect(podeAplicarAtualizacao({ ...base, caixaAberto: true })).toBe(false);
  });
  it("não aplica com gente usando o sistema", () => {
    expect(podeAplicarAtualizacao({ ...base, ociosoMs: OCIOSO_PARA_ATUALIZAR_MS - 1 })).toBe(false);
  });
  it("não aplica sem o arquivo baixado e conferido", () => {
    expect(podeAplicarAtualizacao({ ...base, preparada: false })).toBe(false);
  });
  it("Linux e Mac só deixam pronto (instalação manual)", () => {
    expect(podeAplicarAtualizacao({ ...base, plataforma: "linux" })).toBe(false);
    expect(podeAplicarAtualizacao({ ...base, plataforma: "mac" })).toBe(false);
  });
  it("desligada não aplica", () => {
    expect(podeAplicarAtualizacao({ ...base, ligada: false })).toBe(false);
  });
  it("o script fecha o app e o servidor local, roda o instalador silencioso e abre o app", () => {
    const instalador = String.raw`C:\Temp\caixai-0.2.0-setup.exe`;
    const app = String.raw`C:\Apps\Caixai\caixai.exe`;
    const linhas = scriptAtualizacaoWindows(instalador, app).split("\r\n");
    const i = (x: string) => linhas.findIndex((l) => l.includes(x));
    expect(i("taskkill /IM caixai.exe")).toBeGreaterThan(-1);
    expect(i("taskkill /IM caixai-local.exe")).toBeGreaterThan(-1);
    expect(linhas).toContain(`"${instalador}" /S`);
    expect(i(`"${instalador}" /S`)).toBeGreaterThan(i("taskkill /IM caixai.exe"));
    expect(linhas).toContain(`start "" "${app}"`);
    expect(i(`start "" "${app}"`)).toBeGreaterThan(i(`"${instalador}" /S`));
  });
  it("sem o caminho do app, não tenta abrir nada", () => {
    expect(scriptAtualizacaoWindows(String.raw`C:\x.exe`, null)).not.toContain("start ");
  });
});
