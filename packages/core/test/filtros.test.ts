import { describe, expect, it } from "vitest";
import { filtrosPessoa, passaFiltroPessoa } from "../src/filtros.js";

const ana = { nome: "Ângela Lima", email: "a@x.com", telefone: null, ativo: true, bloqueado: false, endereco: { bairro: "Vila Mariana", municipio: "São Paulo", uf: "SP" } };
const leo = { nome: "Leandro Souza", email: null, telefone: "62999990000", ativo: true, bloqueado: true, endereco: { bairro: "Setor Bueno", municipio: "Goiânia", uf: "GO" } };
const luz = { nome: "Luz Mercearia", email: null, telefone: null, ativo: false, endereco: null };

describe("filtros de clientes", () => {
  it("sem nada além da busca não é filtro", () => {
    expect(filtrosPessoa({ q: "ana" }).ativo).toBe(false);
  });
  it("clientes que começam com L, sem acento e sem caixa", () => {
    const f = filtrosPessoa({ inicial: "l" });
    expect([ana, leo, luz].filter((p) => passaFiltroPessoa(p, f)).map((p) => p.nome)).toEqual(["Leandro Souza", "Luz Mercearia"]);
    expect(passaFiltroPessoa(ana, filtrosPessoa({ inicial: "an" }))).toBe(true);
  });
  it("região de São Paulo: por UF ou por cidade escrita sem acento", () => {
    expect([ana, leo, luz].filter((p) => passaFiltroPessoa(p, filtrosPessoa({ uf: "sp" }))).map((p) => p.nome)).toEqual(["Ângela Lima"]);
    expect([ana, leo, luz].filter((p) => passaFiltroPessoa(p, filtrosPessoa({ cidade: "sao paulo" }))).length).toBe(1);
  });
  it("situação e contato", () => {
    expect(passaFiltroPessoa(leo, filtrosPessoa({ situacao: "bloqueados" }))).toBe(true);
    expect(passaFiltroPessoa(luz, filtrosPessoa({ situacao: "inativos" }))).toBe(true);
    expect([ana, leo, luz].filter((p) => passaFiltroPessoa(p, filtrosPessoa({ com_email: "1" }))).length).toBe(1);
    expect(filtrosPessoa({ uf: "São Paulo" }).uf).toBeUndefined();
  });
});
