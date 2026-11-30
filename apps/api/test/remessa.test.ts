import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { lerIni } from "@caixai/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

function nextFalsa() {
  const st = { chamadas: [] as { metodo: string; corpo: Record<string, unknown> }[], retorno: {} as Record<string, Record<string, string>> };
  const f: typeof fetch = async (url, init) => {
    const metodo = String(url).split("/ws/v1/")[1]!;
    const corpo = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    st.chamadas.push({ metodo, corpo });
    const ok = (dados: unknown) => new Response(JSON.stringify({ sucesso: true, mensagem: "", dados }), { status: 200 });
    if (metodo === "clientes/ClienteIncluir") return ok({ Token: "NXT-LOJA" });
    if (metodo === "boleto/GerarRemessa") return ok({ ArqRemessa: Buffer.from("01REMESSA01COBRANÇA     756\r\n1TITULO\r\n9\r\n", "latin1").toString("base64") });
    if (metodo === "boleto/BoletoGerarPDF") return ok({ PDF: "JVBERi0xLjQ=" });
    if (metodo === "boleto/LerRetorno") return ok({ ArqIniRetorno: st.retorno });
    return new Response(JSON.stringify({ sucesso: false, mensagem: `método ${metodo}` }), { status: 404 });
  };
  return { st, f };
}

