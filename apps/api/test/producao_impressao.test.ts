import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { decodificar } from "@caixai/impressao";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

describe("comanda impressa por setor (cozinha, bar)", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  let falhar = false;
  /** Computador que está chamando a API (o Gesthor instalado). null = nuvem. */
  let terminal: string | null = "pc-cozinha";
  const saidas: { impressora: string; linhas: string[] }[] = [];
  const req = async (m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const t = await r.text();
    return { status: r.status, json: t ? JSON.parse(t) : null };
  };

  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem" });
    app = criarApp(a, {
      permiteCadastro: true,
      terminalLocal: () => terminal,
      imprimir: async (i, d) => {
        if (falhar) throw new Error("A impressora 10.0.0.8 não respondeu.");
        saidas.push({ impressora: i.endereco, linhas: decodificar(d).linhas });
      },
    });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Bar do Zé", nome: "Zé", email: "ze@b.com", senha: "senha-forte-1" }) })).json()).token;
  });
  afterAll(async () => a.fechar());

  it("cada item sai na impressora do seu setor, uma vez só; o cupom do caixa não vai para a cozinha", async () => {
    const burger = (await req("POST", "/v1/produtos", { descricao: "X-Burguer", preco: 2500, setor: "cozinha", controla_estoque: false })).json.id;
    const chopp = (await req("POST", "/v1/produtos", { descricao: "Chopp 300ml", preco: 1200, setor: "bar", controla_estoque: false })).json.id;
    const agua = (await req("POST", "/v1/produtos", { descricao: "Água", preco: 500, controla_estoque: false })).json.id;
    expect((await req("POST", "/v1/impressoras", { nome: "Cozinha", endereco: "10.0.0.8", setor: "Cozinha", padrao: false, so_este_computador: false })).status).toBe(201);
    expect((await req("POST", "/v1/impressoras", { nome: "Bar", endereco: "10.0.0.9", setor: "bar", padrao: false, so_este_computador: false })).status).toBe(201);
    await req("POST", "/v1/mesas", { de: 1, ate: 4 });
    const mesa = (await req("GET", "/v1/mesas")).json[3];
    await req("POST", `/v1/mesas/${mesa.id}/itens`, { itens: [{ produto_id: burger, quantidade: 2000, obs: "sem cebola" }, { produto_id: chopp }, { produto_id: agua }] });
    const r = await req("POST", "/v1/producao/imprimir");
    expect(r.json).toEqual({ impressos: 2, falhas: [] });
    const coz = saidas.find((x) => x.impressora === "10.0.0.8")!;
    expect(coz.linhas.join("\n")).toContain("COZINHA");
    expect(coz.linhas.join("\n")).toContain("Mesa 4");
    expect(coz.linhas.join("\n")).toContain("2x X-Burguer");
    expect(coz.linhas.join("\n")).toContain(">> sem cebola");
    expect(saidas.find((x) => x.impressora === "10.0.0.9")!.linhas.join("\n")).toContain("1x Chopp 300ml");
    expect((await req("POST", "/v1/producao/imprimir")).json.impressos).toBe(0);
    // o cupom do caixa não sai em impressora de setor
    const lista = (await req("GET", "/v1/impressoras")).json;
    expect(lista.find((i: { nome: string }) => i.nome === "Cozinha").setor).toBe("cozinha");
  });

  it("spec 97 B1: só o computador dono da impressora da produção imprime nela (vários computadores, uma impressora)", async () => {
    const burger = (await req("GET", "/v1/cardapio")).json.flatMap((g: { produtos: { id: string; descricao: string }[] }) => g.produtos).find((p: { descricao: string }) => p.descricao === "X-Burguer").id;
    const mesa = (await req("GET", "/v1/mesas")).json[1];
    await req("POST", `/v1/mesas/${mesa.id}/itens`, { itens: [{ produto_id: burger }] });
    const antes = saidas.length;
    terminal = "pc-caixa"; // outro computador da loja chama a impressão: não é dono, não imprime
    expect((await req("POST", "/v1/producao/imprimir")).json.impressos).toBe(0);
    expect(saidas.length).toBe(antes);
    terminal = "pc-cozinha"; // o dono imprime, uma vez só
    expect((await req("POST", "/v1/producao/imprimir")).json.impressos).toBe(1);
    expect((await req("POST", "/v1/producao/imprimir")).json.impressos).toBe(0);
    // cadastrar impressora da produção fora do Gesthor instalado (na nuvem, sem computador): explica
    terminal = null;
    const r = await req("POST", "/v1/impressoras", { nome: "Bar 2", endereco: "10.0.0.10", setor: "bar", padrao: false, so_este_computador: false });
    expect(r.status).toBe(422);
    expect(r.json.erro).toBe("impressora_sem_computador");
    terminal = "pc-cozinha";
  });

  it("impressora fora do ar: o item volta para a fila e sai na próxima", async () => {
    const burger = (await req("GET", "/v1/cardapio")).json.flatMap((g: { produtos: { id: string; descricao: string }[] }) => g.produtos).find((p: { descricao: string }) => p.descricao === "X-Burguer").id;
    const mesa = (await req("GET", "/v1/mesas")).json[0];
    await req("POST", `/v1/mesas/${mesa.id}/itens`, { itens: [{ produto_id: burger }] });
    falhar = true;
    const r = await req("POST", "/v1/producao/imprimir");
    expect(r.json.impressos).toBe(0);
    expect(r.json.falhas[0]).toContain("não respondeu");
    falhar = false;
    expect((await req("POST", "/v1/producao/imprimir")).json.impressos).toBe(1);
  });

  it("na nuvem sem impressão local: explica", async () => {
    const nuvem = criarApp(a, {});
    const r = await nuvem.request("/v1/producao/imprimir", { method: "POST", headers: { authorization: `Bearer ${tk}` } });
    expect(r.status).toBe(409);
  });
});
