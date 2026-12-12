// Spec 88 §8.4 / 97 §1.3: iFood no servidor exclusivo por repasse da central (a chave do iFood nunca sai da central).
import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { uuidv7 } from "@caixai/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";
import { sha256 } from "../src/servicos/exclusivo.js";
import { criarClienteRepasse } from "../src/servicos/ifoodRepasse.js";
import { criarSimuladorIfood, type SimuladorIfood } from "../src/servicos/ifoodSimulador.js";

const LOJA_A = "0039f8c0-4494-41c7-bb02-179f128da58e";
const LOJA_B = "11111111-2222-4333-8444-555555555555";
const relogio = { t: Date.UTC(2026, 11, 12, 20, 0) };
const banco = async () => criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "n", agora: () => relogio.t });

let central: AppCaixai, centralArm: Armazem, sim: SimuladorIfood;
type Exc = { a: Armazem; app: AppCaixai; tk: string; chave: string };
let ex1: Exc, ex2: Exc;
let tkCentral = "";

const chamar = async (app: AppCaixai, tk: string, m: string, c: string, corpo?: unknown) => {
  const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
  const t = await r.text();
  return { status: r.status, json: t ? JSON.parse(t) : null };
};
async function exclusivo(nome: string): Promise<Exc> {
  const chave = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("");
  const agora = relogio.t;
  await centralArm.semTenant((tx) =>
    tx.insertInto("servidor_exclusivo").values({ id: uuidv7(), subdominio: nome, email: `${nome}@x.com`, nome, telefone: null, plano: "pro", pedido: null, status: "pronto", cobranca: "ativa", contabo_id: null, nome_maquina: nome, ip: null, endereco: null, token_hash: sha256(chave), versao: null, ultimo_erro: null, valido_ate: agora + 9e9, criado_em: agora, atualizado_em: agora, pronto_em: agora, suspenso_em: null } as never).execute(),
  );
  const f = (async (url: string, init?: RequestInit) => central.request(url.replace("http://central.test", ""), init)) as unknown as typeof fetch;
  const a = await banco();
  const app = criarApp(a, { permiteCadastro: true, ifood: criarClienteRepasse({ url: "http://central.test", chave, fetch: f }) });
  const tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: `Loja ${nome}`, nome: "Dono", email: `dono@${nome}.com`, senha: "senha-forte-1" }) })).json()).token;
  await chamar(app, tk, "POST", "/v1/produtos", { codigo: "XBURGER", descricao: "X-Burger", preco: 2200, controla_estoque: false });
  await chamar(app, tk, "POST", "/v1/caixa/abrir", { valor_abertura: 0 });
  return { a, app, tk, chave };
}

beforeAll(async () => {
  centralArm = await banco();
  sim = criarSimuladorIfood(() => relogio.t);
  sim.lojasAutorizadas.push({ id: LOJA_B, name: "Lanchonete B" });
  central = criarApp(centralArm, { permiteCadastro: true, ifood: sim });
  tkCentral = (await (await central.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Cliente da nuvem", nome: "Ana", email: "ana@n.com", senha: "senha-forte-1" }) })).json()).token;
  ex1 = await exclusivo("ex1");
  ex2 = await exclusivo("ex2");
});
afterAll(async () => Promise.all([centralArm.fechar(), ex1.a.fechar(), ex2.a.fechar()]));

describe("iFood em servidor exclusivo (repasse da central)", () => {
  it("chave errada é recusada; o exclusivo reserva a loja e ninguém mais pega", async () => {
    expect((await central.request("/v1/exclusivo/ifood", { method: "POST", headers: { authorization: `Bearer ${"0".repeat(64)}`, "content-type": "application/json" }, body: JSON.stringify({ metodo: "lojas" }) })).status).toBe(401);
    expect((await chamar(ex1.app, ex1.tk, "GET", "/v1/ifood/lojas-autorizadas")).json.map((l: { id: string }) => l.id).sort()).toEqual([LOJA_A, LOJA_B].sort());
    expect((await chamar(ex1.app, ex1.tk, "PUT", "/v1/ifood", { merchant_id: LOJA_A, aceite: "automatico" })).status).toBe(200);
    expect((await chamar(ex2.app, ex2.tk, "PUT", "/v1/ifood", { merchant_id: LOJA_A })).json.erro).toBe("merchant_em_uso");
    expect((await chamar(central, tkCentral, "PUT", "/v1/ifood", { merchant_id: LOJA_A })).json.erro).toBe("merchant_em_uso");
    // a lista do outro exclusivo não mostra a loja reservada
    expect((await chamar(ex2.app, ex2.tk, "GET", "/v1/ifood/lojas-autorizadas")).json.map((l: { id: string }) => l.id)).toEqual([LOJA_B]);
    expect((await chamar(ex2.app, ex2.tk, "PUT", "/v1/ifood", { merchant_id: LOJA_B, aceite: "automatico" })).status).toBe(200);
  });

  it("pedido da loja A chega só no exclusivo 1, que aceita e avança pelo repasse; o 2 não mexe no pedido do 1", async () => {
    const p = sim.novoPedido(LOJA_A, { items: [{ name: "X-Burger", externalCode: "XBURGER", quantity: 1, unitPrice: 22, totalPrice: 22 }], total: { subTotal: 22, deliveryFee: 0, benefits: 0, orderAmount: 22 } });
    expect((await ex2.app.ifood.ciclo()).eventos).toBe(0);
    const r = await ex1.app.ifood.ciclo();
    expect(r.eventos).toBeGreaterThan(0);
    const local = await ex1.a.semTenant((tx) => tx.selectFrom("ifood_pedido").select(["pedido_id", "status"]).where("order_id", "=", p.id).executeTakeFirstOrThrow());
    await chamar(ex1.app, ex1.tk, "POST", `/v1/delivery/${local.pedido_id}/avancar`);
    await ex1.app.ifood.ciclo();
    expect(sim.acoes.filter((x) => x.orderId === p.id).map((x) => x.acao)).toEqual(["confirm", "startPreparation"]);
    // o exclusivo 2 nunca recebe evento da loja A, e o 1 confirma (ack) os dele: a fila da loja A esvazia
    expect((await ex2.app.ifood.ciclo()).eventos).toBe(0);
    await ex1.app.ifood.ciclo();
    expect(sim.fila.filter((e) => e.merchantId === LOJA_A)).toHaveLength(0);
  });
  it("o exclusivo 2 não age em pedido nem em loja do 1, nem chamando a central direto com a chave dele", async () => {
    const p = [...sim.pedidos.values()].find((x) => x.merchant.id === LOJA_A)!;
    const repasse = (metodo: string, args: unknown[]) =>
      central.request("/v1/exclusivo/ifood", { method: "POST", headers: { authorization: `Bearer ${ex2.chave}`, "content-type": "application/json" }, body: JSON.stringify({ metodo, args }) });
    const antes = sim.acoes.length;
    expect((await repasse("acao", [p.id, "dispatch"])).status).toBe(403);
    expect((await repasse("cancelar", [p.id, "501", "teste"])).status).toBe(403);
    expect((await repasse("pedido", [p.id])).status).toBe(403);
    expect((await repasse("statusLoja", [LOJA_A])).status).toBe(403);
    expect(sim.acoes.length).toBe(antes);
    // polling pedindo a loja do outro não devolve nada
    sim.novoPedido(LOJA_A, {});
    expect((await (await repasse("polling", [[LOJA_A]])).json()).valor).toEqual([]);
    // método fora da lista é recusado
    expect((await repasse("token", [])).status).toBe(400);
  });
});
