import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

describe("painel interno do Gesthor (spec 80)", () => {
  let a: Armazem;
  let app: AppCaixai;
  let dono: string;
  const req = async (m: string, c: string, corpo?: unknown, auth?: string) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", ...(auth ? { authorization: auth } : {}) }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const x = await r.text();
    return { status: r.status, json: x ? JSON.parse(x) : null };
  };
  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem" });
    app = criarApp(a, { permiteCadastro: true, painel: { usuario: "socio", senha: "senha-do-painel", maquinasCasa: [{ nome: "VPS central", papel: "nuvem", custo: 150 }] } });
    dono = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Oficina do Zé", nome: "Zé", email: "ze@of.com", senha: "senha-forte-1" }) })).json()).token;
    await app.request("/v1/os", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${dono}` }, body: JSON.stringify({ cliente_nome: "Paulo Lima", equipamento: "Gol", defeito: "Freio" }) });
  });
  afterAll(async () => a.fechar());

  it("só entra com o login dos sócios; mostra o raio-x de cada empresa e as máquinas com custo", async () => {
    expect((await req("GET", "/v1/painel/clientes")).status).toBe(401);
    expect((await req("POST", "/v1/painel/entrar", { usuario: "socio", senha: "errada" })).status).toBe(401);
    const tk = (await req("POST", "/v1/painel/entrar", { usuario: "socio", senha: "senha-do-painel" })).json.token as string;
    const auth = `Painel ${tk}`;
    expect((await req("GET", "/v1/painel/clientes", undefined, `Bearer ${dono}`)).status).toBe(401);
    const cs = (await req("GET", "/v1/painel/clientes", undefined, auth)).json;
    expect(cs[0]).toMatchObject({ empresa: "Oficina do Zé", dono: "Zé", email: "ze@of.com", lojas: 1, usuarios: 1, segmento: "Oficina e assistência", maquina: { tipo: "nuvem (SaaS)" } });
    const r = (await req("GET", "/v1/painel/resumo", undefined, auth)).json;
    expect(r).toMatchObject({ total_empresas: 1, custo_maquinas: 150, maquinas: [{ nome: "VPS central", custo: 150 }] });
  });

  it("cortesia não conta como receita; alerta de cobrança recusada, cliente parado e máquina sem backup", async () => {
    const tk = (await req("POST", "/v1/painel/entrar", { usuario: "socio", senha: "senha-do-painel" })).json.token as string;
    const auth = `Painel ${tk}`;
    const agora = a.agora();
    const tid = (await a.semTenant((tx) => tx.selectFrom("tenant").select("id").executeTakeFirstOrThrow())).id;
    const ass = { nome: null, telefone: null, plano: "empresa", pedido: null, evento: null, tenant_id: tid, criado_em: agora, atualizado_em: agora, valido_ate: agora + 30 * 86_400_000, documento: null };
    await a.semTenant((tx) => tx.insertInto("assinatura").values({ ...ass, id: "00000000-0000-7000-8000-000000000001", email: "ze@of.com", periodo: "cortesia", status: "ativa" }).execute());
    let r = (await req("GET", "/v1/painel/resumo", undefined, auth)).json;
    expect(r).toMatchObject({ clientes_pagantes: 0, mrr: 0 });
    expect(r.alertas).toEqual([]);
    await a.semTenant((tx) => tx.updateTable("assinatura").set({ periodo: "mensal", status: "recusada" }).where("email", "=", "ze@of.com").execute());
    await a.semTenant((tx) => tx.insertInto("servidor_exclusivo").values({ id: "00000000-0000-7000-8000-000000000002", email: "ze@of.com", nome: "Zé", telefone: null, plano: "empresa", pedido: null, status: "pronto", cobranca: "ativa", contabo_id: null, nome_maquina: "cx-vm-ze", ip: null, endereco: "https://ze.caixai.rangeltech.net", token_hash: "x", versao: "v0.1.133", ultimo_erro: null, valido_ate: null, criado_em: agora, atualizado_em: agora, pronto_em: agora, suspenso_em: null, subdominio: "ze" }).execute());
    r = (await req("GET", "/v1/painel/resumo", undefined, auth)).json;
    expect(r.clientes_pagantes).toBe(1);
    expect(r.alertas.map((x: { tipo: string }) => x.tipo).sort()).toEqual(["backup", "cobranca", "uso"]);
    expect(r.maquinas.find((m: { nome: string }) => m.nome === "cx-vm-ze")).toMatchObject({ versao: "v0.1.133", ultimo_backup: null });
    await a.semTenant((tx) => tx.insertInto("servidor_exclusivo_evento").values({ id: "00000000-0000-7000-8000-000000000003", servidor_id: "00000000-0000-7000-8000-000000000002", momento: agora, tipo: "backup", detalhe: "ok" }).execute());
    r = (await req("GET", "/v1/painel/resumo", undefined, auth)).json;
    expect(r.alertas.map((x: { tipo: string }) => x.tipo)).not.toContain("backup");
    expect(r.maquinas.find((m: { nome: string }) => m.nome === "cx-vm-ze").ultimo_backup).toBe(agora);
  });
});
