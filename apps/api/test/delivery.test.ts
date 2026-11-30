import { PGlite } from "@electric-sql/pglite";
import { abrirSqliteNode, criarArmazem, gerarDdl, kyselyPglite, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";
import { comissaoEntrega, sugerirRota } from "../src/rotas/delivery.js";

const AGORA = Date.UTC(2026, 10, 27, 22, 0); // 19h em Brasília
const bancos: Record<string, () => Promise<Armazem>> = {
  SQLite: async () => criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => AGORA }),
  Postgres: async () => {
    const pgl = new PGlite();
    for (const s of gerarDdl("postgres")) await pgl.exec(s);
    return criarArmazem("postgres", kyselyPglite(pgl), { no: "nuvem", agora: () => AGORA });
  },
};

describe("funções do delivery", () => {
  it("comissão fixa ou percentual da taxa", () => {
    expect(comissaoEntrega(800, "fixa", 500)).toBe(500);
    expect(comissaoEntrega(800, "percentual", 5000)).toBe(400);
  });
  it("rota agrupa por bairro (o mais cheio primeiro) e monta o link do mapa", () => {
    const r = sugerirRota(
      [
        { bairro: "Centro", endereco: "Rua A, 1" },
        { bairro: "Setor Bueno", endereco: "Rua B, 2" },
        { bairro: "Setor Bueno", endereco: "Rua C, 3" },
      ],
      "Av. Goiás, 100, Goiânia",
    );
    expect(r.grupos.map((g) => g.bairro)).toEqual(["Setor Bueno", "Centro"]);
    const u = new URL(r.mapa!);
    expect(u.searchParams.get("origin")).toBe("Av. Goiás, 100, Goiânia");
    expect(u.searchParams.get("destination")).toBe("Rua A, 1, Centro");
    expect(u.searchParams.get("waypoints")).toBe("Rua B, 2, Setor Bueno|Rua C, 3, Setor Bueno");
    expect(sugerirRota([], null).mapa).toBeNull();
  });
});

