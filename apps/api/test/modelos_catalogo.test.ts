import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";
import { sugerirChave } from "../src/servicos/catalogoModelos.js";

const AGORA = Date.UTC(2026, 11, 4, 15, 0);

describe("modelos tributários: catálogo por ramo, sugestão pelo NCM e troca em lote (spec 81 itens 44 a 46)", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  const req = async (m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const t = await r.text();
    return { status: r.status, json: t ? JSON.parse(t) : null };
  };
  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => AGORA });
    app = criarApp(a, { permiteCadastro: true });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Mercado", nome: "Ana", email: "m@m.com", senha: "senha-forte-1" }) })).json()).token;
  });
  afterAll(async () => a.fechar());

  it("sugestão pura: NCM de refrigerante, de alface, CFOP de ST e NCM qualquer", () => {
    expect(sugerirChave("22021000")?.chave).toBe("bebida_st");
    expect(sugerirChave("07051900")?.chave).toBe("hortifruti");
    expect(sugerirChave("30049099")?.chave).toBe("medicamento");
    expect(sugerirChave("61091000", "5405")?.chave).toBe("servico_peca_st");
    expect(sugerirChave("61091000", "5102")).toBeNull();
  });

  it("começar com os modelos do ramo: cria os do mercado, marca o padrão e não duplica", async () => {
    const cat = (await req("GET", "/v1/fiscal/modelos/catalogo")).json;
    expect(cat.ramos.find((r: { ramo: string }) => r.ramo === "mercado").modelos.map((m: { chave: string }) => m.chave)).toContain("bebida_st");
    const r = await req("POST", "/v1/fiscal/modelos/catalogo", { ramo: "mercado" });
    expect(r.status).toBe(201);
    expect(r.json.criados).toEqual(["Tributada (padrão)", "Cesta básica", "Hortifrúti", "Bebida com ST", "Cigarro", "Perfumaria e higiene"]);
    expect((await req("POST", "/v1/fiscal/modelos/catalogo", { ramo: "mercado" })).json).toMatchObject({ criados: [], ja_tinha: expect.arrayContaining(["Bebida com ST"]) });
    const ms = (await req("GET", "/v1/fiscal/modelos")).json;
    expect(ms.find((m: { padrao: boolean }) => m.padrao).nome).toBe("Tributada (padrão)");
    expect(ms.find((m: { nome: string }) => m.nome === "Bebida com ST").perfil).toMatchObject({ icms: "st_anterior", pis_cofins: "aliquota_zero", catalogo: "bebida_st" });
  });

  it("sugere o modelo da empresa pelo NCM; aplica a sugestão em lote e conta os produtos de cada modelo", async () => {
    const s = (await req("GET", "/v1/fiscal/modelos/sugestao?ncm=22021000")).json;
    expect(s).toMatchObject({ chave: "bebida_st", modelo: { nome: "Bebida com ST" } });
    const coca = (await req("POST", "/v1/produtos", { descricao: "Coca 2L", preco: 1200, ncm: "22021000" })).json.id;
    const alface = (await req("POST", "/v1/produtos", { descricao: "Alface", preco: 300, ncm: "07051900" })).json.id;
    await req("POST", "/v1/produtos", { descricao: "Camiseta", preco: 3000, ncm: "61091000" });
    expect((await req("POST", "/v1/fiscal/modelos/trocar", { pela_sugestao: true })).json).toEqual({ trocados: 2 });
    let ms = (await req("GET", "/v1/fiscal/modelos")).json;
    const por = (n: string) => ms.find((m: { nome: string }) => m.nome === n);
    expect(por("Bebida com ST").produtos).toBe(1);
    expect(por("Hortifrúti").produtos).toBe(1);
    expect(por("Tributada (padrão)")).toMatchObject({ produtos: 1, sem_modelo: 1 });
    // trocar em lote: tudo que está em Hortifrúti vai para Cesta básica
    expect((await req("POST", "/v1/fiscal/modelos/trocar", { de: por("Hortifrúti").id, para: por("Cesta básica").id })).json).toEqual({ trocados: 1 });
    ms = (await req("GET", "/v1/fiscal/modelos")).json;
    expect(por("Cesta básica").produtos).toBe(1);
    expect((await req("GET", `/v1/produtos/${alface}`)).json.modelo_tributario_id).toBe(por("Cesta básica").id);
    expect((await req("GET", `/v1/produtos/${coca}`)).json.modelo_tributario_id).toBe(por("Bebida com ST").id);
  });
});
