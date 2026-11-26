import { uuidv7 } from "@caixai/core";
import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { decodificar } from "@caixai/impressao";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

describe("impressão do cupom", () => {
  let a: Armazem;
  let app: AppCaixai;
  let nuvem: AppCaixai;
  let dono: { token: string; lojaId: string };
  const enviados: { endereco: string; texto: string; gaveta: number }[] = [];

  const req = async (alvo: AppCaixai, metodo: string, caminho: string, corpo?: unknown) => {
    const r = await alvo.request(caminho, { method: metodo, headers: { "content-type": "application/json", authorization: `Bearer ${dono.token}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const t = await r.text();
    return { status: r.status, json: t ? JSON.parse(t) : null };
  };

  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "t1" });
    const terminal = uuidv7();
    // "instalado": imprime (aqui, guarda o que mandaria à impressora); "nuvem": mesma base, sem impressora
    app = criarApp(a, {
      permiteCadastro: true,
      terminalLocal: () => terminal,
      imprimir: async (i, d) => {
        const r = decodificar(d);
        enviados.push({ endereco: i.endereco, texto: r.linhas.join("\n"), gaveta: r.gaveta });
      },
    });
    nuvem = criarApp(a, { permiteCadastro: true });
    const r = await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Mercadinho Sol", nome: "Rita", email: "rita@sol.com", senha: "senha-forte-1" }) });
    dono = await r.json();
  });
  afterAll(async () => a.fechar());

  let venda: string;
  it("sem impressora: aviso claro", async () => {
    const p = (await req(app, "POST", "/v1/produtos", { descricao: "Água 500ml", preco: 300 })).json.id;
    await req(app, "POST", "/v1/caixa/abrir", { valor_abertura: 0 });
    venda = (await req(app, "POST", "/v1/vendas", { id: uuidv7(), itens: [{ produto_id: p, quantidade: 2000 }], pagamentos: [{ forma: "dinheiro", valor: 1000 }] })).json.id;
    expect((await req(app, "POST", `/v1/impressao/venda/${venda}`, {})).json.erro).toBe("sem_impressora");
  });

  it("cadastra impressora (endereço validado) e imprime teste", async () => {
    expect((await req(app, "POST", "/v1/impressoras", { nome: "Balcão", endereco: "não é ip!" })).status).toBe(422);
    const r = await req(app, "POST", "/v1/impressoras", { nome: "Balcão", endereco: "192.168.0.50:9100", abre_gaveta: true, rodape: "Volte sempre!" });
    expect(r.status).toBe(201);
    const lista = (await req(app, "GET", "/v1/impressoras")).json;
    expect(lista[0]).toMatchObject({ nome: "Balcão", padrao: true, deste_computador: true, largura: 48 });
    expect((await req(app, "POST", `/v1/impressoras/${r.json.id}/teste`, {})).status).toBe(200);
    expect(enviados.at(-1)!.texto).toContain("Teste de impressão");
  });

  it("cupom da venda sai na impressora do caixa e abre a gaveta (pagou em dinheiro)", async () => {
    const r = await req(app, "POST", `/v1/impressao/venda/${venda}`, {});
    expect(r.json).toMatchObject({ ok: true, impressora: "Balcão" });
    const ult = enviados.at(-1)!;
    expect(ult.endereco).toBe("192.168.0.50:9100");
    expect(ult.texto).toContain("MERCADINHO SOL");
    expect(ult.texto).toMatch(/TOTAL\s+R\$ 6,00/);
    expect(ult.texto).toMatch(/Troco\s+R\$ 4,00/);
    expect(ult.texto).toContain("Volte sempre!");
    expect(ult.gaveta).toBe(1);
  });

  it("segunda via não abre a gaveta e vem marcada", async () => {
    await req(app, "POST", `/v1/impressao/venda/${venda}`, { segunda_via: true });
    expect(enviados.at(-1)!.gaveta).toBe(0);
    expect(enviados.at(-1)!.texto).toContain("SEGUNDA VIA");
  });

  it("na nuvem a impressão explica que sai pelo app", async () => {
    expect((await req(nuvem, "POST", `/v1/impressao/venda/${venda}`, {})).json.erro).toBe("impressao_so_no_app");
  });

  it("nova padrão desliga a anterior", async () => {
    await req(app, "POST", "/v1/impressoras", { nome: "Cozinha", endereco: "192.168.0.51" });
    const lista = (await req(app, "GET", "/v1/impressoras")).json as { nome: string; padrao: boolean }[];
    expect(lista.filter((i) => i.padrao).map((i) => i.nome)).toEqual(["Cozinha"]);
  });
});
