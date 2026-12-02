/**
 * Teste REAL na SEFAZ GO (homologação, sem valor fiscal) com o e-CNPJ de uma empresa de verdade.
 * Só roda com CAIXAI_HOMOLOG_PFX, CAIXAI_HOMOLOG_SENHA, CAIXAI_HOMOLOG_CSC_ID, CAIXAI_HOMOLOG_CSC, CAIXAI_HOMOLOG_CNPJ,
 * CAIXAI_HOMOLOG_IE (e opcionais CAIXAI_HOMOLOG_RAZAO, CAIXAI_HOMOLOG_REGIME). Nunca imprime segredo.
 *
 * Cobre o que o simulador não prova: dois caixas emitindo ao mesmo tempo (online), os dois sem internet em contingência
 * (tpEmis 9, série própria de cada computador), a volta da rede com a transmissão, e NF-e, CC-e, cancelamento e inutilização.
 * Evidência (chaves, cStat, protocolos) vai para infra/validacoes/.
 */
import { PGlite } from "@electric-sql/pglite";
import { criarApp, type AppCaixai } from "@caixai/api";
import { abrirSqliteNode, criarArmazem, gerarDdl, kyselyPglite, type Armazem } from "@caixai/db";
import { JANELA_MS } from "@caixai/sync";
import { uuidv7 } from "@caixai/core";
import { transporteHttps, type Transporte } from "@caixai/fiscal";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { configEmMemoria, criarServidorLocal, type GuardaConfig } from "../src/index.js";

const E = process.env;
const ligado = !!(E.CAIXAI_HOMOLOG_PFX && E.CAIXAI_HOMOLOG_SENHA && E.CAIXAI_HOMOLOG_CSC && E.CAIXAI_HOMOLOG_CNPJ && E.CAIXAI_HOMOLOG_IE);
const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));
const evidencia: Record<string, unknown>[] = [];
const anotar = (passo: string, x: Record<string, unknown>) => {
  evidencia.push({ passo, ...x });
  console.log(passo, JSON.stringify(x));
};

type Caixa = { nome: string; arm: Armazem; config: GuardaConfig; srv: ReturnType<typeof criarServidorLocal>; online: boolean; tk: string };

