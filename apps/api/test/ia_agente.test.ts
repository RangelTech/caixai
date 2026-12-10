import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";
import { recusaConsulta, responderMcp, abrirSessaoAgente, sessaoAgente } from "../src/servicos/agente.js";
import { avaliarLaco, classificar, disseQueFez, ehConversaSimples } from "../src/servicos/porteiro.js";

const AGORA = Date.UTC(2026, 11, 5, 15, 0);
const TOKEN = "t".repeat(40);
const eventos = (t: string) => t.split("\n").filter((l) => l.startsWith("data:")).map((l) => JSON.parse(l.slice(5)));

describe("porteiro", () => {
  it("saudação pura vai direto; com pedido junto, não", () => {
    for (const s of ["oi", "Bom dia!", "boa noite, tudo bem?", "Obrigado!!", "valeu, até amanhã", "Olá Gesthor", "Olá Caixaí", "oi sócio", "e aí"]) expect(ehConversaSimples(s), s).toBe(true);
    for (const s of ["bom dia, quanto vendi hoje?", "oi, cancela a venda 372", "obrigado, agora gera a planilha", "tudo bem com o estoque?", "sim"]) expect(ehConversaSimples(s), s).toBe(false);
  });
  it("continuação: conversa do agente segue no agente; 'ok' depois de prévia é confirmação", () => {
    expect(classificar("sim, pode fazer", { agente: true, pediuOk: true })).toBe("agente");
    expect(classificar("ok", { agente: false, pediuOk: true })).toBe("laco");
    expect(classificar("ok", { agente: false, pediuOk: false })).toBe("conversa");
    expect(classificar("quanto vendi?", null)).toBe("laco");
  });
  it("laço: disse que fez e não fez, não conseguiu, ação sem ação → agente; prévia e consulta → vale", () => {
    expect(avaliarLaco({ pergunta: "muda o preço do arroz", texto: "Pronto! Alterei o preço do arroz para R$ 28,90.", feitos: 0, arquivos: 0 })).toBe("disse_fez_sem_fazer");
    expect(avaliarLaco({ pergunta: "muda o preço do arroz", texto: "Alterei o preço.", feitos: 1, arquivos: 0 })).toBeNull();
    expect(avaliarLaco({ pergunta: "cancela a última venda", texto: "Não consigo cancelar vendas por aqui. Faça pela tela de Vendas.", feitos: 0, arquivos: 0 })).toBe("nao_conseguiu");
    expect(avaliarLaco({ pergunta: "dá baixa no título da Mercearia", texto: "O título da Mercearia vence dia 3 e está em aberto.", feitos: 0, arquivos: 0 })).toBe("acao_sem_ferramenta");
    expect(avaliarLaco({ pergunta: "lança a luz de 300", texto: "Vou lançar a conta de luz de R$ 300,00. Posso lançar?", feitos: 0, arquivos: 0, previas: 1 })).toBeNull();
    // "não consigo... quer que eu confira outra coisa?" sem prévia de verdade: sobe
    expect(avaliarLaco({ pergunta: "Cancela a última venda do caixa", texto: "Eu não consigo cancelar venda por aqui. Quer que eu confira a nota?", feitos: 0, arquivos: 0 })).toBe("nao_conseguiu");
    // descrever o estado não é mentir: "já está cancelada, não mexi em nada"
    expect(avaliarLaco({ pergunta: "cancela a venda 372", texto: "A venda 372 já está cancelada. Não mexi em nada.", feitos: 0, arquivos: 0 })).not.toBe("disse_fez_sem_fazer");
    expect(disseQueFez("A venda 372 já está cancelada. Não mexi em nada.")).toBe(false);
    expect(disseQueFez("Pronto! Cancelei a venda 372.")).toBe(true);
    expect(disseQueFez("Não cadastrei nenhum produto. O sistema recusou o primeiro.")).toBe(false);
    expect(disseQueFez("Ainda não gravei nada: preciso da sua decisão.")).toBe(false);
    expect(avaliarLaco({ pergunta: "quanto vendi hoje?", texto: "Hoje você vendeu R$ 1.234,00 em 12 vendas.", feitos: 0, arquivos: 0 })).toBeNull();
    expect(avaliarLaco({ pergunta: "gera uma planilha das vendas", texto: "Gerei a planilha com 30 linhas.", feitos: 0, arquivos: 1 })).toBeNull();
  });
});

