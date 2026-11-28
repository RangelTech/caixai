import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

/** Duas contas Mercado Pago (CODIGO-A -> conta A, CODIGO-B -> conta B); guarda quem cobrou. */
function mpDuasContas() {
  const contas: Record<string, { token: string; user: number; nick: string }> = {
    "CODIGO-A": { token: "APP_USR-a-0000000000000000-1-aaaaaaaaaaaaaaaaaaaaaaaaaaaa-1", user: 111, nick: "LOJAA" },
    "CODIGO-B": { token: "APP_USR-b-0000000000000000-1-bbbbbbbbbbbbbbbbbbbbbbbbbbbb-2", user: 222, nick: "LOJAB" },
  };
  const cobrancas: { auth: string | null; corpo: any }[] = [];
  const f = (async (url: string, init?: RequestInit) => {
    const h = new Headers(init?.headers);
    const corpo = init?.body ? JSON.parse(String(init.body)) : null;
    const resp = (s: number, j: unknown) => new Response(JSON.stringify(j), { status: s, headers: { "content-type": "application/json" } });
    const u = new URL(url);
    if (u.pathname === "/oauth/token") {
      const c = contas[corpo.code];
      return c ? resp(200, { access_token: c.token, refresh_token: `r-${c.user}`, expires_in: 15_552_000, user_id: c.user }) : resp(400, { message: "invalid_grant" });
    }
    const dono = Object.values(contas).find((c) => h.get("authorization") === `Bearer ${c.token}`);
    if (!dono) return resp(401, { message: "invalid token" });
    if (u.pathname === "/users/me") return resp(200, { nickname: dono.nick });
    if (u.pathname === "/v1/payments") {
      cobrancas.push({ auth: h.get("authorization"), corpo });
      return resp(201, { id: 77, point_of_interaction: { transaction_data: { qr_code: "000201PIX", qr_code_base64: "aGk=" } } });
    }
    return resp(404, {});
  }) as unknown as typeof fetch;
  return { f, contas, cobrancas };
}

describe("contas de pagamento: várias conectadas, a loja escolhe uma ou nenhuma", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  const mp = mpDuasContas();
  const req = async (m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const t = await r.text();
    return { status: r.status, json: t ? JSON.parse(t) : null };
  };
  const conectar = async (codigo: string) => {
    const state = new URL((await req("POST", "/v1/pagamentos/mp/conectar", {})).json.url).searchParams.get("state");
    return app.request(`/v1/pagamentos/mp/retorno?code=${codigo}&state=${state}`);
  };
  const pix = () => req("POST", "/v1/cobrancas", { tipo: "pix", valor: 1000, descricao: "Teste", origem_tipo: "avulsa" });

  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem" });
    app = criarApp(a, {
      permiteCadastro: true,
      pagamentos: { chave: Buffer.alloc(32, 4), urlPublica: "https://caixai.test", fetch: mp.f, marketplace: { clientId: "1", clientSecret: "s", retorno: "https://caixai.test/v1/pagamentos/mp/retorno", comissaoCentavos: 2, comissaoBp: 0 } },
    });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Mercado Bom", nome: "Rui", email: "rui@m.com", senha: "senha-forte-1" }) })).json()).token;
  });
  afterAll(async () => a.fechar());

  it("sem conta: nenhuma escolhida e a cobrança só registra (modo simulado)", async () => {
    expect((await req("GET", "/v1/pagamentos/contas")).json).toMatchObject({ contas: [], escolhida: null });
    expect((await pix()).json.modo).toBe("simulado");
    expect(mp.cobrancas).toHaveLength(0);
  });

  it("conecta duas contas; a última conectada vira a escolhida; dá para trocar e voltar para nenhuma", async () => {
    await conectar("CODIGO-A");
    await conectar("CODIGO-B");
    let r = (await req("GET", "/v1/pagamentos/contas")).json;
    expect(r.contas.map((c: { conta: string }) => c.conta)).toEqual(["LOJAA", "LOJAB"]);
    const [ca, cb] = r.contas;
    expect(r.escolhida).toBe(cb.id);
    await pix();
    expect(mp.cobrancas.at(-1)!.auth).toBe(`Bearer ${mp.contas["CODIGO-B"]!.token}`);
    // escolhe a A
    expect((await req("PUT", "/v1/pagamentos/escolha", { conta_id: ca.id })).status).toBe(200);
    await pix();
    expect(mp.cobrancas.at(-1)!.auth).toBe(`Bearer ${mp.contas["CODIGO-A"]!.token}`);
    // nenhuma: volta a só registrar
    await req("PUT", "/v1/pagamentos/escolha", { conta_id: null });
    const n = mp.cobrancas.length;
    expect((await pix()).json.modo).toBe("simulado");
    expect(mp.cobrancas).toHaveLength(n);
    // reconectar a mesma conta não duplica
    await conectar("CODIGO-A");
    r = (await req("GET", "/v1/pagamentos/contas")).json;
    expect(r.contas).toHaveLength(2);
    expect(r.escolhida).toBe(ca.id);
  });

  it("remover a conta em uso deixa a loja em nenhuma", async () => {
    const r = (await req("GET", "/v1/pagamentos/contas")).json;
    expect((await req("DELETE", `/v1/pagamentos/contas/${r.escolhida}`)).status).toBe(204);
    const d = (await req("GET", "/v1/pagamentos/contas")).json;
    expect(d.contas).toHaveLength(1);
    expect(d.escolhida).toBeNull();
  });
});
