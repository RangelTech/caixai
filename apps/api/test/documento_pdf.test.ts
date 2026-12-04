import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

// Orçamento e pedido em PDF para mandar ao cliente (teste da noite de 29/11: só existia o texto do WhatsApp).
describe("orçamento e pedido em PDF", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  const req = async (m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const t = await r.text();
    return { status: r.status, json: t ? JSON.parse(t) : null };
  };
  const pdf = async (c: string) => {
    const r = await app.request(c, { headers: { authorization: `Bearer ${tk}` } });
    return { status: r.status, tipo: r.headers.get("content-type"), inicio: Buffer.from(await r.arrayBuffer()).subarray(0, 5).toString() };
  };
  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem" });
    app = criarApp(a, { permiteCadastro: true });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Ateliê Moda Leve", nome: "Lia", email: "lia@m.com", senha: "senha-forte-1" }) })).json()).token;
  });
  afterAll(async () => a.fechar());

  it("orçamento e pedido saem em PDF (com acento, desconto e pagamento combinado)", async () => {
    const p = (await req("POST", "/v1/produtos", { descricao: "Vestido midi floral (coleção verão) — M", preco: 18990, controla_estoque: false })).json.id;
    const cli = (await req("POST", "/v1/clientes", { nome: "Juliana Prado", documento: "52998224725", telefone: "62981112233" })).json.id;
    const o = (await req("POST", "/v1/orcamentos", { cliente_id: cli, itens: [{ produto_id: p, quantidade: 2000, desconto: 1000 }], validade_dias: 7, observacao: "Ajuste de barra incluso" })).json;
    expect(await pdf(`/v1/orcamentos/${o.id}?pdf=1`)).toEqual({ status: 200, tipo: "application/pdf", inicio: "%PDF-" });
    const ped = (await req("POST", "/v1/pedidos", { cliente_id: cli, itens: [{ produto_id: p, quantidade: 1000 }], pagamento: { forma: "boleto", prazos: [15, 30] } })).json;
    expect(await pdf(`/v1/pedidos/${ped.id}?pdf=1`)).toEqual({ status: 200, tipo: "application/pdf", inicio: "%PDF-" });
    expect((await req("GET", `/v1/pedidos/${ped.id}`)).json.numero).toBe(ped.numero);
  });
  it("logo da empresa (spec 83): enviar, aparece no /v1/eu e no PDF; tirar volta ao padrão", async () => {
    // PNG 1x1 vermelho
    const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";
    expect((await req("PUT", "/v1/empresa/logo", { imagem: "data:text/plain;base64,AAAA" })).status).toBe(422);
    const r = await req("PUT", "/v1/empresa/logo", { imagem: png });
    expect(r.status).toBe(200);
    const eu = (await req("GET", "/v1/eu")).json;
    expect(eu.empresa.logo).toBe(r.json.logo);
    const foto = await app.request(eu.empresa.logo);
    expect(foto.headers.get("content-type")).toBe("image/png");
    const p = (await req("POST", "/v1/produtos", { descricao: "Blusa", preco: 5000, controla_estoque: false })).json.id;
    const o = (await req("POST", "/v1/orcamentos", { itens: [{ produto_id: p, quantidade: 1000 }], validade_dias: 7 })).json;
    const b = await app.request(`/v1/orcamentos/${o.id}?pdf=1`, { headers: { authorization: `Bearer ${tk}` } });
    const txt = Buffer.from(await b.arrayBuffer()).toString("latin1");
    expect(txt.startsWith("%PDF-")).toBe(true);
    expect(txt).toContain("/Subtype /Image");
    expect((await req("DELETE", "/v1/empresa/logo")).status).toBe(204);
    expect((await req("GET", "/v1/eu")).json.empresa.logo).toBeNull();
  });
});