for (const [nome, fabrica] of Object.entries(bancos)) {
  describe(`delivery (${nome})`, () => {
    let a: Armazem;
    let app: AppCaixai;
    let tk: string;
    let xburguer: string;
    let refri: string;
    let lanche: string;
    let motoboy: string;
    const req = async (m: string, c: string, corpo?: unknown, t: string | null = tk) => {
      const r = await app.request(c, { method: m, headers: { "content-type": "application/json", ...(t ? { authorization: `Bearer ${t}` } : {}) }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
      const txt = await r.text();
      return { status: r.status, json: txt ? JSON.parse(txt) : null };
    };
    const pedidos: { pedido_id: string; token: string }[] = [];

    beforeAll(async () => {
      a = await fabrica();
      app = criarApp(a, { permiteCadastro: true });
      tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Lanchonete do Zé", nome: "Zé", email: "ze@l.com", senha: "senha-forte-1" }) })).json()).token;
      xburguer = (await req("POST", "/v1/produtos", { descricao: "X-Burguer", preco: 2500, controla_estoque: false })).json.id;
      refri = (await req("POST", "/v1/produtos", { descricao: "Refrigerante", preco: 700, controla_estoque: false })).json.id;
      lanche = (await req("POST", "/v1/produtos", { descricao: "X-Salada", preco: 3000, controla_estoque: false, setor: "cozinha" })).json.id;
      await req("POST", "/v1/caixa/abrir", { valor_abertura: 0 });
    });
    afterAll(async () => a.fechar());

    it("bairros com taxa e entregador com comissão", async () => {
      expect((await req("PUT", "/v1/delivery/bairros", { bairros: [{ bairro: "Centro", taxa: 500 }, { bairro: "centro", taxa: 600 }] })).json.erro).toBe("bairro_repetido");
      expect((await req("PUT", "/v1/delivery/bairros", { bairros: [{ bairro: "Centro", taxa: 500 }, { bairro: "Setor Bueno", taxa: 800 }] })).status).toBe(200);
      expect((await req("GET", "/v1/delivery/bairros")).json).toEqual([
        { bairro: "Centro", taxa: 500 },
        { bairro: "Setor Bueno", taxa: 800 },
      ]);
      motoboy = (await req("POST", "/v1/entregadores", { nome: "Carlos Moto", telefone: "62988887777", comissao_tipo: "percentual", comissao_valor: 5000 })).json.id;
      expect((await req("GET", "/v1/entregadores")).json[0]).toMatchObject({ nome: "Carlos Moto", ativo: true });
    });

    it("pedido de delivery: taxa do bairro, link de acompanhamento", async () => {
      expect((await req("POST", "/v1/delivery", { nome: "Ana", endereco: "x", bairro: "Centro", itens: [{ produto_id: xburguer, quantidade: 1000 }] })).status).toBe(422);
      const r = await req("POST", "/v1/delivery", { nome: "Ana Paula", telefone: "62999990000", endereco: "Rua 10, 200, ap 3", bairro: "setor bueno", itens: [{ produto_id: xburguer, quantidade: 2000 }, { produto_id: refri, quantidade: 1000 }], forma_prevista: "dinheiro", troco_para: 10000 });
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      expect(r.json).toMatchObject({ numero: 1, taxa: 800, total: 6500, taxa_conhecida: true });
      pedidos.push(r.json);
      const r2 = await req("POST", "/v1/delivery", { nome: "Bruno", endereco: "Av. Goiás, 50", bairro: "Bairro Novo", itens: [{ produto_id: refri, quantidade: 2000 }], forma_prevista: "pix" });
      expect(r2.json).toMatchObject({ taxa: 0, taxa_conhecida: false });
      pedidos.push(r2.json);
      const pub = await req("GET", `/v1/publico/entregas/${r.json.token}`, undefined, null);
      expect(pub.json).toMatchObject({ loja: expect.any(String), numero: 1, cliente: "Ana", etapa: "recebido", total: 6500 });
      expect(pub.json.itens).toHaveLength(2);
      expect((await req("GET", "/v1/publico/entregas/naoexistenaoexiste", undefined, null)).status).toBe(404);
    });

    it("quadro por etapa: novo -> preparando -> pronto -> em rota -> entregue (fatura com a taxa)", async () => {
      const id = pedidos[0]!.pedido_id;
      let q = (await req("GET", "/v1/delivery")).json;
      expect(q.map((x: { coluna: string }) => x.coluna)).toEqual(["novo", "novo"]);
      expect(q[0].observacao).toContain("Troco para R$ 100,00");
      expect((await req("POST", `/v1/delivery/${id}/saiu`, { entregador_id: motoboy })).json.erro).toBe("nao_pronto");
      expect((await req("POST", `/v1/delivery/${id}/avancar`)).json.status).toBe("em_separacao");
      expect((await req("POST", `/v1/delivery/${id}/avancar`)).json.status).toBe("pronto");
      expect((await req("POST", `/v1/delivery/${id}/avancar`)).json.erro).toBe("transicao_invalida");
      const rota = (await req("GET", "/v1/delivery/rota")).json;
      expect(rota.grupos).toHaveLength(1);
      expect(rota.mapa).toContain("google.com/maps/dir");
      expect((await req("POST", `/v1/delivery/${id}/entregue`, { forma: "dinheiro" })).json.erro).toBe("nao_saiu");
      expect((await req("POST", `/v1/delivery/${id}/saiu`, { entregador_id: motoboy })).json.etapa).toBe("em_rota");
      expect((await req("GET", `/v1/publico/entregas/${pedidos[0]!.token}`, undefined, null)).json).toMatchObject({ etapa: "a_caminho", entregador: "Carlos" });
      const ent = await req("POST", `/v1/delivery/${id}/entregue`, { forma: "dinheiro" });
      expect(ent.json, JSON.stringify(ent.json)).toMatchObject({ etapa: "entregue", total: 6500 });
      const p = (await req("GET", `/v1/pedidos/${id}`)).json;
      expect(p.status).toBe("entregue");
      const venda = (await req("GET", `/v1/vendas/${p.venda_id}`)).json;
      expect(venda.total).toBe(6500);
      expect(venda.itens.map((i: { descricao: string }) => i.descricao)).toContain("Taxa de entrega");
      q = (await req("GET", "/v1/delivery")).json;
      expect(q.find((x: { pedido_id: string }) => x.pedido_id === id).coluna).toBe("entregue");
    });

    it("delivery com adicional: preço e nome somados no pedido", async () => {
      await req("PUT", `/v1/produtos/${xburguer}/adicionais`, { adicionais: [{ nome: "Bacon", preco: 400 }] });
      const ad = (await req("GET", `/v1/produtos/${xburguer}/adicionais`)).json[0].id;
      const r = await req("POST", "/v1/delivery", { nome: "Caio", endereco: "Rua 2, 30", bairro: "Centro", itens: [{ produto_id: xburguer, quantidade: 1000, adicionais: [ad] }] });
      expect(r.json).toMatchObject({ total: 2900 + 500, taxa: 500 });
      const p = (await req("GET", `/v1/pedidos/${r.json.pedido_id}`)).json;
      expect(p.itens[0]).toMatchObject({ descricao: "X-Burguer + Bacon", preco_unitario: 2900 });
      await req("POST", `/v1/delivery/${r.json.pedido_id}/cancelar`, { motivo: "teste de adicional" });
    });

    it("cardápio de delivery pelo link: cliente pede de casa, só bairro atendido, cai no quadro", async () => {
      expect((await req("GET", "/v1/delivery/link")).json.token).toBeNull();
      const tok = (await req("POST", "/v1/delivery/link", { ligado: true })).json.token as string;
      const pub = await req("GET", `/v1/publico/delivery/${tok}`, undefined, null);
      expect(pub.json.loja).toBe("Lanchonete do Zé");
      expect(pub.json.bairros.map((b: { bairro: string }) => b.bairro)).toEqual(["Centro", "Setor Bueno"]);
      expect(pub.json.cardapio.flatMap((g: { produtos: unknown[] }) => g.produtos).length).toBeGreaterThanOrEqual(2);
      const base = { nome: "Lia", telefone: "(62) 99888-7766", endereco: "Rua 5, 12", itens: [{ produto_id: refri, quantidade: 2000, obs: "bem gelado" }], forma_prevista: "pix" };
      expect((await req("POST", `/v1/publico/delivery/${tok}/pedido`, { ...base, bairro: "Jardim Longe" }, null)).json.erro).toBe("bairro_fora");
      expect((await req("POST", `/v1/publico/delivery/${tok}/pedido`, { ...base, telefone: "123", bairro: "Centro" }, null)).status).toBe(422);
      const r = await req("POST", `/v1/publico/delivery/${tok}/pedido`, { ...base, bairro: "centro" }, null);
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      expect(r.json).toMatchObject({ total: 1400 + 500, taxa: 500 });
      expect((await req("GET", `/v1/publico/entregas/${r.json.acompanhar}`, undefined, null)).json.etapa).toBe("recebido");
      const card = (await req("GET", "/v1/delivery")).json.find((x: { numero: number }) => x.numero === r.json.numero);
      expect(card).toMatchObject({ coluna: "novo", nome: "Lia", forma_prevista: "pix" });
      expect(card.observacao).toContain("Pedido pelo site");
      expect(card.observacao).toContain("bem gelado");
      // trocar o link desliga o antigo
      const novo = (await req("POST", "/v1/delivery/link", { ligado: true })).json.token;
      expect(novo).not.toBe(tok);
      expect((await req("GET", `/v1/publico/delivery/${tok}`, undefined, null)).status).toBe(404);
      await req("POST", "/v1/delivery/link", { ligado: false });
      expect((await req("GET", `/v1/publico/delivery/${novo}`, undefined, null)).status).toBe(404);
    });

    it("acerto do dia: comissão de 50% da taxa e dinheiro com o entregador", async () => {
      const r = (await req("GET", "/v1/delivery/acerto")).json;
      expect(r.entregadores).toEqual([{ entregador_id: motoboy, nome: "Carlos Moto", entregas: 1, taxas: 800, comissao: 400, recebido_dinheiro: 6500 }]);
    });

    it("cliente paga pelo celular (Pix): só entra no quadro e na cozinha depois de pagar; mesmo Pix ao recarregar", async () => {
      const tok = (await req("POST", "/v1/delivery/link", { ligado: true })).json.token as string;
      const r = await req("POST", `/v1/publico/delivery/${tok}/pedido`, { nome: "Rui", telefone: "(62) 99777-1122", endereco: "Rua 9, 1", bairro: "Centro", itens: [{ produto_id: refri, quantidade: 1000 }, { produto_id: lanche, quantidade: 1000 }], forma_prevista: "online" }, null);
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      const ac = r.json.acompanhar as string;
      expect((await req("GET", `/v1/publico/entregas/${ac}`, undefined, null)).json.etapa).toBe("aguardando_pagamento");
      expect((await req("GET", `/v1/publico/entregas/${ac}/pagamento`, undefined, null)).json).toMatchObject({ pago: false, valor: 700 + 3000 + 500 });
      const pix = await req("POST", `/v1/publico/entregas/${ac}/pix`, undefined, null);
      expect(pix.status, JSON.stringify(pix.json)).toBe(201);
      expect((await req("POST", `/v1/publico/entregas/${ac}/pix`, undefined, null)).json.id).toBe(pix.json.id);
      const card = () => req("GET", "/v1/delivery").then((x) => x.json.find((c: { numero: number }) => c.numero === r.json.numero));
      const naCozinha = () => req("GET", "/v1/producao").then((x) => x.json.filter((i: { comanda_numero: number; canal: string }) => i.canal === "delivery" && i.comanda_numero === r.json.numero));
      // NÃO pagou: fora do quadro e da cozinha
      expect(await card()).toBeUndefined();
      expect(await naCozinha()).toEqual([]);
      expect((await req("POST", `/v1/cobrancas/${pix.json.id}/simular-pago`)).status).toBe(204);
      expect((await req("GET", `/v1/publico/entregas/${ac}/pagamento`, undefined, null)).json.pago).toBe(true);
      expect((await req("POST", `/v1/publico/entregas/${ac}/pix`, undefined, null)).json.erro).toBe("ja_pago");
      expect((await req("GET", `/v1/publico/entregas/${ac}`, undefined, null)).json.etapa).toBe("recebido");
      // pagou: aparece no quadro (pago) e o lanche (área cozinha) vai para a cozinha; o refrigerante sai pronto
      expect(await card()).toMatchObject({ coluna: "novo", pago_online: true });
      const fila = await naCozinha();
      expect(fila).toEqual([expect.objectContaining({ descricao: "X-Salada", setor: "cozinha", status: "pendente", cliente_nome: "Rui" })]);
      // a cozinha anda com o item e leva o pedido junto
      expect((await req("POST", `/v1/producao/${fila[0].id}/status`, { status: "preparo" })).status).toBe(204);
      expect((await card()).coluna).toBe("preparando");
      expect((await req("POST", `/v1/producao/${fila[0].id}/status`, { status: "pronto" })).status).toBe(204);
      expect((await card()).coluna).toBe("pronto");
      const id = (await card()).pedido_id;
      await req("POST", `/v1/delivery/${id}/saiu`, { entregador_id: motoboy });
      expect(await naCozinha()).toEqual([]);
      const ent = await req("POST", `/v1/delivery/${id}/entregue`, {});
      expect(ent.json, JSON.stringify(ent.json)).toMatchObject({ etapa: "entregue", total: 4200 });
      await req("POST", "/v1/delivery/link", { ligado: false });
    });

    it("pagar agora sem pagar em 30 min: cancela sozinho, sem nunca ir para o quadro ou a cozinha", async () => {
      const tok = (await req("POST", "/v1/delivery/link", { ligado: true })).json.token as string;
      const r = await req("POST", `/v1/publico/delivery/${tok}/pedido`, { nome: "Teo", telefone: "(62) 99777-3344", endereco: "Rua 3, 3", bairro: "Centro", itens: [{ produto_id: lanche, quantidade: 1000 }], forma_prevista: "online" }, null);
      const ac = r.json.acompanhar as string;
      expect(await app.delivery.expirarPagamentos()).toBe(0);
      // o pedido ficou para trás 33 minutos
      const tid = (await a.semTenant((tx) => tx.selectFrom("entrega_indice").select("tenant_id").where("token", "=", ac).executeTakeFirstOrThrow())).tenant_id;
      await a.emTenant(tid, (tx) => tx.updateTable("entrega").set({ momento: AGORA - 33 * 60_000 }).where("token", "=", ac).execute());
      expect((await req("POST", `/v1/publico/entregas/${ac}/pix`, undefined, null)).json.erro).toBe("prazo_pagamento");
      expect(await app.delivery.expirarPagamentos()).toBe(1);
      expect((await req("GET", `/v1/publico/entregas/${ac}`, undefined, null)).json.etapa).toBe("cancelado");
      const pedido = (await req("GET", "/v1/pedidos")).json;
      expect(JSON.stringify(pedido)).toContain("cancelado");
      expect((await req("GET", "/v1/delivery")).json.find((c: { numero: number }) => c.numero === r.json.numero)).toBeUndefined();
      // pagamento na entrega (Pix na entrega) entra direto, como antes, e já vai para a cozinha
      const r2 = await req("POST", `/v1/publico/delivery/${tok}/pedido`, { nome: "Ivo", telefone: "(62) 99777-5566", endereco: "Rua 4, 4", bairro: "Centro", itens: [{ produto_id: lanche, quantidade: 2000 }], forma_prevista: "pix" }, null);
      expect((await req("GET", "/v1/delivery")).json.find((c: { numero: number }) => c.numero === r2.json.numero)).toMatchObject({ coluna: "novo" });
      const fila = (await req("GET", "/v1/producao")).json.filter((i: { comanda_numero: number; canal: string }) => i.canal === "delivery" && i.comanda_numero === r2.json.numero);
      expect(fila).toHaveLength(1);
      // pronto pelo quadro do delivery também tira da cozinha
      const id = (await req("GET", "/v1/delivery")).json.find((c: { numero: number }) => c.numero === r2.json.numero).pedido_id;
      await req("POST", `/v1/delivery/${id}/avancar`);
      await req("POST", `/v1/delivery/${id}/avancar`);
      expect((await req("GET", "/v1/producao")).json.filter((i: { comanda_numero: number; canal: string; status: string }) => i.canal === "delivery" && i.comanda_numero === r2.json.numero).map((i: { status: string }) => i.status)).toEqual(["pronto"]);
      await req("POST", `/v1/delivery/${id}/cancelar`, { motivo: "fim do teste" });
      await req("POST", "/v1/delivery/link", { ligado: false });
    });

    it("cancelar com motivo; entregue não cancela", async () => {
      expect((await req("POST", `/v1/delivery/${pedidos[1]!.pedido_id}/cancelar`, { motivo: "" })).status).toBe(422);
      expect((await req("POST", `/v1/delivery/${pedidos[1]!.pedido_id}/cancelar`, { motivo: "cliente desistiu" })).status).toBe(204);
      expect((await req("GET", `/v1/publico/entregas/${pedidos[1]!.token}`, undefined, null)).json.etapa).toBe("cancelado");
      expect((await req("POST", `/v1/delivery/${pedidos[0]!.pedido_id}/cancelar`, { motivo: "engano" })).json.erro).toBe("nao_cancela");
    });
  });
}
