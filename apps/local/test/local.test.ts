import { PGlite } from "@electric-sql/pglite";
import { criarApp, type AppCaixai } from "@caixai/api";
import { abrirSqliteNode, criarArmazem, gerarDdl, kyselyPglite, type Armazem } from "@caixai/db";
import { JANELA_MS } from "@caixai/sync";
import { certificadoDeTeste, type Transporte } from "@caixai/fiscal";
import { decodificar } from "@caixai/impressao";
import { uuidv7, PERFIS_PADRAO } from "@caixai/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { configEmMemoria, criarServidorLocal, type GuardaConfig } from "../src/index.js";
import { versaoMaior } from "../src/servidor.js";
import { criarSimuladorIfood } from "../../api/src/servicos/ifoodSimulador.js";

let agora = 1_764_000_000_000;
const relogioTeste = () => agora;
const passar = (ms: number) => (agora += ms);

let nuvemArm: Armazem;
let nuvem: AppCaixai;
let localArm: Armazem;
let config: GuardaConfig;
let local: ReturnType<typeof criarServidorLocal>;
let online = true;
let copias = 0;
const impressos: Uint8Array[] = [];
/** SEFAZ falsa: autoriza tudo. */
const sefaz: Transporte = async (_u, soap) => {
  const chave = /Id="NFe(\d{44})"/.exec(soap)![1];
  return `<Envelope><retEnviNFe><cStat>104</cStat><protNFe versao="4.00"><infProt><chNFe>${chave}</chNFe><nProt>152260000000555</nProt><dhRecbto>2026-11-26T17:00:00-03:00</dhRecbto><cStat>100</cStat><xMotivo>Autorizado</xMotivo></infProt></protNFe></retEnviNFe></Envelope>`;
};
let dono: { token: string; tenantId: string; usuarioId: string; lojaId: string };

const fetchNuvem = (async (url: string, init?: RequestInit) => {
  if (!online) throw new TypeError("fetch failed");
  return nuvem.request(url.replace("http://nuvem.test", ""), init);
}) as unknown as typeof fetch;

const chamar = async (app: { request: AppCaixai["request"] }, metodo: string, caminho: string, corpo?: unknown, token?: string) => {
  const r = await app.request(caminho, {
    method: metodo,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}),
  });
  const t = await r.text();
  return { status: r.status, json: t ? JSON.parse(t) : null };
};
const naNuvem = (m: string, c: string, b?: unknown, t?: string) => chamar(nuvem, m, c, b, t);
const noLocal = (m: string, c: string, b?: unknown, t?: string) => chamar(local.app as never, m, c, b, t);
const sincronizar = async () => {
  passar(JANELA_MS + 1);
  return local.sincronizador.executar();
};

beforeAll(async () => {
  const pgl = new PGlite();
  for (const s of gerarDdl("postgres")) await pgl.exec(s);
  nuvemArm = criarArmazem("postgres", kyselyPglite(pgl), { no: "nuvem", agora: relogioTeste });
  nuvem = criarApp(nuvemArm, { permiteCadastro: true, fiscal: { chave: Buffer.alloc(32, 3), transporte: sefaz }, ifood: criarSimuladorIfood(relogioTeste), voz: { aoVivo: true, stt: { url: "http://stt.test/v1", chave: "k", fetch: (async () => new Response(JSON.stringify({ text: "troca de óleo e filtro" }))) as unknown as typeof fetch } } });
  dono = (await naNuvem("POST", "/v1/empresas", { empresa: "Padaria Pão Quente", nome: "Joana", email: "joana@pao.com", senha: "senha-forte-1" })).json;

  localArm = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "caixa1", agora: relogioTeste });
  config = configEmMemoria();
  local = criarServidorLocal({ armazem: localArm, config, fetch: fetchNuvem, tempoLoginNuvemMs: 1000, imprimir: async (_i, d) => void impressos.push(d), copiarBanco: async () => (copias++, "copia-teste.db") });
});
afterAll(async () => {
  local.sincronizador.parar();
  await Promise.all([nuvemArm.fechar(), localArm.fechar()]);
});

