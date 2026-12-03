import { PGlite } from "@electric-sql/pglite";
import { abrirSqliteNode, criarArmazem, gerarDdl, kyselyPglite, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

const AGORA = Date.UTC(2026, 10, 27, 14, 0);
const bancos: Record<string, () => Promise<Armazem>> = {
  SQLite: async () => criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => AGORA }),
  Postgres: async () => {
    const pgl = new PGlite();
    for (const s of gerarDdl("postgres")) await pgl.exec(s);
    return criarArmazem("postgres", kyselyPglite(pgl), { no: "nuvem", agora: () => AGORA });
  },
};
const FOTO = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8U";
const ASSINATURA = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

for (const [nome, fabrica] of Object.entries(bancos)) {
  describe(`Ordens de serviço (${nome})`, () => {
    let a: Armazem;
    let app: AppCaixai;
    let tk: string;
    let tkOutra: string;
    let os: { id: string; numero: number; token: string; status: string };
    let troca: string;
    let tela: string;
    const req = async (m: string, c: string, corpo?: unknown, t: string | null = tk) => {
      const r = await app.request(c, { method: m, headers: { "content-type": "application/json", ...(t ? { authorization: `Bearer ${t}` } : {}) }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
      const txt = await r.text();
      return { status: r.status, json: txt ? JSON.parse(txt) : null };
    };
    const cadastrar = async (empresa: string, email: string) =>
      (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa, nome: "Ana", email, senha: "senha-forte-1" }) })).json()).token as string;

    beforeAll(async () => {
      a = await fabrica();
      app = criarApp(a, { permiteCadastro: true });
      tk = await cadastrar("Assistência do Zé", "ze@at.com");
      tkOutra = await cadastrar("Outra", "o@o.com");
      troca = (await req("POST", "/v1/produtos", { descricao: "Troca de tela", preco: 15000, tipo: "servico" })).json.id;
      tela = (await req("POST", "/v1/produtos", { descricao: "Tela iPhone 11", preco: 32000, controla_estoque: false })).json.id;
    });
    afterAll(async () => a.fechar());

    it("abre a OS com cliente, equipamento, defeito e foto", async () => {
      expect((await req("POST", "/v1/os", { cliente_nome: "Maria", equipamento: "x", defeito: "tela" })).status).toBe(422);
      const r = await req("POST", "/v1/os", { cliente_nome: "Maria Souza", telefone: "62999990000", equipamento: "iPhone 11", marca_modelo: "Apple A2221", defeito: "Tela quebrada, touch não responde", previsao: "2026-11-30" });
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      os = r.json;
      expect(r.json).toMatchObject({ numero: 1, status: "aberta", cliente_nome: "Maria Souza", total: 0 });
      expect((await req("POST", `/v1/os/${os.id}/fotos`, { imagem: FOTO, legenda: "frente" })).json.fotos).toHaveLength(1);
      expect((await req("POST", `/v1/os/${os.id}/fotos`, { imagem: "data:text/html;base64,PHNjcmlwdD4=" })).status).toBe(422);
    });

    it("o técnico (sem a tela Produtos) busca peças e serviços pela OS", async () => {
      const perfis = (await req("GET", "/v1/perfis")).json as { id: string; nome: string }[];
      const lojas = (await req("GET", "/v1/lojas")).json as { id: string }[];
      expect((await req("POST", "/v1/usuarios", { nome: "Téc", email: "tec@at.com", senha: "senha-forte-1", perfis: [perfis.find((p) => p.nome === "Técnico")!.id], lojas: [lojas[0]!.id] })).status).toBe(201);
      const tec = (await (await app.request("/v1/sessoes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "tec@at.com", senha: "senha-forte-1" }) })).json()).token as string;
      expect((await req("GET", "/v1/produtos?q=tela", undefined, tec)).status).toBe(403);
      const r = await req("GET", "/v1/os/catalogo?q=tela", undefined, tec);
      expect(r.status).toBe(200);
      expect(r.json.map((x: { descricao: string }) => x.descricao).sort()).toEqual(["Tela iPhone 11", "Troca de tela"]);
      expect((await req("GET", "/v1/os/catalogo?q=", undefined, tec)).json).toEqual([]);
    });

    it("orçamento: serviço + peça, link ao cliente que aprova pelo celular", async () => {
      expect((await req("POST", `/v1/os/${os.id}/status`, { status: "orcamento" })).json.erro).toBe("orcamento_vazio");
      await req("POST", `/v1/os/${os.id}/itens`, { produto_id: troca });
      const d = (await req("POST", `/v1/os/${os.id}/itens`, { produto_id: tela, preco: 30000 })).json;
      expect(d).toMatchObject({ servicos: 15000, pecas: 30000, total: 45000 });
      expect((await req("POST", `/v1/os/${os.id}/status`, { status: "orcamento" })).json.status).toBe("orcamento");
      const pub = await req("GET", `/v1/publico/os/${os.token}`, undefined, null);
      expect(pub.json).toMatchObject({ numero: 1, status: "orcamento", equipamento: "iPhone 11", total: 45000 });
      expect(JSON.stringify(pub.json)).not.toContain("assinatura");
      const resp = await req("POST", `/v1/publico/os/${os.token}/resposta`, { aprovado: true, nome: "Maria" }, null);
      expect(resp.json).toEqual({ ok: true, status: "aprovada" });
      expect((await req("POST", `/v1/publico/os/${os.token}/resposta`, { aprovado: false, nome: "Maria" }, null)).json.erro).toBe("fora_de_hora");
      expect((await req("GET", `/v1/os/${os.id}`)).json).toMatchObject({ status: "aprovada", aprovado_por: "Maria" });
    });

    it("passos inválidos são recusados; executa e fica pronta", async () => {
      expect((await req("POST", `/v1/os/${os.id}/status`, { status: "pronta" })).json.erro).toBe("passo_invalido");
      expect((await req("POST", `/v1/os/${os.id}/status`, { status: "entregue" })).json.erro).toBe("use_entregar");
      await req("PATCH", `/v1/os/${os.id}`, { laudo: "Display e digitalizador trocados, testado" });
      expect((await req("POST", `/v1/os/${os.id}/status`, { status: "execucao" })).json.status).toBe("execucao");
      expect((await req("POST", `/v1/os/${os.id}/status`, { status: "pronta" })).json.status).toBe("pronta");
      expect((await req("GET", "/v1/os?status=abertas")).json.map((x: { numero: number; total: number }) => [x.numero, x.total])).toEqual([[1, 45000]]);
    });

    it("entrega com assinatura e pagamento: vira venda com o serviço e a peça", async () => {
      expect((await req("POST", `/v1/os/${os.id}/entregar`, { recebido_por: "Maria", assinatura: "x", pagamentos: [{ forma: "pix", valor: 45000 }] })).status).toBe(422);
      expect((await req("POST", `/v1/os/${os.id}/entregar`, { recebido_por: "Maria", assinatura: ASSINATURA })).json.erro).toBe("sem_pagamento");
      const r = await req("POST", `/v1/os/${os.id}/entregar`, { recebido_por: "Maria Souza", assinatura: ASSINATURA, pagamentos: [{ forma: "pix", valor: 45000 }] });
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      expect(r.json).toMatchObject({ status: "entregue", recebido_por: "Maria Souza" });
      const venda = (await req("GET", `/v1/vendas/${r.json.venda_id}`)).json;
      expect(venda).toMatchObject({ total: 45000, tem_servico: true, tem_mercadoria: true });
      expect((await req("POST", `/v1/os/${os.id}/itens`, { produto_id: troca })).json.erro).toBe("os_travada");
    });

    it("a venda da OS conta para o técnico que fez o serviço (ou para quem cobrou, se a loja preferir)", async () => {
      const tec = (await (await app.request("/v1/sessoes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "tec@at.com", senha: "senha-forte-1" }) })).json()).token as string;
      const o = (await req("POST", "/v1/os", { cliente_nome: "Paulo Lima", equipamento: "Moto G52", defeito: "Não carrega" })).json;
      await req("POST", `/v1/os/${o.id}/itens`, { produto_id: troca });
      expect((await req("POST", `/v1/os/${o.id}/status`, { status: "execucao" }, tec)).json).toMatchObject({ status: "execucao", tecnico: "Téc" });
      expect((await req("POST", `/v1/os/${o.id}/status`, { status: "pronta" })).json.tecnico).toBe("Téc");
      const v = (await req("POST", `/v1/os/${o.id}/entregar`, { recebido_por: "Paulo", assinatura: ASSINATURA, pagamentos: [{ forma: "pix", valor: 15000 }] })).json.venda_id;
      const per = `de=${AGORA - 86_400_000}&ate=${AGORA + 86_400_000}`;
      const linhas = async () => (await req("GET", `/v1/relatorios/vendas?agrupar=operador&${per}`)).json.linhas as { nome: string; total: number }[];
      expect(await linhas(), per).toContainEqual(expect.objectContaining({ nome: "Téc", total: 15000 }));
      const loja = (await req("GET", "/v1/lojas")).json[0];
      expect(loja.os_comissao).toBe("tecnico");
      expect((await req("PATCH", `/v1/lojas/${loja.id}`, { os_comissao: "quem_cobrou" })).status).toBe(200);
      expect((await linhas()).find((l) => l.nome === "Téc")).toBeUndefined();
      await req("PATCH", `/v1/lojas/${loja.id}`, { os_comissao: "tecnico" });
      expect(v).toBeTruthy();
    });

    it("mexer no orçamento aprovado volta para aprovação; outra empresa não vê", async () => {
      const n = (await req("POST", "/v1/os", { cliente_nome: "João", equipamento: "Notebook Dell", defeito: "Não liga" })).json;
      await req("POST", `/v1/os/${n.id}/itens`, { produto_id: troca });
      await req("POST", `/v1/os/${n.id}/status`, { status: "orcamento" });
      await req("POST", `/v1/os/${n.id}/status`, { status: "aprovada" });
      expect((await req("POST", `/v1/os/${n.id}/itens`, { produto_id: tela })).json.status).toBe("orcamento");
      expect((await req("GET", "/v1/os", undefined, tkOutra)).json).toEqual([]);
      expect((await req("GET", `/v1/os/${n.id}`, undefined, tkOutra)).status).toBe(404);
      expect((await req("GET", "/v1/publico/os/token-que-nao-existe-aqui", undefined, null)).status).toBe(404);
    });
  });
}
