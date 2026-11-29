import { PGlite } from "@electric-sql/pglite";
import { abrirSqliteNode, criarArmazem, gerarDdl, kyselyPglite, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, limparContexto, modeloOpenAi, type AppCaixai, type MensagemModelo, type ModeloIa } from "../src/index.js";

const AGORA = Date.UTC(2026, 10, 26, 19, 0);
const bancos: Record<string, () => Promise<Armazem>> = {
  SQLite: async () => criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "t1", agora: () => AGORA }),
  Postgres: async () => {
    const pgl = new PGlite();
    for (const s of gerarDdl("postgres")) await pgl.exec(s);
    return criarArmazem("postgres", kyselyPglite(pgl), { no: "nuvem", agora: () => AGORA });
  },
};

/** Modelo falso: guarda o que recebeu e responde em 3 pedaços. */
function modeloFalso() {
  const m = { recebidas: [] as MensagemModelo[][], falhar: false, vazio: false };
  const ia: ModeloIa = {
    async *responder(msgs) {
      m.recebidas.push(msgs);
      if (m.falhar) throw new Error("fora do ar");
      if (m.vazio) return;
      yield "A nota foi ";
      yield "recusada porque ";
      yield "falta a IE.";
    },
  };
  return { m, ia };
}

/** Lê os eventos SSE da resposta. */
const eventos = (t: string) => t.split("\n").filter((l) => l.startsWith("data:")).map((l) => JSON.parse(l.slice(5)));

