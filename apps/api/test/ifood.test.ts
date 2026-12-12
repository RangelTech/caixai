import { PGlite } from "@electric-sql/pglite";
import { abrirSqliteNode, criarArmazem, gerarDdl, kyselyPglite, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";
import { formaDoIfood } from "../src/rotas/ifood.js";
import { criarSimuladorIfood, type SimuladorIfood } from "../src/servicos/ifoodSimulador.js";

const MERCHANT = "0039f8c0-4494-41c7-bb02-179f128da58e";

describe("forma de pagamento do pedido iFood", () => {
  it("pago online, dinheiro com troco e cartão na entrega", () => {
    const base = { id: "x", orderType: "DELIVERY" as const, createdAt: "", merchant: { id: "m" }, items: [], total: { subTotal: 10, orderAmount: 10 } };
    expect(formaDoIfood({ ...base, payments: { prepaid: 10, pending: 0, methods: [{ value: 10, method: "CREDIT", type: "ONLINE" }] } })).toMatchObject({ forma: "pago" });
    expect(formaDoIfood({ ...base, payments: { prepaid: 0, pending: 10, methods: [{ value: 10, method: "CASH", type: "OFFLINE", cash: { changeFor: 50 } }] } })).toMatchObject({ forma: "dinheiro", troco: 5000 });
    expect(formaDoIfood({ ...base, payments: { prepaid: 0, pending: 10, methods: [{ value: 10, method: "DEBIT", type: "OFFLINE", card: { brand: "ELO" } }] } }).resumo).toBe("Na entrega: Débito ELO");
  });
});

const bancos: Record<string, () => Promise<Armazem>> = {
  SQLite: async () => criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => relogio.t }),
  Postgres: async () => {
    const pgl = new PGlite();
    for (const s of gerarDdl("postgres")) await pgl.exec(s);
    return criarArmazem("postgres", kyselyPglite(pgl), { no: "nuvem", agora: () => relogio.t });
  },
};
const relogio = { t: Date.UTC(2026, 11, 10, 22, 0) };

