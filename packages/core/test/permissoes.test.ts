import { describe, expect, it } from "vitest";
import { PERFIS_PADRAO, SemPermissao, autorizarComOutroUsuario, exigirTela, podeAcessar, telasDoUsuario, validarPerfil, type UsuarioAcesso } from "../src/permissoes/acesso.js";
import { TODAS_TELAS, TELAS, telasDoGrupo } from "../src/permissoes/telas.js";

const perfil = (id: string) => {
  const p = PERFIS_PADRAO.find((x) => x.id === id);
  if (!p) throw new Error(id);
  return p;
};
const usuario = (over: Partial<UsuarioAcesso> = {}): UsuarioAcesso => ({ id: "u1", ativo: true, perfis: [perfil("padrao:caixa")], lojas: ["l1"], ...over });

describe("catálogo de telas", () => {
  it("toda tela tem nome, grupo e descrição", () => {
    for (const t of TODAS_TELAS) {
      expect(TELAS[t].nome.length).toBeGreaterThan(2);
      expect(TELAS[t].descricao.length).toBeGreaterThan(5);
    }
  });
  it("grupos cobrem todas as telas", () => {
    const grupos = ["vendas", "pedidos_food", "servicos", "escola", "cadastros", "financeiro", "fiscal", "gestao", "equipe", "configuracao"] as const;
    expect(grupos.flatMap(telasDoGrupo).sort()).toEqual([...TODAS_TELAS].sort());
  });
});

describe("acesso por tela", () => {
  it("caixa usa o PDV, não vê vendas", () => {
    const u = usuario();
    expect(podeAcessar(u, "pdv", "l1")).toBe(true);
    expect(podeAcessar(u, "vendas", "l1")).toBe(false);
  });
  it("perfis somam telas", () => {
    const u = usuario({ perfis: [perfil("padrao:caixa"), perfil("padrao:garcom")] });
    expect(telasDoUsuario(u)).toEqual(new Set(["pdv", "caixa_sessao", "mesas_comandas"]));
  });
  it("loja fora do usuário", () => {
    expect(() => exigirTela(usuario(), "pdv", "l2")).toThrow(SemPermissao);
    try {
      exigirTela(usuario(), "pdv", "l2");
    } catch (e) {
      expect((e as SemPermissao).motivo).toBe("sem_loja");
    }
  });
  it("inativo não acessa nada", () => {
    const u = usuario({ ativo: false, dono: true });
    expect(telasDoUsuario(u).size).toBe(0);
    expect(podeAcessar(u, "pdv")).toBe(false);
  });
  it("dono tem tudo em qualquer loja", () => {
    const u = usuario({ dono: true, perfis: [], lojas: [] });
    for (const t of TODAS_TELAS) expect(podeAcessar(u, t, "qualquer")).toBe(true);
  });
  it("gerente não mexe em usuários nem em credenciais", () => {
    const u = usuario({ perfis: [perfil("padrao:gerente")] });
    expect(podeAcessar(u, "usuarios_perfis")).toBe(false);
    expect(podeAcessar(u, "config_pagamentos")).toBe(false);
    expect(podeAcessar(u, "autorizacoes_caixa")).toBe(true);
  });
});

describe("autorização por PIN de outra pessoa", () => {
  it("gerente libera desconto do caixa", () => {
    const gerente = usuario({ id: "g1", perfis: [perfil("padrao:gerente")] });
    expect(autorizarComOutroUsuario(gerente, "autorizacoes_caixa", "l1")).toEqual({ autorizadoPor: "g1" });
  });
  it("outro caixa não libera", () => {
    expect(() => autorizarComOutroUsuario(usuario({ id: "c2" }), "autorizacoes_caixa", "l1")).toThrow(SemPermissao);
  });
});

describe("validarPerfil", () => {
  it("ok", () => expect(validarPerfil("Estoquista", ["estoque", "produtos"])).toEqual([]));
  it("problemas", () => {
    const p = validarPerfil(" ", ["estoque", "estoque", "inventada"]);
    expect(p.map((x) => x.campo).sort()).toEqual(["nome", "telas", "telas"]);
  });
  it("vazio", () => expect(validarPerfil("X", [])).toHaveLength(1));
});
