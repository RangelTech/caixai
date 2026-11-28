import { uuidv7 } from "@caixai/core";
import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";
import type { Mensagem } from "../src/servicos/email.js";

const DIA = 86_400_000;
// 28/11/2026 12:00 em Brasília
let agora = Date.UTC(2026, 10, 28, 15, 0);

describe("régua de cobrança do crediário (e-mail; link quando há conta escolhida)", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  const emails: Mensagem[] = [];
  const req = async (m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const t = await r.text();
    return { status: r.status, json: t ? JSON.parse(t) : null };
  };
  const esperar = () => new Promise((r) => setTimeout(r, 30));

  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => agora });
    app = criarApp(a, { permiteCadastro: true, correio: { enviar: async (m) => void emails.push(m) } });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Loja do Bairro", nome: "Dona", email: "dona@b.com", senha: "senha-forte-1" }) })).json()).token;
    const comEmail = (await req("POST", "/v1/clientes", { nome: "Carla Lima", email: "carla@x.com", limite_credito: 100000 })).json.id;
    const semEmail = (await req("POST", "/v1/clientes", { nome: "Pedro Sem Email", limite_credito: 100000 })).json.id;
    const prod = (await req("POST", "/v1/produtos", { descricao: "Panela", preco: 6000, controla_estoque: false })).json.id;
    await req("POST", "/v1/caixa/abrir", { valor_abertura: 0 });
    // Carla: 2 parcelas, a primeira vence em 3 dias (01/12), a segunda em 31/12
    const v = await req("POST", "/v1/vendas", { id: uuidv7(), cliente_id: comEmail, itens: [{ produto_id: prod, quantidade: 1000 }], pagamentos: [{ forma: "crediario", valor: 6000 }], crediario: { parcelas: 2, primeiro_vencimento: "2026-12-01" } });
    expect(v.status, JSON.stringify(v.json)).toBe(201);
    await req("POST", "/v1/vendas", { id: uuidv7(), cliente_id: semEmail, itens: [{ produto_id: prod, quantidade: 1000 }], pagamentos: [{ forma: "crediario", valor: 6000 }], crediario: { parcelas: 1, primeiro_vencimento: "2026-12-01" } });
    await esperar();
    emails.length = 0;
  });
  afterAll(async () => a.fechar());

  it("padrão: 3 dias antes, no dia, 1 e 7 dias depois", async () => {
    expect((await req("GET", "/v1/regua")).json).toEqual({ ligada: true, dias_antes: 3, no_dia: true, dias_depois: [1, 7] });
  });

  it("3 dias antes: lembrete só para quem tem e-mail; rodar de novo no mesmo dia não repete", async () => {
    expect(await app.regua()).toBe(1);
    await esperar();
    expect(emails).toHaveLength(1);
    expect(emails[0]).toMatchObject({ para: "carla@x.com", titulo: "Lembrete de vencimento" });
    expect(emails[0]!.linhas.join(" ").replace(/ /g, " ")).toContain("Parcela 1/2: R$ 30,00, vencimento 01/12/2026");
    expect(emails[0]!.botao).toBeUndefined(); // sem conta escolhida: sem link
    expect(await app.regua()).toBe(0);
  });

  it("no dia e em atraso; pagou, para de avisar", async () => {
    agora += 3 * DIA;
    await app.regua();
    await esperar();
    expect(emails.at(-1)!.titulo).toBe("Sua parcela vence hoje");
    agora += DIA;
    await app.regua();
    await esperar();
    expect(emails.at(-1)!.titulo).toBe("Parcela em atraso");
    // Carla paga a parcela no caixa: na etapa de 7 dias não recebe mais nada
    const carla = (await req("GET", "/v1/clientes?q=carla")).json[0].id;
    expect((await req("POST", "/v1/receber/recebimentos", { cliente_id: carla, valor: 3000, forma: "dinheiro", cobrar_encargos: false })).status).toBe(201);
    const n = emails.length;
    agora += 6 * DIA;
    await app.regua();
    await esperar();
    expect(emails).toHaveLength(n);
  });

  it("desligada não manda nada", async () => {
    tk = (await (await app.request("/v1/sessoes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "dona@b.com", senha: "senha-forte-1" }) })).json()).token;
    expect((await req("PUT", "/v1/regua", { ligada: false, dias_antes: 3, no_dia: true, dias_depois: [1, 7] })).status).toBe(200);
    agora = Date.UTC(2026, 11, 29, 15, 0); // 3 dias antes da 2ª parcela (01/01/2027)
    expect(await app.regua()).toBe(0);
    tk = (await (await app.request("/v1/sessoes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "dona@b.com", senha: "senha-forte-1" }) })).json()).token;
    await req("PUT", "/v1/regua", { ligada: true, dias_antes: 3, no_dia: true, dias_depois: [1, 7] });
    expect(await app.regua()).toBe(1);
  });
});
