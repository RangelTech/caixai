import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { mesReferencia, planoDe, PLANOS } from "@caixai/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";
import { disponivel, exigirCota, registrarUso } from "../src/servicos/uso.js";

const DIA = 86_400_000;

describe("planos novos e uso do mês (spec 72 §2)", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  let tenant: string;
  let agora = Date.UTC(2026, 11, 3, 15);
  const req = async (m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const x = await r.text();
    return { status: r.status, json: x ? JSON.parse(x) : null };
  };
  const plano = (id: string | null) => a.semTenant((tx) => tx.updateTable("tenant").set({ plano: id }).where("id", "=", tenant).execute());

  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => agora });
    app = criarApp(a, { permiteCadastro: true });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Loja Plano", nome: "Dona", email: "dona@p.com", senha: "senha-forte-1" }) })).json()).token;
    tenant = (await a.semTenant((tx) => tx.selectFrom("tenant").select("id").where("nome", "=", "Loja Plano").executeTakeFirstOrThrow())).id;
  });
  afterAll(async () => a.fechar());

  it("4 planos com preço de marketing e verba do banco; IA sem limite; Negócio vira Pro", () => {
    expect(PLANOS.map((p) => [p.id, p.mensal, p.verbaBanco])).toEqual([["essencial", 12990, 1000], ["pro", 34990, 2000], ["avancado", 84990, 5000], ["empresa", 129990, 10000]]);
    expect(planoDe("negocio")?.id).toBe("pro");
    expect(planoDe(null)).toBeNull();
    for (const p of PLANOS) expect(Object.keys(p.limites)).not.toContain("ia_perguntas");
    // cada verba cobre o pior caso a R$ 0,0125 por unidade (Pix + boleto + ~R$ 1,10 por conta conciliada)
    for (const p of PLANOS) expect((p.limites.pix_banco + p.limites.boletos) * 1.25 + p.limites.contas_conciliadas * 110).toBeLessThanOrEqual(p.verbaBanco * 1.05);
    expect(mesReferencia(Date.UTC(2026, 11, 1, 2))).toBe("2026-11"); // 23h do dia 30/11 em Brasília
  });

  it("sem plano (teste): sem limite; Essencial: 3 usuários e medidores", async () => {
    expect(await a.emTenant(tenant, (tx) => disponivel(a, tx, tenant, "pix_banco"))).toBe(Number.POSITIVE_INFINITY);
    await plano("essencial");
    const pr = await req("POST", "/v1/perfis", { nome: "Operador de teste", telas: ["pdv"] });
    const perfil = pr.json.id;
    expect(pr.status, JSON.stringify(pr.json)).toBe(201);
    const lojas = (await req("GET", "/v1/eu")).json.lojas;
    const usuario = (n: number) => req("POST", "/v1/usuarios", { nome: `Pessoa ${n}`, email: `p${n}@p.com`, senha: "senha-forte-2", perfis: [perfil], lojas });
    const u1 = await usuario(1);
    expect(u1.status, JSON.stringify(u1.json)).toBe(201);
    expect((await usuario(2)).status).toBe(201);
    const r = await usuario(3);
    expect(r.status).toBe(403);
    expect(r.json).toMatchObject({ erro: "limite_do_plano" });
    expect(r.json.mensagem).toMatch(/Essencial vale para 3 usuários.*Pro/);
    const uso = (await req("GET", "/v1/plano/uso")).json;
    expect(uso.plano).toMatchObject({ id: "essencial", nome: "Essencial" });
    expect(uso.acima).toBe("pro");
    expect(uso.itens.find((m: { recurso: string }) => m.recurso === "usuarios")).toMatchObject({ usado: 3, limite: 3, situacao: "esgotado" });
    expect(uso.itens.find((m: { recurso: string }) => m.recurso === "pix_banco")).toMatchObject({ usado: 0, limite: 550, situacao: "livre" });
  });

  it("cota do mês: 80% avisa, 100% barra, pacote libera e é consumido depois da cota; zera no mês seguinte", async () => {
    await a.emTenant(tenant, (tx) => registrarUso(a, tx, tenant, "boletos", 120));
    expect((await req("GET", "/v1/plano/uso")).json.itens.find((m: { recurso: string }) => m.recurso === "boletos")).toMatchObject({ usado: 120, situacao: "aviso" });
    await a.emTenant(tenant, (tx) => registrarUso(a, tx, tenant, "boletos", 30));
    await expect(a.emTenant(tenant, (tx) => exigirCota(a, tx, tenant, "boletos"))).rejects.toMatchObject({ codigo: "cota_esgotada" });
    // pacote de +200 boletos
    await a.emTenant(tenant, (tx) => tx.insertInto("pacote_extra").values({ id: crypto.randomUUID(), tenant_id: tenant, recurso: "boletos", quantidade: 200, saldo: 200, comprado_em: agora, validade: agora + 365 * DIA, fonte: "teste", ref: null }).execute());
    await a.emTenant(tenant, (tx) => exigirCota(a, tx, tenant, "boletos", 5));
    await a.emTenant(tenant, (tx) => registrarUso(a, tx, tenant, "boletos", 5));
    const saldo = await a.emTenant(tenant, (tx) => tx.selectFrom("pacote_extra").select("saldo").where("tenant_id", "=", tenant).executeTakeFirstOrThrow());
    expect(saldo.saldo).toBe(195);
    expect(await a.emTenant(tenant, (tx) => disponivel(a, tx, tenant, "boletos"))).toBe(195);
    // Empresa: porte sem limite
    await plano("empresa");
    expect((await req("GET", "/v1/plano/uso")).json.itens.find((m: { recurso: string }) => m.recurso === "usuarios")).toMatchObject({ limite: null, situacao: "livre" });
    await plano("essencial");
    // mês seguinte: cota do plano volta inteira (o pacote continua)
    agora += 31 * DIA;
    expect(await a.emTenant(tenant, (tx) => disponivel(a, tx, tenant, "boletos"))).toBe(150 + 195);
  });
});
