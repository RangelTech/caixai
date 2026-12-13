// Spec 99 §8: troca/devolução de itens da venda, vale-troca como forma de pagamento e dinheiro de volta pela gaveta.
import { uuidv7 } from "@caixai/core";
import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

let a: Armazem, app: AppCaixai, tk = "";
let camisa = "", bone = "";
const req = async (m: string, c: string, corpo?: unknown) => {
  const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
  const t = await r.text();
  return { status: r.status, json: t ? JSON.parse(t) : null };
};
const saldo = async (p: string) => ((await req("GET", "/v1/estoque")).json as { id: string; saldo: number }[]).find((x) => x.id === p)!.saldo;
const vender = async (itens: unknown[], pagamentos: unknown[]) => {
  const id = uuidv7();
  const r = await req("POST", "/v1/vendas", { id, itens, pagamentos });
  return { ...r, id };
};

beforeAll(async () => {
  a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem" });
  app = criarApp(a, { permiteCadastro: true });
  tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Loja de Roupas", nome: "Rita", email: "rita@r.com", senha: "senha-forte-1" }) })).json()).token;
  camisa = (await req("POST", "/v1/produtos", { descricao: "Camisa P", preco: 8000, controla_estoque: true })).json.id;
  bone = (await req("POST", "/v1/produtos", { descricao: "Boné", preco: 4000, controla_estoque: true })).json.id;
  await req("POST", "/v1/estoque/movimentos", { tipo: "entrada", itens: [{ produto_id: camisa, quantidade: 10000 }, { produto_id: bone, quantidade: 10000 }] });
  await req("POST", "/v1/caixa/abrir", { valor_abertura: 10000 });
});
afterAll(async () => a.fechar());

describe("troca de item da venda", () => {
  it("devolve 1 de 2 camisas em vale; o estoque volta; o vale paga outra venda e o saldo cai", async () => {
    const v = await vender([{ produto_id: camisa, quantidade: 2000 }, { produto_id: bone }], [{ forma: "pix", valor: 20000 }]);
    expect(v.status, JSON.stringify(v.json)).toBe(201);
    const det = (await req("GET", `/v1/vendas/${v.id}`)).json as { itens: { id: string; produto_id: string }[] };
    const itCamisa = det.itens.find((i) => i.produto_id === camisa)!.id;
    const antes = await saldo(camisa);
    const t = await req("POST", `/v1/vendas/${v.id}/troca`, { itens: [{ item_id: itCamisa, quantidade: 1000 }], destino: "vale", motivo: "ficou pequena" });
    expect(t.status, JSON.stringify(t.json)).toBe(201);
    expect(t.json.valor).toBe(8000);
    expect(t.json.vale.codigo).toMatch(/^VT[A-Z2-9]{6}$/);
    expect(await saldo(camisa)).toBe(antes + 1000);
    // não devolve mais do que comprou
    const t2 = await req("POST", `/v1/vendas/${v.id}/troca`, { itens: [{ item_id: itCamisa, quantidade: 2000 }], destino: "vale", motivo: "de novo" });
    expect([t2.status, t2.json.erro]).toEqual([422, "quantidade_maior"]);

    const codigo = t.json.vale.codigo as string;
    expect((await req("GET", `/v1/vales/${codigo.toLowerCase()}`)).json).toMatchObject({ saldo: 8000 });
    // usa o vale numa venda de um boné (40) + pix: sobra 40 no vale
    const nova = await vender([{ produto_id: bone }], [{ forma: "vale_troca", valor: 4000, detalhe: codigo }]);
    expect(nova.status, JSON.stringify(nova.json)).toBe(201);
    expect((await req("GET", `/v1/vales/${codigo}`)).json.saldo).toBe(4000);
    // passar do saldo é recusado
    const demais = await vender([{ produto_id: camisa }], [{ forma: "vale_troca", valor: 8000, detalhe: codigo }]);
    expect([demais.status, demais.json.erro]).toEqual([422, "vale_sem_saldo"]);
    // cancelar a venda paga com vale devolve o saldo
    expect((await req("POST", `/v1/vendas/${nova.id}/cancelar`, { motivo: "cliente desistiu" })).status).toBe(200);
    expect((await req("GET", `/v1/vales/${codigo}`)).json.saldo).toBe(8000);
    // a venda original teve troca: não cancela inteira
    const c = await req("POST", `/v1/vendas/${v.id}/cancelar`, { motivo: "quero cancelar" });
    expect([c.status, c.json.erro]).toEqual([409, "venda_com_troca"]);
    const lista = (await req("GET", `/v1/vendas/${v.id}/trocas`)).json;
    expect(lista.trocas[0]).toMatchObject({ numero: 1, destino: "vale", valor: 8000 });
    expect(lista.devolvido[itCamisa]).toBe(1000);
  });

  it("dinheiro de volta sai da gaveta como sangria com o motivo", async () => {
    const v = await vender([{ produto_id: bone }], [{ forma: "dinheiro", valor: 4000 }]);
    const it = ((await req("GET", `/v1/vendas/${v.id}`)).json as { itens: { id: string }[] }).itens[0]!.id;
    const t = await req("POST", `/v1/vendas/${v.id}/troca`, { itens: [{ item_id: it, quantidade: 1000 }], destino: "dinheiro", motivo: "defeito na costura", voltar_estoque: false });
    expect(t.status, JSON.stringify(t.json)).toBe(201);
    const sessao = (await req("GET", "/v1/caixa/atual")).json.sessao.id as string;
    const det = (await req("GET", `/v1/caixa/sessoes/${sessao}`)).json;
    expect(JSON.stringify(det)).toMatch(/Devolução da venda nº \d+ \(troca nº \d+\)/);
  });

  it("vale inexistente e sem código são recusados", async () => {
    expect((await req("GET", "/v1/vales/VTZZZZZZ")).status).toBe(404);
    const r = await vender([{ produto_id: bone }], [{ forma: "vale_troca", valor: 4000 }]);
    expect([r.status, r.json.erro]).toEqual([422, "vale_sem_codigo"]);
  });
});
