import { uuidv7 } from "@caixai/core";
import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

// Equipe (spec 75 §3): funcionários ligados no usuário, ponto pelo link (GPS + selfie) e pelo totem (PIN + foto),
// espelho com extra e falta, ajuste com motivo, folha estimada e fechamento que vira conta a pagar.
const FOTO = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=";
const LOJA_GEO = { lat: -16.686891, lng: -49.264794 };
describe("equipe: funcionários, ponto e folha", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  let loja: string;
  let ana: string;
  let joao: string;
  let linkAna: string;
  let totem: string;
  let agora = Date.parse("2026-12-01T08:02:00-03:00"); // terça
  const req = async (m: string, c: string, corpo?: unknown, h: Record<string, string> = {}) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", ...(tk ? { authorization: `Bearer ${tk}` } : {}), ...h }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const t = await r.text();
    return { status: r.status, json: t ? JSON.parse(t) : null };
  };
  const pub = async (m: string, c: string, corpo?: unknown, h: Record<string, string> = {}) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", ...h }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const t = await r.text();
    return { status: r.status, json: t ? JSON.parse(t) : null };
  };
  const as = (hhmm: string, dia = "2026-12-01") => (agora = Date.parse(`${dia}T${hhmm}:00-03:00`));

  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => agora });
    app = criarApp(a, { permiteCadastro: true });
    tk = (await pub("POST", "/v1/empresas", { empresa: "Academia Forte", nome: "Dono", email: "dono@forte.com", senha: "senha-forte-1" })).json.token;
    loja = (await req("GET", "/v1/eu")).json.lojas[0];
    const caixa = (await req("GET", "/v1/perfis")).json.find((p: { nome: string }) => p.nome === "Caixa").id;
    expect((await req("POST", "/v1/usuarios", { nome: "Ana Recepção", email: "ana@forte.com", senha: "Recepcao#26", perfis: [caixa], lojas: [loja] })).status).toBe(201);
  });
  afterAll(async () => a.fechar());

  it("traz quem já usa o sistema e cadastra quem não tem login", async () => {
    expect((await req("POST", "/v1/equipe/importar", {})).json.trazidos).toBe(1);
    expect((await req("POST", "/v1/equipe/importar", {})).json.trazidos).toBe(0);
    const lista = (await req("GET", "/v1/equipe/funcionarios")).json;
    ana = lista[0].id;
    expect(lista[0]).toMatchObject({ nome: "Ana Recepção", usuario: "Ana Recepção", vinculo: "clt" });
    expect((await req("PATCH", `/v1/equipe/funcionarios/${ana}`, { valor: 220000, cargo: "Recepcionista", jornada: { entrada: "08:00", saida: "17:00", intervalo_min: 60, dias: [1, 2, 3, 4, 5] }, pin: "4826" })).status).toBe(200);
    const j = await req("POST", "/v1/equipe/funcionarios", { nome: "João Limpeza", vinculo: "diarista", base_pagamento: "diaria", valor: 12000, pin: "7319", jornada: { entrada: "07:00", saida: "11:00", intervalo_min: 0, dias: [2, 4] } });
    expect(j.status).toBe(201);
    joao = j.json.id;
    expect((await req("POST", "/v1/equipe/funcionarios", { nome: "X", cpf: "123" })).status).toBe(422);
  });

  it("ponto pelo celular: link pessoal, GPS dentro do raio, selfie; fora do raio fica marcado", async () => {
    expect((await req("PUT", "/v1/equipe/local", { ...LOJA_GEO, raio_m: 120 })).status).toBe(200);
    linkAna = (await req("POST", `/v1/equipe/funcionarios/${ana}/link`)).json.token;
    expect(linkAna).toMatch(/^pt1\./);
    const info = await pub("GET", `/v1/ponto/link/${linkAna}`);
    expect(info.json).toMatchObject({ nome: "Ana Recepção", empresa: "Academia Forte", proxima: "entrada", exige_local: true });
    expect((await pub("POST", `/v1/ponto/link/${linkAna}/bater`, { lat: LOJA_GEO.lat, lng: LOJA_GEO.lng })).status).toBe(422); // sem selfie
    const b1 = await pub("POST", `/v1/ponto/link/${linkAna}/bater`, { lat: -16.68695, lng: -49.26485, precisao: 15, foto: FOTO });
    expect(b1.status).toBe(201);
    expect(b1.json).toMatchObject({ tipo: "entrada", situacao: "ok" });
    expect((await pub("POST", `/v1/ponto/link/${linkAna}/bater`, { lat: LOJA_GEO.lat, lng: LOJA_GEO.lng, foto: FOTO })).json.erro).toBe("ponto_repetido");
    as("12:01");
    expect((await pub("POST", `/v1/ponto/link/${linkAna}/bater`, { lat: -16.70, lng: -49.28, precisao: 10, foto: FOTO })).json).toMatchObject({ tipo: "saida_intervalo", situacao: "fora_do_raio" });
    as("13:00");
    await pub("POST", `/v1/ponto/link/${linkAna}/bater`, { ...LOJA_GEO, foto: FOTO });
    as("18:30");
    expect((await pub("POST", `/v1/ponto/link/${linkAna}/bater`, { ...LOJA_GEO, foto: FOTO })).json.tipo).toBe("saida");
    expect((await pub("GET", "/v1/ponto/link/pt1.00000000-0000-0000-0000-000000000000.xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx")).status).toBe(404);
    // link novo invalida o antigo
    const novo = (await req("POST", `/v1/equipe/funcionarios/${ana}/link`)).json.token;
    expect((await pub("GET", `/v1/ponto/link/${linkAna}`)).status).toBe(404);
    linkAna = novo;
  });

  it("totem da loja: PIN e foto, sem login", async () => {
    totem = (await req("POST", "/v1/ponto/totens", { nome: "Tablet da recepção" })).json.token;
    expect((await pub("GET", "/v1/ponto/totem", undefined, { "x-totem": totem })).json).toMatchObject({ empresa: "Academia Forte", totem: "Tablet da recepção" });
    as("07:00", "2026-12-03");
    expect((await pub("POST", "/v1/ponto/totem/bater", { pin: "0000", foto: FOTO }, { "x-totem": totem })).status).toBe(401);
    expect((await pub("POST", "/v1/ponto/totem/bater", { pin: "7319", foto: FOTO }, { "x-totem": totem })).json).toMatchObject({ nome: "João Limpeza", tipo: "entrada" });
    as("11:00", "2026-12-03");
    expect((await pub("POST", "/v1/ponto/totem/bater", { pin: "7319", foto: FOTO }, { "x-totem": totem })).json.tipo).toBe("saida");
    expect((await pub("POST", "/v1/ponto/totem/bater", { pin: "7319", foto: FOTO })).status).toBe(401);
    as("08:00", "2026-12-03");
    // Ana no totem (PIN dela) e o gestor vê quem está na loja
    await pub("POST", "/v1/ponto/totem/bater", { pin: "4826", foto: FOTO }, { "x-totem": totem });
    as("09:00", "2026-12-03");
    const hoje = (await req("GET", "/v1/ponto/hoje")).json;
    expect(hoje.find((x: { nome: string }) => x.nome === "Ana Recepção")).toMatchObject({ na_loja: true, trabalhados: 60 });
    expect(hoje.find((x: { nome: string }) => x.nome === "João Limpeza")).toMatchObject({ na_loja: false, trabalhados: 240 });
  });

  it("espelho: extra no dia 1, ajuste com motivo no dia 3 e falta nos dias sem ponto", async () => {
    as("18:00", "2026-12-04");
    let esp = (await req("GET", `/v1/ponto/espelho?funcionario_id=${ana}&mes=2026-12`)).json;
    const d1 = esp.dias.find((d: { dia: string }) => d.dia === "2026-12-01");
    expect(d1).toMatchObject({ trabalhados: 569, previstos: 480, extra: 89, falta: 0 });
    expect(esp.fora_do_raio).toBe(1);
    // dia 3: esqueceu de bater a saída; o gestor inclui com motivo
    expect((await req("POST", "/v1/ponto/ajuste", { funcionario_id: ana, momento: Date.parse("2026-12-03T17:00:00-03:00"), motivo: "x" })).status).toBe(422);
    expect((await req("POST", "/v1/ponto/ajuste", { funcionario_id: ana, momento: Date.parse("2026-12-03T17:00:00-03:00"), motivo: "Esqueceu de bater a saída; confirmou com a gerente" })).status).toBe(201);
    esp = (await req("GET", `/v1/ponto/espelho?funcionario_id=${ana}&mes=2026-12`)).json;
    expect(esp.dias.find((d: { dia: string }) => d.dia === "2026-12-03")).toMatchObject({ trabalhados: 540, extra: 60 });
    expect(esp.dias.find((d: { dia: string }) => d.dia === "2026-12-02")).toMatchObject({ trabalhados: 0, falta: 480 });
  });

  it("folha: estimada com extra, falta e vale; fechar vira conta a pagar e trava lançamentos", async () => {
    as("10:00", "2026-12-04");
    expect((await req("POST", "/v1/folha/lancamentos", { funcionario_id: ana, mes: "2026-12", tipo: "vale", valor: 30000, descricao: "Vale dia 15" })).status).toBe(201);
    const f = (await req("GET", "/v1/folha?mes=2026-12")).json;
    const la = f.linhas.find((l: { nome: string }) => l.nome === "Ana Recepção");
    expect(la).toMatchObject({ vinculo: "clt", salario: 220000, status: "aberta" });
    expect(la.extras).toBeGreaterThan(0);
    expect(la.faltas).toBeGreaterThan(0);
    expect(la.liquido).toBe(la.bruto - la.inss - la.irrf - 30000);
    const lj = f.linhas.find((l: { nome: string }) => l.nome === "João Limpeza");
    expect(lj).toMatchObject({ vinculo: "diarista", bruto: 12000, inss: 0, liquido: 12000 });
    expect(f.totais.custo_empresa).toBeGreaterThan(f.totais.bruto);
    const fe = await req("POST", "/v1/folha/fechar", { mes: "2026-12" });
    expect(fe.json).toMatchObject({ fechadas: 2, vencimento: "2027-01-05" });
    const pagar = (await req("GET", "/v1/pagar")).json;
    const titulos = pagar.contas;
    expect(titulos.some((t: { descricao: string; valor: number }) => t.descricao === "Salário Ana Recepção 12/2026" && t.valor === la.liquido)).toBe(true);
    // spec 81: categoria "Folha de pagamento" e filtro por data/categoria no contas a pagar
    expect(titulos.find((t: { documento: string }) => t.documento === "Folha 2026-12").categoria).toBe("Folha de pagamento");
    const cat = (await req("GET", "/v1/financeiro/categorias")).json.find((x: { nome: string }) => x.nome === "Folha de pagamento");
    const filtrado = (await req("GET", `/v1/pagar?situacao=todos&campo=vencimento&de=2027-01-05&ate=2027-01-05&categoria_id=${cat.id}`)).json;
    expect(filtrado.filtro.quantidade).toBe(2);
    expect((await req("GET", "/v1/pagar?situacao=todos&campo=vencimento&de=2027-02-01")).json.filtro.quantidade).toBe(0);
    expect((await req("POST", "/v1/folha/lancamentos", { funcionario_id: ana, mes: "2026-12", tipo: "bonus", valor: 100 })).json.erro).toBe("folha_fechada");
    expect((await req("GET", "/v1/folha?mes=2026-12")).json.linhas.every((l: { status: string }) => l.status === "fechada")).toBe(true);
    expect((await req("POST", "/v1/folha/fechar", { mes: "2026-12" })).json.fechadas).toBe(0);
  });

  it("permissões: a recepção (caixa) não vê equipe, ponto nem folha", async () => {
    const dono = tk;
    tk = (await pub("POST", "/v1/sessoes", { email: "ana@forte.com", senha: "Recepcao#26" })).json.token;
    for (const c of ["/v1/equipe/funcionarios", "/v1/ponto/hoje", "/v1/folha?mes=2026-12"]) expect((await req("GET", c)).status).toBe(403);
    tk = dono;
    expect(uuidv7()).toBeTruthy();
  });

  it("importa o histórico do relógio antigo (repetidas e futuras ignoradas) e feriado não vira falta", async () => {
    as("10:00", "2026-12-04");
    const ms = [Date.parse("2026-11-30T08:00:00-03:00"), Date.parse("2026-11-30T17:00:00-03:00"), Date.parse("2026-11-30T17:00:30-03:00"), Date.parse("2027-01-10T08:00:00-03:00")];
    const r = await req("POST", "/v1/ponto/importar", { marcacoes: ms.map((momento) => ({ funcionario_id: joao, momento })) });
    expect(r.json).toEqual({ importadas: 2, ignoradas: 2 });
    const esp = (await req("GET", `/v1/ponto/espelho?funcionario_id=${ana}&mes=2026-11`)).json;
    expect(esp.dias.find((d: { dia: string }) => d.dia === "2026-11-02")).toMatchObject({ feriado: "Finados", previstos: 0, falta: 0 });
  });
});
