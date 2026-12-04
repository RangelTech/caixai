import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

const AGORA = Date.UTC(2026, 11, 4, 12, 0);

describe("salão: ficha da cliente e comanda com extras, venda no nome da profissional (spec 82 B)", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  let ag: string;
  let pomada: string;
  let escova: string;
  let profUser: string;
  const req = async (m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const t = await r.text();
    return { status: r.status, json: t ? JSON.parse(t) : null };
  };
  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => AGORA });
    app = criarApp(a, { permiteCadastro: true });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Studio Bella", nome: "Bela", email: "b@b.com", senha: "senha-forte-1" }) })).json()).token;
    const perfis = (await req("GET", "/v1/perfis")).json as { id: string; nome: string }[];
    const loja = (await req("GET", "/v1/lojas")).json[0].id;
    profUser = (await req("POST", "/v1/usuarios", { nome: "Carol Cabeleireira", email: "carol@b.com", senha: "senha-forte-1", perfis: [perfis.find((p) => p.nome === "Profissional")!.id], lojas: [loja] })).json.id;
    await req("PUT", "/v1/agenda/config", { ficha_modelo: "beleza" });
    const corte = (await req("POST", "/v1/produtos", { descricao: "Corte feminino", tipo: "servico", preco: 9000, duracao_min: 60, agenda_online: true })).json.id;
    escova = (await req("POST", "/v1/produtos", { descricao: "Escova modelada", tipo: "servico", preco: 5000 })).json.id;
    pomada = (await req("POST", "/v1/produtos", { descricao: "Máscara hidratante 250g", preco: 4500, controla_estoque: false })).json.id;
    const prof = (await req("POST", "/v1/agenda/profissionais", { nome: "Carol", usuario_id: profUser, jornada: { "5": [["08:00", "18:00"]] } })).json.id;
    ag = (await req("POST", "/v1/agenda", { profissional_id: prof, servico_id: corte, dia: "2026-12-04", hora: "14:00", cliente_nome: "Júlia Santos", telefone: "(62) 97777-2222" })).json.id;
  });
  afterAll(async () => a.fechar());

  it("iniciar abre a ficha da cliente (não OS); preferências guardadas", async () => {
    const r = await req("POST", `/v1/agenda/${ag}/atender`, {});
    expect(r.json).toMatchObject({ ficha_modelo: "beleza" });
    expect((await req("PUT", `/v1/fichas/${r.json.cliente_id}`, { preferencias: "Coloração 7.1 + 20 vol; não gosta de franja" })).status).toBe(200);
    expect((await req("GET", "/v1/comanda/catalogo?q=mascara")).json.map((x: { descricao: string }) => x.descricao)).toEqual(["Máscara hidratante 250g"]);
  });

  it("comanda: corte + escova + produto num pagamento só; soma errada recusa; venda credita a profissional", async () => {
    const extras = [{ produto_id: escova }, { produto_id: pomada }];
    expect((await req("POST", `/v1/agenda/${ag}/concluir`, { pagamentos: [{ forma: "pix", valor: 9000 }], extras })).json.erro).toBe("valor_diferente");
    const r = await req("POST", `/v1/agenda/${ag}/concluir`, { pagamentos: [{ forma: "pix", valor: 18500 }], extras });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    const v = (await req("GET", `/v1/vendas/${r.json.venda_id}`)).json;
    expect(v.total).toBe(18500);
    expect(v.itens.map((i: { descricao: string }) => i.descricao)).toEqual(["Corte feminino", "Escova modelada", "Máscara hidratante 250g"]);
    const com = (await req("GET", `/v1/relatorios/comissao?de=${AGORA - 86_400_000}&ate=${AGORA + 86_400_000}&percentual_bp=1000`)).json;
    expect(JSON.stringify(com)).toContain("Carol Cabeleireira");
  });
});
