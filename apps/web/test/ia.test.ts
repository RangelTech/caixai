import { describe, expect, it } from "vitest";
import { contextoPadrao } from "../src/ia/contexto";
import { lerEventos } from "../src/ia/fluxo";
import { conversaDoEndereco } from "../src/ia/TelaIa";

describe("IA na web", () => {
  it("lê os eventos do fluxo mesmo cortados no meio", () => {
    const a = lerEventos('data: {"tipo":"inicio","conversa_id":"c1"}\n\ndata: {"tipo":"texto","t":"Ol');
    expect(a.eventos).toEqual([{ tipo: "inicio", conversa_id: "c1" }]);
    const b = lerEventos(`${a.resto}á"}\n\ndata: {"tipo":"fim"}\n\n`);
    expect(b.eventos).toEqual([{ tipo: "texto", t: "Olá" }, { tipo: "fim" }]);
    expect(b.resto).toBe("");
  });

  it("contexto padrão vem da tela do endereço", () => {
    expect(contextoPadrao("/notas/config")).toEqual({ tela: "notas", titulo: "Notas fiscais" });
    expect(contextoPadrao("/fluxo")).toMatchObject({ tela: "fluxo_caixa" });
    expect(contextoPadrao("/")).toEqual({ tela: "inicio", titulo: "Início" });
    expect(contextoPadrao("/ia")).toBeNull();
  });

  it("conversa aberta pela gaveta em tela cheia", () => {
    expect(conversaDoEndereco("#/ia?c=01a21984-0197-77b4-80d4-7b2d66b09942")).toBe("01a21984-0197-77b4-80d4-7b2d66b09942");
    expect(conversaDoEndereco("#/ia")).toBeNull();
  });
});
