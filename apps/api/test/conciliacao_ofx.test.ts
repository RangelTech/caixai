import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

// 03/12/2026 12:00 em Brasília
const AGORA = Date.UTC(2026, 11, 3, 15, 0);

const ofx = (linhas: string, saldo = "10450.10") => `OFXHEADER:100
DATA:OFXSGML

<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS>
<BANKACCTFROM><BANKID>0341<BRANCHID>1234<ACCTID>56789-0</BANKACCTFROM>
<BANKTRANLIST>
${linhas}
</BANKTRANLIST>
<LEDGERBAL><BALAMT>${saldo}<DTASOF>20261203</LEDGERBAL>
</STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;

describe("conferir extrato por OFX (spec 81 itens 78, 79, 80, 81)", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  const req = async (m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const t = await r.text();
    return { status: r.status, json: t ? JSON.parse(t) : null };
  };
  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "t1", agora: () => AGORA });
    app = criarApp(a, { permiteCadastro: true });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Mercadinho", nome: "Rita", email: "rita@m.com", senha: "senha-forte-1" }) })).json()).token;
    // conta de luz paga hoje pelo Gesthor: R$ 230,00
    const luz = (await req("POST", "/v1/pagar", { descricao: "Conta de luz", valor: 23000, vencimento: "2026-12-03" })).json;
    const id = luz.id ?? luz.ids?.[0];
    expect((await req("POST", `/v1/pagar/${id}/pagar`, { forma: "pix" })).status).toBeLessThan(300);
  });
  afterAll(async () => a.fechar());

  it("importa o OFX sem duplicar, casa a conta paga sozinho, guarda o saldo; o resto fica para identificar", async () => {
    const arq = ofx(`<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261203<TRNAMT>-230.00<FITID>L1<MEMO>PAG CONTA ENERGIA
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261202<TRNAMT>-49.90<FITID>L2<MEMO>TARIFA PACOTE 12/2026
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261202<TRNAMT>300.00<FITID>L3<MEMO>TED RECEBIDA`);
    const r = await req("POST", "/v1/conciliacao/ofx", { arquivo: arq });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toMatchObject({ lidos: 3, novos: 3, casados: 1, saldo: { valor: 1045010, data: "2026-12-03" } });
    expect((await req("POST", "/v1/conciliacao/ofx", { arquivo: arq })).json).toMatchObject({ novos: 0 });
    const l = (await req("GET", "/v1/conciliacao?situacao=a_identificar")).json;
    expect(l.totais).toMatchObject({ conciliados: 1, a_identificar: 2 });
    expect(l.contas[0]).toMatchObject({ ofx: true, extrato: { saldo: 1045010, saldo_em: "2026-12-03" } });
    expect((await req("GET", "/v1/financeiro/extrato/config")).json.saldos_banco).toEqual([{ conta: expect.stringContaining("56789-0"), saldo: 1045010, em: "2026-12-03" }]);
  });

  it("tarifa com 'lembrar' vira despesa paga e a próxima tarifa entra sozinha", async () => {
    const tarifa = (await req("GET", "/v1/conciliacao?situacao=a_identificar")).json.lancamentos.find((x: { descricao: string }) => x.descricao.startsWith("TARIFA"));
    expect((await req("POST", `/v1/conciliacao/${tarifa.id}`, { acao: "tarifa", lembrar: true })).status).toBe(204);
    const pagar = (await req("GET", "/v1/pagar?situacao=pago")).json.contas;
    expect(pagar.find((x: { descricao: string }) => x.descricao.startsWith("TARIFA"))).toMatchObject({ categoria: "Tarifas bancárias", valor: 4990 });
    const r = await req("POST", "/v1/conciliacao/ofx", { arquivo: ofx(`<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261203<TRNAMT>-49.90<FITID>L9<MEMO>TARIFA PACOTE 01/2027`) });
    expect(r.json).toMatchObject({ novos: 1, casados: 1 });
    // entrada não vira tarifa
    const ted = (await req("GET", "/v1/conciliacao?situacao=a_identificar")).json.lancamentos.find((x: { descricao: string }) => x.descricao.startsWith("TED"));
    expect((await req("POST", `/v1/conciliacao/${ted.id}`, { acao: "tarifa" })).json.erro).toBe("e_entrada");
    expect((await req("POST", "/v1/conciliacao/ofx", { arquivo: "data;valor" })).json.erro).toBe("ofx_invalido");
  });
});
