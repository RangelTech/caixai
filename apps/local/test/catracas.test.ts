import { criarApp, type AppCaixai } from "@caixai/api";
import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import type { Liberado, Passagem } from "@caixai/impressao";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { iniciarCatracas, type DriversCatraca } from "../src/catracas.js";

// Catraca sem internet: o servidor local decide pela base local. João em dia passa; Maria atrasada 7 dias fica fora.
describe("catracas no servidor local (sem internet)", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  let tenant: string;
  let loja: string;
  let agora = Date.UTC(2026, 11, 1, 15);
  const req = async (m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    return { status: r.status, json: await r.json().catch(() => null) };
  };
  const enviadas: Liberado[][] = [];
  let decidir: ((id: string) => Promise<{ liberado: boolean; mensagem: string }>) | null = null;
  let aoPassar: ((p: Passagem) => void) | null = null;
  let conexoes = 0;
  const drivers: DriversCatraca = {
    controlId: (() => ({ testar: async () => "", enviarLista: async (l: Liberado[]) => (enviadas.push(l), { entraram: l.length, sairam: 0, total: l.length }), lerPassagens: async () => [{ identificador: "52998224725", momento: agora, liberado: true }], liberar: async () => {} })) as unknown as DriversCatraca["controlId"],
    topdata: (() => ({ testar: async () => "", enviarLista: async (l: Liberado[]) => ({ entraram: l.length, sairam: 0, total: l.length, enviados: l.map((x) => x.documento) }) })) as unknown as DriversCatraca["topdata"],
    henryOnline: ((_o: unknown, d: typeof decidir, p: typeof aoPassar) => ((decidir = d), (aoPassar = p), conexoes++, { parar: () => {} })) as unknown as DriversCatraca["henryOnline"],
    toletusOnline: (() => ({ parar: () => {} })) as unknown as DriversCatraca["toletusOnline"],
  };

  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => agora });
    app = criarApp(a, { permiteCadastro: true });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Academia Forte", nome: "Dono", email: "dono@acad.com", senha: "senha-forte-1" }) })).json()).token;
    const eu = (await req("GET", "/v1/eu")).json;
    loja = eu.lojas[0];
    tenant = (await a.semTenant((tx) => tx.selectFrom("tenant").select("id").executeTakeFirstOrThrow())).id;
    const joao = (await req("POST", "/v1/clientes", { nome: "João Atleta", documento: "529.982.247-25" })).json.id;
    const maria = (await req("POST", "/v1/clientes", { nome: "Maria Silva", documento: "111.444.777-35" })).json.id;
    await req("POST", "/v1/recorrencias", { cliente_id: joao, descricao: "Plano mensal", valor: 9900, dia_vencimento: 5, inicio: "2026-12-01", forma: "boleto" });
    await req("POST", "/v1/recorrencias", { cliente_id: maria, descricao: "Plano mensal", valor: 9900, dia_vencimento: 5, inicio: "2026-12-01", forma: "boleto" });
    // João paga dezembro; Maria não
    await req("POST", "/v1/caixa/abrir", { valor_abertura: 0 });
    const rb = await req("POST", "/v1/receber/recebimentos", { cliente_id: joao, forma: "dinheiro", valor: 9900, cobrar_encargos: false });
    expect(rb.status).toBeLessThan(300);
    expect((await req("POST", "/v1/catracas", { nome: "Catraca da entrada", fabricante: "controlid", endereco: "192.168.0.50", usuario: "admin", senha: "admin" })).status).toBe(201);
    expect((await req("POST", "/v1/catracas", { nome: "Catraca da saída", fabricante: "henry", endereco: "192.168.0.51" })).status).toBe(201);
  });
  afterAll(async () => a.fechar());

  it("lista para a catraca e decisão online: em dia passa, bloqueado fica fora; passagens gravadas", async () => {
    agora = Date.UTC(2026, 11, 12, 15); // Maria com 7 dias de atraso
    const w = iniciarCatracas(a, () => ({ nuvem_url: "", tenant_id: tenant, empresa: "Academia Forte", loja_id: loja, terminal_id: "t", token_terminal: "", chave_privada: "", ativado_em: 0 }), drivers);
    expect(await w.rodada()).toEqual({ catracas: 2, liberados: 1 });
    expect(enviadas[0]!.map((l) => l.nome)).toEqual(["João Atleta"]);
    expect(await decidir!("52998224725")).toMatchObject({ liberado: true, mensagem: "BEM-VINDO JOÃO" });
    expect(await decidir!("11144477735")).toMatchObject({ liberado: false });
    aoPassar!({ identificador: "11144477735", momento: agora, liberado: false });
    await new Promise((r) => setTimeout(r, 50));
    // segunda rodada não reconecta a catraca online
    await w.rodada();
    expect(conexoes).toBe(1);
    tk = (await (await app.request("/v1/sessoes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "dono@acad.com", senha: "senha-forte-1" }) })).json()).token;
    const rc = await req("GET", "/v1/catracas");
    const cats = rc.json as { nome: string; situacao: string }[];
    expect(cats.find((c) => c.nome === "Catraca da entrada")!.situacao).toMatch(/^lista com 1/);
    expect(cats.find((c) => c.nome === "Catraca da saída")!.situacao).toBe("conectada (modo online)");
    const ps = (await req("GET", "/v1/acesso/passagens")).json as { nome: string | null; liberado: number }[];
    expect(ps.some((p) => p.nome === "Maria Silva" && p.liberado === 0)).toBe(true);
    expect(ps.some((p) => p.nome === "João Atleta" && p.liberado === 1)).toBe(true);
    w.parar();
  });
});
