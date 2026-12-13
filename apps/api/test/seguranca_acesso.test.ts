// Spec 99 §2 (os 14 furos de app feito com IA): rota fechada exige login, e uma empresa não enxerga nem mexe no que é de
// outra trocando o id na URL (IDOR). Varre TODAS as rotas registradas, então rota nova já nasce coberta.
import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

let a: Armazem, app: AppCaixai;
const ids: Record<string, string> = {};
let tkA = "", tkB = "";
const req = async (tk: string | null, m: string, c: string, corpo?: unknown) => {
  const r = await app.request(c, { method: m, headers: { "content-type": "application/json", ...(tk ? { authorization: `Bearer ${tk}` } : {}) }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
  const t = await r.text();
  let json: unknown = null;
  try { json = t ? JSON.parse(t) : null; } catch { json = t; }
  return { status: r.status, json, txt: t };
};
const empresa = async (nome: string, email: string) => (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: nome, nome: "Dono", email, senha: "senha-forte-1" }) })).json()).token as string;

beforeAll(async () => {
  a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem" });
  app = criarApp(a, { permiteCadastro: true, fiscal: { chave: Buffer.alloc(32, 5) } });
  tkA = await empresa("Loja A", "a@a.com");
  tkB = await empresa("Loja B", "b@b.com");
  ids.produto = (await req(tkA, "POST", "/v1/produtos", { descricao: "Segredo da A", preco: 1234 })).json && ((await req(tkA, "GET", "/v1/produtos?q=Segredo")).json as { id: string }[])[0]!.id;
  ids.cliente = ((await req(tkA, "POST", "/v1/clientes", { nome: "Cliente Secreto da A" })).json as { id: string }).id;
  await req(tkA, "POST", "/v1/caixa/abrir", { valor_abertura: 0 });
  const v = await req(tkA, "POST", "/v1/vendas", { id: "01a26fb2-0000-7000-8000-00000000000a", itens: [{ produto_id: ids.produto }], pagamentos: [{ forma: "dinheiro", valor: 1234 }] });
  ids.venda = (v.json as { id?: string; venda?: { id: string } }).id ?? (v.json as { venda: { id: string } }).venda.id;
  ids.pedido = ((await req(tkA, "POST", "/v1/pedidos", { cliente_id: ids.cliente, itens: [{ produto_id: ids.produto, quantidade: 1000 }] })).json as { id: string }).id;
  ids.orcamento = ((await req(tkA, "POST", "/v1/orcamentos", { cliente_id: ids.cliente, itens: [{ produto_id: ids.produto, quantidade: 1000 }] })).json as { id: string }).id;
  for (const [k, v2] of Object.entries(ids)) expect(v2, k).toBeTruthy();
});
afterAll(async () => a.fechar());

describe("acesso", () => {
  it("toda rota que não é pública responde 401 sem login", async () => {
    const abertas: string[] = [];
    for (const r of app.rotas) {
      if ((r.guarda as { publica?: boolean }).publica) continue;
      const caminho = r.caminho.replace(/:[a-z_]+/gi, "01a26fb2-0000-7000-8000-000000000001");
      const x = await req(null, r.metodo, caminho, r.metodo === "GET" || r.metodo === "DELETE" ? undefined : {});
      if (x.status !== 401) abertas.push(`${r.metodo} ${r.caminho} -> ${x.status}`);
    }
    expect(abertas).toEqual([]);
  });

  it("a empresa B não lê nem altera o que é da A trocando o id na URL", async () => {
    const vazou: string[] = [];
    const alvos = Object.values(ids);
    for (const r of app.rotas) {
      if ((r.guarda as { publica?: boolean }).publica) continue;
      const params = r.caminho.match(/:[a-z_]+/gi) ?? [];
      if (params.length !== 1) continue;
      for (const id of alvos) {
        const x = await req(tkB, r.metodo, r.caminho.replace(params[0]!, id), r.metodo === "GET" || r.metodo === "DELETE" ? undefined : {});
        if (x.status >= 200 && x.status < 300 && /Segredo da A|Cliente Secreto da A|1234/.test(x.txt)) vazou.push(`${r.metodo} ${r.caminho} (${id}) -> ${x.status}`);
      }
    }
    expect(vazou).toEqual([]);
    // rota de gravação da B com id da A pode responder "ok" sem achar nada (filtra pela empresa de quem pede); o que vale é
    // o que é da A continuar igual depois da varredura inteira
    const prod = ((await req(tkA, "GET", "/v1/produtos?q=Segredo")).json as { id: string; preco: number }[])[0];
    expect(prod?.preco).toBe(1234);
    expect(((await req(tkA, "GET", "/v1/clientes?q=Secreto")).json as { id: string }[]).map((x) => x.id)).toContain(ids.cliente);
    expect(((await req(tkA, "GET", `/v1/vendas/${ids.venda}`)).json as { status: string }).status).toBe("concluida");
    expect(((await req(tkA, "GET", `/v1/pedidos/${ids.pedido}`)).json as { status: string }).status).toBe("aberto");
    expect(((await req(tkA, "GET", `/v1/orcamentos/${ids.orcamento}`)).json as { status: string }).status).toBe("aberto");
  });

  it("preço vem do cadastro: mandar outro preço na venda não muda o total", async () => {
    const v = await req(tkA, "POST", "/v1/vendas", { id: "01a26fb2-0000-7000-8000-00000000000b", itens: [{ produto_id: ids.produto, preco: 1, preco_unitario: 1 }], pagamentos: [{ forma: "dinheiro", valor: 1234 }] });
    const total = (v.json as { total?: number; venda?: { total: number } }).total ?? (v.json as { venda: { total: number } }).venda?.total;
    expect([v.status, total]).toEqual([201, 1234]);
  });
});
