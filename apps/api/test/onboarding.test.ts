import { PGlite } from "@electric-sql/pglite";
import { gerarDdl, criarArmazem, kyselyPglite, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

let nuvem: Armazem;
let app: AppCaixai;
let dono: { token: string; tenantId: string };

const req = async (metodo: string, caminho: string, corpo?: unknown, token?: string) => {
  const r = await app.request(caminho, { method: metodo, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
  const t = await r.text();
  return { status: r.status, json: t ? JSON.parse(t) : null };
};

beforeAll(async () => {
  const pgl = new PGlite();
  for (const s of gerarDdl("postgres")) await pgl.exec(s);
  nuvem = criarArmazem("postgres", kyselyPglite(pgl), { no: "nuvem" });
  app = criarApp(nuvem, { permiteCadastro: true });
  dono = (await req("POST", "/v1/empresas", { empresa: "Clínica Sorriso", nome: "Dra. Bia", email: "bia@sorriso.com", senha: "senha-forte-1" })).json;
});
afterAll(async () => {
  await nuvem.fechar();
});

describe("onboarding (spec 89 §3)", () => {
  it("começa sem ramo", async () => {
    expect((await req("GET", "/v1/onboarding", undefined, dono.token)).json).toMatchObject({ ramo: null, concluido_em: null });
  });
  it("clínica com hora marcada monta o menu: consultório e agenda à mostra, caixa escondido", async () => {
    const r = await req("PUT", "/v1/onboarding", { ramo: "clinica", perfil: "empresa", respostas: { agenda: true } }, dono.token);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json.telas_ocultas).toContain("pdv");
    expect(r.json.telas_ocultas).not.toContain("consultorio");
    expect(r.json.telas_ocultas).not.toContain("agenda");
    expect(r.json.passos.map((p: { id: string }) => p.id)).toContain("agenda");
    const eu = await req("GET", "/v1/eu", undefined, dono.token);
    expect(eu.json.ocultas ?? eu.json.telas_ocultas ?? []).toEqual(expect.arrayContaining(["pdv"]));
    const o = await req("GET", "/v1/onboarding", undefined, dono.token);
    expect(o.json).toMatchObject({ ramo: "clinica", perfil: "empresa", respostas: { agenda: true } });
    expect(o.json.concluido_em).toBeTypeOf("number");
  });
  it("o dono pode ajustar os ícones na mão (lista vinda da tela)", async () => {
    const r = await req("PUT", "/v1/onboarding", { ramo: "clinica", perfil: "empresa", respostas: { agenda: true }, telas_ocultas: ["pdv", "veiculos"] }, dono.token);
    expect(r.json.telas_ocultas).toEqual(["pdv", "veiculos"]);
  });
  it("ramo inventado é recusado", async () => {
    expect((await req("PUT", "/v1/onboarding", { ramo: "nave", perfil: "empresa" }, dono.token)).status).toBe(422);
  });
});

describe("módulos e Montar com o Sócio (spec 94 §6)", () => {
  it("loja de roupa sem loja online: 'agora não' tira do menu e o GET devolve os módulos à parte", async () => {
    const r = await req("PUT", "/v1/onboarding", { ramo: "moda", perfil: "empresa", respostas: { loja_online: true }, modulos: { loja_online: "nao", estoque: "dia_a_dia", whatsapp: "experimentar" } }, dono.token);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json.telas_ocultas).toContain("loja_online");
    expect(r.json.telas_ocultas).not.toContain("estoque");
    expect(r.json.telas_ocultas).not.toContain("pdv");
    const o = await req("GET", "/v1/onboarding", undefined, dono.token);
    expect(o.json.respostas).toEqual({ loja_online: true });
    expect(o.json.modulos).toMatchObject({ loja_online: "nao", estoque: "dia_a_dia" });
  });
  it("uso de módulo inventado é recusado", async () => {
    expect((await req("PUT", "/v1/onboarding", { ramo: "moda", perfil: "empresa", modulos: { estoque: "talvez" } }, dono.token)).status).toBe(422);
  });
  it("montagem: checklist do ramo, nada feito numa empresa nova, e o que for feito aparece feito", async () => {
    const m = await req("GET", "/v1/montagem", undefined, dono.token);
    expect(m.status, JSON.stringify(m.json)).toBe(200);
    expect(m.json.ramo).toBe("moda");
    const ids = m.json.itens.map((i: { id: string }) => i.id);
    expect(ids).toEqual(["logo", "produtos", "pix", "whatsapp", "primeira_venda"]);
    expect(m.json.feitos).toBe(0);
    expect(m.json.modulos.find((x: { id: string }) => x.id === "loja_online").uso).toBe("nao");
    expect(m.json.tutoriais[0].id).toBeTruthy();
    const p = await req("POST", "/v1/produtos", { descricao: "Camiseta básica", preco: 4990 }, dono.token);
    expect([200, 201], JSON.stringify(p.json)).toContain(p.status);
    const m2 = await req("GET", "/v1/montagem", undefined, dono.token);
    expect(m2.json.itens.find((i: { id: string }) => i.id === "produtos").feito).toBe(true);
    expect(m2.json.feitos).toBe(1);
  });
  it("sem login não entra", async () => {
    expect((await req("GET", "/v1/montagem")).status).toBe(401);
  });
});
