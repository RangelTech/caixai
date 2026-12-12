import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

let agora = Date.UTC(2026, 11, 5, 13, 0);

describe("senha e chamada (spec 85)", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  let tkCaixa: string;
  const req = async (m: string, c: string, corpo?: unknown, t: string | null = tk, extra: Record<string, string> = {}) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", ...(t ? { authorization: `Bearer ${t}` } : {}), ...extra }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const txt = await r.text();
    let json: any = null;
    try {
      json = JSON.parse(txt);
    } catch {}
    return { status: r.status, json };
  };

  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => agora });
    app = criarApp(a, { permiteCadastro: true });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Clínica Vida", nome: "Ana", email: "ana@c.com", senha: "senha-forte-1" }) })).json()).token;
    const perfil = (await req("POST", "/v1/perfis", { nome: "Só caixa", telas: ["pdv"] })).json.id;
    const lojas = (await req("GET", "/v1/eu")).json.lojas;
    await req("POST", "/v1/usuarios", { nome: "Beto", email: "beto@c.com", senha: "senha-forte-2", perfis: [perfil], lojas });
    tkCaixa = (await (await app.request("/v1/sessoes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "beto@c.com", senha: "senha-forte-2" }) })).json()).token;
  });
  afterAll(async () => a.fechar());

  it("desligado até escolher o modelo; sem a tela, 403", async () => {
    expect((await req("GET", "/v1/senhas/atendimento")).json.ligado).toBe(false);
    expect((await req("GET", "/v1/senhas/atendimento", undefined, tkCaixa)).status).toBe(403);
    expect((await req("POST", "/v1/senhas/modelo", { modelo: "clinica" })).status).toBe(201);
    const cfg = (await req("GET", "/v1/senhas/config")).json;
    expect(cfg.ligado).toBe(true);
    expect(cfg.filas.map((f: { nome: string }) => f.nome)).toEqual(["Recepção", "Consulta", "Exames"]);
  });

  it("totem emite (pede nome na clínica), TV chama, celular acompanha, etapa mantém o número", async () => {
    const cfg = (await req("GET", "/v1/senhas/config")).json;
    const recepcao = cfg.filas[0].id;
    const consulta = cfg.filas[1].id;
    const guiche = cfg.pontos[0].id;
    const consultorio = cfg.pontos[2].id;
    const totem = (await req("POST", "/v1/senhas/aparelhos", { tipo: "totem", nome: "Totem da entrada" })).json;
    const tv = (await req("POST", "/v1/senhas/aparelhos", { tipo: "painel", nome: "TV da sala" })).json;
    expect(totem.caminho).toMatch(/^\/#\/senha\/ts1\./);
    const T = { "x-aparelho": totem.token };
    const V = { "x-aparelho": tv.token };
    expect((await req("GET", "/v1/senhas/aparelho", undefined, null, T)).json.filas).toHaveLength(3);
    expect((await req("POST", "/v1/senhas/aparelho/emitir", { fila_id: recepcao }, null, T)).status).toBe(422);
    const s1 = (await req("POST", "/v1/senhas/aparelho/emitir", { fila_id: recepcao, nome: "Maria Souza" }, null, T)).json;
    agora += 60_000;
    const s2 = (await req("POST", "/v1/senhas/aparelho/emitir", { fila_id: recepcao, nome: "José Lima", prioridade: "preferencial" }, null, T)).json;
    expect([s1.codigo, s2.codigo]).toEqual(["R001", "R002"]);
    expect(s2.na_frente).toBe(1);
    // a TV não emite
    expect((await req("POST", "/v1/senhas/aparelho/emitir", { fila_id: recepcao, nome: "X" }, null, V)).status).toBe(403);

    // preferencial primeiro, depois a normal
    const c1 = (await req("POST", "/v1/senhas/chamar-proxima", { ponto_id: guiche, filas: [recepcao] })).json;
    expect(c1).toMatchObject({ codigo: "R002", ponto: "Recepção 1", falar: "Senha R, 2, Recepção 1" });
    const painel = (await req("GET", "/v1/senhas/aparelho/painel", undefined, null, V)).json;
    expect(painel.atual).toMatchObject({ codigo: "R002", ponto: "Recepção 1", nome: null }); // clínica: nome nunca na TV
    const acomp = (await req("GET", `/v1/senhas/acompanhar/${s1.token}`, undefined, null)).json;
    expect(acomp).toMatchObject({ codigo: "R001", status: "aguardando", na_frente: 0 });

    // chamar de novo até 3 vezes; depois, transfere para a consulta com o mesmo número
    await req("POST", `/v1/senhas/${c1.id}/chamar`, { ponto_id: guiche, de_novo: true });
    await req("POST", `/v1/senhas/${c1.id}/chamar`, { ponto_id: guiche, de_novo: true });
    expect((await req("POST", `/v1/senhas/${c1.id}/chamar`, { ponto_id: guiche, de_novo: true })).status).toBe(422);
    expect((await req("POST", `/v1/senhas/${c1.id}/transferir`, { fila_id: consulta })).status).toBe(200);
    const c2 = (await req("POST", "/v1/senhas/chamar-proxima", { ponto_id: consultorio, filas: [consulta] })).json;
    expect(c2).toMatchObject({ codigo: "R002", ponto: "Consultório 1" });
    await req("POST", `/v1/senhas/${c2.id}/atender`);
    agora += 10 * 60_000;
    expect((await req("POST", `/v1/senhas/${c2.id}/encerrar`)).status).toBe(200);

    // não veio e voltou
    const c3 = (await req("POST", "/v1/senhas/chamar-proxima", { ponto_id: guiche, filas: [recepcao] })).json;
    expect(c3.codigo).toBe("R001");
    await req("POST", `/v1/senhas/${c3.id}/nao-veio`);
    expect((await req("POST", "/v1/senhas/chamar-proxima", { ponto_id: guiche, filas: [recepcao] })).json.vazia).toBe(true);
    await req("POST", `/v1/senhas/${c3.id}/voltar`);
    const at = (await req("GET", "/v1/senhas/atendimento")).json;
    expect(at.filas[0].aguardando.map((x: { codigo: string }) => x.codigo)).toEqual(["R001"]);
    expect(at.numeros).toMatchObject({ emitidas: 2, atendidas: 1 });
  });

  it("recepção emite; aparelho desligado e token inventado não entram", async () => {
    const cfg = (await req("GET", "/v1/senhas/config")).json;
    const r = await req("POST", "/v1/senhas", { fila_id: cfg.filas[2].id, nome: "Paula" });
    expect(r.json.codigo).toBe("E001");
    const totem = cfg.aparelhos.find((x: { tipo: string }) => x.tipo === "totem");
    await req("DELETE", `/v1/senhas/aparelhos/${totem.id}`);
    expect((await req("GET", "/v1/senhas/aparelho", undefined, null, { "x-aparelho": "ts1.00000000-0000-0000-0000-000000000000.xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx" })).status).toBe(401);
    expect((await req("GET", "/v1/senhas/acompanhar/inventado", undefined, null)).status).toBe(404);
  });

  it("food: painel em duas colunas (preparando / pronto) e primeiro nome", async () => {
    await req("POST", "/v1/senhas/modelo", { modelo: "food" });
    const cfg = (await req("GET", "/v1/senhas/config")).json;
    const pedidos = cfg.filas.find((f: { ativo: number; nome: string }) => f.ativo === 1 && f.nome === "Pedidos").id;
    const balcao = cfg.pontos.find((p: { ativo: number }) => p.ativo === 1).id;
    const tv = (await req("POST", "/v1/senhas/aparelhos", { tipo: "painel", nome: "TV" })).json;
    await req("POST", "/v1/senhas", { fila_id: pedidos, nome: "Carlos Alberto" });
    await req("POST", "/v1/senhas", { fila_id: pedidos, nome: "Bia" });
    await req("POST", "/v1/senhas/chamar-proxima", { ponto_id: balcao, filas: [pedidos] });
    const p = (await req("GET", "/v1/senhas/aparelho/painel", undefined, null, { "x-aparelho": tv.token })).json;
    expect(p.painel_pedidos).toBe(true);
    expect(p.prontos).toEqual([{ codigo: "P001", nome: "Carlos", ponto: "Balcão de retirada" }]);
    expect(p.preparando).toEqual([{ codigo: "P002", nome: "Bia" }]);
  });
  it("food: pedido do totem vira senha com o número da comanda e a cozinha 'pronto' chama sozinha", async () => {
    await req("POST", "/v1/senhas/modelo", { modelo: "food" });
    const burger = (await req("POST", "/v1/produtos", { descricao: "X-Burguer", preco: 3200, setor: "cozinha", controla_estoque: false })).json.id;
    const agua = (await req("POST", "/v1/produtos", { descricao: "Água", preco: 500, controla_estoque: false })).json.id;
    const t = (await req("POST", "/v1/totem/pedido", { itens: [{ produto_id: burger }, { produto_id: agua }], nome: "Rui", viagem: true })).json;
    const codigo = `P${String(t.senha).padStart(3, "0")}`;
    let at = (await req("GET", "/v1/senhas/atendimento")).json;
    const s = at.filas[0].aguardando.find((x: { codigo: string }) => x.codigo === codigo);
    expect(s).toMatchObject({ nome: "Rui" });
    const item = (await req("GET", "/v1/producao?setor=cozinha")).json.find((i: { cliente_nome: string }) => i.cliente_nome === "Rui (viagem)");
    await req("POST", `/v1/producao/${item.id}/status`, { status: "preparo" });
    at = (await req("GET", "/v1/senhas/atendimento")).json;
    expect(at.filas[0].aguardando.some((x: { codigo: string }) => x.codigo === codigo)).toBe(true);
    await req("POST", `/v1/producao/${item.id}/status`, { status: "pronto" });
    at = (await req("GET", "/v1/senhas/atendimento")).json;
    expect(at.em_atendimento.find((x: { codigo: string }) => x.codigo === codigo)).toMatchObject({ status: "chamada", ponto_nome: "Balcão de retirada" });
  });

  it("food: pedido de balcão no cartão vira senha com o número do cartão (spec 85 §9.1)", async () => {
    await req("POST", "/v1/senhas/modelo", { modelo: "food" });
    const suco = (await req("POST", "/v1/produtos", { descricao: "Suco", preco: 900, setor: "cozinha", controla_estoque: false })).json.id;
    expect((await req("POST", "/v1/comandas/cartao/0377/itens", { itens: [{ produto_id: suco }] })).status).toBe(201);
    expect((await req("POST", "/v1/comandas/cartao/377/itens", { itens: [{ produto_id: suco }] })).status).toBe(201); // mesmo cartão: sem outra senha
    const at = (await req("GET", "/v1/senhas/atendimento")).json;
    const todas = at.filas.flatMap((f: { aguardando: { codigo: string }[] }) => f.aguardando).filter((x: { codigo: string }) => x.codigo === "P377");
    expect(todas).toHaveLength(1);
  });

  it("food desligado: o totem segue igual, sem senha", async () => {
    await req("POST", "/v1/senhas/modelo", { modelo: "balcao" });
    const agua = (await req("GET", "/v1/produtos?busca=Água")).json;
    const id = (Array.isArray(agua) ? agua : agua.produtos)[0].id;
    const antes = (await req("GET", "/v1/senhas/atendimento")).json.numeros.emitidas;
    expect((await req("POST", "/v1/totem/pedido", { itens: [{ produto_id: id }], nome: "Ana" })).status).toBe(201);
    expect((await req("GET", "/v1/senhas/atendimento")).json.numeros.emitidas).toBe(antes);
  });
});

