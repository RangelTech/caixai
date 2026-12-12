import { describe, expect, it } from "vitest";
import { abasDoApp, telaInicialNoApp } from "../src/modoApp";

describe("modo app: tela inicial e barra inferior por perfil (spec 97 §4)", () => {
  it("garçom abre em Mesas; vendedor na Carteira; técnico de campo em Serviços; caixa no Caixa; dono no Início", () => {
    expect(telaInicialNoApp(["mesas_comandas"], false)).toBe("/mesas");
    expect(telaInicialNoApp(["forca_vendas", "pedidos", "clientes", "agenda"], false)).toBe("/vendedor");
    expect(telaInicialNoApp(["campo", "clientes"], false)).toBe("/campo");
    expect(telaInicialNoApp(["pdv", "vendas"], false)).toBe("/pdv");
    expect(telaInicialNoApp(["pdv", "mesas_comandas", "estoque"], true)).toBe("/");
    expect(telaInicialNoApp(["relatorios"], false)).toBe("/");
  });
  it("barra com até 3 telas do próprio perfil, sem repetir", () => {
    expect(abasDoApp(["forca_vendas", "pedidos", "clientes", "agenda"], false).map((a) => a.nome)).toEqual(["Carteira", "Pedidos", "Clientes"]);
    expect(abasDoApp(["mesas_comandas"], false).map((a) => a.nome)).toEqual(["Mesas"]);
    expect(abasDoApp(["pdv", "vendas", "produtos", "estoque"], true).map((a) => a.nome)).toEqual(["Início", "Caixa", "Vendas"]);
    expect(abasDoApp([], false).map((a) => a.nome)).toEqual(["Início"]);
  });
});
