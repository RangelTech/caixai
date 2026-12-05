import { describe, expect, it } from "vitest";
import { codigoSenha, escolherProxima, estimativaEspera, MODELOS_SENHA, modeloSenha, textoChamada } from "../src/senhas.js";

describe("senha e chamada: regras", () => {
  it("código com 3 dígitos e fala da TV", () => {
    expect(codigoSenha("a", 15)).toBe("A015");
    expect(codigoSenha("C", 1203)).toBe("C1203");
    expect(textoChamada("A015", "Guichê 2")).toBe("Senha A, 15, Guichê 2");
  });
  it("urgente fura; preferencial intercala com a normal; mesma prioridade por chegada", () => {
    const f = [
      { id: "n1", prioridade: "normal" as const, entrou_fila_em: 1 },
      { id: "p1", prioridade: "preferencial" as const, entrou_fila_em: 2 },
      { id: "n2", prioridade: "normal" as const, entrou_fila_em: 3 },
    ];
    expect(escolherProxima(f, [])!.id).toBe("p1");
    expect(escolherProxima(f, ["preferencial"])!.id).toBe("n1");
    expect(escolherProxima(f, ["normal", "preferencial"])!.id).toBe("p1");
    expect(escolherProxima(f, ["preferencial", "preferencial"], 2)!.id).toBe("n1");
    expect(escolherProxima(f, ["preferencial"], 2)!.id).toBe("p1");
    expect(escolherProxima([...f, { id: "u1", prioridade: "urgente", entrou_fila_em: 9 }], [])!.id).toBe("u1");
    expect(escolherProxima(f.filter((x) => x.prioridade === "normal"), ["normal"])!.id).toBe("n1");
    expect(escolherProxima([], [])).toBeNull();
  });
  it("estimativa: média do dia ou 5 min, dividida pelos pontos", () => {
    expect(estimativaEspera(3, null, 1)).toBe(20);
    expect(estimativaEspera(3, 4, 2)).toBe(8);
    expect(estimativaEspera(0, 2, 4)).toBe(1);
  });
  it("modelos prontos cobrem os ramos do pedido", () => {
    expect(MODELOS_SENHA.map((m) => m.id)).toEqual(["clinica", "hospital", "balcao", "food", "publico", "balcao_setor"]);
    expect(modeloSenha("food")!.painelPedidos).toBe(true);
    for (const m of MODELOS_SENHA) expect(new Set(m.filas.map((f) => f.letra)).size).toBe(m.filas.length);
  });
});
