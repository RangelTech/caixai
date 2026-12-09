/**
 * iFood simulado (spec 88 §4.5): mesmos contratos do cliente real, em memória. Usado nos testes e no servidor de
 * desenvolvimento (CAIXAI_IFOOD_SIMULADOR=1) para gerar pedidos de teste sem a loja real.
 * Simula o que costuma dar errado: 404 no primeiro GET do pedido, evento repetido, cancelamento recusado.
 */
import type { ClienteIfood, EventoIfood, ItemCatalogoIfood, MotivoCancelamentoIfood, PedidoIfood } from "./ifood.js";

export interface SimuladorIfood extends ClienteIfood {
  /** Lojas que "autorizaram" o app. */
  lojasAutorizadas: { id: string; name: string }[];
  pedidos: Map<string, PedidoIfood & { status: string }>;
  fila: EventoIfood[];
  /** Ações recebidas (confirm, readyToPickup...), para os testes conferirem. */
  acoes: { orderId: string; acao: string }[];
  /** Próximos GETs de pedido devolvem 404 (o iFood às vezes demora a publicar o pedido). */
  falhar404: number;
  /** O próximo pedido de cancelamento falha (evento CANCELLATION_REQUEST_FAILED). */
  recusarCancelamento: boolean;
  novoPedido(merchantId: string, p?: Partial<PedidoIfood>): PedidoIfood;
  /** Cardápio recebido: categorias e itens por id, com a situação. */
  cardapio: { categorias: { id: string; name: string }[]; itens: Map<string, ItemCatalogoIfood> };
  evento(orderId: string, fullCode: string): void;
}

let seq = 0;
const id = (p: string) => `${p}-${Date.now().toString(36)}-${(++seq).toString(36)}`;

