import { uuidv7 } from "@caixai/core";
import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

/** Spec 94 §3: totem "pagar minha conta" (mensalidade, crediário, OS faturada) com TEF, para qualquer ramo. */
describe("totem: pagar minha conta", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk = "";
  let tkTotem = "";
  const req = async (m: string, c: string, corpo?: unknown, t: string = tk) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${t}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const x = await r.text();
    return { status: r.status, json: x ? JSON.parse(x) : null };
  };
  const passar = async (valor: number, forma = "debito") => {
    const { id } = (await req("POST", "/v1/tef/transacoes", { operacao: "venda", valor, forma, parcelas: 1 }, tkTotem)).json;
    for (let i = 0; i < 400; i++) {
      const x = (await req("GET", `/v1/tef/transacoes/${id}`, undefined, tkTotem)).json;
      if (x.status !== "andamento" && x.status !== "pergunta") return x;
      await new Promise((r) => setTimeout(r, 5));
    }
    throw new Error("TEF não terminou");
  };
  const ID = { cpf: "529.982.247-25", final_celular: "3482" };
  let paga = "";

  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem" });
    app = criarApp(a, { permiteCadastro: true, tef: { passoSimuladorMs: 0 } });
    const r = await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Academia Força", nome: "Rita", email: "rita@f.com", senha: "senha-forte-1" }) })).json();
    tk = r.token;
    await req("PUT", "/v1/tef/config", { provedor: "simulador", ambiente: "homologacao" });
    const plano = (await req("POST", "/v1/produtos", { descricao: "Mensalidade", preco: 12000 })).json.id;
    const cli = (await req("POST", "/v1/clientes", { nome: "Carla Souza", documento: "52998224725", telefone: "(62) 98561-3482", limite_credito: 100000 })).json.id;
    await req("POST", "/v1/caixa/abrir", { valor_abertura: 0 });
    const v = await req("POST", "/v1/vendas", { id: uuidv7(), cliente_id: cli, itens: [{ produto_id: plano, quantidade: 2000 }], pagamentos: [{ forma: "crediario", valor: 24000 }], crediario: { parcelas: 2, primeiro_vencimento: "2099-01-10" } });
    expect(v.status, JSON.stringify(v.json)).toBe(201);
    const perfil = (await req("POST", "/v1/perfis", { nome: "Totem", telas: ["totem"] })).json;
    await req("POST", "/v1/usuarios", { nome: "Totem", email: "totem@f.com", senha: "senha-forte-1", perfis: [perfil.id], lojas: [r.lojaId] });
    tkTotem = (await (await app.request("/v1/sessoes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "totem@f.com", senha: "senha-forte-1" }) })).json()).token;
  });
  afterAll(async () => a.fechar());

  it("CPF sem o final do celular certo não mostra nada (totem é público)", async () => {
    expect((await req("POST", "/v1/totem/contas", { ...ID, final_celular: "0000" }, tkTotem)).json.erro).toBe("conta_nao_encontrada");
    expect((await req("POST", "/v1/totem/contas", { cpf: "123", final_celular: "3482" }, tkTotem)).status).toBe(422);
  });
  it("com CPF e celular mostra só o primeiro nome e as contas em aberto", async () => {
    const r = await req("POST", "/v1/totem/contas", ID, tkTotem);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json.primeiro_nome).toBe("Carla");
    expect(JSON.stringify(r.json)).not.toContain("Souza");
    expect(r.json.contas).toHaveLength(2);
    expect(r.json.contas[0]).toMatchObject({ valor: 12000, parcela: 1, parcelas: 2, vencida: false });
  });
  it("paga a primeira parcela no débito: baixa, transação usada, reuso e valor menor barrados", async () => {
    const contas = (await req("POST", "/v1/totem/contas", ID, tkTotem)).json.contas;
    paga = contas[0].id;
    const menor = await passar(5000);
    expect((await req("POST", "/v1/totem/contas/pagar", { ...ID, titulos: [contas[0].id], tef: { id: menor.id, forma: "cartao_debito" } }, tkTotem)).json.erro).toBe("valor_diferente");
    await req("POST", `/v1/tef/transacoes/${menor.id}/desfazer`, { motivo: "outro" }, tkTotem);
    const x = await passar(12000);
    const p = await req("POST", "/v1/totem/contas/pagar", { ...ID, titulos: [contas[0].id], tef: { id: x.id, forma: "cartao_debito" } }, tkTotem);
    expect(p.status, JSON.stringify(p.json)).toBe(201);
    expect(p.json).toMatchObject({ recebido: 12000, parcelas: 1, primeiro_nome: "Carla" });
    expect((await req("POST", `/v1/tef/transacoes/${x.id}/confirmar`, {}, tkTotem)).json.status).toBe("confirmada");
    expect((await req("POST", "/v1/totem/contas/pagar", { ...ID, titulos: [contas[1].id], tef: { id: x.id, forma: "cartao_debito" } }, tkTotem)).json.erro).toBe("nao_pago");
    const agora = (await req("POST", "/v1/totem/contas", ID, tkTotem)).json.contas;
    expect(agora).toHaveLength(1);
  });
  it("conta já paga não paga de novo", async () => {
    const x = await passar(12000);
    expect((await req("POST", "/v1/totem/contas/pagar", { ...ID, titulos: [paga], tef: { id: x.id, forma: "cartao_debito" } }, tkTotem)).json.erro).toBe("conta_mudou");
    await req("POST", `/v1/tef/transacoes/${x.id}/desfazer`, { motivo: "outro" }, tkTotem);
  });
  it("login de totem não abre contas a receber", async () => {
    expect((await req("GET", "/v1/receber/parcelas", undefined, tkTotem)).status).toBe(403);
  });
});
