import { describe, expect, it } from "vitest";
import { ORDEM_TABELAS, REPLICACAO } from "../src/replicacao.js";

describe("replicação: toda tabela com regra está na ordem (senão nunca sincroniza)", () => {
  it("REPLICACAO e ORDEM_TABELAS têm as mesmas tabelas", () => {
    const comRegra = Object.keys(REPLICACAO).sort();
    expect([...ORDEM_TABELAS].sort()).toEqual(comRegra);
  });
  it("TEF: a configuração desce sem o segredo; as transações do caixa sobem", () => {
    expect(REPLICACAO.tef_config).toMatchObject({ sobe: false, segredos: ["segredos_cifrados"] });
    expect(REPLICACAO.tef_transacao).toMatchObject({ sobe: true });
  });
});
