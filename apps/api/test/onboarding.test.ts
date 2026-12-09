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
