// T18 da spec 97: app Android abaixo da versão mínima (CAIXAI_APP_WEB_MINIMA) não sincroniza e é avisado.
import { abrirSqliteNode, criarArmazem } from "@caixai/db";
import { ErroTransporte, sincronizar, transporteHttp } from "@caixai/sync";
import { beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

let app: AppCaixai;
let dono: { token: string; tenantId: string; lojaId: string };
let terminal: { id: string; token: string };
const fetchNaNuvem = ((url: string, init?: RequestInit) => app.request(url, init)) as unknown as typeof fetch;
const local = async () => criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "celular" });
const comVersao = (v: string | null) =>
  transporteHttp({ base: "http://nuvem", token: terminal.token, fetch: fetchNaNuvem, ...(v ? { cabecalhos: { "x-gesthor-app": v } } : {}) });

beforeAll(async () => {
  const nuvem = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem" });
  app = criarApp(nuvem, { permiteCadastro: true, downloads: { android: { web: null, apk: null, web_minima: "0.1.12" } } });
  const cad = await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Lanche Teste", nome: "Ana", email: "ana@teste.com", senha: "senha-forte-1" }) });
  dono = await cad.json();
  const t = await app.request("/v1/terminais", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${dono.token}` },
    body: JSON.stringify({ nome: "Celular", loja_id: dono.lojaId, chave_publica: "x".repeat(44), sistema: "android", versao_app: "0.1.11" }),
  });
  terminal = await t.json();
});

describe("versão mínima do app Android", () => {
  it("abaixo da mínima: 426 app_desatualizado, nas duas direções", async () => {
    const t = comVersao("android/0.1.11");
    const e1 = await t.buscar("0").catch((e) => e);
    expect(e1).toBeInstanceOf(ErroTransporte);
    expect([e1.status, e1.codigo]).toEqual([426, "app_desatualizado"]);
    const e2 = await t.enviar([]).catch((e) => e);
    expect(e2.status).toBe(426);
  });

  it("na mínima ou acima sincroniza; sem o cabeçalho (Windows, versão antiga do app) também", async () => {
    for (const v of ["android/0.1.12", "android/0.2.0", "android/1.0.0", null]) {
      const r = await sincronizar(await local(), dono.tenantId, terminal.id, comVersao(v)).catch((e) => e);
      expect(r, String(v)).not.toBeInstanceOf(Error);
    }
  });

  it("cabeçalho fora do formato é ignorado (não trava ninguém por engano)", async () => {
    const r = await sincronizar(await local(), dono.tenantId, terminal.id, comVersao("android/app")).catch((e) => e);
    expect(r).not.toBeInstanceOf(Error);
  });
});
