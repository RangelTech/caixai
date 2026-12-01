import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { uuidv7 } from "@caixai/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

const AGORA = Date.UTC(2026, 11, 1, 15, 0);

describe("jornada do caixa: formas por loja e computador, operadores, fechamentos (spec 73 §3)", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  let tkOp: string;
  let prod: string;
  const h = (t: string) => ({ "content-type": "application/json", authorization: `Bearer ${t}` });
  const req = async (m: string, c: string, corpo?: unknown, t = tk) => {
    const r = await app.request(c, { method: m, headers: h(t), ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const txt = await r.text();
    return { status: r.status, json: (() => { try { return JSON.parse(txt); } catch { return txt; } })() };
  };
  const vender = (forma: string, valor: number, t = tk) => req("POST", "/v1/vendas", { id: uuidv7(), itens: [{ produto_id: prod, quantidade: 1000 }], pagamentos: [{ forma, valor }] }, t);

  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => AGORA });
    app = criarApp(a, { permiteCadastro: true });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Mercado Caixa", nome: "Dona", email: "dona@mc.com", senha: "senha-forte-1" }) })).json()).token;
    prod = (await req("POST", "/v1/produtos", { descricao: "Café 500g", preco: 1890 })).json.id;
    const perfis = (await req("GET", "/v1/perfis")).json as { id: string; nome: string }[];
    const lojas = (await req("GET", "/v1/eu")).json.lojas;
    await req("POST", "/v1/usuarios", { nome: "Operadora Ana", email: "ana@mc.com", senha: "senha-forte-2", perfis: [perfis.find((p) => p.nome === "Caixa")!.id], lojas });
    tkOp = (await (await app.request("/v1/sessoes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "ana@mc.com", senha: "senha-forte-2" }) })).json()).token;
    await req("PUT", "/v1/eu/pin", { pin: "4826" }, tkOp);
  });
  afterAll(async () => a.fechar());

  it("padrão: 5 formas ligadas; o dono desliga cartão e liga vale-refeição; o caixa recebe a configuração", async () => {
    const g = (await req("GET", "/v1/caixa/formas")).json;
    expect(g.loja.formas.filter((f: { ligada: boolean }) => f.ligada).map((f: { forma: string }) => f.forma)).toEqual(["dinheiro", "pix", "cartao_debito", "cartao_credito", "crediario"]);
    const nova = { formas: [{ forma: "pix", ligada: true }, { forma: "dinheiro", ligada: true }, { forma: "vale_refeicao", ligada: true }, { forma: "cartao_credito", ligada: false }], pix: "configurado", cartao: "maquininha" };
    expect((await req("PUT", "/v1/caixa/formas", { formas: nova })).status).toBe(200);
    expect((await req("PUT", "/v1/caixa/formas", { formas: { ...nova, formas: [{ forma: "pix", ligada: false }] } })).json.erro).toBe("formas_invalidas");
    // operadora não configura
    expect((await req("PUT", "/v1/caixa/formas", { formas: nova }, tkOp)).status).toBe(403);
    const atual = (await req("GET", "/v1/caixa/atual", undefined, tkOp)).json;
    expect(atual.formas.formas.filter((f: { ligada: boolean }) => f.ligada).map((f: { forma: string }) => f.forma)).toEqual(["pix", "dinheiro", "vale_refeicao"]);
    expect(atual.formas.cartao).toBe("maquininha");
  });

  it("venda com forma desligada é recusada; vale-refeição passa", async () => {
    await req("POST", "/v1/caixa/abrir", { valor_abertura: 10000 }, tkOp);
    expect((await vender("cartao_credito", 1890, tkOp)).json.erro).toBe("forma_desligada");
    expect((await vender("vale_refeicao", 1890, tkOp)).status).toBe(201);
    expect((await vender("dinheiro", 2000, tkOp)).status).toBe(201);
  });

  it("lista de operadores para trocar pelo PIN, e a troca pelo PIN funciona", async () => {
    const r = (await req("GET", "/v1/caixa/operadores", undefined, tkOp)).json;
    const ana = r.operadores.find((o: { nome: string }) => o.nome === "Operadora Ana");
    expect(ana).toMatchObject({ tem_pin: true });
    const pin = await app.request("/v1/sessoes/pin", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tenant_id: r.tenant_id, usuario_id: ana.id, pin: "4826" }) });
    expect(pin.status).toBe(201);
  });

  it("sangria com PIN do gerente, fechamento cego, lista de fechamentos e conferência do gerente", async () => {
    // gaveta tem 118,90 (100 de troco + 20 recebidos - 1,10 de troco): sangria de 200 não passa
    expect((await req("POST", "/v1/caixa/movimentos", { tipo: "sangria", valor: 20000 }, tkOp)).json.erro).toBe("sangria_maior");
    expect((await req("POST", "/v1/caixa/movimentos", { tipo: "sangria", valor: 5000 }, tkOp)).json.erro).toBe("autorizacao_necessaria");
    await req("PUT", "/v1/eu/pin", { pin: "7391" });
    const dona = (await req("GET", "/v1/eu")).json.usuario.id;
    expect((await req("POST", "/v1/caixa/movimentos", { tipo: "sangria", valor: 5000, motivo: "Depósito", autorizacao: { usuario_id: dona, pin: "7391" } }, tkOp)).status).toBe(201);
    expect((await req("POST", "/v1/caixa/movimentos", { tipo: "suprimento", valor: 2000 }, tkOp)).status).toBe(201);
    // gaveta: 100 + 18,90 (troco do 20) - 50 + 20 = 88,90; contou 87,90
    const f = (await req("POST", "/v1/caixa/fechar", { declarado: { dinheiro: 8790, vale_refeicao: 1890 } }, tkOp)).json;
    expect(f.esperado.dinheiro).toBe(8890);
    // só o que teve movimento (dinheiro sempre): nada de boleto, cheque... zerados
    expect(Object.keys(f.esperado).sort()).toEqual(["dinheiro", "vale_refeicao"]);
    expect(f.diferenca).toBe(-100);
    // a operadora não vê os fechamentos de todos
    expect((await req("GET", "/v1/caixa/sessoes", undefined, tkOp)).status).toBe(403);
    const l = (await req("GET", "/v1/caixa/sessoes")).json;
    expect(l).toHaveLength(1);
    expect(l[0]).toMatchObject({ operador: "Operadora Ana", vendas: 2, total_vendas: 3780, diferenca: -100, status: "fechada", conferido_em: null });
    const d = (await req("GET", `/v1/caixa/sessoes/${l[0].id}`)).json;
    expect(d.vendas_por_forma).toEqual({ vale_refeicao: 1890, dinheiro: 2000 });
    expect(d.movimentos.map((m: { tipo: string; autorizado_por: string | null }) => [m.tipo, m.autorizado_por])).toEqual([["sangria", "Dona"], ["suprimento", null]]);
    expect((await req("POST", `/v1/caixa/sessoes/${l[0].id}/conferir`, { observacao: "Faltou 1 real: troco errado" })).status).toBe(200);
    expect((await req("GET", "/v1/caixa/sessoes")).json[0]).toMatchObject({ conferido_por: "Dona", conferencia_obs: "Faltou 1 real: troco errado" });
  });
});