describe("servidor local do instalado", () => {
  it("antes de ativar: status diz que não está ativado e ninguém entra", async () => {
    expect((await noLocal("GET", "/local/status")).json.ativado).toBe(false);
    expect((await noLocal("POST", "/v1/sessoes", { email: "joana@pao.com", senha: "senha-forte-1" })).status).toBe(401);
  });

  it("ativação sem internet é recusada com mensagem clara", async () => {
    online = false;
    const r = await noLocal("POST", "/local/ativar", { nuvem_url: "http://nuvem.test", email: "joana@pao.com", senha: "senha-forte-1", nome_terminal: "Caixa 1" });
    expect(r.status).toBe(409);
    expect(r.json.erro).toBe("sem_internet");
    online = true;
  });

  it("senha errada não ativa", async () => {
    const r = await noLocal("POST", "/local/ativar", { nuvem_url: "http://nuvem.test", email: "joana@pao.com", senha: "errada-123", nome_terminal: "Caixa 1" });
    expect(r.status).toBe(401);
    expect(config.ler()).toBeNull();
  });

  it("ativa o computador: registra o terminal e traz os cadastros", async () => {
    passar(JANELA_MS + 1);
    const r = await noLocal("POST", "/local/ativar", { nuvem_url: "http://nuvem.test", email: "joana@pao.com", senha: "senha-forte-1", nome_terminal: "Caixa 1" });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    expect(r.json.empresa).toBe("Padaria Pão Quente");
    const c = config.ler()!;
    expect(c.loja_id).toBe(dono.lojaId);
    expect(c.chave_privada).toContain("PRIVATE KEY");
    const naWeb = await naNuvem("GET", "/v1/terminais", undefined, dono.token);
    expect(naWeb.json.map((t: { nome: string; sistema: string }) => t.nome)).toEqual(["Caixa 1"]);
    const perfis = await localArm.emTenant(dono.tenantId, (tx) => tx.selectFrom("perfil").select("id").execute());
    // a ativação traz os perfis padrão da nuvem (a lista cresce com os módulos: não fixar o número)
    expect(perfis).toHaveLength(PERFIS_PADRAO.length);
    expect((await noLocal("POST", "/local/ativar", { nuvem_url: "http://nuvem.test", email: "joana@pao.com", senha: "senha-forte-1" })).status).toBe(409);
  });

  it("entra com internet e sem internet; senha errada nunca", async () => {
    const on = await noLocal("POST", "/v1/sessoes", { email: "joana@pao.com", senha: "senha-forte-1" });
    expect(on.status).toBe(201);
    expect((await noLocal("GET", "/v1/eu", undefined, on.json.token)).json.usuario.email).toBe("joana@pao.com");
    online = false;
    const off = await noLocal("POST", "/v1/sessoes", { email: "joana@pao.com", senha: "senha-forte-1" });
    expect(off.status).toBe(201);
    expect((await noLocal("POST", "/v1/sessoes", { email: "joana@pao.com", senha: "chute-qualquer" })).status).toBe(401);
    online = true;
  });

  it("senha trocada na nuvem: a antiga deixa de valer no caixa, inclusive offline", async () => {
    expect((await naNuvem("PATCH", `/v1/usuarios/${dono.usuarioId}`, { senha: "senha-nova-22" }, dono.token)).status).toBe(200);
    const tokenNovo = (await naNuvem("POST", "/v1/sessoes", { email: "joana@pao.com", senha: "senha-nova-22" })).json.token;
    dono.token = tokenNovo;
    expect((await noLocal("POST", "/v1/sessoes", { email: "joana@pao.com", senha: "senha-forte-1" })).status).toBe(401);
    online = false;
    expect((await noLocal("POST", "/v1/sessoes", { email: "joana@pao.com", senha: "senha-forte-1" })).status).toBe(401);
    online = true;
    expect((await noLocal("POST", "/v1/sessoes", { email: "joana@pao.com", senha: "senha-nova-22" })).status).toBe(201);
  });

  it("PIN definido no caixa sobe e vale também na nuvem", async () => {
    const tk = (await noLocal("POST", "/v1/sessoes", { email: "joana@pao.com", senha: "senha-nova-22" })).json.token;
    expect((await noLocal("PUT", "/v1/eu/pin", { pin: "1234" }, tk)).status).toBe(422);
    expect((await noLocal("PUT", "/v1/eu/pin", { pin: "4826" }, tk)).status).toBe(204);
    await sincronizar();
    const r = await naNuvem("POST", "/v1/sessoes/pin", { tenant_id: dono.tenantId, usuario_id: dono.usuarioId, pin: "4826" });
    expect(r.status).toBe(201);
    // PIN errado 5 vezes trava
    for (let i = 0; i < 5; i++) expect((await noLocal("POST", "/v1/sessoes/pin", { tenant_id: dono.tenantId, usuario_id: dono.usuarioId, pin: "0000" })).status).toBe(401);
    expect((await noLocal("POST", "/v1/sessoes/pin", { tenant_id: dono.tenantId, usuario_id: dono.usuarioId, pin: "4826" })).status).toBe(429);
  });

  it("cadastro pela API local, offline, sobe quando a internet volta", async () => {
    const tk = (await noLocal("POST", "/v1/sessoes", { email: "joana@pao.com", senha: "senha-nova-22" })).json.token;
    online = false;
    const r = await noLocal("POST", "/v1/perfis", { nome: "Balconista", telas: ["pdv", "clientes"] }, tk);
    expect(r.status).toBe(201);
    const est = await sincronizar();
    expect(est.online).toBe(false);
    expect(est.pendentes).toBeGreaterThan(0);
    expect(est.ultimoErro).toContain("Sem internet");
    online = true;
    const est2 = await sincronizar();
    expect(est2.online).toBe(true);
    expect(est2.pendentes).toBe(0);
    const naWeb = await naNuvem("GET", "/v1/perfis", undefined, dono.token);
    expect(naWeb.json.find((p: { nome: string }) => p.nome === "Balconista")?.telas).toEqual(["clientes", "pdv"]);
    const status = (await noLocal("GET", "/local/status")).json;
    expect(status).toMatchObject({ ativado: true, online: true, pendentes: 0, empresa: "Padaria Pão Quente" });
  });

  it("NFC-e no caixa: sobe a venda, a nuvem emite e a nota volta para imprimir o DANFCE", async () => {
    // a nuvem tem o certificado; o caixa nunca vê
    const end = { logradouro: "Rua 1", numero: "10", bairro: "Centro", cMun: "5208707", municipio: "Goiania", uf: "GO", cep: "74000-000" };
    expect((await naNuvem("PUT", "/v1/fiscal/config", { cnpj: "65505647000110", ie: "101234567", regime: "simples", razao_social: "Padaria Pao Quente Ltda", endereco: end, csc_id: "1", csc: "C".repeat(32) }, dono.token)).status).toBe(200);
    expect((await naNuvem("POST", "/v1/fiscal/certificado", { pfx_base64: certificadoDeTeste().toString("base64"), senha: "teste" }, dono.token)).status).toBe(200);
    expect((await naNuvem("POST", "/v1/fiscal/modelos", { nome: "Revenda", perfil: { icms: "tributado", aliq_icms_bp: 1900, pis_cofins: "tributado" }, padrao: true }, dono.token)).status).toBe(201);
    const prod = (await naNuvem("POST", "/v1/produtos", { descricao: "Pao de queijo", preco: 350, ncm: "19059090" }, dono.token)).json.id;
    await sincronizar();

    const tk = (await noLocal("POST", "/v1/sessoes", { email: "joana@pao.com", senha: "senha-nova-22" })).json.token;
    expect((await noLocal("GET", "/v1/fiscal/pronto", undefined, tk)).json.nfce).toBe(true);
    online = false;
    // já com a cópia do certificado (recebida no pronto acima), segue emitindo sem internet
    expect((await noLocal("GET", "/v1/fiscal/pronto", undefined, tk)).json).toMatchObject({ nfce: true, contingencia: true, motivo: "sem_rede" });
    online = true;
    expect((await noLocal("GET", "/v1/fiscal/pronto")).status).toBe(401);

    expect((await noLocal("POST", "/v1/impressoras", { nome: "Caixa", endereco: "10.0.0.9" }, tk)).status).toBe(201);
    await noLocal("POST", "/v1/caixa/abrir", { valor_abertura: 0 }, tk);
    const venda = uuidv7();
    expect((await noLocal("POST", "/v1/vendas", { id: venda, itens: [{ produto_id: prod, quantidade: 3000 }], pagamentos: [{ forma: "dinheiro", valor: 1050 }] }, tk)).status).toBe(201);

    const r = await noLocal("POST", `/v1/vendas/${venda}/nfce`, undefined, tk);
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    expect(r.json).toMatchObject({ status: "autorizada", protocolo: "152260000000555" });
    expect(r.json.linha).toBeUndefined();
    // a nota já está no banco do caixa (reimprime sem internet)
    online = false;
    const imp = await noLocal("POST", `/v1/impressao/venda/${venda}`, { segunda_via: true }, tk);
    online = true;
    expect(imp.json).toMatchObject({ documento: "danfce" });
    const d = decodificar(impressos.at(-1)!);
    expect(d.linhas.join(" ")).toContain("152260000000555");
    expect(d.qrs).toHaveLength(1);
    // a sincronização seguinte não duplica nem estraga a nota
    await sincronizar();
    const notas = await localArm.emTenant(dono.tenantId, (tx) => tx.selectFrom("nota_fiscal").select(["status", "protocolo"]).execute());
    expect(notas).toEqual([{ status: "autorizada", protocolo: "152260000000555" }]);

    // o kit de contingência só vai para computador de caixa ativado, nunca para a sessão de uma pessoa
    expect((await naNuvem("POST", `/v1/fiscal/contingencia/kit?loja=${dono.lojaId}`, undefined, dono.token)).status).toBe(403);
    // o caixa já recebeu a cópia do certificado quando perguntou se emite (pronto, online)
    expect((await noLocal("GET", "/v1/fiscal/pronto", undefined, tk)).json).toMatchObject({ nfce: true, contingencia: true });

    // sem internet: emite em contingência (tpEmis 9) numa série só deste computador, imprime e segue vendendo
    online = false;
    expect((await noLocal("GET", "/v1/fiscal/pronto", undefined, tk)).json).toMatchObject({ nfce: true, contingencia: true, motivo: "sem_rede" });
    const offs = [];
    for (const qtd of [1000, 2000]) {
      const v = uuidv7();
      expect((await noLocal("POST", "/v1/vendas", { id: v, itens: [{ produto_id: prod, quantidade: qtd }], pagamentos: [{ forma: "dinheiro", valor: (350 * qtd) / 1000 }] }, tk)).status).toBe(201);
      const off = await noLocal("POST", `/v1/vendas/${v}/nfce`, undefined, tk);
      expect(off.status, JSON.stringify(off.json)).toBe(201);
      offs.push({ venda: v, ...off.json });
    }
    expect(offs.map((x) => [x.status, x.serie, x.numero])).toEqual([["contingencia", 501, 1], ["contingencia", 501, 2]]);
    expect(offs[0].chave.slice(34, 35)).toBe("9"); // tpEmis na chave
    expect(offs[0].qrcode).toMatch(/p=\d{44}\|2\|2\|\d{2}\|10\.50|p=\d{44}\|2\|2\|\d{2}\|3\.50/);
    const impOff = await noLocal("POST", `/v1/impressao/venda/${offs[0].venda}`, { segunda_via: true }, tk);
    expect(impOff.json).toMatchObject({ documento: "danfce" });
    expect(decodificar(impressos.at(-1)!).linhas.join(" ").toUpperCase()).toMatch(/CONTING[EÊ]NCIA/);
    // a mesma venda não ganha segunda nota
    expect((await noLocal("POST", `/v1/vendas/${offs[0].venda}/nfce`, undefined, tk)).status).toBe(409);

    // a rede voltou: as notas sobem, a nuvem transmite com o certificado dela e a nota volta autorizada
    online = true;
    expect(await local.transmitirContingencias()).toBe(2);
    const locais = await localArm.emTenant(dono.tenantId, (tx) => tx.selectFrom("nota_fiscal").select(["serie", "numero", "status", "tp_emis", "protocolo"]).where("serie", "=", 501).orderBy("numero").execute());
    expect(locais).toEqual([
      { serie: 501, numero: 1, status: "autorizada", tp_emis: 9, protocolo: "152260000000555" },
      { serie: 501, numero: 2, status: "autorizada", tp_emis: 9, protocolo: "152260000000555" },
    ]);
    const naNuvemNotas = await nuvemArm.emTenant(dono.tenantId, (tx) => tx.selectFrom("nota_fiscal").select(["status", "tp_emis"]).where("serie", "=", 501).execute());
    expect(naNuvemNotas).toEqual([{ status: "autorizada", tp_emis: 9 }, { status: "autorizada", tp_emis: 9 }]);
    expect(await local.transmitirContingencias()).toBe(0);
    await sincronizar();
    expect((await localArm.emTenant(dono.tenantId, (tx) => tx.selectFrom("nota_fiscal").select("status").where("serie", "=", 501).execute())).map((x) => x.status)).toEqual(["autorizada", "autorizada"]);
  });

  it("comanda do garçom (nuvem) desce para o caixa, fecha lá e a venda sobe", async () => {
    const lanche = (await naNuvem("POST", "/v1/produtos", { descricao: "Misto quente", preco: 1200, controla_estoque: false }, dono.token)).json.id;
    expect((await naNuvem("POST", "/v1/mesas", { de: 1, ate: 2 }, dono.token)).json.criadas).toBe(2);
    const mesa = (await naNuvem("GET", "/v1/mesas", undefined, dono.token)).json[0];
    const cm = (await naNuvem("POST", `/v1/mesas/${mesa.id}/itens`, { itens: [{ produto_id: lanche, quantidade: 2000 }] }, dono.token)).json;
    await sincronizar();
    const tk = (await noLocal("POST", "/v1/sessoes", { email: "joana@pao.com", senha: "senha-nova-22" })).json.token;
    const noCaixa = (await noLocal("GET", "/v1/mesas", undefined, tk)).json;
    expect(noCaixa.find((m: { id: string }) => m.id === mesa.id).comanda_id).toBe(cm.id);
    // fecha no caixa, mesmo sem internet
    online = false;
    const f = await noLocal("POST", `/v1/comandas/${cm.id}/fechar`, { pagamentos: [{ forma: "dinheiro", valor: 2640 }] }, tk);
    expect(f.status, JSON.stringify(f.json)).toBe(201);
    online = true;
    await sincronizar();
    const naWeb = (await naNuvem("GET", `/v1/comandas/${cm.id}`, undefined, dono.token)).json;
    expect(naWeb.status).toBe("fechada");
    expect((await naNuvem("GET", "/v1/mesas", undefined, dono.token)).json.find((m: { id: string }) => m.id === mesa.id).comanda_id).toBeNull();
  });

  it("o instalado não cadastra empresa nova", async () => {
    expect((await noLocal("POST", "/v1/empresas", { empresa: "X", nome: "X", email: "x@x.com", senha: "senha-forte-1" })).status).toBe(403);
  });

  it("atualização manual: pergunta à nuvem, caixa aberto bloqueia antes de tudo (spec 67 §27.2)", async () => {
    const st = (await noLocal("GET", "/local/status")).json;
    expect(st.versao_app).toBe("dev");
    const n = (await noLocal("GET", "/local/atualizacao")).json;
    expect(n).toMatchObject({ atual: "dev", disponivel: false });
    expect((await noLocal("POST", "/local/atualizar")).json.erro).toBe("caixa_aberto");
    expect(versaoMaior("0.1.60", "0.1.59")).toBe(true);
    expect(versaoMaior("0.2.0", "0.1.99")).toBe(true);
    expect(versaoMaior("0.1.59", "0.1.60")).toBe(false);
    expect(versaoMaior("0.1.60", "0.1.60")).toBe(false);
    expect(versaoMaior("0.1.60", "0.1.60-teste.1")).toBe(true);
  });

  it("licença: computador conhecido segue; sem rede vale a última resposta", async () => {
    expect(await local.verificarLicenca()).toBe("ok");
    online = false;
    expect(await local.verificarLicenca()).toBe("sem_rede");
    online = true;
    expect((await noLocal("GET", "/local/status")).json.bloqueio).toBeNull();
  });

  it("iFood no caixa instalado: repassa à nuvem com o token do terminal; sem internet avisa; sem Delivery no perfil, recusa", async () => {
    const tk = (await noLocal("POST", "/v1/sessoes", { email: "joana@pao.com", senha: "senha-nova-22" })).json.token;
    const r = await noLocal("GET", "/v1/ifood", undefined, tk);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toMatchObject({ ligado: true, simulador: true, vinculo: null });
    expect((await noLocal("GET", "/v1/ifood/lojas-autorizadas", undefined, tk)).json[0].nome).toBe("Restaurante de teste");
    online = false;
    expect((await noLocal("GET", "/v1/ifood/pendentes", undefined, tk)).json.erro).toBe("sem_rede");
    online = true;
    expect((await noLocal("GET", "/v1/ifood", undefined, "token-falso")).status).toBe(401);
  });

  it("ditado no caixa instalado: disponível e transcrição pela nuvem com o token do terminal; sem internet, desligado", async () => {
    const tk = (await noLocal("POST", "/v1/sessoes", { email: "joana@pao.com", senha: "senha-nova-22" })).json.token;
    expect((await noLocal("GET", "/v1/voz/disponivel", undefined, tk)).json).toEqual({ ao_vivo: true, gravacao: true });
    const fd = new FormData();
    fd.append("arquivo", new File([new Uint8Array(6000)], "fala.webm", { type: "audio/webm" }));
    const r = await (local.app as { request(u: string, i: RequestInit): Promise<Response> }).request("/v1/voz/transcrever", { method: "POST", headers: { authorization: `Bearer ${tk}` }, body: fd });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ texto: "troca de óleo e filtro" });
    online = false;
    const off = await noLocal("GET", "/v1/voz/disponivel", undefined, tk);
    expect(off.status).toBe(503);
    expect(off.json.mensagem).toBe("O ditado precisa de internet.");
    online = true;
    expect((await noLocal("GET", "/v1/voz/disponivel", undefined, "token-falso")).status).toBe(401);
  });

  it("fraude: computador desativado na nuvem guarda cópia, limpa o banco, trava e volta para a ativação", async () => {
    const terminal = config.ler()!.terminal_id;
    const tk = (await noLocal("POST", "/v1/sessoes", { email: "joana@pao.com", senha: "senha-nova-22" })).json.token;
    expect((await noLocal("GET", "/v1/produtos", undefined, tk)).json.length).toBeGreaterThan(0);
    expect((await naNuvem("PATCH", `/v1/terminais/${terminal}`, { ativo: false }, dono.token)).status).toBe(200);
    expect(await local.verificarLicenca()).toBe("fraude");
    expect(copias).toBe(1);
    expect(config.ler()).toBeNull();
    const n = await localArm.semTenant((tx) => tx.selectFrom("produto").select("id").execute());
    expect(n).toHaveLength(0);
    const bloqueado = await noLocal("GET", "/v1/produtos", undefined, tk);
    expect(bloqueado.status).toBe(403);
    expect(bloqueado.json.detalhe.fraude).toBe(true);
    expect((await noLocal("GET", "/local/status")).json).toMatchObject({ ativado: false, bloqueio: { motivo: "fraude" } });
    // os dados continuam seguros na nuvem
    expect((await naNuvem("GET", "/v1/produtos", undefined, dono.token)).json.length).toBeGreaterThan(0);
  });
});

describe("telas servidas pelo servidor local", async () => {
  const { mkdtempSync, writeFileSync, mkdirSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const { servirEstaticos } = await import("@caixai/api");
  const pasta = mkdtempSync(join(tmpdir(), "caixai-web-"));
  mkdirSync(join(pasta, "assets"));
  writeFileSync(join(pasta, "index.html"), "<html>caixai</html>");
  writeFileSync(join(pasta, "assets", "a.js"), "console.log(1)");
  const servir = servirEstaticos(pasta);

  it("serve arquivo e index, com cache certo", async () => {
    const js = servir("/assets/a.js")!;
    expect(js.headers.get("content-type")).toContain("javascript");
    expect(js.headers.get("cache-control")).toContain("immutable");
    const idx = servir("/")!;
    expect(await idx.text()).toBe("<html>caixai</html>");
    expect(idx.headers.get("cache-control")).toBe("no-cache");
    expect(await servir("/qualquer/coisa")!.text()).toBe("<html>caixai</html>");
  });
  it("não sai da pasta", () => {
    expect(servir("/../../etc/passwd")!.status).toBe(404);
    expect(servir("/%2e%2e/%2e%2e/segredo")!.status).toBe(404);
  });
});
