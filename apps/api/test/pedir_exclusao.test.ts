import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

let agora = Date.UTC(2026, 11, 10, 15, 0);

describe("pedido de exclusão dos dados pessoais (LGPD, spec 89 §7.4)", () => {
  let a: Armazem;
  let app: AppCaixai;
  const emails: { para: string; assunto: string; linhas: string[] }[] = [];
  let dono: { token: string; lojaId: string };
  let bia = "";
  const req = async (m: string, c: string, corpo: unknown, token: string) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const t = await r.text();
    return { status: r.status, json: t ? JSON.parse(t) : null };
  };
  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => agora });
    app = criarApp(a, { permiteCadastro: true, correio: { enviar: async (m) => void emails.push(m as never) } });
    dono = await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Mercadinho da Rita", nome: "Rita", email: "rita@m.com", senha: "senha-forte-1" }) })).json();
    const perfis = (await req("GET", "/v1/perfis", undefined, dono.token)).json as { id: string; nome: string }[];
    await req("POST", "/v1/usuarios", { nome: "Bia Caixa", email: "bia@m.com", senha: "senha-da-bia-1", perfis: [perfis.find((p) => p.nome === "Caixa")!.id], lojas: [dono.lojaId] }, dono.token);
    bia = (await (await app.request("/v1/sessoes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "bia@m.com", senha: "senha-da-bia-1" }) })).json()).token;
  });
  afterAll(async () => a.fechar());

  it("o dono pede: registra, avisa o suporte e não apaga nada", async () => {
    const r = await req("POST", "/v1/conta/pedir-exclusao", { detalhe: "fechei a loja" }, dono.token);
    expect(r.json).toMatchObject({ ok: true, repetido: false, quem: "dono" });
    expect(emails.at(-1)).toMatchObject({ para: "comercial@rangeltech.net" });
    expect(emails.at(-1)!.linhas.join(" ")).toContain("fechei a loja");
    const n = await a.semTenant((tx) => tx.selectFrom("cancelamento").select(["tipo", "motivo"]).where("tipo", "=", "pedido_exclusao").execute());
    expect(n).toEqual([{ tipo: "pedido_exclusao", motivo: "dono" }]);
    expect((await req("GET", "/v1/eu", undefined, dono.token)).status).toBe(200); // nada apagado, segue entrando
  });

  it("repetir no mesmo dia não duplica nem manda outro e-mail", async () => {
    const antes = emails.length;
    expect((await req("POST", "/v1/conta/pedir-exclusao", {}, dono.token)).json).toMatchObject({ repetido: true });
    expect(emails.length).toBe(antes);
    agora += 86_400_001;
    expect((await req("POST", "/v1/conta/pedir-exclusao", {}, dono.token)).json).toMatchObject({ repetido: false });
  });

  it("funcionário pede: vai para o suporte e o dono fica sabendo", async () => {
    const antes = emails.length;
    const r = await req("POST", "/v1/conta/pedir-exclusao", {}, bia);
    expect(r.json).toMatchObject({ ok: true, quem: "funcionario" });
    const novos = emails.slice(antes);
    expect(novos.map((e) => e.para).sort()).toEqual(["comercial@rangeltech.net", "rita@m.com"]);
    expect(novos.find((e) => e.para === "rita@m.com")!.linhas[0]).toContain("Bia Caixa");
  });
});
