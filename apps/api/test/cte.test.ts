import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { certificadoDeTeste } from "@caixai/fiscal";
import { gunzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

const AGORA = Date.UTC(2026, 11, 1, 15, 0);
const endereco = { logradouro: "Av Anhanguera", numero: "1500", bairro: "Setor Central", cMun: "5208707", municipio: "Goiania", uf: "GO", cep: "74043-010" };

describe("CT-e: transportadora emite e cancela (spec 73 §8.6, SEFAZ simulada)", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  const req = async (m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const x = await r.text();
    return { status: r.status, json: (() => { try { return JSON.parse(x); } catch { return x; } })() };
  };
  let rem: string;
  let dest: string;
  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => AGORA });
    app = criarApp(a, { permiteCadastro: true, fiscal: { chave: Buffer.alloc(32, 7) } });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Transportadora Demo", nome: "Ana", email: "t@m.com", senha: "senha-forte-1" }) })).json()).token;
    await a.semTenant((tx) => tx.updateTable("tenant").set({ demonstracao: 1 }).execute());
    await req("PUT", "/v1/fiscal/config", { cnpj: "65.505.647/0001-10", ie: "10.123.456-7", regime: "simples", razao_social: "Transportadora Demonstração Ltda", endereco, csc_id: "1", csc: "ABCDEF0123456789ABCDEF0123456789" });
    await req("POST", "/v1/fiscal/certificado", { pfx_base64: certificadoDeTeste().toString("base64"), senha: "teste" });
    rem = (await req("POST", "/v1/clientes", { nome: "Distribuidora Goiás", documento: "11.222.333/0001-81", endereco: { ...endereco, ie: "102030405" } })).json.id;
    dest = (await req("POST", "/v1/clientes", { nome: "Mercado Bom Preço", documento: "529.982.247-25", endereco: { logradouro: "Av Rondon", numero: "10", bairro: "Centro", cMun: "3170206", municipio: "Uberlandia", uf: "MG", cep: "38400-000" } })).json.id;
  });
  afterAll(async () => a.fechar());

  const corpo = (extra: Record<string, unknown> = {}) => ({ remetente_id: rem, destinatario_id: dest, chaves_nfe: ["52261165505647000110550010000000711000000716"], valor_frete: 85_000, componentes: [{ nome: "Frete peso", valor: 80_000 }, { nome: "Pedágio", valor: 5_000 }], carga: { valor: 1_250_000, produto: "Alimentos", peso_kg: 3200, volumes: 120 }, ...extra });

  it("sem RNTRC recusa; com RNTRC autoriza o CT-e modelo 57 interestadual e guarda o número", async () => {
    expect((await req("POST", "/v1/cte", corpo())).json.erro).toBe("sem_rntrc");
    const r = await req("POST", "/v1/cte", corpo({ rntrc: "12345678" }));
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    expect(r.json).toMatchObject({ numero: 1, status: "autorizada" });
    expect(r.json.chave.slice(20, 22)).toBe("57");
    // o RNTRC fica gravado: o segundo não precisa informar
    const r2 = await req("POST", "/v1/cte", corpo());
    expect(r2.json.numero).toBe(2);
    const notas = (await req("GET", "/v1/notas")).json as { id: string; modelo: number; status: string; numero: number }[];
    const cte = notas.find((n) => n.modelo === 57 && n.numero === 1)!;
    expect(cte.status).toBe("autorizada");
    const xml = await a.emTenant((await a.semTenant((tx) => tx.selectFrom("tenant").select("id").executeTakeFirstOrThrow())).id, (tx) => tx.selectFrom("nota_fiscal").select("xml").where("id", "=", cte.id).executeTakeFirstOrThrow());
    expect(xml.xml).toContain("<cteProc");
    expect(xml.xml).toContain("<CFOP>6353</CFOP>");
    expect(xml.xml).toContain("<ICMSSN>");
    expect(gunzipSync).toBeDefined();
  });

  it("cancela com justificativa e recusa cancelar duas vezes", async () => {
    const id = ((await req("GET", "/v1/notas")).json as { id: string; modelo: number; numero: number }[]).find((n) => n.modelo === 57 && n.numero === 2)!.id;
    expect((await req("POST", `/v1/cte/${id}/cancelar`, { motivo: "curto" })).status).toBe(422);
    const c = await req("POST", `/v1/cte/${id}/cancelar`, { motivo: "Frete cancelado pelo cliente antes da coleta" });
    expect(c.status, JSON.stringify(c.json)).toBe(200);
    expect((await req("POST", `/v1/cte/${id}/cancelar`, { motivo: "Frete cancelado pelo cliente antes da coleta" })).status).toBe(409);
  });

  it("destinatário sem município cadastrado: diz o que falta", async () => {
    const sem = (await req("POST", "/v1/clientes", { nome: "Sem Endereço", documento: "111.444.777-35" })).json.id;
    const r = await req("POST", "/v1/cte", corpo({ destinatario_id: sem }));
    expect(r.status).toBe(422);
    expect(r.json.mensagem).toMatch(/Sem Endereço/);
  });
});
