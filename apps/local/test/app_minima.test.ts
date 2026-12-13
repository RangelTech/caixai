// T18 da spec 97: o app Android manda a versão na sincronização; abaixo da mínima a nuvem recusa (426) e o
// aparelho marca "atualizar app" (a ponte mostra o aviso e procura a atualização). O que foi lançado fica guardado.
import { PGlite } from "@electric-sql/pglite";
import { criarApp, type AppCaixai } from "@caixai/api";
import { abrirSqliteNode, criarArmazem, gerarDdl, kyselyPglite, type Armazem } from "@caixai/db";
import { JANELA_MS } from "@caixai/sync";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { configEmMemoria, criarServidorLocal } from "../src/index.js";

let agora = 1_767_000_000_000;
let nuvemArm: Armazem;
let nuvem: AppCaixai;
const abertos: Array<{ s: ReturnType<typeof criarServidorLocal>; a: Armazem }> = [];
const fetchNuvem = ((url: string, init?: RequestInit) => nuvem.request(url.replace("http://nuvem.test", ""), init)) as unknown as typeof fetch;
const req = async (app: { request: AppCaixai["request"] }, m: string, c: string, b?: unknown) => {
  const r = await app.request(c, { method: m, headers: { "content-type": "application/json" }, ...(b !== undefined ? { body: JSON.stringify(b) } : {}) });
  const x = await r.text();
  return { status: r.status, json: x ? JSON.parse(x) : null };
};
const aparelho = async (versaoApp: string, appAndroid: boolean) => {
  const a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "cel" + abertos.length, agora: () => agora });
  const s = criarServidorLocal({ armazem: a, config: configEmMemoria(), fetch: fetchNuvem, tempoLoginNuvemMs: 1000, versaoApp, appAndroid });
  abertos.push({ s, a });
  const r = await req(s.app as never, "POST", "/local/ativar", { nuvem_url: "http://nuvem.test", email: "ze@bar.com", senha: "senha-forte-1", nome_terminal: `Celular ${versaoApp}` });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  agora += JANELA_MS + 1;
  return s;
};

beforeAll(async () => {
  const pgl = new PGlite();
  for (const s of gerarDdl("postgres")) await pgl.exec(s);
  nuvemArm = criarArmazem("postgres", kyselyPglite(pgl), { no: "nuvem", agora: () => agora });
  nuvem = criarApp(nuvemArm, { permiteCadastro: true, downloads: { android: { web: null, apk: null, web_minima: "0.1.12" } } });
  await req(nuvem, "POST", "/v1/empresas", { empresa: "Bar do Zé", nome: "Zé", email: "ze@bar.com", senha: "senha-forte-1" });
});
afterAll(async () => {
  for (const { s } of abertos) s.sincronizador.parar();
  await Promise.all([nuvemArm.fechar(), ...abertos.map(({ a }) => a.fechar())]);
});

describe("app Android abaixo da versão mínima", () => {
  it("0.1.11: a nuvem recusa, o aparelho marca atualizarApp e explica", async () => {
    const cel = await aparelho("0.1.11", true);
    const e = await cel.sincronizador.executar();
    expect(e.atualizarApp).toBe(true);
    expect(e.online).toBe(true);
    expect(e.ultimoErro).toMatch(/Atualize o app/);
    // os usuários nunca chegaram: o login explica que é a versão, não "senha errada"
    const l = await req(cel.app as never, "POST", "/v1/sessoes", { email: "ze@bar.com", senha: "senha-forte-1" });
    expect([l.status, l.json.erro]).toEqual([426, "app_desatualizado"]);
  });

  it("0.1.12 (a mínima) sincroniza normalmente", async () => {
    const e = await (await aparelho("0.1.12", true)).sincronizador.executar();
    expect([e.atualizarApp, e.ultimoErro]).toEqual([false, null]);
  });

  it("o Windows (sem appAndroid) não manda o cabeçalho e não é afetado pela mínima do Android", async () => {
    const e = await (await aparelho("0.1.5", false)).sincronizador.executar();
    expect([e.atualizarApp, e.ultimoErro]).toEqual([false, null]);
  });
});
