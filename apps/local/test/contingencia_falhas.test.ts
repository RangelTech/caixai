import { PGlite } from "@electric-sql/pglite";
import { criarApp, type AppCaixai } from "@caixai/api";
import { abrirSqliteNode, criarArmazem, gerarDdl, kyselyPglite, type Armazem } from "@caixai/db";
import { JANELA_MS } from "@caixai/sync";
import { certificadoDeTeste, type Transporte } from "@caixai/fiscal";
import { uuidv7 } from "@caixai/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { configEmMemoria, criarServidorLocal } from "../src/index.js";

// Falhas de comunicação com a SEFAZ (provadas também na homologação real, test/homolog_real.test.ts):
// SEFAZ sem resposta com internet ok -> contingência + cancelamento por substituição; resposta perdida -> nova tentativa
// reconhece a nota já autorizada; nunca duas notas válidas para a mesma venda.
let agora = 1_764_000_000_000;
const passar = (ms: number) => (agora += ms);

/** SEFAZ falsa com memória: guarda o que autorizou, responde consulta (com digVal) e eventos. */
const autorizadas = new Map<string, { digest: string; serieNum: string; prot: string }>();
const eventos: string[] = [];
let falha: "nenhuma" | "perde_resposta" | "nao_envia" = "nenhuma";
let prot = 152260000000100;
let inutRecusa = false;
const inutilizados: string[] = [];
const sefaz: Transporte = async (url, soap) => {
  if (url.includes("NFeAutorizacao4")) {
    const modo = falha;
    falha = "nenhuma";
    if (modo === "nao_envia") throw new Error("SEFAZ não respondeu em 30 s");
    const chave = /Id="NFe(\d{44})"/.exec(soap)![1]!;
    const digest = /<DigestValue>([^<]+)</.exec(soap)![1]!;
    const serieNum = chave.slice(22, 34);
    let ret: string;
    if (autorizadas.has(chave)) ret = `<cStat>204</cStat><xMotivo>Rejeição: Duplicidade de NF-e</xMotivo>`;
    else if ([...autorizadas.values()].some((x) => x.serieNum === serieNum)) ret = `<cStat>539</cStat><xMotivo>Rejeição: Duplicidade de NF-e com diferença na Chave de Acesso</xMotivo>`;
    else {
      const p = String(prot++);
      autorizadas.set(chave, { digest, serieNum, prot: p });
      ret = `<nProt>${p}</nProt><digVal>${digest}</digVal><cStat>100</cStat><xMotivo>Autorizado o uso da NF-e</xMotivo>`;
    }
    if (modo === "perde_resposta") throw new Error("SEFAZ não respondeu em 30 s");
    return `<Envelope><retEnviNFe><cStat>104</cStat><protNFe versao="4.00"><infProt><chNFe>${chave}</chNFe>${ret}</infProt></protNFe></retEnviNFe></Envelope>`;
  }
  if (url.includes("NFeConsultaProtocolo4")) {
    const chave = /<chNFe>(\d{44})</.exec(soap)![1]!;
    const a = autorizadas.get(chave);
    if (!a) return `<Envelope><retConsSitNFe><cStat>217</cStat><xMotivo>Rejeição: NF-e não consta na base de dados da SEFAZ</xMotivo></retConsSitNFe></Envelope>`;
    return `<Envelope><retConsSitNFe><cStat>100</cStat><xMotivo>Autorizado o uso da NF-e</xMotivo><protNFe versao="4.00"><infProt><chNFe>${chave}</chNFe><nProt>${a.prot}</nProt><digVal>${a.digest}</digVal><cStat>100</cStat><xMotivo>Autorizado o uso da NF-e</xMotivo></infProt></protNFe></retConsSitNFe></Envelope>`;
  }
  if (url.includes("NFeRecepcaoEvento4")) {
    eventos.push(/<tpEvento>(\d+)</.exec(soap)![1]! + (soap.includes("<chNFeRef>") ? ":ref" : ""));
    return `<Envelope><retEnvEvento><cStat>128</cStat><retEvento><infEvento><cStat>135</cStat><xMotivo>Evento registrado e vinculado a NF-e</xMotivo><nProt>${prot++}</nProt></infEvento></retEvento></retEnvEvento></Envelope>`;
  }
  if (url.includes("NFeInutilizacao4")) {
    if (inutRecusa) return `<Envelope><retInutNFe><infInut><cStat>999</cStat><xMotivo>Rejeição: Erro não catalogado</xMotivo></infInut></retInutNFe></Envelope>`;
    inutilizados.push(/<nNFIni>(\d+)</.exec(soap)![1]!);
    return `<Envelope><retInutNFe><infInut><cStat>102</cStat><xMotivo>Inutilização de número homologado</xMotivo><nProt>${prot++}</nProt></infInut></retInutNFe></Envelope>`;
  }
  throw new Error(`serviço inesperado: ${url}`);
};

