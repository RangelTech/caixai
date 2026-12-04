import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** Spec 81 item 38: toda listagem tem o botão Exportar (Excel, CSV, PDF e envio). Tela de lista nova entra aqui. */
const LISTAGENS = [
  "telas/Produtos.tsx", "telas/Estoque.tsx", "telas/Pessoas.tsx", "telas/Vendas.tsx", "telas/Pedidos.tsx", "telas/Os.tsx", "telas/Veiculos.tsx",
  "telas/Notas.tsx", "telas/Pagar.tsx", "telas/Receber.tsx", "telas/ReceberParcelas.tsx", "telas/Fechamentos.tsx", "telas/Relatorios.tsx",
  "telas/Montador.tsx", "telas/Fluxo.tsx", "telas/Equipe.tsx", "telas/Agenda.tsx", "telas/Conciliacao.tsx", "telas/Devolucao.tsx",
  "telas/Terminais.tsx", "telas/ConferirExtrato.tsx", "food/Delivery.tsx",
];

describe("listagens com Exportar", () => {
  it.each(LISTAGENS)("%s", (f) => {
    expect(readFileSync(join(__dirname, "..", "src", f), "utf8")).toContain("<Exportar");
  });
});
