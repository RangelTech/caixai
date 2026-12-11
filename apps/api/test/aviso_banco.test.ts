import { abrirSqliteNode, criarArmazem } from "@caixai/db";
import { describe, expect, it } from "vitest";
import { criarApp } from "../src/index.js";
import { assinaturaAviso } from "../src/servicos/bancoDireto/contas.js";

describe("aviso na hora do banco (webhook)", () => {
  it("só aceita o endereço assinado com a chave do cofre", async () => {
    const a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "t1", agora: () => Date.now() });
    const chave = Buffer.alloc(32, 7);
    const app = criarApp(a, { bancoDireto: { chave } });
    const conta = "01a26614-784e-76bc-b770-215e364c89fb";
    const certo = await app.request(`/v1/webhooks/banco/${conta}/${assinaturaAviso(chave, conta)}`, { method: "POST", body: "{}" });
    expect(certo.status).toBe(200);
    const falso = await app.request(`/v1/webhooks/banco/${conta}/${assinaturaAviso(Buffer.alloc(32, 8), conta)}`, { method: "POST", body: "{}" });
    expect(falso.status).toBe(404);
    expect((await app.request(`/v1/webhooks/banco/outra/${assinaturaAviso(chave, conta)}`, { method: "POST" })).status).toBe(404);
  });
});
