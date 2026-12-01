import { describe, expect, it } from "vitest";
import { decodificar, montarFechamentoCaixa } from "../src/index.js";

describe("comprovante de fechamento de caixa", () => {
  it("vendas por forma, sangria autorizada, esperado x contado e falta", () => {
    const b = montarFechamentoCaixa({
      empresa: { nome: "Mercado Bom Preço", documento: "11444777000161" },
      caixa: "Caixa 1",
      operador: "Operadora Ana",
      abertura_em: Date.UTC(2026, 11, 1, 11),
      fechamento_em: Date.UTC(2026, 11, 1, 21),
      valor_abertura: 10000,
      vendas: 2,
      vendas_por_forma: { dinheiro: 2000, vale_refeicao: 1890 },
      movimentos: [{ tipo: "sangria", valor: 5000, motivo: "Depósito", autorizado_por: "Dona" }],
      esperado: { dinheiro: 8890, vale_refeicao: 1890 },
      declarado: { dinheiro: 8790, vale_refeicao: 1890 },
      diferenca: -100,
    }, 48);
    const t = decodificar(b).linhas.join("\n");
    expect(t).toContain("FECHAMENTO DE CAIXA");
    expect(t).toMatch(/Vale-refeição\s+R\$ 18,90/);
    expect(t).toMatch(/Sangria \(Depósito\)\s+-R\$ 50,00/);
    expect(t).toContain("autorizado por Dona");
    expect(t).toMatch(/FALTA\s+R\$ 1,00/);
    expect(t).toContain("Conferido por");
  });
});
