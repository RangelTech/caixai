import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { certificadoDeTeste } from "@caixai/fiscal";
import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

const AGORA = Date.UTC(2026, 11, 4, 15, 0);
const endereco = { logradouro: "Av Anhanguera", numero: "1500", bairro: "Setor Central", cMun: "5208707", municipio: "Goiania", uf: "GO", cep: "74043-010" };
const CH = "52261212345678000190550010000184381000000017";
const zip = (x: string) => gzipSync(Buffer.from(x)).toString("base64");
const RES = `<resNFe><chNFe>${CH}</chNFe><CNPJ>12345678000190</CNPJ><xNome>ATACADAO CENTRAL LTDA</xNome><dhEmi>2026-12-01T10:00:00-03:00</dhEmi><vNF>246.37</vNF><cSitNFe>1</cSitNFe></resNFe>`;
const PROC = `<nfeProc><NFe><infNFe Id="NFe${CH}"><ide><serie>1</serie><nNF>18438</nNF><dhEmi>2026-12-01T10:00:00-03:00</dhEmi></ide><emit><CNPJ>12345678000190</CNPJ><xNome>ATACADAO CENTRAL LTDA</xNome></emit><total><ICMSTot><vNF>246.37</vNF></ICMSTot></total></infNFe></NFe></nfeProc>`;
const ret = (cStat: string, ult: string, docs: string) => `<retDistDFeInt><cStat>${cStat}</cStat><xMotivo>x</xMotivo><ultNSU>${ult}</ultNSU><maxNSU>${ult}</maxNSU>${docs ? `<loteDistDFeInt>${docs}</loteDistDFeInt>` : ""}</retDistDFeInt>`;

describe("notas contra o CNPJ pela SEFAZ (spec 81 item 40)", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  const chamadas: string[] = [];
  let respostas: string[] = [];
  const req = async (m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const x = await r.text();
    return { status: r.status, json: x ? JSON.parse(x) : null };
  };
  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => AGORA });
    const transporte = async (url: string, soap: string) => {
      chamadas.push(url.includes("Distribuicao") ? "dist" : url.includes("RecepcaoEvento") ? `evento:${/<tpEvento>(\d+)/.exec(soap)?.[1]}` : url);
      if (url.includes("RecepcaoEvento")) return `<retEnvEvento><retEvento><infEvento><cStat>135</cStat><xMotivo>Evento registrado</xMotivo><nProt>891260000000001</nProt></infEvento></retEvento></retEnvEvento>`;
      return respostas.shift() ?? ret("137", "000000000000002", "");
    };
    app = criarApp(a, { permiteCadastro: true, fiscal: { chave: Buffer.alloc(32, 7), transporte } });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Mercado", nome: "Ana", email: "m@m.com", senha: "senha-forte-1" }) })).json()).token;
    await req("PUT", "/v1/fiscal/config", { cnpj: "65.505.647/0001-10", ie: "10.123.456-7", regime: "simples", razao_social: "Mercado Ltda", endereco, csc_id: "1", csc: "ABCDEF0123456789ABCDEF0123456789" });
    await req("POST", "/v1/fiscal/certificado", { pfx_base64: certificadoDeTeste().toString("base64"), senha: "teste" });
  });
  afterAll(async () => a.fechar());

  it("resumo entra, a ciência sai sozinha; a próxima busca traz o XML completo; sem nada novo, espera 1 hora", async () => {
    respostas = [ret("138", "000000000000001", `<docZip NSU="000000000000001" schema="resNFe_v1.01">${zip(RES)}</docZip>`), ret("137", "000000000000001", "")];
    const r1 = await req("POST", "/v1/entradas/sefaz/buscar", {});
    expect(r1.status, JSON.stringify(r1.json)).toBe(200);
    expect(r1.json).toMatchObject({ novas: 1 });
    expect(chamadas).toContain("evento:210210");
    const l1 = (await req("GET", "/v1/entradas")).json;
    expect(l1[0]).toMatchObject({ status: "sefaz_resumo", fonte: "sefaz", manifestacao: "ciencia", emitente_nome: "ATACADAO CENTRAL LTDA", total: 24637 });
    expect((await req("GET", `/v1/entradas/${l1[0].id}`)).json).toMatchObject({ resumo: true, itens: [], fornecedor: { nome: "ATACADAO CENTRAL LTDA" } });
    // a SEFAZ mandou esperar 1 hora
    expect((await req("POST", "/v1/entradas/sefaz/buscar", {})).json.erro).toBe("sefaz_aguarde");
    // passou a hora: chega o XML completo
    await a.emTenant((await a.semTenant((tx) => tx.selectFrom("tenant").select("id").executeTakeFirstOrThrow())).id, (tx) => tx.updateTable("dfe_controle").set({ proxima_busca: null }).execute());
    respostas = [ret("138", "000000000000002", `<docZip NSU="000000000000002" schema="procNFe_v4.00">${zip(PROC)}</docZip>`), ret("137", "000000000000002", "")];
    expect((await req("POST", "/v1/entradas/sefaz/buscar", {})).json).toMatchObject({ completas: 1 });
    const l2 = (await req("GET", "/v1/entradas")).json;
    expect(l2).toHaveLength(1);
    expect(l2[0]).toMatchObject({ status: "conferindo", numero: 18438 });
    // confirmar a operação
    expect((await req("POST", `/v1/entradas/${l2[0].id}/manifestar`, { tipo: "confirmacao" })).json).toMatchObject({ ok: true });
    expect(chamadas).toContain("evento:210200");
    expect((await req("GET", "/v1/entradas")).json[0].manifestacao).toBe("confirmacao");
  });
});
