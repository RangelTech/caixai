import { LOJA_ADICIONAL, LOJA_ADICIONAL_REDE, limitesComAdicionais, mensalidadeRede, planoDe, proximaLojaAdicional } from "@caixai/core";
import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

// Limite global (02/12/2026): Essencial e Pro 1 loja; Avançado 2 lojas e 5 caixas; Empresa 2 lojas e 10 caixas.
// Passou: loja adicional a 80% do plano, assinatura própria na Cakto, que soma 1 loja e os caixas dela.
const DIA = 86_400_000;
describe("loja adicional (80% do plano por loja)", () => {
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
  const aviso = (event: string, pedido: string) =>
    app.request("/v1/webhooks/cakto", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ secret: "seg", event, data: { id: pedido, amount: 679.92, product: { id: LOJA_ADICIONAL.avancado.produtoCakto }, customer: { email: "dono@rede.com", name: "Dono" }, subscription: { paid_payments_quantity: 1, next_payment_date: new Date(agora + 30 * DIA).toISOString() } } }) });
  const novaLoja = (n: number) => req("POST", "/v1/lojas", { nome: `Filial ${n}` });

  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => agora });
    app = criarApp(a, { permiteCadastro: true, caktoSegredo: "seg" });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Rede", nome: "Dono", email: "dono@rede.com", senha: "senha-forte-1" }) })).json()).token;
    tenant = (await a.semTenant((tx) => tx.selectFrom("tenant").select("id").where("nome", "=", "Rede").executeTakeFirstOrThrow())).id;
    await a.semTenant((tx) => tx.updateTable("tenant").set({ plano: "avancado" }).where("id", "=", tenant).execute());
  });
  afterAll(async () => a.fechar());

  it("limites globais dos planos e o preço da loja adicional (80%)", () => {
    expect(["essencial", "pro", "avancado", "empresa"].map((p) => [p, planoDe(p)!.limites.lojas, planoDe(p)!.limites.caixas])).toEqual([["essencial", 1, 1], ["pro", 1, 3], ["avancado", 2, 5], ["empresa", 2, 10]]);
    for (const p of ["essencial", "pro", "avancado", "empresa"] as const) expect(LOJA_ADICIONAL[p].mensal).toBe(Math.round(planoDe(p)!.mensal * 0.8));
    expect(limitesComAdicionais(planoDe("empresa")!, 3)).toMatchObject({ lojas: 5, caixas: 25 });
  });

  it("desconto de rede: da 10ª loja em diante, 40% do plano (60% de desconto)", () => {
    const emp = planoDe("empresa")!;
    for (const p of ["essencial", "pro", "avancado", "empresa"] as const) expect(LOJA_ADICIONAL_REDE[p].mensal).toBe(Math.round(planoDe(p)!.mensal * 0.4));
    expect(proximaLojaAdicional(emp, 6)).toMatchObject({ rede: false, mensal: 103992 }); // 9ª loja
    expect(proximaLojaAdicional(emp, 7)).toMatchObject({ rede: true, mensal: 51996, oferta: "puvj6r8", caixas: 5 }); // 10ª loja
    expect(proximaLojaAdicional(planoDe("pro")!, 8)).toMatchObject({ rede: true }); // Pro: 1 + 8 = 9 lojas, a próxima é a 10ª
    expect(mensalidadeRede(emp, 2)).toBe(129990);
    expect(mensalidadeRede(emp, 10)).toBe(129990 + 7 * 103992 + 51996);
    expect(mensalidadeRede(emp, 100)).toBe(129990 + 7 * 103992 + 91 * 51996);
  });

  it("Avançado: a 3ª loja pede a loja adicional; comprada, libera; cancelada, volta ao limite", async () => {
    expect((await novaLoja(2)).status).toBe(201);
    const barrada = await novaLoja(3);
    expect(barrada.status).toBe(403);
    expect(barrada.json.mensagem).toMatch(/loja adicional \(80% do plano, R\$\s?679,92 por mês, com 3 caixas\)/);
    expect((await aviso("purchase_approved", "ped-ad-1")).status).toBe(200);
    expect((await novaLoja(3)).status).toBe(201);
    const uso = (await req("GET", "/v1/plano/uso")).json;
    expect(uso?.lojas_adicionais ?? 1).toBe(1);
    expect((await novaLoja(4)).status).toBe(403);
    await aviso("subscription_canceled", "ped-ad-1");
    expect((await novaLoja(4)).status).toBe(403);
  });
});
