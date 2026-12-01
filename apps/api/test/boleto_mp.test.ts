import { uuidv7 } from "@caixai/core";
import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

const TOKEN_MP = "APP_USR-1234567890123456-112726-abcdefabcdefabcdefabcdef-99887766";

/** Mercado Pago de mentira só com o que o boleto usa. */
function mpFalso() {
  const pagamentos = new Map<string, { status: string; external_reference: string; transaction_amount: number; payment_type_id: string }>();
  const corpos: Record<string, unknown>[] = [];
  let seq = 900;
  const f = (async (url: string, init?: RequestInit) => {
    const h = new Headers(init?.headers);
    const corpo = init?.body ? JSON.parse(String(init.body)) : null;
    const resp = (s: number, j: unknown) => new Response(JSON.stringify(j), { status: s, headers: { "content-type": "application/json" } });
    if (h.get("authorization") !== `Bearer ${TOKEN_MP}`) return resp(401, { message: "invalid access token" });
    const u = new URL(url);
    if (u.pathname === "/users/me") return resp(200, { nickname: "LOJA" });
    if (u.pathname === "/v1/payments" && init?.method === "POST") {
      corpos.push(corpo);
      const id = String(++seq);
      pagamentos.set(id, { status: "pending", external_reference: corpo.external_reference, transaction_amount: corpo.transaction_amount, payment_type_id: "ticket" });
      return resp(201, { id: Number(id), status: "pending", barcode: { content: `2379${id}0000` }, transaction_details: { external_resource_url: `https://mp/boleto/${id}`, digitable_line: `23790.00009 ${id}` } });
    }
    const m = u.pathname.match(/^\/v1\/payments\/(\d+)$/);
    if (m) {
      const p = pagamentos.get(m[1]!);
      return p ? resp(200, { id: Number(m[1]), ...p }) : resp(404, {});
    }
    return resp(404, {});
  }) as typeof fetch;
  return { f, pagamentos, corpos };
}

describe("boleto pelo Mercado Pago (spec 73 §9.2)", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  const mp = mpFalso();
  const req = async (m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    return { status: r.status, json: await r.json().catch(() => null) };
  };
  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => Date.UTC(2026, 11, 1, 15) });
    app = criarApp(a, { permiteCadastro: true, pagamentos: { chave: new Uint8Array(32).fill(7), urlPublica: "https://api.caixai.test/", fetch: mp.f } });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Loja", nome: "Dono", email: "dono@l.com", senha: "senha-forte-1" }) })).json()).token;
    expect((await req("PUT", "/v1/pagamentos/config", { token: TOKEN_MP })).status).toBe(200);
  });
  afterAll(async () => a.fechar());

  it("parcela do crediário vira boleto no MP, e o aviso de pago baixa a parcela certa", async () => {
    const cli = await req("POST", "/v1/clientes", { nome: "Maria Souza", documento: "529.982.247-25", email: "maria@x.com", limite_credito: 100_000, endereco: { logradouro: "Rua 10", numero: "200", bairro: "Setor Oeste", cMun: "5208707", municipio: "Goiânia", uf: "GO", cep: "74120-020" } });
    expect(cli.status).toBe(201);
    const prod = (await req("POST", "/v1/produtos", { descricao: "Vestido", preco: 30000 })).json.id;
    await req("POST", "/v1/caixa/abrir", { valor_abertura: 0 });
    const v = await req("POST", "/v1/vendas", { id: uuidv7(), cliente_id: cli.json.id, itens: [{ produto_id: prod, quantidade: 1000 }], pagamentos: [{ forma: "crediario", valor: 30000 }], crediario: { parcelas: 3, primeiro_vencimento: "2026-12-20" } });
    if (v.status !== 201) console.log("VENDA", JSON.stringify(v.json));
    expect(v.status).toBe(201);
    const titulos = (await req("GET", `/v1/receber/titulos?cliente_id=${cli.json.id}`)).json as { id: string; parcela: number; saldo: number }[];
    expect(titulos).toHaveLength(3);
    const segunda = titulos.find((t) => t.parcela === 2)!;
    const b = await req("POST", `/v1/receber/titulos/${segunda.id}/boleto`);
    expect(b.status).toBe(201);
    expect(b.json).toMatchObject({ provedor: "mercadopago", url: expect.stringContaining("https://mp/boleto/") });
    expect(b.json.linha_digitavel).toContain("23790");
    const enviado = mp.corpos.at(-1) as { payment_method_id: string; payer: { identification: { type: string; number: string }; address: { federal_unit: string } }; transaction_amount: number };
    expect(enviado.payment_method_id).toBe("bolbradesco");
    expect(enviado.payer.identification).toEqual({ type: "CPF", number: "52998224725" });
    expect(enviado.payer.address.federal_unit).toBe("GO");
    expect(enviado.transaction_amount).toBe(100);
    // emitir de novo recusa
    expect((await req("POST", `/v1/receber/titulos/${segunda.id}/boleto`)).status).toBe(409);
    // o cliente paga: aviso do MP
    const pagId = b.json.nosso_numero.replace("mp:", "");
    mp.pagamentos.get(pagId)!.status = "approved";
    const tok = await a.semTenant((tx) => tx.selectFrom("cobranca_indice").select("token").orderBy("criado_em", "desc").executeTakeFirstOrThrow());
    expect((await app.request(`/v1/webhooks/mercadopago?c=${tok.token}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "payment", data: { id: pagId } }) })).status).toBe(200);
    const depois = (await req("GET", `/v1/receber/titulos?cliente_id=${cli.json.id}`)).json as { id: string; parcela: number; saldo: number }[];
    expect(depois.find((t) => t.parcela === 2)!.saldo).toBe(0);
    expect(depois.find((t) => t.parcela === 1)!.saldo).toBe(10_000);
  });

  it("cliente sem endereço: diz o que falta no cadastro", async () => {
    const cli = (await req("POST", "/v1/clientes", { nome: "Sem Endereço", documento: "11144477735", limite_credito: 50_000 })).json.id;
    const prod = (await req("POST", "/v1/produtos", { descricao: "Blusa", preco: 5000 })).json.id;
    await req("POST", "/v1/vendas", { id: uuidv7(), cliente_id: cli, itens: [{ produto_id: prod, quantidade: 1000 }], pagamentos: [{ forma: "crediario", valor: 5000 }], crediario: { parcelas: 1, primeiro_vencimento: "2026-12-20" } });
    const t = ((await req("GET", `/v1/receber/titulos?cliente_id=${cli}`)).json as { id: string }[])[0]!;
    const r = await req("POST", `/v1/receber/titulos/${t.id}/boleto`);
    expect(r.status).toBe(422);
    expect(r.json.mensagem).toMatch(/CEP/);
  });
});
