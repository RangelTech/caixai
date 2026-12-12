// Spec 97 §1.4: segundo pacote de ferramentas do Sócio, contra a API de verdade (rota, campo e permissão reais).
import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";
import { executarGestao } from "../src/servicos/acoesGestao.js";

let a: Armazem, app: AppCaixai, tk = "";
const req = async (m: string, c: string, corpo?: unknown) => {
  const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
  const t = await r.text();
  return { status: r.status, json: t ? JSON.parse(t) : null };
};
const chamar = ((c: string, m = "GET", corpo?: unknown) => req(m, c, corpo)) as never;
/** Prévia (não grava) e depois o "sim". Devolve o conteúdo da resposta confirmada. */
const fazer = async (nome: string, args: Record<string, unknown>) => {
  const p = JSON.parse((await executarGestao(nome, JSON.stringify({ ...args, confirmado: false }), chamar)).conteudo);
  expect(p.nao_gravado, `${nome}: ${JSON.stringify(p)}`).toBe(true);
  const r = await executarGestao(nome, JSON.stringify({ ...args, confirmado: true }), chamar);
  return { resumo: r.resumo, j: JSON.parse(r.conteudo) };
};
const ler = async (nome: string, args: Record<string, unknown> = {}) => JSON.parse((await executarGestao(nome, JSON.stringify(args), chamar)).conteudo);

beforeAll(async () => {
  a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem" });
  app = criarApp(a, { permiteCadastro: true });
  tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Mercadinho", nome: "Ana", email: "ana@m.com", senha: "senha-forte-1" }) })).json()).token;
  await req("POST", "/v1/produtos", { descricao: "Arroz 5kg", preco: 2500, codigo: "7890000000001", controla_estoque: true, estoque_minimo: 10000 });
  await req("POST", "/v1/produtos", { descricao: "Feijão 1kg", preco: 800, codigo: "7890000000002", controla_estoque: true });
  await req("POST", "/v1/produtos", { descricao: "Troca de óleo", preco: 9000, tipo: "servico" });
  await req("POST", "/v1/clientes", { nome: "João da Silva", telefone: "62999990000" });
  await req("POST", "/v1/fornecedores", { nome: "Atacadão Central", documento: "11222333000181" });
  await req("POST", "/v1/caixa/abrir", { valor_abertura: 0 });
});
afterAll(async () => a.fechar());

describe("Sócio, pacote 2 (API real)", () => {
  it("venda pelo chat, estoque por inventário e sugestão de compra", async () => {
    const v = await fazer("registrar_venda", { itens: [{ produto: "Arroz 5kg", quantidade: 2 }, { produto: "7890000000002", quantidade: 1 }], forma: "pix" });
    expect(v.resumo, JSON.stringify(v.j)).toMatch(/^feito: venda nº \d+ de R\$\s?58,00/);
    const inv = await fazer("inventario", { itens: [{ produto: "Arroz 5kg", contado: 3 }] });
    expect(inv.resumo, JSON.stringify(inv.j)).toBe("feito: inventário gravado");
    const sug = await ler("sugestao_compra");
    expect(JSON.stringify(sug)).toContain("Arroz 5kg");
  });

  it("pedido de compra, edição de cadastro e reajuste em lote", async () => {
    const pc = await fazer("pedido_compra", { fornecedor: "Atacadão", itens: [{ produto: "Arroz 5kg", quantidade: 20, custo: 18.5 }] });
    expect(pc.resumo, JSON.stringify(pc.j)).toMatch(/^feito: pedido de compra/);
    expect((await req("GET", "/v1/compras")).json).toHaveLength(1);
    const ec = await fazer("editar_cliente", { cliente: "João", email: "joao@ex.com" });
    expect(ec.resumo, JSON.stringify(ec.j)).toMatch(/^feito/);
    const ep = await fazer("editar_produto", { produto: "Feijão 1kg", estoque_minimo: 5, custo: 5.2 });
    expect(ep.resumo, JSON.stringify(ep.j)).toMatch(/^feito/);
    const rj = await fazer("reajustar_precos", { termo: "kg", percentual: 10 });
    expect(rj.j).toMatchObject({ reajustados: 2, de: 2 });
    const arroz = (await req("GET", "/v1/produtos?q=Arroz")).json;
    expect((Array.isArray(arroz) ? arroz : arroz.itens)[0].preco).toBe(2750);
  });

  it("régua de cobrança e fluxo projetado", async () => {
    const rg = await fazer("ajustar_regua_cobranca", { ligada: true, dias_antes: 3, dias_depois: [2, 10] });
    expect(rg.resumo, JSON.stringify(rg.j)).toBe("feito: régua de cobrança ligada");
    expect(await ler("regua_cobranca")).toMatchObject({ ligada: true, dias_antes: 3, dias_depois: [2, 10] });
    const fl = await ler("fluxo_caixa_projetado", { dias: 15 });
    expect(fl.erro).toBeUndefined();
  });

  it("OS: peça/serviço e etapas pelo chat", async () => {
    const os = (await req("POST", "/v1/os", { cliente_nome: "Maria Souza", telefone: "62988887777", equipamento: "Gol 2014", defeito: "Barulho no motor" })).json;
    const it1 = await fazer("itens_ordem_servico", { os: os.numero, produto: "Troca de óleo" });
    expect(it1.resumo, JSON.stringify(it1.j)).toMatch(/^feito/);
    const et = await fazer("etapa_ordem_servico", { os: os.numero, etapa: "orcamento" });
    expect(et.resumo, JSON.stringify(et.j)).toMatch(/^feito/);
    expect((await req("GET", `/v1/os/${os.id}`)).json.status).toBe("orcamento");
  });

  it("fechar o caixa com conferência", async () => {
    const fc = await fazer("fechar_caixa", { pix: 58, dinheiro: 0 });
    expect(fc.resumo, JSON.stringify(fc.j)).toBe("feito: caixa fechado");
    expect((await ler("fechar_caixa", { confirmado: false })).erro).toMatch(/Não há caixa aberto/);
  });

  it("sem permissão a ferramenta não grava (cobrança de cliente sem conta em aberto explica)", async () => {
    const c = await ler("cobrar_cliente", { cliente: "João", confirmado: true });
    expect(c.erro).toMatch(/não tem conta a receber/);
  });
});
