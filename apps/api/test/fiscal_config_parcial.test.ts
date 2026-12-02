import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

// Salvar parte da configuração fiscal nunca tira a loja de produção nem apaga o CSC (achado no teste real de 01/12/2026).
describe("configuração fiscal salva em partes", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  const req = async (m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const x = await r.text();
    return { status: r.status, json: x ? JSON.parse(x) : null };
  };
  const end = { logradouro: "Av A", numero: "48", bairro: "Centro", cMun: "5221403", municipio: "Trindade", uf: "GO", cep: "75383-140" };
  const basico = { cnpj: "65.505.647/0001-10", ie: "10.123.456-7", regime: "simples", razao_social: "Loja Teste Ltda", endereco: end };

  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem" });
    app = criarApp(a, { permiteCadastro: true, fiscal: { chave: Buffer.alloc(32, 5) } });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Loja Teste", nome: "Ana", email: "a@t.com", senha: "senha-forte-1" }) })).json()).token;
  });
  afterAll(async () => a.fechar());

  it("primeira vez nasce em homologação; depois, campos não enviados ficam como estão", async () => {
    expect((await req("PUT", "/v1/fiscal/config", basico)).status).toBe(200);
    expect((await req("GET", "/v1/fiscal/config")).json).toMatchObject({ ambiente: 2, csc_id: null });
    expect((await req("PUT", "/v1/fiscal/config", { ...basico, ambiente: 1, csc_id: "1", csc: "ABCDEF0123456789" })).status).toBe(200);
    // salva só o código de serviço da NFS-e
    expect((await req("PUT", "/v1/fiscal/config", { ...basico, ctribnac_padrao: "140101" })).status).toBe(200);
    expect((await req("GET", "/v1/fiscal/config")).json).toMatchObject({ ambiente: 1, csc_id: "1" });
    // apagar o CSC continua possível, explicitamente
    expect((await req("PUT", "/v1/fiscal/config", { ...basico, csc_id: null, ambiente: 2 })).status).toBe(200);
    expect((await req("GET", "/v1/fiscal/config")).json).toMatchObject({ ambiente: 2, csc_id: null });
  });
});
