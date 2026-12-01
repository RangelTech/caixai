import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { uuidv7 } from "@caixai/core";
import { certificadoDeTeste } from "@caixai/fiscal";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

const AGORA = Date.UTC(2026, 11, 1, 15, 0);
const endereco = { logradouro: "Av Anhanguera", numero: "1500", bairro: "Setor Central", cMun: "5208707", municipio: "Goiania", uf: "GO", cep: "74043-010" };

describe("empresa de demonstração: nota fiscal com SEFAZ simulada (spec 73 §4)", () => {
  let a: Armazem;
  let app: AppCaixai;
  const tk: Record<string, string> = {};
  const req = async (t: string, m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${t}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const x = await r.text();
    return { status: r.status, json: (() => { try { return JSON.parse(x); } catch { return x; } })() };
  };
  const preparar = async (t: string) => {
    await req(t, "PUT", "/v1/fiscal/config", { cnpj: "65.505.647/0001-10", ie: "10.123.456-7", regime: "simples", razao_social: "Mercado Demonstração Ltda", endereco, csc_id: "1", csc: "ABCDEF0123456789ABCDEF0123456789" });
    await req(t, "POST", "/v1/fiscal/certificado", { pfx_base64: certificadoDeTeste().toString("base64"), senha: "teste" });
    await req(t, "POST", "/v1/fiscal/modelos", { nome: "Simples tributado", perfil: { icms: "tributado", aliq_icms_bp: 1900, pis_cofins: "tributado" }, padrao: true });
    const p = (await req(t, "POST", "/v1/produtos", { descricao: "Café 500g", preco: 1890, ncm: "09012100" })).json.id;
    await req(t, "POST", "/v1/caixa/abrir", { valor_abertura: 0 });
    const id = uuidv7();
    expect((await req(t, "POST", "/v1/vendas", { id, itens: [{ produto_id: p, quantidade: 1000 }], pagamentos: [{ forma: "pix", valor: 1890 }] })).status).toBe(201);
    return id;
  };

  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => AGORA });
    // sem transporte injetado: a empresa comum iria à SEFAZ de verdade (aqui, sem rede, falha); a de demonstração não sai daqui
    app = criarApp(a, { permiteCadastro: true, fiscal: { chave: Buffer.alloc(32, 7) } });
    for (const k of ["demo", "comum"]) {
      tk[k] = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: `Empresa ${k}`, nome: "Ana", email: `${k}@m.com`, senha: "senha-forte-1" }) })).json()).token;
    }
    await a.semTenant((tx) => tx.updateTable("tenant").set({ demonstracao: 1 }).where("nome", "=", "Empresa demo").execute());
  });
  afterAll(async () => a.fechar());

  it("a tela sabe que é demonstração; NFC-e autorizada e cancelada sem sair para a SEFAZ", async () => {
    expect((await req(tk.demo!, "GET", "/v1/eu")).json.empresa.demonstracao).toBe(true);
    expect((await req(tk.comum!, "GET", "/v1/eu")).json.empresa.demonstracao).toBe(false);
    const venda = await preparar(tk.demo!);
    const n = await req(tk.demo!, "POST", `/v1/vendas/${venda}/nfce`);
    expect(n.json, JSON.stringify(n.json)).toMatchObject({ status: "autorizada", cstat: "100" });
    const notas = (await req(tk.demo!, "GET", "/v1/notas")).json as { id: string; status: string; ambiente: number }[];
    expect(notas[0]).toMatchObject({ status: "autorizada", ambiente: 2 });
    const c = await req(tk.demo!, "POST", `/v1/notas/${notas[0]!.id}/cancelar`, { motivo: "Cliente desistiu da compra no caixa" });
    expect(c.status, JSON.stringify(c.json)).toBe(200);
    expect(((await req(tk.demo!, "GET", "/v1/notas")).json as { status: string }[])[0]!.status).toBe("cancelada");
  });
});
