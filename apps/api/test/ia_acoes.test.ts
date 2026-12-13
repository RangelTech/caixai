import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";
import type { ChamadaFerramenta, ModeloIa } from "../src/servicos/ia.js";

const AGORA = Date.UTC(2026, 11, 1, 15, 0);
const eventos = (t: string) => t.split("\n").filter((l) => l.startsWith("data:")).map((l) => JSON.parse(l.slice(5)));

/** Modelo roteirizado: a mensagem do usuário diz qual ação pedir; depois do retorno da ferramenta, repete o que ela devolveu. */
function modeloRoteiro(roteiro: Record<string, { nome: string; args: Record<string, unknown> }>) {
  const ia: ModeloIa = {
    async *responder(msgs) {
      const ultima = msgs.at(-1)!;
      if (ultima.role === "tool") {
        yield `RESULTADO ${ultima.content}`;
        return;
      }
      const passo = roteiro[String(ultima.content)];
      if (!passo) {
        yield "ok";
        return;
      }
      const pedido: ChamadaFerramenta = { id: "c1", nome: passo.nome, argumentos: JSON.stringify(passo.args) };
      yield pedido;
    },
  };
  return ia;
}

describe("IA que faz: ações com confirmação e permissão de quem pede", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  let tkCaixa: string;
  const luz = { descricao: "Energia elétrica", valor: 1840, vencimento: "2026-12-04" };
  const roteiro = {
    "luz?": { nome: "lancar_conta_pagar", args: { ...luz, confirmado: false } },
    "luz sim": { nome: "lancar_conta_pagar", args: { ...luz, confirmado: true } },
    "arroz reforma": { nome: "aplicar_tributacao_reforma", args: { produto: "Arroz tipo 1 5kg", confirmado: true } },
    "novo produto": { nome: "cadastrar_produto", args: { descricao: "Feijão carioca 1kg", preco: 8.49, ncm: "07133319", confirmado: true } },
    "preço": { nome: "alterar_preco", args: { produto: "Feijão carioca 1kg", preco: 8.99, confirmado: true } },
    "cliente": { nome: "cadastrar_cliente", args: { nome: "Helena Prado", telefone: "62999998888", confirmado: true } },
    "agenda": { nome: "marcar_agendamento", args: { profissional: "Patrícia", dia: "2026-12-02", hora: "15:00", cliente_nome: "Helena Prado", servico: "Limpeza", confirmado: true } },
    "link": { nome: "gerar_link_pagamento", args: { valor: 529.86, descricao: "Parcela 1 pedido", cliente: "Helena", confirmado: true } },
  };
  const h = (t: string) => ({ "content-type": "application/json", authorization: `Bearer ${t}` });
  const req = async (m: string, c: string, corpo?: unknown, t = tk) => {
    const r = await app.request(c, { method: m, headers: h(t), ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const txt = await r.text();
    return { status: r.status, txt, json: (() => { try { return JSON.parse(txt); } catch { return null; } })() };
  };
  const pedir = async (mensagem: string, t = tk) => {
    const ev = eventos((await req("POST", "/v1/ia/perguntar", { mensagem }, t)).txt);
    const texto = ev.filter((e) => e.tipo === "texto").map((e) => e.t).join("");
    return { resumo: ev.find((e) => e.tipo === "consulta")?.resumo as string, dados: JSON.parse(texto.replace(/^RESULTADO /, "")) };
  };

  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => AGORA });
    app = criarApp(a, { permiteCadastro: true, ia: modeloRoteiro(roteiro) });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Mercado e Clínica", nome: "Ana", email: "ana@m.com", senha: "senha-forte-1" }) })).json()).token;
    await req("POST", "/v1/produtos", { descricao: "Arroz tipo 1 5kg", preco: 2690, ncm: "10063021" });
    await req("POST", "/v1/produtos", { descricao: "Limpeza e profilaxia", tipo: "servico", preco: 25000, duracao_min: 60, controla_estoque: false });
    await req("POST", "/v1/agenda/profissionais", { nome: "Dra. Patrícia Nunes", jornada: { "2": [["08:00", "18:00"]], "3": [["08:00", "18:00"]] } });
    const perfil = (await req("POST", "/v1/perfis", { nome: "Só caixa", telas: ["pdv"] })).json.id;
    const lojas = (await req("GET", "/v1/eu")).json.lojas;
    await req("POST", "/v1/usuarios", { nome: "Beto", email: "beto@m.com", senha: "senha-forte-2", perfis: [perfil], lojas });
    tkCaixa = (await (await app.request("/v1/sessoes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "beto@m.com", senha: "senha-forte-2" }) })).json()).token;
  });
  afterAll(async () => a.fechar());

  it("sem confirmação não grava; depois do sim lança a conta", async () => {
    const p = await pedir("luz?");
    expect(p.resumo).toMatch(/^vou lançar a conta "Energia elétrica" de R\$\s1\.840,00 com vencimento em 04\/12\/2026/);
    expect(p.dados.nao_gravado).toBe(true);
    expect((await req("GET", "/v1/pagar")).json.contas).toHaveLength(0);
    const s = await pedir("luz sim");
    expect(s.resumo).toMatch(/^feito: conta "Energia elétrica"/);
    const contas = (await req("GET", "/v1/pagar")).json.contas;
    expect(contas).toHaveLength(1);
    expect(contas[0]).toMatchObject({ descricao: "Energia elétrica", valor: 184000, vencimento: "2026-12-04" });
  });

  it("operador sem a tela de contas: a ação volta sem permissão e nada é gravado", async () => {
    const s = await pedir("luz sim", tkCaixa);
    expect(s.resumo).toBe("lançar conta a pagar (não deu)");
    expect(s.dados.erro).toMatch(/permissão/);
    expect((await req("GET", "/v1/pagar")).json.contas).toHaveLength(1);
  });

  it("aplica no arroz a tributação da reforma pelo NCM (cesta básica, cClassTrib 200003)", async () => {
    const s = await pedir("arroz reforma");
    expect(s.resumo).toBe('feito: "Arroz tipo 1 5kg" com cClassTrib 200003');
    const arroz = (await req("GET", "/v1/produtos?q=Arroz")).json[0];
    const prod = (await req("GET", `/v1/produtos/${arroz.id}`)).json;
    const modelo = (await req("GET", "/v1/fiscal/modelos")).json.find((m: { id: string }) => m.id === prod.modelo_tributario_id);
    expect(JSON.stringify(modelo)).toContain("200003");
  });

  it("cadastra produto, muda o preço, cadastra cliente, marca horário e gera link de pagamento", async () => {
    expect((await pedir("novo produto")).resumo).toBe('feito: "Feijão carioca 1kg" cadastrado a R$ 8,49');
    expect((await pedir("preço")).resumo).toBe('feito: "Feijão carioca 1kg" agora custa R$ 8,99');
    expect((await req("GET", "/v1/produtos?q=Feijão")).json[0].preco).toBe(899);
    expect((await pedir("cliente")).resumo).toBe("feito: cliente Helena Prado cadastrado");
    expect((await pedir("agenda")).resumo).toBe("feito: Helena Prado em 02/12/2026 às 15:00 com Dra. Patrícia Nunes");
    const ag = (await req("GET", "/v1/agenda?de=2026-12-02&ate=2026-12-02")).json.agendamentos;
    expect(ag).toHaveLength(1);
    expect(ag[0]).toMatchObject({ cliente_nome: "Helena Prado" });
    const l = await pedir("link");
    expect(l.resumo).toBe("feito: link de R$ 529,86");
    expect(l.dados.link ?? l.dados.pix_copia_e_cola).toBeTruthy();
  });
});

