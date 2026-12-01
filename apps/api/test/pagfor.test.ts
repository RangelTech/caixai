import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

/** Código de barras de boleto com o DV geral certo. */
function barras(sem43: string) {
  let s = 0;
  let p = 2;
  for (let i = sem43.length - 1; i >= 0; i--) {
    s += Number(sem43[i]) * p;
    p = p === 9 ? 2 : p + 1;
  }
  const r = 11 - (s % 11);
  return sem43.slice(0, 4) + (r === 0 || r > 9 ? 1 : r) + sem43.slice(4);
}

function nextFalsa() {
  const st = { chamadas: [] as { metodo: string; corpo: Record<string, unknown> }[], retorno: {} as Record<string, Record<string, string>> };
  const f: typeof fetch = async (url, init) => {
    const metodo = String(url).split("/ws/v1/")[1]!;
    const corpo = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    st.chamadas.push({ metodo, corpo });
    const ok = (dados: unknown) => new Response(JSON.stringify({ sucesso: true, mensagem: "", dados }), { status: 200 });
    if (metodo === "clientes/ClienteIncluir") return ok({ Token: "NXT-LOJA" });
    if (metodo === "pagfor/Config") return ok({});
    if (metodo === "pagfor/GerarRemessa") return ok({ NomeArquivo: "x.rem", ArquivoRemessa: Buffer.from("34100000      0802 REMESSA FALSA\r\n", "latin1").toString("base64") });
    if (metodo === "pagfor/LerRetorno") return ok({ ArqIniRetorno: st.retorno });
    return new Response(JSON.stringify({ sucesso: false, mensagem: `método ${metodo}` }), { status: 404 });
  };
  return { st, f };
}

