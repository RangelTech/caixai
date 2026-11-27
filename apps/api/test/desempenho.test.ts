import { uuidv7 } from "@caixai/core";
import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

/** Metas medidas da spec 67 §12 (bloqueiam entrega): item por código < 100 ms; busca em 50 mil produtos < 200 ms. */
const N = 50_000;
const PALAVRAS = ["arroz", "feijao", "acucar", "cafe", "leite", "oleo", "sabao", "biscoito", "macarrao", "farinha", "sal", "molho", "refrigerante", "agua", "suco"];
const MARCAS = ["bom preco", "da roca", "uniao", "camil", "tio joao", "pilao", "italac", "liza", "ype", "piraque"];

describe(`desempenho com ${N.toLocaleString("pt-BR")} produtos (SQLite do caixa)`, () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  const tempo = async (caminho: string) => {
    const t0 = performance.now();
    const r = await app.request(caminho, { headers: { authorization: `Bearer ${tk}` } });
    await r.text();
    return { ms: performance.now() - t0, status: r.status };
  };
  const mediana = (xs: number[]) => [...xs].sort((x, y) => x - y)[Math.floor(xs.length / 2)]!;
  const p95 = (xs: number[]) => [...xs].sort((x, y) => x - y)[Math.floor(xs.length * 0.95)]!;

  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "caixa" });
    app = criarApp(a, { permiteCadastro: true });
    const r = await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Atacado Grande", nome: "Ana", email: "ana@a.com", senha: "senha-forte-1" }) })).json();
    tk = r.token;
    const tenantId = r.tenantId as string;
    await a.emTenant(tenantId, async (tx) => {
      for (let ini = 0; ini < N; ini += 500) {
        const lote = [];
        for (let i = ini; i < Math.min(ini + 500, N); i++) {
          const desc = `${PALAVRAS[i % PALAVRAS.length]} ${MARCAS[(i * 7) % MARCAS.length]} ${(i % 97) + 1}00g item ${i}`;
          lote.push({ id: uuidv7(), tenant_id: tenantId, codigo: String(100000 + i), descricao: desc, tipo: "produto", unidade: "UN", por_peso: 0, preco: 100 + (i % 5000), custo: null, controla_estoque: 0, estoque_minimo: null, categoria_id: null, ncm: null, cest: null, modelo_tributario_id: null, ativo: 1, busca: desc, setor: null, ...a.controle() });
        }
        await tx.insertInto("produto").values(lote).execute();
      }
    });
  }, 180_000);
  afterAll(async () => a.fechar());

  it("item por código: mediana e p95 abaixo de 100 ms", async () => {
    await tempo("/v1/pdv/produto?codigo=100001"); // aquece
    const ts: number[] = [];
    for (let i = 0; i < 40; i++) {
      const r = await tempo(`/v1/pdv/produto?codigo=${100000 + ((i * 1237) % N)}`);
      expect(r.status).toBe(200);
      ts.push(r.ms);
    }
    console.log(`código: mediana ${mediana(ts).toFixed(1)} ms, p95 ${p95(ts).toFixed(1)} ms`);
    expect(p95(ts)).toBeLessThan(100);
  }, 60_000);

  it("busca por nome: mediana e p95 abaixo de 200 ms", async () => {
    const buscas = ["arroz camil", "feijao", "cafe pilao 5", "leite italac", "biscoito piraque", "item 49999", "sabao ype", "molho"];
    await tempo("/v1/pdv/produtos?q=arroz");
    const ts: number[] = [];
    for (let k = 0; k < 3; k++)
      for (const b of buscas) {
        const r = await tempo(`/v1/pdv/produtos?q=${encodeURIComponent(b)}`);
        expect(r.status).toBe(200);
        ts.push(r.ms);
      }
    console.log(`busca: mediana ${mediana(ts).toFixed(1)} ms, p95 ${p95(ts).toFixed(1)} ms`);
    expect(p95(ts)).toBeLessThan(200);
  }, 60_000);

  it("venda em dinheiro com 15 itens gravada (estoque, caixa, pagamentos): abaixo de 1 s", async () => {
    const h = { "content-type": "application/json", authorization: `Bearer ${tk}` };
    await app.request("/v1/caixa/abrir", { method: "POST", headers: h, body: JSON.stringify({ valor_abertura: 0 }) });
    const ids: string[] = [];
    for (let i = 0; i < 15; i++) ids.push((await (await app.request(`/v1/pdv/produto?codigo=${100000 + i * 3001}`, { headers: h })).json()).id);
    const precos = await Promise.all(ids.map(async (id) => (await (await app.request(`/v1/produtos/${id}`, { headers: h })).json()).preco as number));
    const total = precos.reduce((x, y) => x + y, 0);
    const ts: number[] = [];
    for (let k = 0; k < 10; k++) {
      const t0 = performance.now();
      const r = await app.request("/v1/vendas", { method: "POST", headers: h, body: JSON.stringify({ id: uuidv7(), itens: ids.map((produto_id) => ({ produto_id, quantidade: 1000 })), pagamentos: [{ forma: "dinheiro", valor: total + 5000 }] }) });
      expect(r.status).toBe(201);
      ts.push(performance.now() - t0);
    }
    console.log(`venda: mediana ${mediana(ts).toFixed(1)} ms, p95 ${p95(ts).toFixed(1)} ms`);
    expect(p95(ts)).toBeLessThan(1000);
  }, 60_000);
});