describe("histórico da conversa leva o rastro das ferramentas", () => {
  it("a resposta anterior vai ao modelo com o que as ferramentas fizeram (sem isso ele se corrigia à toa)", async () => {
    const vistas: string[][] = [];
    const base = modeloRoteiro({ "luz?": { nome: "lancar_conta_pagar", args: { descricao: "Energia elétrica", valor: 1840, vencimento: "2026-12-04", confirmado: false } } });
    const ia: ModeloIa = { async *responder(msgs, ...r) { vistas.push(msgs.map((m) => `${m.role}:${typeof m.content === "string" ? m.content : ""}`)); yield* base.responder(msgs, ...r); } };
    const a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => AGORA });
    const app = criarApp(a, { permiteCadastro: true, ia });
    const tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Mercado", nome: "Ana", email: "ana@m.com", senha: "senha-forte-1" }) })).json()).token;
    const pedir = async (mensagem: string, conversa_id?: string) => eventos(await (await app.request("/v1/ia/perguntar", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, body: JSON.stringify({ mensagem, ...(conversa_id ? { conversa_id } : {}) }) })).text());
    const ev = await pedir("luz?");
    const conv = ev.find((e) => e.conversa_id)?.conversa_id as string;
    await pedir("e agora?", conv);
    const anterior = vistas.at(-1)!.find((m) => m.startsWith("assistant:RESULTADO"));
    expect(anterior, JSON.stringify(vistas.at(-1))).toMatch(/\(ferramentas usadas nesta resposta, só para você saber; não repita: vou lançar a conta "Energia elétrica"/);
    await a.fechar();
  });
});

describe("autonomia do Sócio (spec 99 §5)", () => {
  it("ligada pelo dono: o pequeno vai direto; o grande continua pedindo sim", async () => {
    const ia = modeloRoteiro({
      "cliente novo": { nome: "cadastrar_cliente", args: { nome: "Paula Reis", telefone: "62988887777", confirmado: false } },
      "conta de luz": { nome: "lancar_conta_pagar", args: { descricao: "Luz", valor: 300, vencimento: "2026-12-20", confirmado: false } },
    });
    const a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => AGORA });
    const app = criarApp(a, { permiteCadastro: true, ia });
    const tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Loja", nome: "Ana", email: "ana@m.com", senha: "senha-forte-1" }) })).json()).token;
    const h = { "content-type": "application/json", authorization: `Bearer ${tk}` };
    const pedir = async (mensagem: string) => eventos(await (await app.request("/v1/ia/perguntar", { method: "POST", headers: h, body: JSON.stringify({ mensagem }) })).text()).find((e) => e.tipo === "consulta")?.resumo as string;
    expect(await pedir("cliente novo")).toMatch(/^vou /); // desligada: prévia
    expect((await app.request("/v1/ia/autonomia", { method: "PUT", headers: h, body: JSON.stringify({ pequenas: true }) })).status).toBe(200);
    expect(await pedir("cliente novo")).toMatch(/^feito/);
    expect(await pedir("conta de luz")).toMatch(/^vou /); // dinheiro: sempre pede
    await a.fechar();
  });
});