describe("pagar fornecedores pelo banco (PagFor, spec 72 §10)", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  const nx = nextFalsa();
  const req = async (m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const t = await r.text();
    return { status: r.status, json: t ? (() => { try { return JSON.parse(t); } catch { return t; } })() : null };
  };
  const ids: Record<string, string> = {};
  const linha = barras("2379" + "1500" + "0000015000" + "1234567890123456789012345");

  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => Date.UTC(2026, 11, 1, 15) });
    app = criarApp(a, { permiteCadastro: true, banco: { next: { cnpjSh: "65505647000110", tokenSh: "NXT-RT", ambiente: 1, fetch: nx.f }, chave: Buffer.alloc(32, 9) } });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Loja Paga", nome: "Dona", email: "dona@lp.com", senha: "senha-forte-1" }) })).json()).token;
    const tenant = (await a.semTenant((tx) => tx.selectFrom("tenant").select("id").where("nome", "=", "Loja Paga").executeTakeFirstOrThrow())).id;
    await a.semTenant((tx) => tx.updateTable("tenant").set({ documento: "11222333000181" }).where("id", "=", tenant).execute());
  });
  afterAll(async () => a.fechar());

  it("fornecedor guarda a chave Pix e a conta; chave inválida é recusada", async () => {
    expect((await req("POST", "/v1/fornecedores", { nome: "Ruim", pagamento: { pix_chave: "nada" } })).status).toBe(422);
    ids.f1 = (await req("POST", "/v1/fornecedores", { nome: "Distribuidora Boa", documento: "22.333.444/0001-81", pagamento: { pix_chave: "financeiro@boa.com", banco: "237", agencia: "1234", conta: "56789", conta_dv: "0" } })).json.id;
    ids.f2 = (await req("POST", "/v1/fornecedores", { nome: "Sem Conta", documento: "529.982.247-25" })).json.id;
    const l = (await req("GET", "/v1/fornecedores")).json as { id: string; pagamento: unknown }[];
    expect(l.find((x) => x.id === ids.f1)!.pagamento).toMatchObject({ pix_chave: "financeiro@boa.com", banco: "237" });
    expect((await req("PATCH", `/v1/fornecedores/${ids.f2}`, { pagamento: { pix_chave: "52998224725" } })).status).toBe(200);
  });

  it("configura a conta pagadora no PagFor (só a conta, sem credencial do banco)", async () => {
    const r = await req("POST", "/v1/bancos/pagfor", { banco_numero: "341", agencia: "1234", conta: "56789", conta_dv: "1" });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const cfg = nx.st.chamadas.find((x) => x.metodo === "pagfor/Config")!.corpo;
    expect(cfg.Banco).toBe("341");
    expect(String(cfg.EmpresaIni)).toContain("NumeroInscricao=11222333000181");
    expect(String(cfg.EmpresaIni)).toContain("UsarDadosConfig=1");
    expect((await req("GET", "/v1/bancos/pagfor")).json.conta).toMatchObject({ banco: "341", conta: "56789-1" });
  });

  it("marca como pagar, gera a remessa (um lote por forma) e o que falta volta com motivo", async () => {
    const nova = async (descricao: string, valor: number, fornecedor_id: string | null) => (await req("POST", "/v1/pagar", { descricao, valor, vencimento: "2026-12-10", fornecedor_id })).json.ids[0] as string;
    ids.boleto = await nova("Boleto mercadoria", 15000, ids.f1!);
    ids.pix = await nova("Frete por Pix", 35000, ids.f1!);
    ids.ted = await nova("Serviço por TED", 150000, ids.f1!);
    ids.semconta = await nova("TED sem conta", 1000, ids.f2!);
    expect((await req("PUT", `/v1/pagar/${ids.boleto}/banco`, { forma: "boleto", linha: "123" })).status).toBe(422);
    expect((await req("PUT", `/v1/pagar/${ids.boleto}/banco`, { forma: "boleto", linha })).json).toEqual({ aviso: null });
    await req("PUT", `/v1/pagar/${ids.pix}/banco`, { forma: "pix" });
    await req("PUT", `/v1/pagar/${ids.ted}/banco`, { forma: "ted" });
    await req("PUT", `/v1/pagar/${ids.semconta}/banco`, { forma: "ted" });
    expect((await req("GET", "/v1/pagar/remessas")).json.prontas).toEqual({ quantidade: 4, total: 201000 });

    const r = await req("POST", "/v1/pagar/remessas", {});
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    expect(r.json).toMatchObject({ numero: 1, nome_arquivo: "PG000001.REM", quantidade: 3, total: 200000 });
    expect(r.json.falhas).toEqual([expect.objectContaining({ titulo_id: ids.semconta, motivo: expect.stringContaining("banco, agência e conta") })]);
    const ini = String(nx.st.chamadas.find((x) => x.metodo === "pagfor/GerarRemessa")!.corpo.ArquivoIni);
    expect(ini).toContain("FormaLancamento=31");
    expect(ini).toContain(`CodigoBarras=${linha}`);
    expect(ini).toContain("FormaLancamento=45");
    expect(ini).toContain("PixChave=financeiro@boa.com");
    expect(ini).toContain("FormaLancamento=41");
    expect(ini).toContain("Pagador.Inscricao.Numero=11222333000181");
    const arq = await app.request(`/v1/pagar/remessas/${r.json.id}/arquivo`, { headers: { authorization: `Bearer ${tk}` } });
    expect(await arq.text()).toContain("REMESSA FALSA");
    // já está no banco: não entra de novo nem muda a forma
    expect((await req("PUT", `/v1/pagar/${ids.pix}/banco`, { forma: "ted" })).status).toBe(409);
    expect((await req("GET", "/v1/pagar/remessas")).json.prontas.quantidade).toBe(1);
  });

  it("retorno: pago dá baixa, agendado fica no banco, rejeitado volta com o motivo e pode ir de novo", async () => {
    const lista = (await req("GET", "/v1/pagar?situacao=aberto")).json.contas as { id: string; pagfor_status: string | null }[];
    expect(lista.find((x) => x.id === ids.boleto)!.pagfor_status).toBe("remessa");
    const ref = (id: string) => id.replace(/-/g, "").slice(-20).toUpperCase();
    nx.st.retorno = {
      Retorno: { Banco: "341", Avisos: "4" },
      "Registro0.Aviso.1": { CodigoRetorno: "00", MensagemRetorno: "PAGAMENTO EFETUADO", Segmento: "J", SeuNumero: ref(ids.boleto!) },
      "Registro0.Aviso.2": { CodigoRetorno: "BD", MensagemRetorno: "PAGAMENTO AGENDADO", Segmento: "A", SeuNumero: ref(ids.pix!) },
      "Registro0.Aviso.3": { CodigoRetorno: "AP", MensagemRetorno: "DATA DE PAGAMENTO INVALIDA", Segmento: "A", SeuNumero: ref(ids.ted!) },
      "Registro0.Aviso.4": { CodigoRetorno: "00", MensagemRetorno: "PAGAMENTO EFETUADO", Segmento: "A", SeuNumero: "OUTRO" },
    };
    const r = await req("POST", "/v1/pagar/retornos", { nome: "ret.ret", arquivo: Buffer.from("RETORNO", "latin1").toString("base64") });
    expect(r.json).toMatchObject({ lidos: 4, pagos: 1, agendados: 1, rejeitados: 1, nao_encontrados: 1 });
    expect(nx.st.chamadas.find((x) => x.metodo === "pagfor/LerRetorno")!.corpo.ArquivoRetorno).toBe("RETORNO");
    const pagos = (await req("GET", "/v1/pagar?situacao=pago")).json.contas as { id: string; pagfor_status: string }[];
    expect(pagos.map((x) => x.id)).toEqual([ids.boleto]);
    const abertos = (await req("GET", "/v1/pagar?situacao=aberto")).json.contas as { id: string; pagfor_status: string | null; pagfor_erro: string | null }[];
    expect(abertos.find((x) => x.id === ids.pix)!.pagfor_status).toBe("agendado");
    expect(abertos.find((x) => x.id === ids.ted)).toMatchObject({ pagfor_status: "rejeitado", pagfor_erro: "AP DATA DE PAGAMENTO INVALIDA" });
    // o rejeitado e o que faltava conta voltam para a próxima remessa
    expect((await req("GET", "/v1/pagar/remessas")).json.prontas.quantidade).toBe(2);
    // o agendado é pago no dia: segundo retorno baixa
    nx.st.retorno = { "Registro0.Aviso.1": { CodigoRetorno: "00", MensagemRetorno: "PAGAMENTO EFETUADO", SeuNumero: ref(ids.pix!) } };
    expect((await req("POST", "/v1/pagar/retornos", { arquivo: Buffer.from("RETORNO2", "latin1").toString("base64") })).json.pagos).toBe(1);
    // retorno repetido não paga duas vezes
    expect((await req("POST", "/v1/pagar/retornos", { arquivo: Buffer.from("RETORNO2", "latin1").toString("base64") })).json.pagos).toBe(0);
  });
});
