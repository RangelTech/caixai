import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";
import { distanciaMetros, taxaPorDistancia } from "../src/servicos/geo.js";

// "mapa" de mentira: a loja no centro e clientes a ~1 km, ~4 km e ~20 km (em linha reta)
const PONTOS: Record<string, { lat: number; lng: number }> = {
  "74000000": { lat: -16.68, lng: -49.25 },
  "74000001": { lat: -16.689, lng: -49.25 },
  "74000004": { lat: -16.716, lng: -49.25 },
  "74000020": { lat: -16.86, lng: -49.25 },
};

describe("delivery: taxa por distância, cliente pelo telefone e saída em lote", () => {
  it("distância e faixas", () => {
    expect(Math.round(distanciaMetros(PONTOS["74000000"]!, PONTOS["74000004"]!) / 100) / 10).toBe(4);
    const faixas = [{ ate_km: 3, taxa: 500 }, { ate_km: 8, taxa: 900 }];
    expect(taxaPorDistancia(1000, faixas)).toBe(500);
    expect(taxaPorDistancia(4000, faixas)).toBe(900); // 4 km em linha reta ~ 5,2 km pelas ruas
    expect(taxaPorDistancia(20000, faixas)).toBeNull();
  });

  describe("rotas", () => {
    let a: Armazem;
    let app: AppCaixai;
    let tk: string;
    let prod: string;
    let motoboy: string;
    const req = async (m: string, c: string, corpo?: unknown) => {
      const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
      const t = await r.text();
      return { status: r.status, json: t ? JSON.parse(t) : null };
    };
    beforeAll(async () => {
      a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem" });
      app = criarApp(a, { permiteCadastro: true, geo: async (q) => PONTOS[(q.cep ?? "").replace(/\D/g, "")] ?? null });
      tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Pizzaria", nome: "Ana", email: "ana@p.com", senha: "senha-forte-1" }) })).json()).token;
      prod = (await req("POST", "/v1/produtos", { descricao: "Pizza grande", preco: 6000, controla_estoque: false })).json.id;
      motoboy = (await req("POST", "/v1/entregadores", { nome: "Leo", comissao_tipo: "fixa", comissao_valor: 300 })).json.id;
    });
    afterAll(async () => a.fechar());

    it("configura a taxa por distância e cota pelo CEP", async () => {
      expect((await req("PUT", "/v1/delivery/config", { modo: "distancia", faixas: [] })).json.erro).toBe("faixas");
      expect((await req("PUT", "/v1/delivery/config", { modo: "distancia", faixas: [{ ate_km: 3, taxa: 500 }], origem: { cep: "99999999" } })).json.erro).toBe("nao_achei_loja");
      const cf = await req("PUT", "/v1/delivery/config", { modo: "distancia", faixas: [{ ate_km: 3, taxa: 500 }, { ate_km: 8, taxa: 900 }], origem: { cep: "74000-000", endereco: "Rua 1, 10", cidade: "Goiania", uf: "GO" } });
      expect(cf.status, JSON.stringify(cf.json)).toBe(200);
      expect(cf.json).toMatchObject({ modo: "distancia", loja: { lat: -16.68, lng: -49.25 } });
      expect((await req("POST", "/v1/delivery/cotar", { cep: "74000-004" })).json).toMatchObject({ taxa: 900, fora_area: false, km: 5.2 });
      expect((await req("POST", "/v1/delivery/cotar", { cep: "74000020" })).json).toMatchObject({ taxa: null, fora_area: true });
    });

    it("cria pelo operador com a taxa da distância; fora da área recusa; telefone traz o cliente de volta", async () => {
      const base = { nome: "João", telefone: "62 99999-1234", endereco: "Rua 9, 50", bairro: "Centro", itens: [{ produto_id: prod, quantidade: 1000 }] };
      expect((await req("POST", "/v1/delivery", { ...base, cep: "74000020" })).json.erro).toBe("fora_area");
      const r = await req("POST", "/v1/delivery", { ...base, cep: "74000001" });
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      expect(r.json).toMatchObject({ taxa: 500, total: 6500, taxa_conhecida: true });
      const c = (await req("GET", "/v1/delivery/cliente?telefone=(62)99999-1234")).json;
      expect(c).toMatchObject({ nome: "João", endereco: "Rua 9, 50", bairro: "Centro", cep: "74000001" });
    });

    it("dois pedidos prontos saem juntos com o entregador e voltam entregues", async () => {
      const base = { nome: "Maria", telefone: "62988887777", endereco: "Rua 2, 1", bairro: "Centro", cep: "74000004", itens: [{ produto_id: prod, quantidade: 1000 }] };
      const p1 = (await req("POST", "/v1/delivery", base)).json;
      const p2 = (await req("POST", "/v1/delivery", { ...base, nome: "Paulo" })).json;
      expect((await req("POST", "/v1/delivery/saida", { entregador_id: motoboy, pedidos: [p1.pedido_id, p2.pedido_id] })).json.erro).toBe("nao_pronto");
      for (const p of [p1, p2]) for (let i = 0; i < 2; i++) await req("POST", `/v1/delivery/${p.pedido_id}/avancar`);
      const s = await req("POST", "/v1/delivery/saida", { entregador_id: motoboy, pedidos: [p1.pedido_id, p2.pedido_id] });
      expect(s.status, JSON.stringify(s.json)).toBe(200);
      expect(s.json).toMatchObject({ entregador: "Leo" });
      expect((await req("GET", `/v1/pedidos/${p1.pedido_id}`)).json.status).toBe("em_rota");
      const rota = (await req("GET", `/v1/delivery/rota?entregador_id=${motoboy}`)).json;
      expect(rota.grupos[0].entregas).toHaveLength(2);
      const ent = await req("POST", `/v1/delivery/${p1.pedido_id}/entregue`, { forma: "pix" });
      expect(ent.status, JSON.stringify(ent.json)).toBe(200);
      expect((await req("GET", `/v1/pedidos/${p1.pedido_id}`)).json.status).toBe("entregue");
    });
  });
});
