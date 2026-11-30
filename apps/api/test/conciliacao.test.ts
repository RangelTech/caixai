import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

function nextFalsa() {
  const st = { chamadas: [] as { metodo: string; corpo: Record<string, unknown> }[], cobs: new Map<string, number>() };
  const f: typeof fetch = async (url, init) => {
    const metodo = String(url).split("/ws/v1/")[1]!;
    const corpo = JSON.parse(String(init?.body ?? "{}")) as Record<string, string>;
    st.chamadas.push({ metodo, corpo });
    const ok = (dados: unknown) => new Response(JSON.stringify({ sucesso: true, mensagem: "", dados }), { status: 200 });
    if (metodo === "clientes/ClienteIncluir") return ok({ Token: "NXT-LOJA" });
    if (metodo === "pix/Config" || metodo.startsWith("pix/ConfigPSP") || metodo === "extrato/Config") return ok({});
    if (metodo === "pix/CriarCobrancaImediata") {
      st.cobs.set(corpo.TxId!, 2);
      return ok({ CodStatus: 1, PixCopiaeCola: "000201BANCO", QrCode: "" });
    }
    if (metodo === "pix/ConsultarCobrancaImediata") return ok({ CodStatus: 2, EndToEndId: "E2EPAGO1", ValorPIX: 50, DhPix: "03/12/2026" });
    if (metodo === "extrato/ConsultarExtrato")
      return ok({
        ArqIniExtrato: {
          ExtratoLancamento: { TotalPaginas: "1", Quantidade: "3" },
          Lancamento1: { Identificador: "L1", DataLancamento: "03/12/2026", TipoOperacao: "2", Descricao: "PIX RECEBIDO", Valor: "50,00", EndToEndId: "E2EPAGO1", NomeContraparte: "Ana" },
          Lancamento2: { Identificador: "L2", DataLancamento: "03/12/2026", TipoOperacao: "2", Descricao: "TED RECEBIDA", Valor: "1.200,00", NomeContraparte: "Cliente Atacado" },
          Lancamento3: { Identificador: "L3", DataLancamento: "03/12/2026", TipoOperacao: "1", Descricao: "TARIFA", Valor: "9,90" },
        },
      });
    return new Response(JSON.stringify({ sucesso: false, mensagem: `método ${metodo}` }), { status: 404 });
  };
  return { st, f };
}

describe("conciliação pelo extrato (spec 72 §7)", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  let conta: string;
  const nx = nextFalsa();
  const req = async (m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const t = await r.text();
    return { status: r.status, json: t ? JSON.parse(t) : null };
  };
  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => Date.UTC(2026, 11, 3, 15) });
    app = criarApp(a, { permiteCadastro: true, banco: { next: { cnpjSh: "65505647000110", tokenSh: "NXT-RT", ambiente: 1, fetch: nx.f }, chave: Buffer.alloc(32, 9) } });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Loja Concilia", nome: "Dona", email: "dona@lc.com", senha: "senha-forte-1" }) })).json()).token;
    const tenant = (await a.semTenant((tx) => tx.selectFrom("tenant").select("id").where("nome", "=", "Loja Concilia").executeTakeFirstOrThrow())).id;
    await a.semTenant((tx) => tx.updateTable("tenant").set({ documento: "11222333000181" }).where("id", "=", tenant).execute());
    conta = (await req("POST", "/v1/bancos/conectar", { banco: "inter", chave_pix: "11222333000181", client_id: "cid", client_secret: "sec", cert_key: "S0VZ", cert_cer: "Q0VS" })).json.id;
    // um Pix pelo banco já recebido (EndToEndId E2EPAGO1)
    const c = (await req("POST", "/v1/cobrancas", { tipo: "pix", valor: 5000, descricao: "Venda", origem_tipo: "venda" })).json;
    expect((await req("GET", `/v1/cobrancas/${c.id}`)).json.status).toBe("pago");
  });
  afterAll(async () => a.fechar());

  it("ativa o extrato da conta (credenciais no INI da seção do banco)", async () => {
    const r = await req("POST", `/v1/bancos/${conta}/extrato`, { conta: "1234567", client_id: "cid-extrato", client_secret: "sec-extrato" });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const cfg = nx.st.chamadas.find((x) => x.metodo === "extrato/Config")!.corpo;
    expect(cfg).toMatchObject({ Banco: "077", Ambiente: 2 });
    expect(String(cfg.ConfigIni)).toContain("[ExtratoAPIInter]");
    expect(String(cfg.ConfigIni)).toContain("ClientID=cid-extrato");
  });

  it("importa: casa o Pix já recebido, o resto fica a identificar; não duplica; conferir e ignorar", async () => {
    expect((await req("POST", "/v1/conciliacao/importar")).json).toEqual({ novos: 3, casados: 1 });
    const c = (await req("GET", "/v1/conciliacao")).json;
    expect(c.contas[0].extrato).toMatchObject({ ativo: true });
    expect(c.conciliados).toEqual([expect.objectContaining({ valor: 5000, credito: 1, casado_tipo: "cobranca", situacao: "conciliado" })]);
    expect(c.a_identificar.map((l: { descricao: string; valor: number }) => [l.descricao, l.valor])).toEqual([
      ["TED RECEBIDA", 120000],
      ["TARIFA", 990],
    ]);
    expect((await req("POST", "/v1/conciliacao/importar")).json).toEqual({ novos: 0, casados: 0 });
    const [ted, tarifa] = c.a_identificar;
    expect((await req("POST", `/v1/conciliacao/${ted.id}`, { acao: "conferido", nota: "pedido 55" })).status).toBe(204);
    expect((await req("POST", `/v1/conciliacao/${tarifa.id}`, { acao: "ignorar" })).status).toBe(204);
    expect((await req("GET", "/v1/conciliacao")).json.a_identificar).toEqual([]);
  });
});
