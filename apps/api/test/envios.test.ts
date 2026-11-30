import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";
import { linkConsultaNota } from "../src/rotas/envios.js";

describe("envio de documentos ao cliente (spec 67 §27.5)", () => {
  let a: Armazem;
  let app: AppCaixai;
  let dono: string;
  let cli: string;
  let semContato: string;
  let prod: string;
  const emails: { para: string; assunto: string; linhas: string[]; anexos?: { nome: string; conteudo: string | Uint8Array }[] }[] = [];
  const req = async (m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${dono}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const x = await r.text();
    return { status: r.status, json: x ? JSON.parse(x) : null };
  };

  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => Date.UTC(2026, 10, 30, 15) });
    app = criarApp(a, { permiteCadastro: true, correio: { enviar: async (m) => void emails.push(m) } });
    dono = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Loja Envio", nome: "Dona", email: "dona@e.com", senha: "senha-forte-1" }) })).json()).token;
    cli = (await req("POST", "/v1/clientes", { nome: "Paulo Souza", email: "paulo@cliente.com", telefone: "62988887777" })).json.id;
    semContato = (await req("POST", "/v1/clientes", { nome: "Sem Contato" })).json.id;
    prod = (await req("POST", "/v1/produtos", { descricao: "Arroz 5kg", preco: 2990, controla_estoque: false })).json.id;
    await req("POST", "/v1/caixa/abrir", { valor_abertura: 0 });
  });
  afterAll(async () => a.fechar());

  it("comprovante da venda por e-mail, com os itens e o total; fica no histórico", async () => {
    const id = crypto.randomUUID();
    expect((await req("POST", "/v1/vendas", { id, itens: [{ produto_id: prod, quantidade: 2000 }], pagamentos: [{ forma: "pix", valor: 5980 }], cliente_id: cli })).status).toBe(201);
    expect((await req("POST", `/v1/vendas/${id}/enviar`, { canal: "email" })).status).toBe(200);
    const m = emails.at(-1)!;
    expect(m.para).toBe("paulo@cliente.com");
    expect(m.linhas.join(" ")).toMatch(/2× Arroz 5kg/);
    expect(m.linhas.join(" ")).toMatch(/Total: R\$\s?59,80/);
    const h = (await req("GET", `/v1/envios?tipo=venda&id=${id}`)).json;
    expect(h[0]).toMatchObject({ canal: "email", destino: "paulo@cliente.com", ok: true });
    // para outro e-mail digitado na hora
    expect((await req("POST", `/v1/vendas/${id}/enviar`, { canal: "email", para: "outro@x.com" })).status).toBe(200);
    expect(emails.at(-1)!.para).toBe("outro@x.com");
  });

  it("sem contato pede o e-mail; WhatsApp desconectado avisa e registra a falha", async () => {
    const id = crypto.randomUUID();
    await req("POST", "/v1/vendas", { id, itens: [{ produto_id: prod, quantidade: 1000 }], pagamentos: [{ forma: "pix", valor: 2990 }], cliente_id: semContato });
    expect((await req("POST", `/v1/vendas/${id}/enviar`, { canal: "email" })).json.erro).toBe("sem_contato");
    const w = await req("POST", `/v1/vendas/${id}/enviar`, { canal: "whatsapp", para: "62999990000" });
    expect(w.json.erro).toBe("nao_enviado");
    expect((await req("GET", `/v1/envios?tipo=venda&id=${id}`)).json[0]).toMatchObject({ canal: "whatsapp", ok: false });
  });

  it("orçamento e pedido vão em PDF anexo", async () => {
    const o = (await req("POST", "/v1/orcamentos", { cliente_id: cli, itens: [{ produto_id: prod, quantidade: 3000 }] })).json;
    expect((await req("POST", `/v1/orcamentos/${o.id}/enviar`, { canal: "email" })).status).toBe(200);
    const m = emails.at(-1)!;
    expect(m.assunto).toMatch(/Orçamento nº/);
    const pdf = m.anexos![0]!;
    expect(pdf.nome).toMatch(/\.pdf$/);
    expect(Buffer.from(pdf.conteudo as Uint8Array).subarray(0, 4).toString()).toBe("%PDF");
    const p = (await req("POST", "/v1/pedidos", { cliente_id: cli, itens: [{ produto_id: prod, quantidade: 1000 }] })).json;
    expect((await req("POST", `/v1/pedidos/${p.id}/enviar`, { canal: "email" })).status).toBe(200);
    expect(emails.at(-1)!.assunto).toMatch(/Pedido nº/);
  });

  it("link de consulta: QR da NFC-e e portal da NF-e", () => {
    expect(linkConsultaNota("<infNFeSupl><qrCode><![CDATA[https://sefaz.go/qr?p=1]]></qrCode></infNFeSupl>", 65, "x")).toBe("https://sefaz.go/qr?p=1");
    expect(linkConsultaNota("<qrCode>https://sefaz.go/qr?p=2</qrCode>", 65, null)).toBe("https://sefaz.go/qr?p=2");
    expect(linkConsultaNota(null, 55, "5226")).toContain("nfe=5226");
    expect(linkConsultaNota(null, 0, null)).toBeNull();
  });
});