describe("ler_banco: só leitura simples", () => {
  it("recusa comandos, múltiplas instruções e funções de sistema; aceita SELECT/WITH com texto em português", () => {
    expect(recusaConsulta("select nome from cliente where nome = 'Mercearia do Zé'")).toBeNull();
    expect(recusaConsulta("with v as (select total from venda) select sum(total) from v;")).toBeNull();
    for (const q of ["delete from venda", "select 1; drop table venda", "select set_config('app.tenant_id','x',false)", "select pg_sleep(10)", "select * from venda -- x", "update venda set total=0", "select current_setting('app.tenant_id')", "select 1 into tmp"]) expect(recusaConsulta(q), q).not.toBeNull();
  });
});

describe("MCP do agente", () => {
  it("lista ferramentas, prévia não grava, confirmado grava e fica registrado", async () => {
    const chamadas: string[] = [];
    const tk = abrirSessaoAgente({ tenantId: "t1", usuarioId: "u1", conversaId: "c1", dono: true, chamar: async (c, m = "GET") => (chamadas.push(`${m} ${c}`), { status: m === "GET" ? 200 : 201, json: { ok: true } }) });
    const s = sessaoAgente(tk)!;
    const init = (await responderMcp({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }, s, null)) as { result: { serverInfo: { name: string } } };
    expect(init.result.serverInfo.name).toBe("caixai");
    expect(await responderMcp({ jsonrpc: "2.0", method: "notifications/initialized" }, s, null)).toBeNull();
    const lista = (await responderMcp({ jsonrpc: "2.0", id: 2, method: "tools/list" }, s, null)) as { result: { tools: { name: string }[] } };
    expect(lista.result.tools.map((t) => t.name)).toEqual(["chamar_api"]); // sem Postgres: sem ler_banco
    const previa = (await responderMcp({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "chamar_api", arguments: { metodo: "POST", caminho: "/v1/clientes", corpo: { nome: "Zé" } } } }, s, null)) as { result: { content: { text: string }[] } };
    expect(previa.result.content[0]!.text).toMatch(/^NÃO gravado/);
    expect(chamadas).toEqual([]);
    await responderMcp({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "chamar_api", arguments: { metodo: "POST", caminho: "/v1/clientes", corpo: { nome: "Zé" }, confirmado: true } } }, s, null);
    expect(chamadas).toEqual(["POST /v1/clientes"]);
    expect(s.acoes).toEqual([{ metodo: "POST", caminho: "/v1/clientes", status: 201 }]);
    const fechado = (await responderMcp({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "chamar_api", arguments: { metodo: "GET", caminho: "/v1/ia/provedores" } } }, s, null)) as { result: { isError: boolean } };
    expect(fechado.result.isError).toBe(true);
  });
});

/** 9Router falso mínimo: provisiona e responde o chat pelo roteiro (a última mensagem do usuário escolhe a resposta). */
function roteadorFalso(roteiro: Record<string, string>) {
  const f: typeof fetch = async (url, init) => {
    const u = new URL(String(url));
    const corpo = init?.body ? JSON.parse(String(init.body)) : {};
    const json = (j: unknown, s = 200) => new Response(JSON.stringify(j), { status: s, headers: { "content-type": "application/json" } });
    if (u.pathname === "/v1/chat/completions") {
      const ultima = [...corpo.messages].reverse().find((m: { role: string }) => m.role === "user").content as string;
      const temFerramenta = !!corpo.tools;
      const t = (roteiro[ultima] ?? "Resposta.") + (temFerramenta ? "" : " [sem ferramentas]");
      return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
    }
    if (u.pathname === "/api/provider-nodes" && !init?.method?.startsWith("P")) return json({ nodes: [{ id: "no-casa", prefix: "casa" }] });
    if (u.pathname === "/api/providers") return json({ connections: [{ id: "c1", provider: "no-casa" }] });
    if (u.pathname === "/api/combos") return json({ combos: [{ id: "cb", name: "caixai" }] });
    if (u.pathname === "/api/keys") return json({ key: "sk-tenant-1" }, 201);
    return json({}, 201);
  };
  return f;
}

