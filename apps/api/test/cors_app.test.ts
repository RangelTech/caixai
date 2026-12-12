// CORS só para as origens do app Android (spec 97 §4).
import { abrirSqliteNode, criarArmazem } from "@caixai/db";
import { describe, expect, it } from "vitest";
import { criarApp } from "../src/index.js";

describe("CORS do app", async () => {
  const app = criarApp(criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem" }), { permiteCadastro: true });
  it("preflight do app responde 204 com a origem", async () => {
    const r = await app.request("/v1/sessoes", { method: "OPTIONS", headers: { origin: "https://localhost", "access-control-request-method": "POST", "access-control-request-headers": "content-type,authorization" } });
    expect(r.status).toBe(204);
    expect(r.headers.get("access-control-allow-origin")).toBe("https://localhost");
    expect(r.headers.get("access-control-allow-headers")).toContain("authorization");
  });
  it("resposta normal do app leva a origem; site qualquer não", async () => {
    const a = await app.request("/v1/saude", { headers: { origin: "https://localhost" } });
    expect(a.headers.get("access-control-allow-origin")).toBe("https://localhost");
    const b = await app.request("/v1/saude", { headers: { origin: "https://site-malicioso.com" } });
    expect(b.headers.get("access-control-allow-origin")).toBeNull();
  });
});
