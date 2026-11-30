import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { crc16Pix } from "@caixai/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

describe("Pix pela chave e por canal, com a trava do autoatendimento (spec 72 §4-§5)", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  const req = async (m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const x = await r.text();
    return { status: r.status, json: x ? JSON.parse(x) : null };
  };
  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => Date.UTC(2026, 11, 3, 15) });
    app = criarApp(a, { permiteCadastro: true });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Padaria Pix", nome: "Dona", email: "dona@px.com", senha: "senha-forte-1" }) })).json()).token;
  });
  afterAll(async () => a.fechar());

  it("configura a chave (normaliza e valida) e recusa chave em canal de autoatendimento", async () => {
    expect((await req("PUT", "/v1/pix/config", { chave: "123" })).json.erro).toBe("chave_invalida");
    expect((await req("PUT", "/v1/pix/config", { chave: "65.505.647/0001-10", nome_recebedor: "Padaria São Pix", cidade: "Goiânia" })).status).toBe(204);
    expect((await req("PUT", "/v1/pix/config", { canais: { totem: { principal: "chave" } } })).json.erro).toBe("modo_proibido");
    expect((await req("PUT", "/v1/pix/config", { canais: { caixa: { principal: "chave", reserva: "mercadopago" } } })).status).toBe(204);
    const cfg = (await req("GET", "/v1/pix/config")).json;
    expect(cfg).toMatchObject({ chave: "65505647000110", chave_tipo: "cnpj", disponivel: { chave: true, mercadopago: false, banco: false } });
    const canal = (id: string) => cfg.canais.find((c: { id: string }) => c.id === id);
    expect(canal("caixa")).toMatchObject({ em_uso: "chave", escolha: { principal: "chave" } });
    expect(canal("totem")).toMatchObject({ operador: false, em_uso: null });
    expect(canal("totem").permitidos).not.toContain("chave");
  });

  it("caixa: QR com a chave (BR Code válido) e o operador confirma 'Recebi o Pix'", async () => {
    const c = await req("POST", "/v1/cobrancas", { tipo: "pix", valor: 1990, descricao: "Venda 1", origem_tipo: "venda" });
    expect(c.status).toBe(201);
    expect(c.json.modo).toBe("chave");
    const br = c.json.qr_code as string;
    expect(br.startsWith("000201")).toBe(true);
    expect(br).toContain("011465505647000110");
    expect(br).toContain("540519.90");
    expect(crc16Pix(br.slice(0, -4))).toBe(br.slice(-4));
    // sem conta MP, simular-pago não serve para cobrança real pela chave
    expect((await req("POST", `/v1/cobrancas/${c.json.id}/simular-pago`)).json.erro).toBe("nao_simulado");
    expect((await req("POST", `/v1/cobrancas/${c.json.id}/confirmar-chave`)).status).toBe(204);
    expect((await req("GET", `/v1/cobrancas/${c.json.id}`)).json.status).toBe("pago");
    expect((await req("POST", `/v1/cobrancas/${c.json.id}/confirmar-chave`)).json.erro).toBe("nao_pendente");
  });

  it("totem nunca recebe Pix pela chave, nem confirma à mão", async () => {
    const t = await req("POST", "/v1/cobrancas", { tipo: "pix", valor: 500, descricao: "Totem · Ana", origem_tipo: "comanda", canal: "totem" });
    expect(t.status).toBe(201);
    expect(t.json.modo).not.toBe("chave");
    expect(t.json.qr_code ?? "").not.toContain("65505647000110");
    // mesmo forçando: uma cobrança pela chave gravada como totem é recusada no "Recebi"
    const id = (await req("POST", "/v1/cobrancas", { tipo: "pix", valor: 700, descricao: "Venda 2", origem_tipo: "venda" })).json.id;
    const tenant = (await a.semTenant((tx) => tx.selectFrom("tenant").select("id").where("nome", "=", "Padaria Pix").executeTakeFirstOrThrow())).id;
    await a.emTenant(tenant, (tx) => tx.updateTable("cobranca").set({ canal: "totem" }).where("id", "=", id).execute());
    expect((await req("POST", `/v1/cobrancas/${id}/confirmar-chave`)).json.erro).toBe("autoatendimento");
  });
});