describe.skipIf(!ligado)("SEFAZ GO homologação REAL: dois caixas, contingência e eventos", () => {
  let nuvemArm: Armazem;
  let nuvem: AppCaixai;
  let dono: { token: string; tenantId: string; usuarioId: string; lojaId: string };
  let prod: string;
  const caixas: Caixa[] = [];
  // a SEFAZ guarda todo número já usado: cada rodada começa num número novo (senão 539 duplicidade)
  const base = Math.floor(Date.now() / 1000) % 900_000_000;
  // falhas de rede com a SEFAZ, de propósito, só na próxima autorização online
  let falha: "nenhuma" | "perde_resposta" | "nao_envia" = "nenhuma";
  const transporte: Transporte = async (url, soap, cert) => {
    const modo = url.includes("NFeAutorizacao4") ? falha : "nenhuma";
    if (modo !== "nenhuma") falha = "nenhuma";
    if (modo === "nao_envia") throw new Error("SEFAZ não respondeu em 30 s");
    const r = await transporteHttps(url, soap, cert);
    if (modo === "perde_resposta") throw new Error("SEFAZ não respondeu em 30 s");
    return r;
  };

  const chamar = async (app: { request: AppCaixai["request"] }, metodo: string, caminho: string, corpo?: unknown, token?: string) => {
    const r = await app.request(caminho, { method: metodo, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const t = await r.text();
    return { status: r.status, json: t ? JSON.parse(t) : null };
  };
  const naNuvem = (m: string, c: string, b?: unknown, t = dono.token) => chamar(nuvem, m, c, b, t);
  const noCaixa = (cx: Caixa, m: string, c: string, b?: unknown, t = cx.tk) => chamar(cx.srv.app as never, m, c, b, t);
  const sincronizar = async (cx: Caixa) => {
    await esperar(JANELA_MS + 300);
    return cx.srv.sincronizador.executar();
  };
  const vender = async (cx: Caixa, qtd: number) => {
    const id = uuidv7();
    const r = await noCaixa(cx, "POST", "/v1/vendas", { id, itens: [{ produto_id: prod, quantidade: qtd }], pagamentos: [{ forma: "dinheiro", valor: (1990 * qtd) / 1000 }] });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    return id;
  };

  beforeAll(async () => {
    const pgl = new PGlite();
    for (const s of gerarDdl("postgres")) await pgl.exec(s);
    nuvemArm = criarArmazem("postgres", kyselyPglite(pgl), { no: "nuvem" });
    nuvem = criarApp(nuvemArm, { permiteCadastro: true, fiscal: { chave: Buffer.alloc(32, 9), transporte } });
    dono = (await chamar(nuvem, "POST", "/v1/empresas", { empresa: "Auto Center Teste", nome: "Dono", email: "dono@homolog.test", senha: "senha-forte-1" })).json;
    for (const nome of ["Caixa 1", "Caixa 2"]) {
      const cx = { nome, arm: criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: nome.replace(" ", "").toLowerCase() }), config: configEmMemoria(), online: true, tk: "" } as Caixa;
      const f = (async (url: string, init?: RequestInit) => {
        if (!cx.online) throw new TypeError("fetch failed");
        return nuvem.request(url.replace("http://nuvem.test", ""), init);
      }) as unknown as typeof fetch;
      cx.srv = criarServidorLocal({ armazem: cx.arm, config: cx.config, fetch: f, tempoLoginNuvemMs: 3000, imprimir: async () => {}, copiarBanco: async () => "x.db" });
      caixas.push(cx);
    }
  }, 120_000);

  afterAll(async () => {
    for (const cx of caixas) cx.srv.sincronizador.parar();
    await Promise.all([nuvemArm?.fechar(), ...caixas.map((c) => c.arm.fechar())]);
    const pasta = resolve(__dirname, "../../../infra/validacoes");
    mkdirSync(pasta, { recursive: true });
    const arq = join(pasta, `homolog_go_${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "")}.json`);
    writeFileSync(arq, JSON.stringify({ quando: new Date().toISOString(), ambiente: "homologacao SEFAZ GO", cnpj: E.CAIXAI_HOMOLOG_CNPJ, evidencia }, null, 2));
    console.log("evidência:", arq);
  });

  it("configura a loja com o certificado real e ativa dois computadores de caixa", async () => {
    const end = { logradouro: "Avenida A", numero: "48", bairro: "Residencial Renata Park", cMun: "5221403", municipio: "Trindade", uf: "GO", cep: "75383-140" };
    const cfg = await naNuvem("PUT", "/v1/fiscal/config", {
      cnpj: E.CAIXAI_HOMOLOG_CNPJ, ie: E.CAIXAI_HOMOLOG_IE, regime: E.CAIXAI_HOMOLOG_REGIME ?? "mei", razao_social: (E.CAIXAI_HOMOLOG_RAZAO ?? "EMPRESA TESTE").slice(0, 60), endereco: end,
      ambiente: 2, serie_nfce: 1, proximo_nfce: base, serie_nfe: 1, proximo_nfe: base, csc_id: E.CAIXAI_HOMOLOG_CSC_ID ?? "1", csc: E.CAIXAI_HOMOLOG_CSC,
    });
    expect(cfg.status, JSON.stringify(cfg.json)).toBe(200);
    const cert = await naNuvem("POST", "/v1/fiscal/certificado", { pfx_base64: readFileSync(E.CAIXAI_HOMOLOG_PFX!).toString("base64"), senha: E.CAIXAI_HOMOLOG_SENHA });
    expect(cert.status, JSON.stringify(cert.json)).toBe(200);
    expect((await naNuvem("POST", "/v1/fiscal/modelos", { nome: "Revenda", perfil: { icms: "tributado", aliq_icms_bp: 0, pis_cofins: "tributado" }, padrao: true })).status).toBe(201);
    prod = (await naNuvem("POST", "/v1/produtos", { descricao: "Fluido de freio DOT4 500ml", preco: 1990, ncm: "38190000", controla_estoque: false })).json.id;

    for (const cx of caixas) {
      await esperar(JANELA_MS + 300);
      const r = await noCaixa(cx, "POST", "/local/ativar", { nuvem_url: "http://nuvem.test", email: "dono@homolog.test", senha: "senha-forte-1", nome_terminal: cx.nome }, "");
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      cx.tk = (await noCaixa(cx, "POST", "/v1/sessoes", { email: "dono@homolog.test", senha: "senha-forte-1" }, "")).json.token;
    }
    // série de contingência nova a cada rodada (homologação guarda os números de rodadas anteriores)
    const s0 = 600 + Math.floor(Math.random() * 140) * 2;
    for (const [i, cx] of caixas.entries()) {
      await nuvemArm.emTenant(dono.tenantId, (tx) => tx.insertInto("serie_contingencia").values({ id: uuidv7(), tenant_id: dono.tenantId, loja_id: dono.lojaId, terminal_id: cx.config.ler()!.terminal_id, serie: s0 + i, criado_em: Date.now() }).execute());
    }
    for (const cx of caixas) {
      await sincronizar(cx);
      expect((await noCaixa(cx, "POST", "/v1/caixa/abrir", { valor_abertura: 0 })).status).toBe(201);
      expect((await noCaixa(cx, "GET", "/v1/fiscal/pronto")).json).toMatchObject({ nfce: true, contingencia: true });
    }
  }, 180_000);

  it("online: os dois caixas emitem NFC-e ao mesmo tempo, sem número repetido, e a SEFAZ autoriza todas", async () => {
    const vendas: [Caixa, string][] = [];
    for (const cx of caixas) for (const q of [1000, 2000, 3000]) vendas.push([cx, await vender(cx, q)]);
    const rs = await Promise.all(vendas.map(([cx, v]) => noCaixa(cx, "POST", `/v1/vendas/${v}/nfce`)));
    const notas = await nuvemArm.emTenant(dono.tenantId, (tx) => tx.selectFrom("nota_fiscal").select(["serie", "numero", "status", "cstat", "motivo", "chave", "protocolo"]).where("modelo", "=", 65).orderBy("numero").execute());
    anotar("nfce_online_paralelo", { respostas: rs.map((r) => [r.status, r.json.status, r.json.motivo ?? null]), notas });
    expect(new Set(notas.map((n) => n.numero)).size).toBe(6);
    expect(notas.map((n) => n.numero)).toEqual(Array.from({ length: 6 }, (_, i) => base + i));
    expect(notas.map((n) => n.cstat), JSON.stringify(notas.map((n) => n.motivo))).toEqual(Array(6).fill("100"));
  }, 300_000);

  it("sem internet: cada caixa emite em contingência na própria série; as chaves nunca colidem", async () => {
    for (const cx of caixas) cx.online = false;
    const vendas: [Caixa, string][] = [];
    for (const cx of caixas) for (const q of [1000, 1000]) vendas.push([cx, await vender(cx, q)]);
    const rs = await Promise.all(vendas.map(([cx, v]) => noCaixa(cx, "POST", `/v1/vendas/${v}/nfce`)));
    anotar("nfce_contingencia_offline", { notas: rs.map((r) => ({ http: r.status, status: r.json.status, serie: r.json.serie, numero: r.json.numero, chave: r.json.chave })) });
    expect(rs.map((r) => r.status), JSON.stringify(rs.map((r) => r.json))).toEqual(Array(4).fill(201));
    expect(rs.every((r) => r.json.status === "contingencia" && r.json.chave.slice(34, 35) === "9")).toBe(true);
    expect(new Set(rs.map((r) => r.json.chave)).size).toBe(4);
    expect(new Set(rs.map((r) => `${r.json.serie}-${r.json.numero}`)).size).toBe(4);
    expect(new Set(rs.slice(0, 2).map((r) => r.json.serie)).size).toBe(1);
    expect(rs[0]!.json.serie).not.toBe(rs[2]!.json.serie);
  }, 300_000);

  it("a rede volta: os dois caixas transmitem juntos e a SEFAZ autoriza as notas de contingência", async () => {
    for (const cx of caixas) cx.online = true;
    for (const cx of caixas) await sincronizar(cx);
    const n = await Promise.all(caixas.map((cx) => cx.srv.transmitirContingencias()));
    const notas = await nuvemArm.emTenant(dono.tenantId, (tx) => tx.selectFrom("nota_fiscal").select(["serie", "numero", "status", "cstat", "motivo", "chave", "protocolo"]).where("tp_emis", "=", 9).orderBy("serie").orderBy("numero").execute());
    anotar("contingencia_transmitida", { transmitidas: n, notas });
    expect(notas).toHaveLength(4);
    expect(notas.map((x) => x.cstat), JSON.stringify(notas.map((x) => x.motivo))).toEqual(Array(4).fill("100"));
    for (const cx of caixas) {
      const locais = await cx.arm.emTenant(dono.tenantId, (tx) => tx.selectFrom("nota_fiscal").select("status").where("tp_emis", "=", 9).execute());
      expect(locais.map((x) => x.status)).toEqual(["autorizada", "autorizada"]);
    }
  }, 300_000);

  it("SEFAZ sem resposta com internet ok: o caixa vai para contingência e a nuvem resolve a tentativa online", async () => {
    const cx = caixas[0]!;
    // (a) a nota online chega e é autorizada, mas a resposta se perde: tem que ser cancelada por substituição (110112)
    falha = "perde_resposta";
    const v1 = await vender(cx, 1000);
    const r1 = await noCaixa(cx, "POST", `/v1/vendas/${v1}/nfce`);
    // (b) a nota online nem chega: o número fica pulado
    falha = "nao_envia";
    const v2 = await vender(cx, 1000);
    const r2 = await noCaixa(cx, "POST", `/v1/vendas/${v2}/nfce`);
    anotar("sefaz_sem_resposta_caixa", { a: [r1.status, r1.json.status, r1.json.serie, r1.json.numero], b: [r2.status, r2.json.status, r2.json.serie, r2.json.numero] });
    expect([r1.json.status, r2.json.status], JSON.stringify([r1.json, r2.json])).toEqual(["contingencia", "contingencia"]);

    await sincronizar(cx);
    expect(await cx.srv.transmitirContingencias()).toBe(2);
    const porVenda = async (v: string) => nuvemArm.emTenant(dono.tenantId, (tx) => tx.selectFrom("nota_fiscal").select(["tp_emis", "serie", "numero", "status", "cstat", "motivo"]).where("venda_id", "=", v).orderBy("tp_emis").execute());
    const n1 = await porVenda(v1);
    const n2 = await porVenda(v2);
    const ev = await nuvemArm.emTenant(dono.tenantId, (tx) => tx.selectFrom("nota_evento").select(["tipo", "cstat", "motivo", "protocolo"]).where("tipo", "=", "cancelamento_substituicao").execute());
    anotar("sefaz_sem_resposta_nuvem", { venda_a: n1, venda_b: n2, eventos_110112: ev });
    expect(n1.map((n) => [n.tp_emis, n.status])).toEqual([[1, "cancelada"], [9, "autorizada"]]);
    expect(ev[0]?.cstat, JSON.stringify(ev)).toBe("135");
    expect(n2.map((n) => [n.tp_emis, n.status])).toEqual([[1, "substituida"], [9, "autorizada"]]);
  }, 300_000);

  it("resposta perdida na emissão online: a venda fica pendente e a nova tentativa reconhece a nota já autorizada", async () => {
    await naNuvem("POST", "/v1/caixa/abrir", { valor_abertura: 0 });
    const v = uuidv7();
    expect((await naNuvem("POST", "/v1/vendas", { id: v, itens: [{ produto_id: prod, quantidade: 1000 }], pagamentos: [{ forma: "dinheiro", valor: 1990 }] })).status).toBe(201);
    falha = "perde_resposta";
    const r1 = await naNuvem("POST", `/v1/vendas/${v}/nfce`);
    const r2 = await naNuvem("POST", `/v1/vendas/${v}/nfce`);
    const notas = await nuvemArm.emTenant(dono.tenantId, (tx) => tx.selectFrom("nota_fiscal").select(["numero", "chave", "status", "cstat", "protocolo"]).where("venda_id", "=", v).execute());
    anotar("resposta_perdida_nova_tentativa", { primeira: [r1.status, r1.json.status], segunda: [r2.status, r2.json.status, r2.json.protocolo ?? null], notas });
    expect(r1.json.status).toBe("pendente");
    expect(r2.json.status, JSON.stringify(r2.json)).toBe("autorizada");
    expect(r2.json.chave).toBe(r1.json.chave);
    expect(notas).toHaveLength(1);
    expect(notas[0]!.protocolo).toMatch(/^\d{15}$/);
  }, 300_000);

  it("NFS-e Nacional (produção restrita): serviço da oficina emitido e cancelado", async () => {
    const end = { logradouro: "Avenida A", numero: "48", bairro: "Residencial Renata Park", cMun: "5221403", municipio: "Trindade", uf: "GO", cep: "75383-140" };
    const cfg = await naNuvem("PUT", "/v1/fiscal/config", {
      cnpj: E.CAIXAI_HOMOLOG_CNPJ, ie: E.CAIXAI_HOMOLOG_IE, regime: E.CAIXAI_HOMOLOG_REGIME ?? "mei", razao_social: (E.CAIXAI_HOMOLOG_RAZAO ?? "EMPRESA TESTE").slice(0, 60), endereco: end,
      ambiente: 2, ambiente_nfse: 2, serie_dps: 900, proximo_dps: base, ctribnac_padrao: "140101",
    });
    expect(cfg.status, JSON.stringify(cfg.json)).toBe(200);
    const r = await naNuvem("POST", "/v1/nfse", { tomador: { documento: "65.505.647/0001-10", nome: "Rangel Tech" }, descricao: "Troca de pastilhas de freio dianteiras e revisao do sistema de freio", valor: 15000 });
    anotar("nfse", { http: r.status, status: r.json.status, motivo: r.json.motivo ?? r.json.mensagem ?? null, chave: r.json.chave ?? null });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    expect(r.json.status).toBe("autorizada");
    const c = await naNuvem("POST", `/v1/notas/${r.json.id}/cancelar`, { motivo: "Servico lancado em duplicidade no sistema" });
    anotar("nfse_cancelamento", { http: c.status, ...c.json });
    expect(c.status, JSON.stringify(c.json)).toBe(200);
  }, 300_000);

  it("NF-e para cliente, carta de correção, cancelamento e inutilização", async () => {
    const cli = (await naNuvem("POST", "/v1/clientes", { nome: "Cliente Teste", documento: "529.982.247-25", endereco: { logradouro: "Rua 5", numero: "100", bairro: "Centro", cMun: "5208707", municipio: "Goiania", uf: "GO", cep: "74000-000" } })).json.id;
    await naNuvem("POST", "/v1/caixa/abrir", { valor_abertura: 0 });
    const v = uuidv7();
    expect((await naNuvem("POST", "/v1/vendas", { id: v, cliente_id: cli, itens: [{ produto_id: prod, quantidade: 4000 }], pagamentos: [{ forma: "pix", valor: 7960 }] })).status).toBe(201);
    const nfe = await naNuvem("POST", `/v1/vendas/${v}/nfe`);
    anotar("nfe", { http: nfe.status, status: nfe.json.status, motivo: nfe.json.motivo ?? null, chave: nfe.json.chave, protocolo: nfe.json.protocolo ?? null });
    expect(nfe.json.status, JSON.stringify(nfe.json)).toBe("autorizada");

    const cce = await naNuvem("POST", `/v1/notas/${nfe.json.id}/correcao`, { texto: "Corrigir a descricao do produto para fluido DOT4" });
    anotar("cce", { http: cce.status, ...cce.json });
    expect(cce.status, JSON.stringify(cce.json)).toBe(200);

    const nfce = (await nuvemArm.emTenant(dono.tenantId, (tx) => tx.selectFrom("nota_fiscal").select("id").where("modelo", "=", 65).where("tp_emis", "=", 1).orderBy("numero").executeTakeFirstOrThrow())).id;
    const canc = await naNuvem("POST", `/v1/notas/${nfce}/cancelar`, { motivo: "Venda desfeita a pedido do cliente no balcao" });
    anotar("cancelamento_nfce", { http: canc.status, ...canc.json });
    expect(canc.status, JSON.stringify(canc.json)).toBe(200);

    const cfg = (await naNuvem("GET", "/v1/fiscal/config")).json;
    const inut = await naNuvem("POST", "/v1/fiscal/inutilizacoes", { modelo: 65, serie: cfg.serie_nfce, inicio: cfg.proximo_nfce, fim: cfg.proximo_nfce + 1, justificativa: "Numeracao pulada por falha do sistema" });
    anotar("inutilizacao", { http: inut.status, ...inut.json });
    // 01/12/2026: a homologação da SEFAZ GO devolve 999 em TODA inutilização (modelo 55 e 65, qualquer faixa, XML idêntico ao
    // das bibliotecas de mercado). O Caixaí trata como recusa (422) e não mexe na numeração; reconferir quando a SEFAZ corrigir.
    if (inut.status === 422 && /não catalogado/i.test(inut.json.mensagem)) {
      expect((await naNuvem("GET", "/v1/fiscal/config")).json.proximo_nfce).toBe(cfg.proximo_nfce);
      return;
    }
    expect(inut.status, JSON.stringify(inut.json)).toBe(201);
  }, 300_000);
});
