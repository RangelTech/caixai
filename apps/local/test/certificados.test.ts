import { abrirSqliteNode, criarArmazem } from "@caixai/db";
import { describe, expect, it } from "vitest";
import { configEmMemoria, criarServidorLocal } from "../src/index.js";

/** Certificado do computador (diploma com A3): só o próprio app pede, e a chave fica no Windows (aqui, falso). */
describe("certificados do computador no app instalado", () => {
  it("lista e assina só para o app (cabeçalho próprio e origem local); página de fora é recusada", async () => {
    const arm = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "caixa1" });
    const assinados: string[] = [];
    const srv = criarServidorLocal({
      armazem: arm, config: configEmMemoria(), imprimir: async () => {}, copiarBanco: async () => "x.db",
      certificados: { listar: async () => [{ thumbprint: "A".repeat(40), titular: "REITORA LIA", emissor: "AC TESTE", valido_ate: "2028-01-01", pem: "-----BEGIN CERTIFICATE-----" }], assinar: async (t, d) => (assinados.push(`${t}:${d}`), "QUJD") },
    });
    const ir = (m: string, c: string, h: Record<string, string>, b?: unknown) => srv.app.request(c, { method: m, headers: { "content-type": "application/json", ...h }, ...(b ? { body: JSON.stringify(b) } : {}) });
    expect((await ir("GET", "/local/certificados", {})).status).toBe(403);
    expect((await ir("GET", "/local/certificados", { "x-caixai-app": "1", origin: "https://site-malicioso.com" })).status).toBe(403);
    const l = await ir("GET", "/local/certificados", { "x-caixai-app": "1", origin: "http://127.0.0.1:8765" });
    expect(await l.json()).toEqual([expect.objectContaining({ titular: "REITORA LIA" })]);
    expect((await ir("POST", "/local/assinar", { "x-caixai-app": "1", origin: "https://site-malicioso.com" }, { thumbprint: "A".repeat(40), dados_base64: "eA==" })).status).toBe(403);
    const a = await ir("POST", "/local/assinar", { "x-caixai-app": "1" }, { thumbprint: "A".repeat(40), dados_base64: "eA==" });
    expect(await a.json()).toEqual({ assinatura_base64: "QUJD" });
    expect(assinados).toEqual([`${"A".repeat(40)}:eA==`]);
    srv.sincronizador.parar();
    await arm.fechar();
  });
});