export function criarSimuladorIfood(agora: () => number = Date.now): SimuladorIfood {
  const sim: SimuladorIfood = {
    lojasAutorizadas: [{ id: "0039f8c0-4494-41c7-bb02-179f128da58e", name: "Restaurante de teste" }],
    pedidos: new Map(),
    fila: [],
    acoes: [],
    falhar404: 0,
    recusarCancelamento: false,
    cardapio: { categorias: [], itens: new Map() },

    novoPedido(merchantId, p = {}) {
      const orderId = p.id ?? id("ord");
      const ped: PedidoIfood & { status: string } = {
        id: orderId,
        displayId: p.displayId ?? String(1000 + (seq % 9000)),
        orderType: p.orderType ?? "DELIVERY",
        orderTiming: "IMMEDIATE",
        createdAt: new Date(agora()).toISOString(),
        merchant: { id: merchantId, name: "Restaurante de teste" },
        customer: p.customer ?? { name: "Cliente Teste iFood", documentNumber: null, phone: { number: "0800 705 0000", localizer: "12345678" } },
        items: p.items ?? [
          { name: "X-Burger", externalCode: "XBURGER", quantity: 2, unitPrice: 25, optionsPrice: 3, totalPrice: 56, observations: "sem cebola", options: [{ name: "Bacon", quantity: 1, unitPrice: 3 }] },
          { name: "Refrigerante lata", externalCode: "REFRI", quantity: 1, unitPrice: 6, totalPrice: 6 },
        ],
        total: p.total ?? { subTotal: 62, deliveryFee: 7.99, benefits: 5, orderAmount: 64.99, additionalFees: 0 },
        payments: p.payments ?? { prepaid: 64.99, pending: 0, methods: [{ value: 64.99, method: "CREDIT", type: "ONLINE", card: { brand: "VISA" } }] },
        delivery: p.delivery ?? { mode: "DEFAULT", deliveredBy: "MERCHANT", pickupCode: "4821", deliveryAddress: { formattedAddress: "Ramal Bujari, 100", neighborhood: "Centro", postalCode: "69900000", city: "Rio Branco", state: "AC", complement: "Casa azul" } },
        status: "PLACED",
        ...(p.extraInfo ? { extraInfo: p.extraInfo } : {}),
      };
      sim.pedidos.set(orderId, ped);
      sim.evento(orderId, "PLACED");
      return ped;
    },

    evento(orderId, fullCode) {
      const p = sim.pedidos.get(orderId);
      sim.fila.push({ id: id("evt"), code: fullCode.slice(0, 3), fullCode, orderId, merchantId: p?.merchant.id ?? "", createdAt: new Date(agora()).toISOString() });
    },

    async polling(merchants) {
      return sim.fila.filter((e) => !merchants.length || merchants.includes(e.merchantId)).slice(0, 100);
    },
    async ack(ids) {
      sim.fila = sim.fila.filter((e) => !ids.includes(e.id));
    },
    async pedido(orderId) {
      if (sim.falhar404 > 0) {
        sim.falhar404--;
        return null;
      }
      const p = sim.pedidos.get(orderId);
      if (!p) return null;
      const { status: _s, ...resto } = p;
      return resto;
    },
    async acao(orderId, acao) {
      const p = sim.pedidos.get(orderId);
      if (!p) throw new Error("pedido inexistente no iFood");
      sim.acoes.push({ orderId, acao });
      const novo = { confirm: "CONFIRMED", startPreparation: "PREPARATION_STARTED", readyToPickup: "READY_TO_PICKUP", dispatch: "DISPATCHED" }[acao];
      if (acao === "confirm" && p.status !== "PLACED") return;
      p.status = novo === "PREPARATION_STARTED" ? p.status : novo;
      sim.evento(orderId, novo);
    },
    async motivosCancelamento(): Promise<MotivoCancelamentoIfood[]> {
      return [
        { cancelCodeId: "501", description: "Problemas de sistema" },
        { cancelCodeId: "503", description: "Item indisponível" },
        { cancelCodeId: "506", description: "Restaurante fechado" },
        { cancelCodeId: "509", description: "Problema com o entregador" },
      ];
    },
    async cancelar(orderId) {
      const p = sim.pedidos.get(orderId);
      if (!p) throw new Error("pedido inexistente no iFood");
      sim.acoes.push({ orderId, acao: "requestCancellation" });
      if (sim.recusarCancelamento) {
        sim.recusarCancelamento = false;
        sim.evento(orderId, "CANCELLATION_REQUEST_FAILED");
        return;
      }
      p.status = "CANCELLED";
      sim.evento(orderId, "CANCELLED");
    },
    async lojas() {
      return sim.lojasAutorizadas;
    },
    async catalogos() {
      return [{ catalogId: "cat-sim", context: ["DEFAULT"] }];
    },
    async categorias() {
      return sim.cardapio.categorias;
    },
    async criarCategoria(_m, _c, nome) {
      const c = { id: crypto.randomUUID(), name: nome };
      sim.cardapio.categorias.push(c);
      return c.id;
    },
    async gravarItem(_m, corpo) {
      const v4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
      for (const x of [corpo.item.id, ...corpo.products.map((p) => p.id), ...corpo.optionGroups.map((g) => g.id), ...corpo.options.map((o) => o.id)]) if (!v4.test(x)) throw new Error(`iFood respondeu 404: id fora do UUID v4 (${x})`);
      if (!corpo.products.some((p) => p.id === corpo.item.productId)) throw new Error("iFood respondeu 400: item.productId não é um dos products");
      if (!sim.cardapio.categorias.some((c) => c.id === corpo.item.categoryId)) throw new Error("iFood respondeu 404: categoria inexistente");
      sim.cardapio.itens.set(corpo.item.id, structuredClone(corpo));
    },
    async statusItem(_m, itemId, disponivel) {
      const it = sim.cardapio.itens.get(itemId);
      if (!it) throw new Error("iFood respondeu 404: item inexistente");
      it.item.status = disponivel ? "AVAILABLE" : "UNAVAILABLE";
    },
    async statusLoja() {
      return { aberta: true, mensagem: "Loja aberta" };
    },
  };
  return sim;
}
