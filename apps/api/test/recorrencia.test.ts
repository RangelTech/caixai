import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

describe("cobrança recorrente e catraca (spec 73 §9.5 e §9.6)", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  let agora = Date.UTC(2026, 11, 1, 15); // 01/12/2026
  const req = async (m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    return { status: r.status, json: await r.json().catch(() => null) };
  };
  const entrar = async () => {
    tk = (await (await app.request("/v1/sessoes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "dono@acad.com", senha: "senha-forte-1" }) })).json()).token;
  };
  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => agora });
    app = criarApp(a, { permiteCadastro: true });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Academia Forte", nome: "Dono", email: "dono@acad.com", senha: "senha-forte-1" }) })).json()).token;
  });
  afterAll(async () => a.fechar());

  it("mensalidade gera o título com antecedência, sem repetir, e o boleto fica para emitir", async () => {
    const cli = (await req("POST", "/v1/clientes", { nome: "João Atleta", documento: "529.982.247-25" })).json.id;
    const r = await req("POST", "/v1/recorrencias", { cliente_id: cli, descricao: "Plano mensal musculação", valor: 9900, dia_vencimento: 5, inicio: "2026-12-01", forma: "boleto" });
    expect(r.status).toBe(201);
    expect(r.json.titulos_gerados).toBe(1); // 05/12 está dentro dos 10 dias
    expect(await app.recorrencias.gerar()).toBe(0); // não repete
    const ts = (await req("GET", `/v1/receber/titulos?cliente_id=${cli}`)).json as { vencimento: string; forma: string; boleto_status: string }[];
    expect(ts).toEqual([expect.objectContaining({ vencimento: "2026-12-05", forma: "boleto", boleto_status: "a_emitir" })]);
    // passa um mês: gera a de janeiro
    agora = Date.UTC(2026, 11, 28, 15);
    expect(await app.recorrencias.gerar()).toBe(1);
    await entrar();
    const lista = (await req("GET", "/v1/recorrencias")).json;
    expect(lista).toMatchObject({ ativas: 1, receita_mensal: 9900 });
  });

  it("catraca: em dia libera, atrasado na tolerância libera, depois bloqueia; pagou, libera", async () => {
    agora = Date.UTC(2026, 11, 8, 15); // 08/12: dezembro venceu dia 05 (3 dias)
    await entrar();
    expect((await req("GET", "/v1/acesso/liberar?documento=52998224725")).json).toMatchObject({ liberado: true, situacao: "atrasado", dias_atraso: 3 });
    agora = Date.UTC(2026, 11, 12, 15); // 7 dias
    await entrar();
    const b = (await req("GET", "/v1/acesso/liberar?documento=52998224725")).json;
    expect(b).toMatchObject({ liberado: false, situacao: "bloqueado" });
    expect(b.motivo).toMatch(/7 dias/);
    // paga no caixa (contas a receber)
    const cli = ((await req("GET", "/v1/clientes?q=joao")).json as { id: string }[])[0]!.id;
    const t = ((await req("GET", `/v1/receber/titulos?cliente_id=${cli}`)).json as { id: string; vencimento: string }[]).find((x) => x.vencimento === "2026-12-05")!;
    await req("POST", "/v1/caixa/abrir", { valor_abertura: 0 });
    const pg = await req("POST", "/v1/receber/recebimentos", { cliente_id: cli, titulos: [t.id], valor: 9900, forma: "pix", cobrar_encargos: false });
    expect(pg.status).toBe(201);
    expect((await req("GET", "/v1/acesso/liberar?documento=52998224725")).json).toMatchObject({ liberado: true, situacao: "em_dia" });
    expect((await req("GET", "/v1/acesso/liberar?documento=00000000000")).json).toMatchObject({ liberado: false });
  });

  it("pausar e retomar não cobra os meses parados; cancelar encerra", async () => {
    const cli = (await req("POST", "/v1/clientes", { nome: "Ana Viagem" })).json.id;
    const id = (await req("POST", "/v1/recorrencias", { cliente_id: cli, descricao: "Plano", valor: 8000, dia_vencimento: 20, inicio: "2026-12-12", forma: "link" })).json.id;
    expect((await req("POST", `/v1/recorrencias/${id}/pausar`)).status).toBe(200);
    agora = Date.UTC(2027, 2, 1, 15); // março
    await entrar();
    expect((await req("POST", `/v1/recorrencias/${id}/retomar`)).status).toBe(200);
    const ts = (await req("GET", `/v1/receber/titulos?cliente_id=${cli}`)).json as { vencimento: string }[];
    expect(ts.map((x) => x.vencimento)).toEqual(["2026-12-20"]); // janeiro e fevereiro (pausado) não são cobrados
    const rec = ((await req("GET", "/v1/recorrencias")).json.recorrencias as { id: string; proximo_vencimento: string; status: string }[]).find((x) => x.id === id)!;
    expect(rec).toMatchObject({ status: "ativa", proximo_vencimento: "2027-03-20" });
    expect((await req("POST", `/v1/recorrencias/${id}/cancelar`)).status).toBe(200);
    expect((await req("POST", `/v1/recorrencias/${id}/retomar`)).status).toBe(409);
  });
});
