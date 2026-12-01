import { uuidv7 } from "@caixai/core";
import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

describe("farmácia: lote, validade, PMC e receita (spec 73 §8.5)", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  let amox: string;
  const req = async (m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    return { status: r.status, json: await r.json().catch(() => null) };
  };
  const receita = (produto_id: string, data = "2026-11-28") => ({ produto_id, prescritor: "Dra. Ana Lima", conselho: "CRM", numero_conselho: "12345", uf_conselho: "GO", data_receita: data, paciente: "João Silva" });
  const vender = (itens: { produto_id: string; quantidade: number }[], total: number, receitas?: unknown[]) => req("POST", "/v1/vendas", { id: uuidv7(), itens, pagamentos: [{ forma: "dinheiro", valor: total }], ...(receitas ? { receitas } : {}) });
  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => Date.UTC(2026, 11, 1, 15) });
    app = criarApp(a, { permiteCadastro: true });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Drogaria", nome: "Dono", email: "dono@d.com", senha: "senha-forte-1" }) })).json()).token;
    await req("POST", "/v1/caixa/abrir", { valor_abertura: 0 });
    amox = (await req("POST", "/v1/produtos", { descricao: "Amoxicilina 500mg 21 cáps", preco: 2590, ncm: "30042099" })).json.id;
  });
  afterAll(async () => a.fechar());

  it("cadastro do medicamento: antimicrobiano retém receita e controla lote; avisa preço acima do PMC", async () => {
    const r = await req("PUT", `/v1/produtos/${amox}/farmacia`, { registro_ms: "1.0573.0123.001-5", pmc: 2480, tarja: "vermelha_retencao", lista_344: "ANTIMICROBIANO", controla_lote: false });
    expect(r.status).toBe(200);
    expect(r.json.aviso).toMatch(/acima do PMC/);
    expect((await req("GET", `/v1/produtos/${amox}/farmacia`)).json).toMatchObject({ registro_ms: "1057301230015", retem_receita: true, controla_lote: true });
    expect((await req("PUT", `/v1/produtos/${amox}/farmacia`, { registro_ms: "123" })).status).toBe(422);
  });

  it("entra por lote, vende pelo que vence primeiro, pede receita e bloqueia o vencido", async () => {
    await req("PUT", `/v1/produtos/${amox}/farmacia`, { registro_ms: "1057301230015", pmc: 2600, tarja: "vermelha_retencao", lista_344: "ANTIMICROBIANO" });
    expect((await req("POST", "/v1/estoque/lotes/entrada", { produto_id: amox, lote: "VENC01", validade: "2026-11-20", quantidade: 2_000 })).status).toBe(201);
    expect((await req("POST", "/v1/estoque/lotes/entrada", { produto_id: amox, lote: "L2027", validade: "2027-05-31", quantidade: 5_000 })).status).toBe(201);
    expect((await req("POST", "/v1/estoque/lotes/entrada", { produto_id: amox, lote: "L2026", validade: "2026-12-31", quantidade: 3_000 })).status).toBe(201);
    expect((await req("POST", "/v1/estoque/lotes/entrada", { produto_id: amox, lote: "L2026", validade: "2027-01-31", quantidade: 1_000 })).status).toBe(409);
    // sem receita: recusa
    const sem = await vender([{ produto_id: amox, quantidade: 4_000 }], 4 * 2590);
    expect(sem.status).toBe(422);
    expect(sem.json.erro).toBe("receita_obrigatoria");
    // receita de 20 dias atrás (antibiótico vale 10): recusa
    expect((await vender([{ produto_id: amox, quantidade: 1_000 }], 2590, [receita(amox, "2026-11-10")])).json.erro).toBe("receita_invalida");
    // com receita: 4 caixas saem 3 do L2026 e 1 do L2027 (o vencido fica)
    expect((await vender([{ produto_id: amox, quantidade: 4_000 }], 4 * 2590, [receita(amox)])).status).toBe(201);
    const lotes = (await req("GET", `/v1/estoque/lotes?produto_id=${amox}`)).json as { lote: string; saldo: number; dias: number }[];
    expect(lotes.map((l) => [l.lote, l.saldo])).toEqual([["VENC01", 2_000], ["L2026", 0], ["L2027", 4_000]]);
    // vende o resto válido e tenta mais: só sobrou vencido, bloqueia
    expect((await vender([{ produto_id: amox, quantidade: 4_000 }], 4 * 2590, [receita(amox)])).status).toBe(201);
    const bloq = await vender([{ produto_id: amox, quantidade: 1_000 }], 2590, [receita(amox)]);
    expect(bloq.status).toBe(409);
    expect(bloq.json.mensagem).toMatch(/VENC01/);
  });

  it("vencendo e livro de controlados", async () => {
    const v = (await req("GET", "/v1/relatorios/vencendo?dias=60")).json;
    expect(v.vencidos).toBe(1);
    expect(v.itens[0]).toMatchObject({ lote: "VENC01", dias: -11, saldo: 2_000 });
    const livro = (await req("GET", `/v1/farmacia/livro?de=0&ate=${Date.UTC(2026, 11, 2)}`)).json;
    const saidas = livro.linhas.filter((l: { movimento: string }) => l.movimento === "Saída");
    expect(saidas.length).toBe(3);
    expect(saidas[0]).toMatchObject({ lista: "ANTIMICROBIANO", lote: "L2026", paciente: "João Silva", prescritor: "Dra. Ana Lima (CRM 12345/GO)" });
    expect(livro.linhas.filter((l: { movimento: string }) => l.movimento === "Entrada").length).toBe(3);
  });
});
