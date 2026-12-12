// OTA do app Android (spec 97 §4.7): a rota pública diz a versão mais nova das telas e do APK.
import { abrirSqliteNode, criarArmazem } from "@caixai/db";
import { describe, expect, it } from "vitest";
import { criarApp } from "../src/index.js";

describe("GET /v1/app/android", async () => {
  const a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem" });
  it("sem pacote publicado: tudo nulo, sem login", async () => {
    const r = await criarApp(a, {}).request("/v1/app/android");
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ web: null, apk: null, web_minima: null });
  });
  it("com pacote publicado: versão, endereço e sha256", async () => {
    const android = { web: { versao: "0.1.5", url: "https://x/baixar/gesthor-web-0.1.5.zip", sha256: "ab" }, apk: { versao: "0.1.4", url: "https://x/baixar/Gesthor-0.1.4.apk", sha256: "cd" }, web_minima: "0.1.3" };
    const r = await criarApp(a, { downloads: { android } }).request("/v1/app/android", { headers: { origin: "https://localhost" } });
    expect(await r.json()).toEqual(android);
    expect(r.headers.get("access-control-allow-origin")).toBe("https://localhost");
  });
});
