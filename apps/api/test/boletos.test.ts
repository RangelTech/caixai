import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { lerIni } from "@caixai/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

function nextFalsa() {
  const st = { chamadas: [] as { metodo: string; corpo: Record<string, unknown> }[], pagos: new Map<string, string>(), seq: 100 };
  const f: typeof fetch = async (url, init) => {
    const metodo = String(url).split("/ws/v1/")[1]!;
    const corpo = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    st.chamadas.push({ metodo, corpo });
    const ok = (dados: unknown) => new Response(JSON.stringify({ sucesso: true, mensagem: "", dados }), { status: 200 });
    if (metodo === "clientes/ClienteIncluir") return ok({ Token: "NXT-LOJA" });
    if (metodo === "pix/Config" || metodo.startsWith("pix/ConfigPSP") || metodo === "boleto/Config") return ok({});
    if (metodo === "boleto/EnviarBoleto") {
      if (corpo.OperacaoCobranca === 2) return ok({ MsgRetorno: "baixado" });
      const nn = String(++st.seq).padStart(10, "0");
      return ok({ NossoNumero: nn, LinhaDigitavel: `07790.00116 ${nn}`, CodBarras: `0779${nn}`, URL: `https://banco/b/${nn}`, PDF: "JVBERi0xLjQ=" });
    }
    if (metodo === "boleto/ConsultarTituloRetorno") {
      const nn = String(corpo.Identificador);
      return ok({ Retorno: st.pagos.has(nn) ? { TITULORETORNO1: { NossoNumero: nn, ValorPago: st.pagos.get(nn), DataCredito: "03/12/2026" } } : { TITULORETORNO1: { NossoNumero: nn, ValorPago: "0,00" } } });
    }
    if (metodo === "boleto/ConsultarTitulos") {
      const r: Record<string, Record<string, string>> = { REGISTRO1: { IndicadorContinuidade: "0" } };
      let i = 1;
      for (const [nn, v] of st.pagos) r[`TITULORETORNO${i++}`] = { NossoNumero: nn, ValorPago: v, DataCredito: "03/12/2026" };
      return ok({ Retorno: r });
    }
    return new Response(JSON.stringify({ sucesso: false, mensagem: `método ${metodo}` }), { status: 404 });
  };
  return { st, f };
}

