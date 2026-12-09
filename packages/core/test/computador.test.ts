import { describe, expect, it } from "vitest";
import { FUNCOES_COMPUTADOR, INFO_FUNCAO, PIN_SAIDA_TRAVA_MS, caminhoPermitidoNaFuncao, funcaoDe, situacaoPinSaida } from "../src/computador.js";

describe("função do computador (spec 81 itens 12-14)", () => {
  it("valor desconhecido ou nulo vira livre", () => {
    expect(funcaoDe(null)).toBe("livre");
    expect(funcaoDe("xpto")).toBe("livre");
    expect(funcaoDe("totem")).toBe("totem");
  });
  it("totem, ponto e cozinha são tela cheia; caixa e balcão não", () => {
    expect(INFO_FUNCAO.totem.quiosque && INFO_FUNCAO.ponto.quiosque && INFO_FUNCAO.cozinha.quiosque).toBe(true);
    expect(INFO_FUNCAO.caixa.quiosque || INFO_FUNCAO.balcao.quiosque).toBe(false);
  });
  it("toda função menos livre abre com o computador e pede PIN para sair", () => {
    for (const f of FUNCOES_COMPUTADOR) {
      expect(INFO_FUNCAO[f].iniciaComSistema).toBe(f !== "livre");
      expect(INFO_FUNCAO[f].sairComPin).toBe(f !== "livre");
    }
  });
  it("num computador de cozinha só a cozinha fica aberta sem PIN", () => {
    expect(caminhoPermitidoNaFuncao("cozinha", "/cozinha")).toBe(true);
    expect(caminhoPermitidoNaFuncao("cozinha", "/cozinha/chapa?x=1")).toBe(true);
    expect(caminhoPermitidoNaFuncao("cozinha", "/financeiro")).toBe(false);
    expect(caminhoPermitidoNaFuncao("cozinha", "/cozinhaX")).toBe(false);
    expect(caminhoPermitidoNaFuncao("livre", "/financeiro")).toBe(true);
  });
  it("5 PINs errados em 5 minutos travam até 5 minutos depois do último", () => {
    const t0 = 1_000_000;
    const erros = [t0, t0 + 1000, t0 + 2000, t0 + 3000];
    expect(situacaoPinSaida(erros, t0 + 4000).travado).toBe(false);
    const cinco = [...erros, t0 + 4000];
    expect(situacaoPinSaida(cinco, t0 + 5000)).toEqual({ travado: true, liberaEm: t0 + 4000 + PIN_SAIDA_TRAVA_MS });
    expect(situacaoPinSaida(cinco, t0 + 4000 + PIN_SAIDA_TRAVA_MS).travado).toBe(false);
  });
  it("erros antigos (mais de 5 min) não contam", () => {
    const t0 = 1_000_000;
    const erros = [t0, t0 + 1, t0 + 2, t0 + 3, t0 + PIN_SAIDA_TRAVA_MS + 10];
    expect(situacaoPinSaida(erros, t0 + PIN_SAIDA_TRAVA_MS + 20).travado).toBe(false);
  });
});
