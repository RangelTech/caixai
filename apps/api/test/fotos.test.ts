import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

// Spec 76 §6: foto no cadastro do funcionário e do cliente (catraca), e foto no ponto opcional por decisão do patrão.
const FOTO = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=";
const LOJA_GEO = { lat: -16.686891, lng: -49.264794 };

describe("fotos de cadastro e ponto sem foto", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  let agora = Date.parse("2026-12-01T08:02:00-03:00");
  const req = async (m: string, c: string, corpo?: unknown, h: Record<string, string> = {}, auth = true) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", ...(auth ? { authorization: `Bearer ${tk}` } : {}), ...h }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const t = await r.text();
    return { status: r.status, json: t ? JSON.parse(t) : null };
  };
  const pub = (m: string, c: string, corpo?: unknown, h: Record<string, string> = {}) => req(m, c, corpo, h, false);

  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => agora });
    app = criarApp(a, { permiteCadastro: true });
    tk = (await pub("POST", "/v1/empresas", { empresa: "Academia Foto", nome: "Dono", email: "dono@foto.com", senha: "senha-forte-1" })).json.token;
  });
  afterAll(async () => a.fechar());

  it("funcionário: anexa, mostra na lista e tira a foto", async () => {
    const id = (await req("POST", "/v1/equipe/funcionarios", { nome: "Bia Professora", vinculo: "clt", base_pagamento: "mensal", valor: 200000 })).json.id;
    expect((await req("GET", `/v1/fotos/funcionario/${id}`)).json.foto).toBeNull();
    expect((await req("PUT", `/v1/fotos/funcionario/${id}`, { foto: FOTO })).status).toBe(200);
    expect((await req("GET", `/v1/fotos/funcionario/${id}`)).json.foto).toBe(FOTO);
    expect((await req("GET", "/v1/equipe/funcionarios")).json.find((f: { id: string }) => f.id === id).tem_foto).toBe(true);
    expect((await req("PUT", `/v1/fotos/funcionario/${id}`, { foto: "nao-e-foto" })).status).toBe(422);
    await req("PUT", `/v1/fotos/funcionario/${id}`, { foto: null });
    expect((await req("GET", `/v1/fotos/funcionario/${id}`)).json.foto).toBeNull();
    expect((await req("GET", "/v1/equipe/funcionarios")).json.find((f: { id: string }) => f.id === id).tem_foto).toBe(false);
    // de novo depois de tirar
    await req("PUT", `/v1/fotos/funcionario/${id}`, { foto: FOTO });
    expect((await req("GET", `/v1/fotos/funcionario/${id}`)).json.foto).toBe(FOTO);
  });

  it("cliente: foto no cadastro e a catraca devolve quem é", async () => {
    const cli = (await req("POST", "/v1/clientes", { nome: "Caio Aluno", documento: "52998224725" })).json.id;
    expect((await req("PUT", `/v1/fotos/cliente/${cli}`, { foto: FOTO })).status).toBe(200);
    await req("POST", "/v1/recorrencias", { cliente_id: cli, descricao: "Plano", valor: 9900, dia_vencimento: 5, inicio: "2026-12-01" });
    const r = (await req("GET", "/v1/acesso/liberar?documento=52998224725")).json;
    expect(r).toMatchObject({ liberado: true, cliente: "Caio Aluno", cliente_id: cli });
    expect((await req("GET", `/v1/fotos/cliente/${r.cliente_id}`)).json.foto).toBe(FOTO);
    expect((await req("PUT", "/v1/fotos/cliente/01a00000-0000-7000-8000-000000000000", { foto: FOTO })).status).toBe(404);
  });

  it("ponto: foto obrigatória por padrão; o patrão pode dispensar", async () => {
    const id = (await req("POST", "/v1/equipe/funcionarios", { nome: "Rui Personal", vinculo: "clt", base_pagamento: "mensal", valor: 200000, pin: "5521" })).json.id;
    const link = (await req("POST", `/v1/equipe/funcionarios/${id}/link`)).json.token;
    expect((await req("GET", "/v1/equipe/ponto-foto")).json.exigir).toBe(true);
    expect((await pub("GET", `/v1/ponto/link/${link}`)).json.exige_foto).toBe(true);
    expect((await pub("POST", `/v1/ponto/link/${link}/bater`, LOJA_GEO)).json.erro).toBe("foto_obrigatoria");
    const totem = (await req("POST", "/v1/ponto/totens", { nome: "Tablet" })).json.token;
    expect((await pub("POST", "/v1/ponto/totem/bater", { pin: "5521" }, { "x-totem": totem })).json.erro).toBe("foto_obrigatoria");

    expect((await req("PUT", "/v1/equipe/ponto-foto", { exigir: false })).status).toBe(200);
    expect((await pub("GET", `/v1/ponto/link/${link}`)).json.exige_foto).toBe(false);
    expect((await pub("GET", "/v1/ponto/totem", undefined, { "x-totem": totem })).json.exige_foto).toBe(false);
    expect((await pub("POST", `/v1/ponto/link/${link}/bater`, LOJA_GEO)).status).toBe(201);
    agora += 120_000;
    expect((await pub("POST", "/v1/ponto/totem/bater", { pin: "5521" }, { "x-totem": totem })).status).toBe(201);
    // com foto continua aceitando
    agora += 120_000;
    expect((await pub("POST", `/v1/ponto/link/${link}/bater`, { ...LOJA_GEO, foto: FOTO })).status).toBe(201);
  });
});
