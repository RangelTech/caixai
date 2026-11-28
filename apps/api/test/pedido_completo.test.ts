import { lerPrazos, parcelasPorPrazos, proximoStatus, transicaoValida } from "@caixai/core";
import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

describe("pedido completo: transporte, transportadora, boleto parcelado e em rota", () => {
  it("núcleo: prazos, parcelas do boleto e o caminho do status", () => {
    expect(lerPrazos("30/60/90")).toEqual([30, 60, 90]);
    expect(lerPrazos("10, 20")).toEqual([10, 20]);
    expect(lerPrazos("60/30")).toBeNull();
    expect(parcelasPorPrazos(10000, [30, 60, 90], "2026-11-28")).toEqual([
      { numero: 1, vencimento: "2026-12-28", valor: 3334 },
      { numero: 2, vencimento: "2027-01-27", valor: 3333 },
      { numero: 3, vencimento: "2027-02-26", valor: 3333 },
    ]);
    expect(proximoStatus("faturado", true)).toBe("em_rota");
    expect(proximoStatus("em_rota", true)).toBe("entregue");
    expect(transicaoValida("pronto", "em_rota")).toBe(true);
    expect(transicaoValida("em_rota", "faturado")).toBe(true);
    expect(transicaoValida("entregue", "em_rota")).toBe(false);
  });

  describe("rotas", () => {
    let a: Armazem;
    let app: AppCaixai;
    let tk: string;
    let cli: string;
    let prod: string;
    const req = async (m: string, c: string, corpo?: unknown) => {
      const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
      const t = await r.text();
      return { status: r.status, json: t ? JSON.parse(t) : null };
    };
    beforeAll(async () => {
      a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem" });
      app = criarApp(a, { permiteCadastro: true });
      tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Distribuidora", nome: "Rui", email: "rui@d.com", senha: "senha-forte-1" }) })).json()).token;
      cli = (await req("POST", "/v1/clientes", { nome: "Mercado do Zé", documento: "52998224725" })).json.id;
      prod = (await req("POST", "/v1/produtos", { descricao: "Fardo de água", preco: 2500, controla_estoque: true })).json.id;
      await req("POST", "/v1/estoque/movimentos", { tipo: "entrada", itens: [{ produto_id: prod, quantidade: 100000, custo_unitario: 1500 }] });
    });
    afterAll(async () => a.fechar());

    it("transportadora: cadastra, busca e o pedido guarda transporte, frete e a condição de pagamento", async () => {
      expect((await req("POST", "/v1/transportadoras", { nome: "X", placa: "ZZZ" })).status).toBe(422);
      const t = await req("POST", "/v1/transportadoras", { nome: "Rápido Goiás Transportes", documento: "11222333000181", uf: "GO", placa: "ABC1D23", placa_uf: "GO" });
      expect(t.status, JSON.stringify(t.json)).toBe(201);
      expect((await req("GET", "/v1/transportadoras?q=rapido")).json[0]).toMatchObject({ nome: "Rápido Goiás Transportes", placa: "ABC1D23" });
      expect((await req("POST", "/v1/pedidos", { itens: [{ produto_id: prod, quantidade: 10000 }], transporte: "transportadora" })).json.erro).toBe("transportadora");
      const p = await req("POST", "/v1/pedidos", { cliente_id: cli, itens: [{ produto_id: prod, quantidade: 10000 }], transporte: "transportadora", transportadora_id: t.json.id, frete: 3000, volumes: 10, pagamento: { forma: "boleto", prazos: [30, 60, 90] } });
      expect(p.status, JSON.stringify(p.json)).toBe(201);
      expect(p.json).toMatchObject({ transporte: "transportadora", transportadora: { nome: "Rápido Goiás Transportes" }, mod_frete: 1, volumes: 10, pagamento: { forma: "boleto", prazos: [30, 60, 90] }, total: 25000 });
      // pedido aberto reserva o estoque
      expect((await req("GET", "/v1/estoque/reservas")).json[prod]).toBe(10000);
      // fatura no boleto: 3 títulos "a emitir", a venda não leva o frete da transportadora
      const f = await req("POST", `/v1/pedidos/${p.json.id}/faturar`, { pagamentos: [{ forma: "boleto", valor: 25000 }] });
      expect(f.status, JSON.stringify(f.json)).toBe(201);
      expect(f.json.total).toBe(25000);
      const tit = (await req("GET", `/v1/receber/titulos?cliente_id=${cli}`)).json;
      expect(tit).toHaveLength(3);
      expect((await req("GET", "/v1/estoque/reservas")).json[prod] ?? 0).toBe(0);
      // faturado sai para entrega e depois é entregue
      expect((await req("POST", `/v1/pedidos/${p.json.id}/status`, { para: "em_rota" })).json.status).toBe("em_rota");
      expect((await req("GET", "/v1/estoque/reservas")).json[prod] ?? 0).toBe(0);
      expect((await req("POST", `/v1/pedidos/${p.json.id}/status`, { para: "entregue" })).json.status).toBe("entregue");
    });

    it("boleto exige cliente com CPF/CNPJ", async () => {
      const semDoc = (await req("POST", "/v1/clientes", { nome: "Sem documento" })).json.id;
      const p = await req("POST", "/v1/pedidos", { cliente_id: semDoc, itens: [{ produto_id: prod, quantidade: 1000 }] });
      expect((await req("POST", `/v1/pedidos/${p.json.id}/faturar`, { pagamentos: [{ forma: "boleto", valor: 2500 }], boleto: { prazos: [15] } })).json.erro).toBe("cliente_sem_documento");
    });
  });
});