describe("boleto pelo banco do lojista via API NeXT (spec 72 §6)", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  let tenant: string;
  let loja: string;
  let cliente: string;
  let conta: string;
  const nx = nextFalsa();
  const req = async (m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const t = await r.text();
    return { status: r.status, json: t && t.startsWith("{") ? JSON.parse(t) : t, tipo: r.headers.get("content-type") };
  };
  const titulo = async (valor: number, venc: string) => {
    const id = crypto.randomUUID();
    await a.emTenant(tenant, (tx) => tx.insertInto("titulo_receber").values({ id, tenant_id: tenant, loja_id: loja, cliente_id: cliente, origem_tipo: "venda", origem_id: crypto.randomUUID(), parcela: 1, parcelas: 2, vencimento: venc, valor, status: "aberto", momento: Date.UTC(2026, 11, 3, 15), forma: "boleto", boleto_status: "a_emitir", boleto_ref: null, boleto_linha: null, boleto_codbarras: null, boleto_url: null, boleto_emitido_em: null, conta_pagamento_id: null, ...a.controle() }).execute());
    return id;
  };
  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => Date.UTC(2026, 11, 3, 15) });
    app = criarApp(a, { permiteCadastro: true, banco: { next: { cnpjSh: "65505647000110", tokenSh: "NXT-RT", ambiente: 1, fetch: nx.f }, chave: Buffer.alloc(32, 9) } });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Atacado Boleto", nome: "Dona", email: "dona@ab.com", senha: "senha-forte-1" }) })).json()).token;
    tenant = (await a.semTenant((tx) => tx.selectFrom("tenant").select("id").where("nome", "=", "Atacado Boleto").executeTakeFirstOrThrow())).id;
    await a.semTenant((tx) => tx.updateTable("tenant").set({ documento: "11222333000181" }).where("id", "=", tenant).execute());
    loja = (await req("GET", "/v1/eu")).json.lojas[0];
    cliente = (await req("POST", "/v1/clientes", { nome: "Mercearia do Zé", email: "ze@m.com" })).json.id;
    const r = await req("POST", "/v1/bancos/conectar", { banco: "inter", chave_pix: "11222333000181", client_id: "cid", client_secret: "sec", cert_key: "S0VZ", cert_cer: "Q0VS" });
    conta = r.json.id;
  });
  afterAll(async () => a.fechar());

  it("sem boleto configurado não emite; configura a conta (Config com o beneficiário em INI)", async () => {
    const t = await titulo(15000, "2026-12-28");
    expect((await req("POST", `/v1/receber/titulos/${t}/boleto`)).json.erro).toBe("sem_boleto");
    const c = await req("POST", `/v1/bancos/${conta}/boleto`, { agencia: "0001", conta: "1234567", digito_conta: "8", carteira: "112", multa_pct: 2, juros_mes_pct: 1, client_id: "cid", client_secret: "sec", cert_key: "S0VZ", cert_cer: "Q0VS" });
    expect(c.status, JSON.stringify(c.json)).toBe(200);
    const cfg = nx.st.chamadas.find((x) => x.metodo === "boleto/Config")!.corpo;
    expect(cfg).toMatchObject({ TipoCobranca: 42, NumeroBanco: 77, IndicadorPix: true, ChavePix: "11222333000181", AmbienteBanco: 1 });
    expect(lerIni(String(cfg.CedenteIni)).Conta).toMatchObject({ Agencia: "0001", Conta: "1234567", DigitoConta: "8" });
  });

  it("cliente sem CPF/endereço: avisa o que falta; completo: registra híbrido, guarda linha e PDF e conta na cota", async () => {
    const t = await titulo(15000, "2026-12-28");
    const r = await req("POST", `/v1/receber/titulos/${t}/boleto`);
    expect(r.json.erro).toBe("cliente_incompleto");
    expect(r.json.mensagem).toMatch(/CPF\/CNPJ.*endereço/);
    await a.emTenant(tenant, (tx) => tx.updateTable("cliente").set({ documento: "52998224725", endereco_json: JSON.stringify({ logradouro: "Rua 1", numero: "10", bairro: "Centro", municipio: "Goiânia", uf: "GO", cep: "74000000" }) }).where("id", "=", cliente).execute());
    const e = await req("POST", `/v1/receber/titulos/${t}/boleto`);
    expect(e.status, JSON.stringify(e.json)).toBe(201);
    expect(e.json).toMatchObject({ pdf: true });
    const ini = lerIni(String(nx.st.chamadas.filter((x) => x.metodo === "boleto/EnviarBoleto").at(-1)!.corpo.ArquivoIni));
    expect(ini.Titulo1).toMatchObject({ ValorDocumento: "150,00", Vencimento: "28/12/2026", "Sacado.CNPJCPF": "52998224725", PercentualMulta: "2,00" });
    const row = await a.emTenant(tenant, (tx) => tx.selectFrom("titulo_receber").selectAll().where("id", "=", t).executeTakeFirstOrThrow());
    expect(row).toMatchObject({ boleto_status: "emitido", conta_pagamento_id: conta });
    expect(row.boleto_linha).toContain("07790");
    const pdf = await req("GET", `/v1/receber/titulos/${t}/boleto.pdf`);
    expect(pdf.tipo).toBe("application/pdf");
    expect((await req("GET", "/v1/plano/uso")).json.itens.find((m: { recurso: string }) => m.recurso === "boletos").usado).toBe(1);
    expect((await req("POST", `/v1/receber/titulos/${t}/boleto`)).json.erro).toBe("ja_emitido");
    // pago pelo cliente: "Atualizar" consulta e dá baixa
    nx.st.pagos.set(row.boleto_ref!, "150,00");
    const at = await req("POST", `/v1/receber/titulos/${t}/boleto/atualizar`);
    expect(at.json).toMatchObject({ pago: true, baixou: true, valor_pago: 15000, data_credito: "2026-12-03" });
    const pago = await a.emTenant(tenant, (tx) => tx.selectFrom("titulo_receber").select(["status", "boleto_status"]).where("id", "=", t).executeTakeFirstOrThrow());
    expect(pago).toEqual({ status: "pago", boleto_status: "pago" });
    expect((await req("POST", `/v1/receber/titulos/${t}/boleto/atualizar`)).json.baixou).toBe(false);
  });

  it("rotinas: emite os 'a emitir' sozinho e baixa os pagos pela lista do dia", async () => {
    const t1 = await titulo(5000, "2026-12-20");
    const t2 = await titulo(7000, "2027-01-20");
    expect(await app.bancos.emitirBoletos()).toBe(3); // os 2 novos + o do 1º teste, que ficou "a emitir" sem configuração
    const refs = await a.emTenant(tenant, (tx) => tx.selectFrom("titulo_receber").select(["id", "boleto_ref"]).where("id", "in", [t1, t2]).execute());
    nx.st.pagos.set(refs.find((r) => r.id === t1)!.boleto_ref!, "50,00");
    expect(await app.bancos.baixarBoletos()).toBe(1);
    expect((await a.emTenant(tenant, (tx) => tx.selectFrom("titulo_receber").select("status").where("id", "=", t1).executeTakeFirstOrThrow())).status).toBe("pago");
    // alterar no banco: novo vencimento (operação 1); o título acompanha (spec 81 item 59)
    const alt = await req("POST", `/v1/receber/titulos/${t2}/boleto/alterar`, { vencimento: "2027-01-15" });
    expect(alt.status, JSON.stringify(alt.json)).toBe(200);
    expect(nx.st.chamadas.some((x) => x.metodo === "boleto/EnviarBoleto" && x.corpo.OperacaoCobranca === 1)).toBe(true);
    expect((await a.emTenant(tenant, (tx) => tx.selectFrom("titulo_receber").select("vencimento").where("id", "=", t2).executeTakeFirstOrThrow())).vencimento).toBe("2027-01-15");
    expect((await req("POST", `/v1/receber/titulos/${t2}/boleto/alterar`, {})).json.erro).toBe("nada_a_alterar");
    // cancelar no banco o que não foi pago
    expect((await req("POST", `/v1/receber/titulos/${t2}/boleto/cancelar`)).status).toBe(204);
    expect(nx.st.chamadas.some((x) => x.metodo === "boleto/EnviarBoleto" && x.corpo.OperacaoCobranca === 2)).toBe(true);
    expect((await a.emTenant(tenant, (tx) => tx.selectFrom("titulo_receber").select("boleto_status").where("id", "=", t2).executeTakeFirstOrThrow())).boleto_status).toBe("cancelado");
  });

  it("lote: emite vários e devolve as falhas", async () => {
    const ids = [await titulo(1000, "2026-12-30"), await titulo(2000, "2026-12-31"), crypto.randomUUID()];
    const r = await req("POST", "/v1/receber/boletos/emitir", { ids });
    expect(r.json.emitidos).toBe(2);
    expect(r.json.falhas).toHaveLength(1);
  });
  it("banco sem Pix (Caixa) emite boleto pela conta de boleto da loja; Ailos é boleto por arquivo (spec 81 §N)", async () => {
    const cx = await req("POST", "/v1/bancos/conectar", { banco: "caixa" });
    expect(cx.status, JSON.stringify(cx.json)).toBe(201);
    const c = await req("POST", `/v1/bancos/${cx.json.id}/boleto`, { agencia: "1234", conta: "56789", digito_conta: "0", codigo_cedente: "123456" });
    expect(c.status, JSON.stringify(c.json)).toBe(200);
    expect(nx.st.chamadas.filter((x) => x.metodo === "boleto/Config").at(-1)!.corpo).toMatchObject({ TipoCobranca: 3, NumeroBanco: 104, IndicadorPix: false });
    const ai = await req("POST", "/v1/bancos/conectar", { banco: "ailos", chave_pix: "11222333000181", client_id: "a", client_secret: "b", cert_key: "S0VZ", cert_cer: "Q0VS", cert_root: "Uk9PVA==" });
    expect((await req("POST", `/v1/bancos/${ai.json.id}/boleto`, { agencia: "1", conta: "2" })).json.erro).toBe("boleto_por_arquivo");
  });
});