describe("IA: porteiro + agente de ponta a ponta (harness falso)", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  const pedidosAgente: { mensagem: string; retomar: boolean; chaveModelo: string; modelo: string; historico: unknown[] }[] = [];
  const req = async (m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    return { status: r.status, txt: await r.text() };
  };
  const pedir = async (mensagem: string, conversa_id?: string) => eventos((await req("POST", "/v1/ia/perguntar", { mensagem, ...(conversa_id ? { conversa_id } : {}) })).txt);
  const textoDe = (ev: { tipo: string; t?: string }[]) => ev.filter((e) => e.tipo === "texto").map((e) => e.t).join("");

  /** Executor falso: usa o MCP do Gesthor de verdade (com o token da tarefa) e responde em NDJSON. */
  const agenteFetch: typeof fetch = async (_url, init) => {
    const p = JSON.parse(String(init!.body));
    pedidosAgente.push(p);
    const mcp = async (corpo: unknown) => (await app.request("/v1/ia/mcp", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${p.mcpToken}` }, body: JSON.stringify(corpo) })).json();
    const linhas: unknown[] = [{ tipo: "inicio" }];
    if (/mentiroso/.test(p.mensagem)) {
      linhas.push({ tipo: "fim", texto: "Feito! Cadastrei tudo." });
    } else if (p.retomar) {
      const r = (await mcp({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "chamar_api", arguments: { metodo: "POST", caminho: "/v1/clientes", corpo: { nome: "Mercearia do Zé" }, confirmado: true } } })) as { result: { content: { text: string }[] } };
      linhas.push({ tipo: "passo", texto: "Gravando: clientes" }, { tipo: "fim", texto: `Cadastrei a Mercearia do Zé. (${r.result.content[0]!.text.slice(0, 8)})` });
    } else {
      await mcp({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "chamar_api", arguments: { metodo: "POST", caminho: "/v1/clientes", corpo: { nome: "Mercearia do Zé" } } } });
      linhas.push({ tipo: "passo", texto: "Preparando: clientes (ainda não gravado)" }, { tipo: "arquivo", nome: "resumo.csv", base64: Buffer.from("a;b\n1;2").toString("base64") }, { tipo: "fim", texto: "Vou cadastrar o cliente Mercearia do Zé. Posso fazer?" });
    }
    return new Response(linhas.map((l) => JSON.stringify(l)).join("\n") + "\n", { headers: { "content-type": "application/x-ndjson" } });
  };

  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => AGORA });
    const roteiro = {
      "cadastra o cliente Mercearia do Zé": "Pronto! Cadastrei a Mercearia do Zé.",
      "quanto vendi hoje?": "Hoje você vendeu R$ 0,00.",
      "mentiroso: cadastra o João": "Não consigo cadastrar por aqui, faça pela tela de Clientes.",
    };
    app = criarApp(a, {
      permiteCadastro: true,
      roteador: { url: "http://9router:20128", adminToken: TOKEN, casa: { url: "http://casa/v1", chave: "sk-casa", modelo: "rt-geral" }, chaveCofre: Buffer.alloc(32, 7), fetch: roteadorFalso(roteiro) },
      agente: { url: "http://caixai-agente:8095", token: "a".repeat(40), mcpUrl: "http://caixai:8080/v1/ia/mcp", modeloUrl: "http://9router:20128", fetch: agenteFetch },
    });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Distribuidora Teste", nome: "Ana", email: "ana@d.com", senha: "senha-forte-1" }) })).json()).token;
  });
  afterAll(async () => a.fechar());

  it("saudação: responde direto, sem ferramentas nem agente", async () => {
    const ev = await pedir("Bom dia!");
    expect(ev[0]).toMatchObject({ tipo: "inicio", caminho: "conversa" });
    expect(textoDe(ev)).toMatch(/\[sem ferramentas\]$/);
    expect(ev.some((e) => e.tipo === "agente")).toBe(false);
    expect(pedidosAgente).toHaveLength(0);
  });

  it("consulta que o laço resolve: fica no laço", async () => {
    const ev = await pedir("quanto vendi hoje?");
    expect(ev[0]).toMatchObject({ caminho: "laco" });
    expect(ev.some((e) => e.tipo === "agente")).toBe(false);
  });

  it("laço disse que fez e não fez → agente assume, pede o sim; no sim, retoma e grava de verdade", async () => {
    const ev = await pedir("cadastra o cliente Mercearia do Zé");
    const conv = ev[0].conversa_id as string;
    expect(ev.find((e) => e.tipo === "agente" && e.fase === "assumiu")?.motivo).toMatch(/disse que fez/);
    expect(pedidosAgente.at(-1)).toMatchObject({ retomar: false, chaveModelo: "sk-tenant-1", modelo: "caixai" });
    expect(ev.find((e) => e.tipo === "consulta" && e.resumo.startsWith("arquivo: resumo.csv|/v1/ia/arquivo/"))).toBeTruthy();
    expect(ev.at(-1)).toMatchObject({ tipo: "fim" });
    expect(ev.filter((e) => e.tipo === "texto").at(-1)!.t).toBe("Vou cadastrar o cliente Mercearia do Zé. Posso fazer?");
    // nada gravado ainda
    expect((await req("GET", "/v1/clientes?busca=Mercearia")).txt).not.toMatch(/Mercearia/);

    const ev2 = await pedir("sim, pode fazer", conv);
    expect(ev2[0]).toMatchObject({ caminho: "agente" });
    expect(pedidosAgente.at(-1)).toMatchObject({ retomar: true });
    expect(ev2.find((e) => e.tipo === "consulta" && /^feito: clientes registrado/.test(e.resumo))).toBeTruthy();
    expect(textoDe(ev2)).toMatch(/Cadastrei a Mercearia do Zé\. \(HTTP 201/);
    expect((await req("GET", "/v1/clientes?busca=Mercearia")).txt).toMatch(/Mercearia do Zé/);
    // o histórico guarda que a resposta veio do agente
    const c = JSON.parse((await req("GET", `/v1/ia/conversas/${conv}`)).txt);
    expect(c.mensagens.filter((m: { papel: string }) => m.papel === "ia")).toHaveLength(2);
  });

  it("pergunta com arquivo anexado vai direto ao agente, com o arquivo e as habilidades da empresa", async () => {
    const r = await req("POST", "/v1/ia/perguntar", { mensagem: "cadastra os produtos desta planilha", arquivos: [{ nome: "produtos.csv", base64: Buffer.from("nome;preco;Arroz;28,90").toString("base64") }] });
    const ev = eventos(r.txt);
    expect(ev[0]).toMatchObject({ caminho: "agente" });
    const p = pedidosAgente.at(-1) as unknown as { arquivos: { nome: string; base64: string }[]; contextoEmpresa: string; retomar: boolean };
    expect(p.arquivos).toEqual([{ nome: "produtos.csv", base64: Buffer.from("nome;preco;Arroz;28,90").toString("base64") }]);
    expect(p.retomar).toBe(false);
    expect(typeof p.contextoEmpresa).toBe("string");
  });

  it("agente que diz que fez sem gravar: o Gesthor avisa", async () => {
    const ev = await pedir("mentiroso: cadastra o João");
    expect(textoDe(ev)).toMatch(/Atenção: nada foi gravado/);
  });

  it("MCP sem token da tarefa: 401", async () => {
    const r = await app.request("/v1/ia/mcp", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer inventado" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
    expect(r.status).toBe(401);
  });
});

describe("IA sem agente neste servidor", () => {
  it("laço que diz que fez sem fazer ganha o aviso", async () => {
    const a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => AGORA });
    const app = criarApp(a, { permiteCadastro: true, ia: { async *responder() { yield "Pronto! Alterei o preço."; } } });
    const tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Loja", nome: "Ana", email: "ana@l.com", senha: "senha-forte-1" }) })).json()).token;
    const r = await app.request("/v1/ia/perguntar", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, body: JSON.stringify({ mensagem: "muda o preço do arroz para 28,90" }) });
    const t = eventos(await r.text()).filter((e) => e.tipo === "texto").map((e) => e.t).join("");
    expect(t).toMatch(/Pronto! Alterei o preço\.[\s\S]*Atenção: nada foi gravado/);
    await a.fechar();
  });
});