describe("contingência quando a SEFAZ não responde (com internet)", () => {
  let nuvemArm: Armazem;
  let nuvem: AppCaixai;
  let localArm: Armazem;
  let local: ReturnType<typeof criarServidorLocal>;
  let dono: { token: string; tenantId: string; lojaId: string };
  let tk: string;
  let prod: string;
  const chamar = async (app: { request: AppCaixai["request"] }, m: string, c: string, b?: unknown, t?: string) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", ...(t ? { authorization: `Bearer ${t}` } : {}) }, ...(b !== undefined ? { body: JSON.stringify(b) } : {}) });
    const x = await r.text();
    return { status: r.status, json: x ? JSON.parse(x) : null };
  };
  const naNuvem = (m: string, c: string, b?: unknown) => chamar(nuvem, m, c, b, dono.token);
  const noLocal = (m: string, c: string, b?: unknown) => chamar(local.app as never, m, c, b, tk);
  const sincronizar = () => (passar(JANELA_MS + 1), local.sincronizador.executar());
  const vender = async (noCaixa: boolean) => {
    const id = uuidv7();
    const r = await (noCaixa ? noLocal : naNuvem)("POST", "/v1/vendas", { id, itens: [{ produto_id: prod, quantidade: 1000 }], pagamentos: [{ forma: "dinheiro", valor: 500 }] });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    return id;
  };
  const notasDa = (venda: string) => nuvemArm.emTenant(dono.tenantId, (tx) => tx.selectFrom("nota_fiscal").select(["tp_emis", "status", "chave", "protocolo"]).where("venda_id", "=", venda).orderBy("tp_emis").execute());

  beforeAll(async () => {
    const pgl = new PGlite();
    for (const s of gerarDdl("postgres")) await pgl.exec(s);
    nuvemArm = criarArmazem("postgres", kyselyPglite(pgl), { no: "nuvem", agora: () => agora });
    nuvem = criarApp(nuvemArm, { permiteCadastro: true, fiscal: { chave: Buffer.alloc(32, 4), transporte: sefaz } });
    process.env.CAIXAI_ESPERA_999_MS = "1";
    dono = (await chamar(nuvem, "POST", "/v1/empresas", { empresa: "Mercadinho", nome: "Ana", email: "ana@m.com", senha: "senha-forte-1" })).json;
    const end = { logradouro: "Rua 1", numero: "10", bairro: "Centro", cMun: "5208707", municipio: "Goiania", uf: "GO", cep: "74000-000" };
    expect((await naNuvem("PUT", "/v1/fiscal/config", { cnpj: "65505647000110", ie: "101234567", regime: "simples", razao_social: "Mercadinho Ltda", endereco: end, csc_id: "1", csc: "C".repeat(32) })).status).toBe(200);
    expect((await naNuvem("POST", "/v1/fiscal/certificado", { pfx_base64: certificadoDeTeste().toString("base64"), senha: "teste" })).status).toBe(200);
    expect((await naNuvem("POST", "/v1/fiscal/modelos", { nome: "Revenda", perfil: { icms: "tributado", aliq_icms_bp: 1900, pis_cofins: "tributado" }, padrao: true })).status).toBe(201);
    prod = (await naNuvem("POST", "/v1/produtos", { descricao: "Pão", preco: 500, ncm: "19059090", controla_estoque: false })).json.id;
    localArm = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "caixa1", agora: () => agora });
    const f = (async (url: string, init?: RequestInit) => nuvem.request(url.replace("http://nuvem.test", ""), init)) as unknown as typeof fetch;
    local = criarServidorLocal({ armazem: localArm, config: configEmMemoria(), fetch: f, tempoLoginNuvemMs: 1000, imprimir: async () => {}, copiarBanco: async () => "x.db" });
    passar(JANELA_MS + 1);
    expect((await chamar(local.app as never, "POST", "/local/ativar", { nuvem_url: "http://nuvem.test", email: "ana@m.com", senha: "senha-forte-1", nome_terminal: "Caixa 1" })).status).toBe(201);
    tk = (await chamar(local.app as never, "POST", "/v1/sessoes", { email: "ana@m.com", senha: "senha-forte-1" })).json.token;
    await sincronizar();
    await noLocal("POST", "/v1/caixa/abrir", { valor_abertura: 0 });
    await naNuvem("POST", "/v1/caixa/abrir", { valor_abertura: 0 });
    expect((await noLocal("GET", "/v1/fiscal/pronto")).json).toMatchObject({ nfce: true, contingencia: true });
  });
  afterAll(async () => {
    local.sincronizador.parar();
    await Promise.all([nuvemArm.fechar(), localArm.fechar()]);
  });

  it("autorizada sem resposta: caixa emite em contingência; na volta a original é cancelada por substituição (110112)", async () => {
    const v = await vender(true);
    falha = "perde_resposta";
    const r = await noLocal("POST", `/v1/vendas/${v}/nfce`);
    expect(r.json, JSON.stringify(r.json)).toMatchObject({ status: "contingencia" });
    await sincronizar();
    expect(await local.transmitirContingencias()).toBe(1);
    expect((await notasDa(v)).map((n) => [n.tp_emis, n.status])).toEqual([[1, "cancelada"], [9, "autorizada"]]);
    expect(eventos).toContain("110112:ref");
  });

  it("nunca chegou à SEFAZ: contingência autorizada e o número pulado é inutilizado na hora", async () => {
    const v = await vender(true);
    falha = "nao_envia";
    expect((await noLocal("POST", `/v1/vendas/${v}/nfce`)).json.status).toBe("contingencia");
    await sincronizar();
    expect(await local.transmitirContingencias()).toBe(1);
    expect((await notasDa(v)).map((n) => [n.tp_emis, n.status])).toEqual([[1, "inutilizada"], [9, "autorizada"]]);
    const inut = await nuvemArm.emTenant(dono.tenantId, (tx) => tx.selectFrom("inutilizacao").select(["status", "inicio", "fim"]).execute());
    expect(inut).toEqual([expect.objectContaining({ status: "homologada" })]);
    expect(inutilizados).toEqual([String(inut[0]!.inicio)]);
  });

  it("SEFAZ recusa a inutilização: o número fica para a mão e aparece nos avisos da tela Notas", async () => {
    const v = await vender(true);
    falha = "nao_envia";
    inutRecusa = true;
    expect((await noLocal("POST", `/v1/vendas/${v}/nfce`)).json.status).toBe("contingencia");
    await sincronizar();
    expect(await local.transmitirContingencias()).toBe(1);
    inutRecusa = false;
    expect((await notasDa(v)).map((n) => [n.tp_emis, n.status])).toEqual([[1, "substituida"], [9, "autorizada"]]);
    const av = (await naNuvem("GET", "/v1/fiscal/avisos")).json;
    expect(av.a_inutilizar).toHaveLength(1);
    expect(av.contingencia_rejeitada).toHaveLength(0);
    // uma contingência rejeitada (ex.: dado fiscal errado) vira aviso vermelho
    await nuvemArm.emTenant(dono.tenantId, (tx) => tx.updateTable("nota_fiscal").set({ status: "rejeitada", motivo: "Rejeição: teste" }).where("venda_id", "=", v).where("tp_emis", "=", 9).execute());
    expect((await naNuvem("GET", "/v1/fiscal/avisos")).json.contingencia_rejeitada).toEqual([expect.objectContaining({ motivo: "Rejeição: teste" })]);
  });

  it("o caixa conta as notas de contingência paradas e as horas da mais antiga (prazo de 24 h)", async () => {
    const v = await vender(true);
    falha = "nao_envia";
    expect((await noLocal("POST", `/v1/vendas/${v}/nfce`)).json.status).toBe("contingencia");
    passar(21 * 3_600_000);
    expect((await noLocal("GET", "/v1/fiscal/pronto")).json).toMatchObject({ contingencia_pendentes: 1, contingencia_horas: 21 });
    await local.transmitirContingencias();
    expect((await noLocal("GET", "/v1/fiscal/pronto")).json).toMatchObject({ contingencia_pendentes: 0 });
  });

  it("resposta perdida (sem kit, na nuvem): a nova tentativa reconhece a autorizada pela consulta, mesma chave", async () => {
    const v = await vender(false);
    falha = "perde_resposta";
    const r1 = await naNuvem("POST", `/v1/vendas/${v}/nfce`);
    expect(r1.json.status).toBe("pendente");
    const r2 = await naNuvem("POST", `/v1/vendas/${v}/nfce`);
    expect(r2.json, JSON.stringify(r2.json)).toMatchObject({ status: "autorizada", chave: r1.json.chave });
    expect(await notasDa(v)).toEqual([expect.objectContaining({ status: "autorizada", chave: r1.json.chave })]);
  });

  it("duplicidade com outra nota no mesmo número continua rejeitada (o resumo não bate)", async () => {
    const v = await vender(false);
    // força a próxima NFC-e a cair num número que a SEFAZ já autorizou para outra venda
    const usado = [...autorizadas.keys()].find((k) => k.slice(20, 22) === "65" && k.slice(22, 25) === "001")!;
    await nuvemArm.emTenant(dono.tenantId, (tx) => tx.updateTable("config_fiscal").set({ proximo_nfce: Number(usado.slice(25, 34)) }).execute());
    await nuvemArm.emTenant(dono.tenantId, (tx) => tx.deleteFrom("nota_fiscal").where("chave", "=", usado).execute());
    const r = await naNuvem("POST", `/v1/vendas/${v}/nfce`);
    expect(r.json.status, JSON.stringify(r.json)).toBe("rejeitada");
    expect(r.json.cstat).toBe("539");
  });
});
