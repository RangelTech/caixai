import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp } from "../src/index.js";
import { atualizarPerfisPadrao } from "../src/servicos/empresa.js";

describe("perfis prontos de empresas antigas ganham telas e perfis novos", () => {
  let a: Armazem;
  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => Date.UTC(2026, 11, 2, 15) });
    const app = criarApp(a, { permiteCadastro: true });
    await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Antiga", nome: "Dono", email: "d@a.com", senha: "senha-forte-1" }) });
  });
  afterAll(async () => a.fechar());

  it("recria o perfil que falta e devolve a tela nova ao Gerente; tela apagada de propósito não volta", async () => {
    const t = (await a.semTenant((tx) => tx.selectFrom("tenant").select("id").executeTakeFirstOrThrow())).id;
    // simula a empresa de antes da spec 75: sem o perfil Balcão e sem a tela de ponto no Gerente
    await a.emTenant(t, async (tx) => {
      const b = await tx.selectFrom("perfil").select("id").where("nome", "=", "Balcão / farmacêutico").executeTakeFirstOrThrow();
      await tx.deleteFrom("perfil_tela").where("perfil_id", "=", b.id).execute();
      await tx.deleteFrom("perfil").where("id", "=", b.id).execute();
      const g = await tx.selectFrom("perfil").select("id").where("nome", "=", "Gerente").executeTakeFirstOrThrow();
      await tx.deleteFrom("perfil_tela").where("perfil_id", "=", g.id).where("tela", "in", ["ponto", "folha"]).execute();
      await tx.updateTable("perfil_tela").set({ apagado_em: 1 }).where("perfil_id", "=", g.id).where("tela", "=", "equipe").execute();
    });
    expect(await atualizarPerfisPadrao(a)).toEqual({ empresas: 1, perfis: 1, telas: 2 });
    const telas = await a.emTenant(t, async (tx) => {
      const g = await tx.selectFrom("perfil").select("id").where("nome", "=", "Gerente").executeTakeFirstOrThrow();
      return (await tx.selectFrom("perfil_tela").select(["tela", "apagado_em"]).where("perfil_id", "=", g.id).execute()).filter((x) => !x.apagado_em).map((x) => x.tela);
    });
    expect(telas).toContain("ponto");
    expect(telas).toContain("folha");
    expect(telas).not.toContain("equipe");
    expect(await atualizarPerfisPadrao(a)).toEqual({ empresas: 1, perfis: 0, telas: 0 });
  });
});
