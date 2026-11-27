import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { uuidv7 } from "@caixai/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, modeloOpenAi, type AppCaixai } from "../src/index.js";
import type { ChamadaFerramenta, MensagemModelo, ModeloIa } from "../src/servicos/ia.js";

const AGORA = Date.UTC(2026, 10, 27, 15, 0);
const eventos = (t: string) => t.split("\n").filter((l) => l.startsWith("data:")).map((l) => JSON.parse(l.slice(5)));

/** Modelo falso: na 1ª rodada pede consultar_vendas de hoje; na 2ª responde com o que a ferramenta devolveu. */
function modeloComFerramenta() {
  const chamadas: { msgs: MensagemModelo[]; comFerramentas: boolean }[] = [];
  const ia: ModeloIa = {
    async *responder(msgs, _s, ferramentas) {
      chamadas.push({ msgs: structuredClone(msgs), comFerramentas: !!ferramentas?.length });
      const ultima = msgs.at(-1)!;
      if (ultima.role !== "tool") {
        const pedido: ChamadaFerramenta = { id: "call_1", nome: "consultar_vendas", argumentos: JSON.stringify({ de: "2026-11-27", ate: "2026-11-27" }) };
        yield pedido;
        return;
      }
      const dados = JSON.parse(ultima.content) as { dados?: { total?: number }; erro?: string };
      if (dados.erro) yield `Não consegui: ${dados.erro}`;
      else yield `Hoje você vendeu R$ ${((dados.dados?.total ?? 0) / 100).toFixed(2).replace(".", ",")}.`;
    },
  };
  return { chamadas, ia };
}

describe("IA com ferramentas de leitura (permissões de quem pergunta)", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  let tkCaixa: string;
  const f = modeloComFerramenta();
  const h = (t: string) => ({ "content-type": "application/json", authorization: `Bearer ${t}` });
  const req = async (m: string, c: string, corpo?: unknown, t = tk) => {
    const r = await app.request(c, { method: m, headers: h(t), ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const txt = await r.text();
    return { status: r.status, txt, json: (() => { try { return JSON.parse(txt); } catch { return null; } })() };
  };

  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => AGORA });
    app = criarApp(a, { permiteCadastro: true, ia: f.ia });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Mercadinho", nome: "Ana", email: "ana@m.com", senha: "senha-forte-1" }) })).json()).token;
    const p = (await req("POST", "/v1/produtos", { descricao: "Refrigerante lata", preco: 550 })).json.id;
    await req("POST", "/v1/caixa/abrir", { valor_abertura: 0 });
    expect((await req("POST", "/v1/vendas", { id: uuidv7(), itens: [{ produto_id: p, quantidade: 3000 }], pagamentos: [{ forma: "pix", valor: 1650 }] })).status).toBe(201);
    const perfil = (await req("POST", "/v1/perfis", { nome: "Só caixa", telas: ["pdv"] })).json.id;
    const lojas = (await req("GET", "/v1/eu")).json.lojas;
    await req("POST", "/v1/usuarios", { nome: "Beto", email: "beto@m.com", senha: "senha-forte-2", perfis: [perfil], lojas });
    tkCaixa = (await (await app.request("/v1/sessoes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "beto@m.com", senha: "senha-forte-2" }) })).json()).token;
  });
  afterAll(async () => a.fechar());

  it("o dono pergunta, a IA consulta as vendas e responde com o número real", async () => {
    const r = await req("POST", "/v1/ia/perguntar", { mensagem: "Quanto vendi hoje?" });
    const ev = eventos(r.txt);
    expect(ev.map((e) => e.tipo)).toEqual(["inicio", "consulta", "texto", "fim"]);
    expect(ev[1]).toEqual({ tipo: "consulta", resumo: "vendas de 27/11/2026" });
    expect(ev[2].t).toBe("Hoje você vendeu R$ 16,50.");
    expect(f.chamadas[0]!.comFerramentas).toBe(true);
    // a 2ª rodada leva o pedido e o resultado da ferramenta
    const segunda = f.chamadas[1]!.msgs;
    expect(segunda.at(-2)).toMatchObject({ role: "assistant", tool_calls: [{ id: "call_1", function: { name: "consultar_vendas" } }] });
    expect(segunda.at(-1)).toMatchObject({ role: "tool", tool_call_id: "call_1" });
    // a consulta fica registrada na mensagem da IA
    const conv = (await req("GET", `/v1/ia/conversas/${ev[0].conversa_id}`)).json;
    expect(JSON.stringify(conv)).toContain("Hoje você vendeu R$ 16,50.");
  });

  it("operador sem a tela de vendas: a ferramenta volta sem acesso e a IA avisa", async () => {
    const r = await req("POST", "/v1/ia/perguntar", { mensagem: "Quanto vendi hoje?" }, tkCaixa);
    const ev = eventos(r.txt);
    expect(ev.find((e) => e.tipo === "consulta").resumo).toBe("vendas de 27/11/2026 (sem acesso)");
    expect(ev.find((e) => e.tipo === "texto").t).toMatch(/não tem acesso/);
  });
});

describe("modeloOpenAi: tool_calls em pedaços no fluxo", () => {
  it("junta nome e argumentos por índice e entrega no fim", async () => {
    const linhas = [
      { choices: [{ delta: { tool_calls: [{ index: 0, id: "c1", function: { name: "consultar_", arguments: '{"de":"2026-' } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, function: { name: "vendas", arguments: '11-01","ate":"2026-11-27"}' } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 1, id: "c2", function: { name: "contas_a_receber", arguments: "{}" } }] } }] },
    ];
    let corpoEnviado: { tools?: unknown[] } = {};
    const f: typeof fetch = async (_u, init) => {
      corpoEnviado = JSON.parse(String(init?.body));
      return new Response(linhas.map((l) => `data: ${JSON.stringify(l)}\n\n`).join("") + "data: [DONE]\n\n", { status: 200 });
    };
    const m = modeloOpenAi({ url: "http://x/v1", chave: "k", modelo: "caixai", fetch: f });
    const saida: unknown[] = [];
    for await (const p of m.responder([{ role: "user", content: "oi" }], undefined, [{ type: "function", function: { name: "contas_a_receber", description: "d", parameters: {} } }])) saida.push(p);
    expect(corpoEnviado.tools).toHaveLength(1);
    expect(saida).toEqual([
      { id: "c1", nome: "consultar_vendas", argumentos: '{"de":"2026-11-01","ate":"2026-11-27"}' },
      { id: "c2", nome: "contas_a_receber", argumentos: "{}" },
    ]);
  });
});