for (const [nome, fabrica] of Object.entries(bancos)) {
  describe(`IA: perguntar com contexto da tela (${nome})`, () => {
    let a: Armazem;
    let app: AppCaixai;
    let tk: string;
    let tkCaixa: string;
    const f = modeloFalso();
    const req = async (m: string, c: string, corpo?: unknown, t = tk) => {
      const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${t}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
      const txt = await r.text();
      return { status: r.status, txt, json: (() => { try { return JSON.parse(txt); } catch { return null; } })() };
    };

    beforeAll(async () => {
      a = await fabrica();
      app = criarApp(a, { permiteCadastro: true, ia: f.ia });
      tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Mercadinho Bom Preço", nome: "Ana", email: "ana@m.com", senha: "senha-forte-1" }) })).json()).token;
      // operador de caixa: só a tela pdv
      const perfil = (await req("POST", "/v1/perfis", { nome: "Só caixa", telas: ["pdv"] })).json.id;
      const lojas = (await req("GET", "/v1/eu")).json.lojas;
      expect((await req("POST", "/v1/usuarios", { nome: "Beto", email: "beto@m.com", senha: "senha-forte-2", perfis: [perfil], lojas })).status).toBe(201);
      tkCaixa = (await (await app.request("/v1/sessoes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "beto@m.com", senha: "senha-forte-2" }) })).json()).token;
    });
    afterAll(async () => a.fechar());

    it("sem modelo a IA fica desligada", async () => {
      const outro = criarApp(a, { permiteCadastro: false });
      const r = await outro.request("/v1/ia/perguntar", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, body: JSON.stringify({ mensagem: "oi" }) });
      expect(r.status).toBe(503);
    });

    let conv: string;
    it("responde em fluxo, guarda a conversa e manda o contexto da tela sem segredos", async () => {
      const r = await req("POST", "/v1/ia/perguntar", {
        mensagem: "Por que a SEFAZ recusou?",
        contexto: { tela: "notas", titulo: "Notas fiscais", dados: { nota: { numero: 7, status: "rejeitada", cstat: "209", motivo: "IE do emitente inválida", xml: "<NFe>...</NFe>" }, csc: "SEGREDO123", certificado_cifrado: "v1:abc", senha: "x" } },
      });
      expect(r.status).toBe(200);
      const ev = eventos(r.txt);
      expect(ev[0].tipo).toBe("inicio");
      conv = ev[0].conversa_id;
      expect(ev.filter((e) => e.tipo === "texto").map((e) => e.t).join("")).toBe("A nota foi recusada porque falta a IE.");
      expect(ev.at(-1).tipo).toBe("fim");
      const sistema = f.m.recebidas[0]![0]!.content;
      expect(sistema).toContain("Mercadinho Bom Preço");
      expect(sistema).toContain('tela "Notas fiscais"');
      expect(sistema).toContain("IE do emitente inválida");
      expect(sistema).not.toContain("SEGREDO123");
      expect(sistema).not.toContain("v1:abc");
      expect(sistema).not.toContain("<NFe>");
      const c = (await req("GET", `/v1/ia/conversas/${conv}`)).json;
      expect(c.titulo).toBe("Por que a SEFAZ recusou?");
      expect(c.mensagens.map((m: { papel: string }) => m.papel)).toEqual(["usuario", "ia"]);
    });

    it("continua a conversa com o histórico", async () => {
      const r = await req("POST", "/v1/ia/perguntar", { conversa_id: conv, mensagem: "E como eu resolvo?" });
      expect(eventos(r.txt).at(-1).tipo).toBe("fim");
      const msgs = f.m.recebidas.at(-1)!;
      expect(msgs.map((m) => m.role)).toEqual(["system", "user", "assistant", "user"]);
      expect(msgs[2]!.content).toBe("A nota foi recusada porque falta a IE.");
      expect((await req("GET", "/v1/ia/conversas")).json).toHaveLength(1);
    });

    it("dados de tela que o usuário não tem não vão para a IA; conversa é só de quem criou", async () => {
      await req("POST", "/v1/ia/perguntar", { mensagem: "quanto devo?", contexto: { tela: "contas_pagar", titulo: "Contas a pagar", dados: { total: 99999 } } }, tkCaixa);
      const sistema = f.m.recebidas.at(-1)![0]!.content;
      expect(sistema).toContain("Contas a pagar");
      expect(sistema).not.toContain("99999");
      expect((await req("GET", `/v1/ia/conversas/${conv}`, undefined, tkCaixa)).status).toBe(404);
      expect((await req("GET", "/v1/ia/conversas", undefined, tkCaixa)).json).toHaveLength(1);
    });

    it("IA fora do ar avisa com evento de erro; apagar conversa", async () => {
      f.m.falhar = true;
      const ev = eventos((await req("POST", "/v1/ia/perguntar", { mensagem: "oi" })).txt);
      f.m.falhar = false;
      expect(ev.at(-1)).toMatchObject({ tipo: "erro" });
      // provedor que fecha sem dizer nada (travou): também avisa, não deixa a conversa muda
      f.m.vazio = true;
      const ev2 = eventos((await req("POST", "/v1/ia/perguntar", { mensagem: "oi de novo" })).txt);
      f.m.vazio = false;
      expect(ev2.at(-1)).toMatchObject({ tipo: "erro", mensagem: expect.stringContaining("não respondeu") });
      expect((await req("DELETE", `/v1/ia/conversas/${conv}`)).status).toBe(204);
      expect((await req("GET", `/v1/ia/conversas/${conv}`)).status).toBe(404);
    });
  });
}

describe("peças da IA", () => {
  it("limparContexto tira segredo, xml e corta texto longo", () => {
    expect(limparContexto({ a: 1, token_terminal: "t", lista: [{ senha_hash: "h", b: "x".repeat(700) }], xml: "<x/>" })).toEqual({ a: 1, lista: [{ b: `${"x".repeat(600)}…` }] });
  });

  it("modeloOpenAi lê o fluxo do /chat/completions", async () => {
    let corpo: any;
    const fetchFalso = (async (_u: string, init: RequestInit) => {
      corpo = JSON.parse(String(init.body));
      const sse = 'data: {"choices":[{"delta":{"content":"Olá"}}]}\n\ndata: {"choices":[{"delta":{"content":", Ana"}}]}\n\ndata: [DONE]\n\n';
      return new Response(new ReadableStream({ start: (c) => (c.enqueue(new TextEncoder().encode(sse)), c.close()) }), { status: 200 });
    }) as unknown as typeof fetch;
    const m = modeloOpenAi({ url: "http://hermes/v1", chave: "k", modelo: "hermes-produtos", fetch: fetchFalso });
    let t = "";
    for await (const p of m.responder([{ role: "user", content: "oi" }])) t += p;
    expect(t).toBe("Olá, Ana");
    expect(corpo).toMatchObject({ model: "hermes-produtos", stream: true });
  });
});