for (const [nome, fabrica] of Object.entries(bancos)) {
  describe(`iFood no delivery (spec 88 §4) — ${nome}`, () => {
    let a: Armazem;
    let app: AppCaixai;
    let sim: SimuladorIfood;
    let tk = "";
    const req = async (m: string, c: string, corpo?: unknown) => {
      const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
      const t = await r.text();
      return { status: r.status, json: t ? JSON.parse(t) : null };
    };
    const quadro = async () => (await req("GET", "/v1/delivery")).json as { pedido_id: string; coluna: string; total: number; forma_prevista: string }[];
    const ultimo = () => [...sim.pedidos.values()].at(-1)!;
    const pedidoLocal = async (orderId: string) => a.semTenant((tx) => tx.selectFrom("ifood_pedido").selectAll().where("order_id", "=", orderId).executeTakeFirstOrThrow());

    beforeAll(async () => {
      a = await fabrica();
      sim = criarSimuladorIfood(() => relogio.t);
      app = criarApp(a, { permiteCadastro: true, ifood: sim });
      tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Hamburgueria do Zé", nome: "Zé", email: "ze@h.com", senha: "senha-forte-1" }) })).json()).token;
      await req("POST", "/v1/produtos", { codigo: "XBURGER", descricao: "X-Burger", preco: 2200, controla_estoque: false, setor: "cozinha" });
      await req("POST", "/v1/produtos", { codigo: "REFRI", descricao: "Refrigerante lata", preco: 500, controla_estoque: false });
      await req("POST", "/v1/caixa/abrir", { valor_abertura: 0 });
    });
    afterAll(async () => a.fechar());

    it("sem vínculo o ciclo não faz nada; liga a loja ao iFood (padrão: aceite manual com sininho)", async () => {
      expect(await app.ifood.ciclo()).toEqual({ eventos: 0, aplicados: 0, erros: 0 });
      expect((await req("GET", "/v1/ifood/lojas-autorizadas")).json[0]).toMatchObject({ id: MERCHANT, em_uso: false });
      expect((await req("PUT", "/v1/ifood", { merchant_id: MERCHANT, nome: "Restaurante de teste" })).status).toBe(200);
      const v = (await req("GET", "/v1/ifood")).json;
      expect(v).toMatchObject({ ligado: true, vinculo: { aceite: "manual", aceitar_no_limite: true, ativo: true }, status: { aberta: true } });
    });

    it("pedido novo: 404 no começo não perde o evento; depois entra esperando o aceite, fora da cozinha e do quadro", async () => {
      sim.falhar404 = 1;
      const p = sim.novoPedido(MERCHANT);
      const r1 = await app.ifood.ciclo();
      expect(r1).toMatchObject({ eventos: 1, erros: 1 });
      expect(sim.fila).toHaveLength(1); // sem ACK: volta no próximo polling
      const r2 = await app.ifood.ciclo();
      expect(r2).toMatchObject({ aplicados: 1, erros: 0 });
      expect(sim.fila).toHaveLength(0);
      const pend = (await req("GET", "/v1/ifood/pendentes")).json;
      expect(pend.pedidos).toHaveLength(1);
      expect(pend.pedidos[0]).toMatchObject({ numero_ifood: p.displayId, tipo: "DELIVERY", entregador: "MERCHANT", total: 5700 + 799, pagamento: "Pago no iFood", codigo_coleta: "4821" });
      expect(pend.pedidos[0].itens.map((i: { descricao: string }) => i.descricao)).toEqual(["X-Burger (Bacon)", "Refrigerante lata"]);
      // desconto de R$ 5 do iFood rateado: 5600 - 452 e 600 - 48
      expect(pend.pedidos[0].itens.map((i: { total: number }) => i.total)).toEqual([5148, 552]);
      expect(await quadro()).toHaveLength(0);
      expect((await req("GET", "/v1/producao")).json).toHaveLength(0);
    });

    it("evento repetido não duplica o pedido", async () => {
      sim.evento(ultimo().id, "PLACED");
      await app.ifood.ciclo();
      expect((await req("GET", "/v1/ifood/pendentes")).json.pedidos).toHaveLength(1);
    });

    it("aceitar: confirma no iFood, entra no quadro como novo e na cozinha", async () => {
      const p = ultimo();
      const local = await pedidoLocal(p.id);
      expect((await req("POST", `/v1/ifood/pedidos/${local.pedido_id}/aceitar`)).status).toBe(200);
      expect(sim.acoes.at(-1)).toEqual({ orderId: p.id, acao: "confirm" });
      await app.ifood.ciclo(); // chega o CONFIRMED
      expect((await pedidoLocal(p.id))).toMatchObject({ status: "CONFIRMED", aceito_por: "usuario" });
      const q = await quadro();
      expect(q).toHaveLength(1);
      expect(q[0]).toMatchObject({ coluna: "novo", total: 6499, forma_prevista: "pago" });
      const cozinha = (await req("GET", "/v1/producao")).json as { descricao: string }[];
      expect(cozinha.map((x) => x.descricao)).toEqual(["X-Burger (Bacon)"]);
      expect((await req("GET", "/v1/ifood/pendentes")).json.pedidos).toHaveLength(0);
    });

    it("preparo, pronto e saída da loja vão para o iFood na ordem; entregue fatura como pago no iFood", async () => {
      const p = ultimo();
      const { pedido_id } = await pedidoLocal(p.id);
      await req("POST", `/v1/delivery/${pedido_id}/avancar`);
      await app.ifood.ciclo();
      expect(sim.acoes.filter((x) => x.orderId === p.id).map((x) => x.acao)).toEqual(["confirm", "startPreparation"]);
      await req("POST", `/v1/delivery/${pedido_id}/avancar`);
      await app.ifood.ciclo();
      const entregador = (await req("POST", "/v1/entregadores", { nome: "Beto", comissao_tipo: "fixa", comissao_valor: 500 })).json.id;
      expect((await req("POST", `/v1/delivery/${pedido_id}/saiu`, { entregador_id: entregador })).status).toBe(200);
      await app.ifood.ciclo();
      expect(sim.acoes.filter((x) => x.orderId === p.id).map((x) => x.acao)).toEqual(["confirm", "startPreparation", "readyToPickup", "dispatch"]);
      const ent = await req("POST", `/v1/delivery/${pedido_id}/entregue`, {});
      expect(ent.status, JSON.stringify(ent.json)).toBe(200);
      expect(ent.json.total).toBe(6499);
      sim.evento(p.id, "CONCLUDED");
      await app.ifood.ciclo();
      expect((await pedidoLocal(p.id)).status).toBe("CONCLUDED");
    });

    it("taxa adicional do iFood (additionalFees) não estoura a venda no entregue pago no iFood (pedido de teste real)", async () => {
      const p = sim.novoPedido(MERCHANT, {
        items: [
          { name: "PRODUTO 1", externalCode: "P1", quantity: 1, unitPrice: 5, totalPrice: 5 },
          { name: "PRODUTO 2 (COMBO)", externalCode: "P2", quantity: 1, unitPrice: 16, totalPrice: 16 },
        ],
        total: { subTotal: 21, deliveryFee: 5, benefits: 0, orderAmount: 27, additionalFees: 1 },
        payments: { prepaid: 27, pending: 0, methods: [{ value: 27, method: "CREDIT", type: "ONLINE", card: { brand: "VISA" } }] },
      });
      await app.ifood.ciclo();
      const { pedido_id } = await pedidoLocal(p.id);
      expect((await req("POST", `/v1/ifood/pedidos/${pedido_id}/aceitar`)).status).toBe(200);
      await app.ifood.ciclo();
      await req("POST", `/v1/delivery/${pedido_id}/avancar`);
      await req("POST", `/v1/delivery/${pedido_id}/avancar`);
      const entregador = (await req("POST", "/v1/entregadores", { nome: "Carla", comissao_tipo: "fixa", comissao_valor: 500 })).json.id;
      expect((await req("POST", `/v1/delivery/${pedido_id}/saiu`, { entregador_id: entregador })).status).toBe(200);
      const ent = await req("POST", `/v1/delivery/${pedido_id}/entregue`, {});
      expect(ent.status, JSON.stringify(ent.json)).toBe(200);
      expect(ent.json.total).toBe(2600); // itens 21 + entrega 5; a taxa adicional fica com o iFood
    });

    it("aceite automático: confirma assim que chega e vai direto para a cozinha", async () => {
      await req("PUT", "/v1/ifood", { merchant_id: MERCHANT, aceite: "automatico" });
      const p = sim.novoPedido(MERCHANT, { payments: { prepaid: 0, pending: 64.99, methods: [{ value: 64.99, method: "CASH", type: "OFFLINE", cash: { changeFor: 100 } }] } });
      await app.ifood.ciclo();
      expect(sim.acoes.at(-1)).toEqual({ orderId: p.id, acao: "confirm" });
      expect(await pedidoLocal(p.id)).toMatchObject({ aceito_por: "automatico" });
      const q = (await quadro()).find((x) => x.coluna === "novo")!;
      expect(q).toMatchObject({ forma_prevista: "dinheiro" });
    });

    it("manual sem ninguém aceitar: aceita sozinho 30 s antes dos 8 min; desligado, não aceita", async () => {
      await req("PUT", "/v1/ifood", { merchant_id: MERCHANT, aceite: "manual" });
      const p = sim.novoPedido(MERCHANT);
      await app.ifood.ciclo();
      relogio.t += 7 * 60_000;
      await app.ifood.ciclo();
      expect((await pedidoLocal(p.id)).aceito_em).toBeNull();
      relogio.t += 35_000;
      await app.ifood.ciclo();
      expect(await pedidoLocal(p.id)).toMatchObject({ aceito_por: "limite" });

      await req("PUT", "/v1/ifood", { merchant_id: MERCHANT, aceite: "manual", aceitar_no_limite: false });
      const p2 = sim.novoPedido(MERCHANT);
      await app.ifood.ciclo();
      relogio.t += 8 * 60_000;
      await app.ifood.ciclo();
      expect((await pedidoLocal(p2.id)).aceito_em).toBeNull();
    });

    it("recusar com motivo do iFood: cancela aqui só quando o iFood confirma; cancelamento recusado avisa", async () => {
      const p = sim.novoPedido(MERCHANT);
      await app.ifood.ciclo();
      const { pedido_id } = await pedidoLocal(p.id);
      const motivos = (await req("GET", `/v1/ifood/pedidos/${pedido_id}/motivos`)).json;
      expect(motivos[0]).toMatchObject({ cancelCodeId: "501" });
      sim.recusarCancelamento = true;
      await req("POST", `/v1/ifood/pedidos/${pedido_id}/cancelar`, { codigo: "503", motivo: "Item indisponível" });
      await app.ifood.ciclo();
      expect((await pedidoLocal(p.id)).erro).toContain("não aceitou o cancelamento");
      await req("POST", `/v1/ifood/pedidos/${pedido_id}/cancelar`, { codigo: "503", motivo: "Item indisponível" });
      await app.ifood.ciclo();
      expect((await pedidoLocal(p.id)).status).toBe("CANCELLED");
      const ped = await a.semTenant((tx) => tx.selectFrom("pedido").select(["status", "observacao"]).where("id", "=", pedido_id).executeTakeFirstOrThrow());
      expect(ped).toEqual({ status: "cancelado", observacao: "Cancelado no iFood: Item indisponível" });
    });

    it("entregador do iFood: pronto avisa o iFood e a saída vem de lá; item sem cadastro entra como Item do iFood", async () => {
      await req("PUT", "/v1/ifood", { merchant_id: MERCHANT, aceite: "automatico" });
      const p = sim.novoPedido(MERCHANT, {
        delivery: { deliveredBy: "IFOOD", pickupCode: "7777", deliveryAddress: { formattedAddress: "Rua A, 1", neighborhood: "Centro" } },
        items: [{ name: "Açaí 500 ml", externalCode: "NAO-EXISTE", quantity: 1, unitPrice: 20, totalPrice: 20 }],
        total: { subTotal: 20, deliveryFee: 0, benefits: 0, orderAmount: 20 },
      });
      await app.ifood.ciclo();
      const { pedido_id } = await pedidoLocal(p.id);
      const itens = await a.semTenant((tx) => tx.selectFrom("pedido_item as i").innerJoin("produto as p", "p.id", "i.produto_id").select(["i.descricao", "i.total", "p.codigo"]).where("i.pedido_id", "=", pedido_id).execute());
      expect(itens).toEqual([{ descricao: "Açaí 500 ml", total: 2000, codigo: "IFOOD-ITEM" }]);
      await req("POST", `/v1/delivery/${pedido_id}/avancar`);
      await req("POST", `/v1/delivery/${pedido_id}/avancar`);
      await app.ifood.ciclo();
      expect(sim.acoes.filter((x) => x.orderId === p.id).map((x) => x.acao)).toEqual(["confirm", "startPreparation", "readyToPickup"]);
      sim.evento(p.id, "DISPATCHED");
      await app.ifood.ciclo();
      expect((await quadro()).find((x) => x.pedido_id === pedido_id)!.coluna).toBe("em_rota");
      expect(sim.acoes.filter((x) => x.orderId === p.id).map((x) => x.acao)).not.toContain("dispatch");
    });

    it("retirada (TAKEOUT): pronto avisa o iFood, sem saída para entrega; o cliente retirou e o pedido fecha como entregue", async () => {
      await req("PUT", "/v1/ifood", { merchant_id: MERCHANT, aceite: "automatico" });
      const p = sim.novoPedido(MERCHANT, { orderType: "TAKEOUT", delivery: { pickupCode: "4821" } as never });
      await app.ifood.ciclo();
      const { pedido_id } = await pedidoLocal(p.id);
      await req("POST", `/v1/delivery/${pedido_id}/avancar`);
      await req("POST", `/v1/delivery/${pedido_id}/avancar`);
      await app.ifood.ciclo();
      expect(sim.acoes.filter((x) => x.orderId === p.id).map((x) => x.acao)).toEqual(["confirm", "startPreparation", "readyToPickup"]);
      const pronto = (await quadro()).find((x) => x.pedido_id === pedido_id)!;
      expect(pronto.coluna).toBe("pronto");
      // o cliente retirou no balcão: fecha direto do "pronto" (sem passar por "em rota"), pago no iFood
      const r = await req("POST", `/v1/delivery/${pedido_id}/entregue`, { forma: "pago" });
      expect(r.status, JSON.stringify(r.json)).toBe(200);
      const ped = await a.semTenant((tx) => tx.selectFrom("pedido").select(["status", "venda_id"]).where("id", "=", pedido_id).executeTakeFirstOrThrow());
      expect(ped.status).toBe("entregue");
      expect(ped.venda_id).toBeTruthy();
      sim.evento(p.id, "CONCLUDED");
      await app.ifood.ciclo();
      expect(sim.acoes.filter((x) => x.orderId === p.id).map((x) => x.acao)).not.toContain("dispatch");
    });

    it("cardápio: envia o marcado com categoria e adicionais (ids UUID v4), reenvio mantém ids, desmarcado é pausado", async () => {
      const cat = (await req("POST", "/v1/categorias", { nome: "Lanches" })).json.id;
      const xb = (await req("GET", "/v1/produtos?q=X-Burger")).json;
      const id = (Array.isArray(xb) ? xb : xb.itens ?? xb.produtos)[0].id;
      await req("PATCH", `/v1/produtos/${id}`, { no_ifood: true, categoria_id: cat });
      await req("PUT", `/v1/produtos/${id}/adicionais`, { adicionais: [{ nome: "Bacon", preco: 300 }, { nome: "Cheddar", preco: 400 }] });
      expect((await req("GET", "/v1/ifood/cardapio")).json).toMatchObject([{ descricao: "X-Burger", situacao: "nao_enviado" }]);
      const r = await req("POST", "/v1/ifood/cardapio/enviar", {});
      expect(r.json, JSON.stringify(r.json)).toMatchObject({ enviados: 1, pausados: 0, erros: [] });
      expect(sim.cardapio.categorias.map((x) => x.name)).toEqual(["Lanches"]);
      const [it1] = [...sim.cardapio.itens.values()];
      expect(it1!.item).toMatchObject({ externalCode: "XBURGER", status: "AVAILABLE", price: { value: 22 } });
      expect(it1!.optionGroups[0]).toMatchObject({ name: "Adicionais", optionGroupType: "OFFER_UNIT" });
      expect(it1!.options.map((o) => o.price.value)).toEqual([3, 4]);
      expect((await req("GET", "/v1/ifood/cardapio")).json[0].situacao).toBe("no_ar");
      // preço mudou: desatualizado até reenviar, e o reenvio usa os mesmos ids
      await req("PATCH", `/v1/produtos/${id}`, { preco: 2400 });
      expect((await req("GET", "/v1/ifood/cardapio")).json[0].situacao).toBe("desatualizado");
      await req("POST", "/v1/ifood/cardapio/enviar", {});
      expect(sim.cardapio.itens.size).toBe(1);
      expect(sim.cardapio.itens.get(it1!.item.id)!.item.price.value).toBe(24);
      expect(sim.cardapio.categorias).toHaveLength(1);
      // desmarcou: pausa lá
      await req("PATCH", `/v1/produtos/${id}`, { no_ifood: false });
      expect((await req("POST", "/v1/ifood/cardapio/enviar", {})).json).toMatchObject({ enviados: 0, pausados: 1 });
      expect(sim.cardapio.itens.get(it1!.item.id)!.item.status).toBe("UNAVAILABLE");
      await req("PATCH", `/v1/produtos/${id}`, { no_ifood: true });
      await req("POST", "/v1/ifood/cardapio/enviar", {});
      expect(sim.cardapio.itens.get(it1!.item.id)!.item.status).toBe("AVAILABLE");
    });

    it("loja do iFood ligada a outra empresa é recusada", async () => {
      const outro = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Outra", nome: "Ana", email: "ana@o.com", senha: "senha-forte-1" }) })).json()).token;
      const r = await app.request("/v1/ifood", { method: "PUT", headers: { "content-type": "application/json", authorization: `Bearer ${outro}` }, body: JSON.stringify({ merchant_id: MERCHANT }) });
      expect((await r.json()).erro).toBe("merchant_em_uso");
    });
  });
}
