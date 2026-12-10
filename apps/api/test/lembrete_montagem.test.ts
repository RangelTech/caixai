import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

/** Spec 94 §6.3: no dia seguinte ao onboarding, o Sócio lembra o dono do que falta (uma vez só). */
describe("lembrete da montagem", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk = "";
  let agora = Date.parse("2026-12-10T10:00:00-03:00");
  const emails: { para: string; assunto: string; linhas: string[]; botao?: { url: string } }[] = [];
  const req = async (m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const t = await r.text();
    return { status: r.status, json: t ? JSON.parse(t) : null };
  };
  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => agora });
    app = criarApp(a, { permiteCadastro: true, correio: { enviar: async (m) => void emails.push(m as never) } });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Moda da Ana", nome: "Ana Lima", email: "ana@moda.com", senha: "senha-forte-1" }) })).json()).token;
    expect((await req("PUT", "/v1/onboarding", { ramo: "moda", perfil: "empresa", respostas: { loja_online: true } })).status).toBe(200);
  });
  afterAll(async () => a.fechar());

  it("no mesmo dia, ninguém é lembrado", async () => {
    expect(await app.lembrarMontagem()).toBe(0);
  });
  it("no dia seguinte, o dono recebe a lista do que falta com o link da montagem", async () => {
    agora += 21 * 3_600_000;
    expect(await app.lembrarMontagem()).toBe(1);
    const m = emails.at(-1)!;
    expect(m.para).toBe("ana@moda.com");
    expect(m.assunto).toContain("Moda da Ana");
    expect(m.linhas.join(" ")).toContain("Cadastrar os produtos");
    expect(m.botao?.url).toContain("/#/montar");
  });
  it("uma vez só, mesmo mexendo nos módulos depois", async () => {
    expect((await req("PUT", "/v1/onboarding", { ramo: "moda", perfil: "empresa", respostas: { loja_online: true }, modulos: { equipe: "nao" }, concluir: false })).status).toBe(200);
    agora += 3_600_000;
    expect(await app.lembrarMontagem()).toBe(0);
    const o = await req("GET", "/v1/onboarding");
    expect(o.json.respostas).toEqual({ loja_online: true });
  });
});