describe("boleto por arquivo: remessa e retorno CNAB (spec 72 §6.5)", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  let tenant: string;
  let loja: string;
  const nx = nextFalsa();
  const req = async (m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const t = await r.text();
    return { status: r.status, json: t.startsWith("{") ? JSON.parse(t) : t, tipo: r.headers.get("content-type"), disp: r.headers.get("content-disposition") };
  };
  const cliente = async (nome: string, completo: boolean) => {
    const id = (await req("POST", "/v1/clientes", { nome })).json.id;
    if (completo) await a.emTenant(tenant, (tx) => tx.updateTable("cliente").set({ documento: "52998224725", endereco_json: JSON.stringify({ logradouro: "Rua 1", numero: "10", bairro: "Centro", municipio: "Goiânia", uf: "GO", cep: "74000000" }) }).where("id", "=", id).execute());
    return id;
  };
  const titulo = async (cli: string, valor: number) => {
    const id = crypto.randomUUID();
    await a.emTenant(tenant, (tx) => tx.insertInto("titulo_receber").values({ id, tenant_id: tenant, loja_id: loja, cliente_id: cli, origem_tipo: "venda", origem_id: crypto.randomUUID(), parcela: 1, parcelas: 1, vencimento: "2026-12-28", valor, status: "aberto", momento: 0, forma: "boleto", boleto_status: "a_emitir", boleto_ref: null, boleto_linha: null, boleto_codbarras: null, boleto_url: null, boleto_emitido_em: null, conta_pagamento_id: null, ...a.controle() }).execute());
    return id;
  };
  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => Date.UTC(2026, 11, 3, 15) });
    app = criarApp(a, { permiteCadastro: true, banco: { next: { cnpjSh: "65505647000110", tokenSh: "NXT-RT", ambiente: 1, fetch: nx.f }, chave: Buffer.alloc(32, 9) } });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Distribuidora Arquivo", nome: "Dono", email: "dono@da.com", senha: "senha-forte-1" }) })).json()).token;
    tenant = (await a.semTenant((tx) => tx.selectFrom("tenant").select("id").where("nome", "=", "Distribuidora Arquivo").executeTakeFirstOrThrow())).id;
    await a.semTenant((tx) => tx.updateTable("tenant").set({ documento: "11222333000181" }).where("id", "=", tenant).execute());
    loja = (await req("GET", "/v1/eu")).json.lojas[0];
  });
  afterAll(async () => a.fechar());

  it("sem configuração avisa; configura o Sicoob por arquivo (CNAB 240) sem credencial de API", async () => {
    expect((await req("POST", "/v1/receber/remessas", {})).json.erro).toBe("sem_arquivo");
    const r = await req("POST", "/v1/bancos/cnab", { banco_numero: "756", agencia: "3069", conta: "12345", digito_conta: "6", carteira: "1", convenio: "1234567", nosso_numero_inicial: 100 });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    expect(r.json).toMatchObject({ banco: "Sicoob", layout: 240 });
    expect((await req("GET", "/v1/receber/remessas")).json.conta).toMatchObject({ banco: "Sicoob", layout: 240 });
  });

  it("gera a remessa: nosso número em sequência, cliente incompleto fica de fora, arquivo .REM e PDF para baixar, conta na cota", async () => {
    const ok1 = await titulo(await cliente("Mercado A", true), 15000);
    const ok2 = await titulo(await cliente("Mercado B", true), 2500);
    const ruim = await titulo(await cliente("Sem Cadastro", false), 999);
    const r = await req("POST", "/v1/receber/remessas", {});
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    expect(r.json).toMatchObject({ numero: 1, nome_arquivo: "CX000001.REM", quantidade: 2, total: 17500, pdf: true });
    expect(r.json.falhas[0].motivo).toMatch(/Sem Cadastro: falta CPF\/CNPJ/);
    const ini = lerIni(String(nx.st.chamadas.find((x) => x.metodo === "boleto/GerarRemessa")!.corpo.ArquivoIni));
    expect(ini.Banco).toMatchObject({ Numero: "756", TipoCobranca: "9", CNAB: "0" });
    expect([ini.Titulo1!.NossoNumero, ini.Titulo2!.NossoNumero]).toEqual(["100", "101"]);
    const tits = await a.emTenant(tenant, (tx) => tx.selectFrom("titulo_receber").select(["id", "boleto_status", "boleto_ref"]).where("id", "in", [ok1, ok2, ruim]).execute());
    expect(tits.find((t) => t.id === ok1)).toMatchObject({ boleto_status: "remessa", boleto_ref: "100" });
    expect(tits.find((t) => t.id === ruim)).toMatchObject({ boleto_status: "a_emitir" });
    const arq = await req("GET", `/v1/receber/remessas/${r.json.id}/arquivo`);
    expect(arq.disp).toContain("CX000001.REM");
    expect(String(arq.json)).toContain("REMESSA");
    expect((await req("GET", `/v1/receber/remessas/${r.json.id}/pdf`)).tipo).toBe("application/pdf");
    expect((await req("GET", "/v1/plano/uso")).json.itens.find((m: { recurso: string }) => m.recurso === "boletos").usado).toBe(2);
    expect((await req("GET", "/v1/receber/remessas")).json.remessas).toHaveLength(1);
  });

  it("lê o retorno: entrada confirmada, pago (baixa com o valor do banco) e rejeitado; o que não é nosso é ignorado", async () => {
    nx.st.retorno = {
      Titulo1: { NossoNumero: "0000000100", ValorRecebido: "150,00", DataCredito: "05/12/2026", "OcorrenciaOriginal.Descricao": "Liquidação Normal" },
      Titulo2: { NossoNumero: "101", "OcorrenciaOriginal.Descricao": "Entrada Confirmada" },
      Titulo3: { NossoNumero: "999", "OcorrenciaOriginal.Descricao": "Entrada Confirmada" },
    };
    const r = await req("POST", "/v1/receber/retornos", { nome: "RET.RET", arquivo: Buffer.from("02RETORNO...").toString("base64") });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toMatchObject({ lidos: 3, pagos: 1, confirmados: 1, rejeitados: 0, nao_encontrados: 1 });
    const t = await a.emTenant(tenant, (tx) => tx.selectFrom("titulo_receber").select(["boleto_ref", "status", "boleto_status"]).where("boleto_ref", "in", ["100", "101"]).orderBy("boleto_ref").execute());
    expect(t).toEqual([
      { boleto_ref: "100", status: "pago", boleto_status: "pago" },
      { boleto_ref: "101", status: "aberto", boleto_status: "emitido" },
    ]);
    // rejeição volta para "com erro" (dá para corrigir o cadastro e mandar de novo)
    nx.st.retorno = { Titulo1: { NossoNumero: "101", "OcorrenciaOriginal.Descricao": "Entrada Rejeitada - CEP inválido" } };
    expect((await req("POST", "/v1/receber/retornos", { arquivo: Buffer.from("02RETORNO...").toString("base64") })).json).toMatchObject({ rejeitados: 1 });
  });
});
