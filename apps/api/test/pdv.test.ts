import { PGlite } from "@electric-sql/pglite";
import { digitoGtin, uuidv7 } from "@caixai/core";
import { abrirSqliteNode, criarArmazem, gerarDdl, kyselyPglite, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

const bancos: Record<string, () => Promise<Armazem>> = {
  SQLite: async () => criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "t1" }),
  Postgres: async () => {
    const pgl = new PGlite();
    for (const s of gerarDdl("postgres")) await pgl.exec(s);
    return criarArmazem("postgres", kyselyPglite(pgl), { no: "nuvem" });
  },
};

for (const [nome, fabrica] of Object.entries(bancos)) {
  describe(`frente de caixa (${nome})`, () => {
    let a: Armazem;
    let app: AppCaixai;
    let dono: { token: string; lojaId: string; tenantId: string };
    let caixa: string;
    let gerente: { token: string; id: string };
    let pao: string;
    let refri: string;
    let cliente: string;

    const req = async (metodo: string, caminho: string, corpo?: unknown, token = caixa) => {
      const r = await app.request(caminho, { method: metodo, headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
      const t = await r.text();
      return { status: r.status, json: t ? JSON.parse(t) : null };
    };
    const entrar = async (email: string, senha: string) => {
      const r = await app.request("/v1/sessoes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, senha }) });
      return (await r.json()) as { token: string; usuario_id: string };
    };
    const vender = (corpo: Record<string, unknown>, token = caixa) => req("POST", "/v1/vendas", { id: uuidv7(), ...corpo }, token);
    const saldo = async (produto: string) => ((await req("GET", "/v1/estoque", undefined, dono.token)).json as { id: string; saldo: number }[]).find((p) => p.id === produto)!.saldo;

    beforeAll(async () => {
      a = await fabrica();
      app = criarApp(a, { permiteCadastro: true });
      const r = await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Padaria Pão Quente", nome: "Joana", email: "joana@pq.com", senha: "senha-forte-1" }) });
      dono = await r.json();
      const perfis = (await req("GET", "/v1/perfis", undefined, dono.token)).json as { id: string; nome: string }[];
      const perfil = (n: string) => perfis.find((p) => p.nome === n)!.id;
      await req("POST", "/v1/usuarios", { nome: "Caio", email: "caio@pq.com", senha: "senha-do-caio", perfis: [perfil("Caixa")], lojas: [dono.lojaId] }, dono.token);
      await req("POST", "/v1/usuarios", { nome: "Gil", email: "gil@pq.com", senha: "senha-do-gil", perfis: [perfil("Gerente")], lojas: [dono.lojaId] }, dono.token);
      caixa = (await entrar("caio@pq.com", "senha-do-caio")).token;
      const g = await entrar("gil@pq.com", "senha-do-gil");
      gerente = { token: g.token, id: g.usuario_id };
      await req("PUT", "/v1/eu/pin", { pin: "4826" }, gerente.token);
      pao = (await req("POST", "/v1/produtos", { descricao: "Pão Francês", unidade: "KG", por_peso: true, preco: 1990 }, dono.token)).json.id;
      refri = (await req("POST", "/v1/produtos", { descricao: "Refrigerante 2L", preco: 949, codigos: ["7894900011517"] }, dono.token)).json.id;
      await req("POST", "/v1/estoque/movimentos", { tipo: "entrada", itens: [{ produto_id: pao, quantidade: 10000 }, { produto_id: refri, quantidade: 24000 }] }, dono.token);
      cliente = (await req("POST", "/v1/clientes", { nome: "João Silva", limite_credito: 10000 }, dono.token)).json.id;
    });
    afterAll(async () => a.fechar());

    it("não vende com o caixa fechado", async () => {
      expect((await vender({ itens: [{ produto_id: refri }], pagamentos: [{ forma: "dinheiro", valor: 1000 }] })).status).toBe(409);
      expect((await req("GET", "/v1/caixa/atual")).json.sessao).toBeNull();
    });

    it("abre o caixa uma vez só", async () => {
      expect((await req("POST", "/v1/caixa/abrir", { valor_abertura: 10000 })).status).toBe(201);
      expect((await req("POST", "/v1/caixa/abrir", { valor_abertura: 10000 })).status).toBe(409);
      expect((await req("GET", "/v1/caixa/atual")).json.sessao).toMatchObject({ vendas: 0 });
    });

    it("lê produto por código de barras, código interno e etiqueta da balança", async () => {
      expect((await req("GET", "/v1/pdv/produto?codigo=7894900011517")).json.descricao).toBe("Refrigerante 2L");
      expect((await req("GET", "/v1/pdv/produto?codigo=1")).json.descricao).toBe("Pão Francês");
      const etiqueta = "200001001385" + digitoGtin("200001001385");
      const r = await req("GET", `/v1/pdv/produto?codigo=${etiqueta}`);
      expect(r.json).toMatchObject({ descricao: "Pão Francês", etiqueta: { preco: 1385 } });
      expect((await req("GET", "/v1/pdv/produto?codigo=999999")).status).toBe(404);
      expect((await req("GET", "/v1/pdv/produtos?q=refri")).json).toHaveLength(1);
    });

    let primeira: string;
    it("venda em dinheiro com troco baixa o estoque; reenviar não duplica", async () => {
      const id = uuidv7();
      const corpo = { id, itens: [{ produto_id: refri, quantidade: 2000 }, { produto_id: pao, quantidade: 347 }], pagamentos: [{ forma: "dinheiro", valor: 5000 }] };
      const r = await req("POST", "/v1/vendas", corpo);
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      expect(r.json).toMatchObject({ numero: 1, total: 2589, troco: 2411, status: "concluida", operador: "Caio" });
      expect(r.json.itens.map((i: { total: number }) => i.total)).toEqual([1898, 691]);
      const de_novo = await req("POST", "/v1/vendas", corpo);
      expect(de_novo.status).toBe(200);
      expect(de_novo.json.numero).toBe(1);
      expect(await saldo(refri)).toBe(22000);
      expect(await saldo(pao)).toBe(9653);
      primeira = id;
    });

    it("produto por unidade não vende fracionado; etiqueta de preço fecha o total", async () => {
      expect((await vender({ itens: [{ produto_id: refri, quantidade: 1500 }], pagamentos: [{ forma: "dinheiro", valor: 2000 }] })).status).toBe(422);
      const etiqueta = "200001001385" + digitoGtin("200001001385");
      const r = await vender({ itens: [{ produto_id: pao, etiqueta }], pagamentos: [{ forma: "pix", valor: 1385 }] });
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      expect(r.json.total).toBe(1385);
      expect(r.json.itens[0].quantidade).toBe(696);
      expect((await vender({ itens: [{ produto_id: refri, etiqueta }], pagamentos: [{ forma: "pix", valor: 1385 }] })).status).toBe(422);
    });

    it("pagamento: cartão não passa do total, falta dinheiro é recusada", async () => {
      expect((await vender({ itens: [{ produto_id: refri }], pagamentos: [{ forma: "cartao_debito", valor: 1000 }] })).json.erro).toBe("excesso");
      expect((await vender({ itens: [{ produto_id: refri }], pagamentos: [{ forma: "dinheiro", valor: 900 }] })).json.mensagem).toContain("Falta receber 0,49");
    });

    it("desconto acima de 10%: caixa precisa do PIN do gerente", async () => {
      const base = { itens: [{ produto_id: refri, quantidade: 2000 }], desconto: 380, pagamentos: [{ forma: "dinheiro", valor: 1518 }] };
      expect((await vender(base)).json.erro).toBe("autorizacao_necessaria");
      expect((await vender({ ...base, autorizacao: { usuario_id: gerente.id, pin: "0000" } })).json.erro).toBe("autorizacao_invalida");
      const ok = await vender({ ...base, autorizacao: { usuario_id: gerente.id, pin: "4826" } });
      expect(ok.status, JSON.stringify(ok.json)).toBe(201);
      expect(ok.json).toMatchObject({ total: 1518, autorizado_por: gerente.id });
      // desconto pequeno passa direto
      expect((await vender({ itens: [{ produto_id: refri }], desconto: 49, pagamentos: [{ forma: "dinheiro", valor: 900 }] })).status).toBe(201);
    });

    it("crediário: exige cliente, gera parcelas e respeita o limite", async () => {
      const itens = [{ produto_id: refri, quantidade: 6000 }]; // 56,94
      expect((await vender({ itens, pagamentos: [{ forma: "crediario", valor: 5694 }], crediario: { parcelas: 3, primeiro_vencimento: "2026-12-10" } })).json.erro).toBe("cliente_obrigatorio");
      const r = await vender({ itens, cliente_id: cliente, pagamentos: [{ forma: "crediario", valor: 5694 }], crediario: { parcelas: 3, primeiro_vencimento: "2026-12-10" } });
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      expect(r.json.titulos.map((t: { valor: number }) => t.valor)).toEqual([1898, 1898, 1898]);
      expect(r.json.titulos.map((t: { vencimento: string }) => t.vencimento)).toEqual(["2026-12-10", "2027-01-10", "2027-02-10"]);
      expect(r.json.cliente.nome).toBe("João Silva");
      const c = (await req("GET", "/v1/pdv/clientes?q=joao")).json[0];
      expect(c).toMatchObject({ em_aberto: 5694, disponivel: 4306 });
      const recusada = await vender({ itens, cliente_id: cliente, pagamentos: [{ forma: "crediario", valor: 5694 }], crediario: { parcelas: 1, primeiro_vencimento: "2026-12-10" } });
      expect(recusada.json).toMatchObject({ erro: "crediario_recusado" });
      expect(recusada.json.mensagem).toContain("disponível 43,06");
    });

    it("lista quem pode autorizar (só quem tem a tela e PIN definido)", async () => {
      expect((await req("GET", "/v1/pdv/autorizadores")).json.map((u: { nome: string }) => u.nome)).toEqual(["Gil"]);
    });

    it("sangria pede autorização; suprimento não", async () => {
      expect((await req("POST", "/v1/caixa/movimentos", { tipo: "suprimento", valor: 5000, motivo: "troco" })).status).toBe(201);
      expect((await req("POST", "/v1/caixa/movimentos", { tipo: "sangria", valor: 3000 })).json.erro).toBe("autorizacao_necessaria");
      expect((await req("POST", "/v1/caixa/movimentos", { tipo: "sangria", valor: 3000, autorizacao: { usuario_id: gerente.id, pin: "4826" } })).status).toBe(201);
    });

    it("caixa não cancela venda; o dono cancela e o estoque volta", async () => {
      expect((await req("POST", `/v1/vendas/${primeira}/cancelar`, { motivo: "cliente desistiu" })).status).toBe(403);
      const antes = await saldo(refri);
      expect((await req("POST", `/v1/vendas/${primeira}/cancelar`, { motivo: "cliente desistiu" }, dono.token)).status).toBe(200);
      expect(await saldo(refri)).toBe(antes + 2000);
      expect((await req("POST", `/v1/vendas/${primeira}/cancelar`, { motivo: "de novo" }, dono.token)).status).toBe(409);
      const lista = (await req("GET", "/v1/vendas", undefined, dono.token)).json as { status: string }[];
      expect(lista.filter((v) => v.status === "cancelada")).toHaveLength(1);
    });

    it("venda com nota fiscal autorizada só cancela depois da nota (NFC-e real de 13/12 ficou valendo)", async () => {
      const vid = uuidv7();
      expect((await req("POST", "/v1/vendas", { id: vid, itens: [{ produto_id: refri }], pagamentos: [{ forma: "dinheiro", valor: 949 }] })).status).toBe(201);
      const notaId = uuidv7();
      await a.emTenant(dono.tenantId, (tx) =>
        tx.insertInto("nota_fiscal").values({ id: notaId, tenant_id: dono.tenantId, loja_id: dono.lojaId, venda_id: vid, pedido_id: null, modelo: 65, serie: 1, numero: 77, chave: "5".repeat(44), ambiente: 2, status: "autorizada", cstat: "100", motivo: null, protocolo: "1", total: 949, xml: null, usuario_id: gerente.id, momento: Date.now(), autorizada_em: Date.now(), cancelada_em: null, finalidade: 1, ref_chave: null, ...a.controle() } as never).execute(),
      );
      const r = await req("POST", `/v1/vendas/${vid}/cancelar`, { motivo: "cliente desistiu" }, dono.token);
      expect([r.status, r.json.erro]).toEqual([409, "nota_viva"]);
      expect(r.json.mensagem).toMatch(/NFC-e nº 77 autorizada/);
      // nota cancelada (aqui direto no banco; na vida real pela SEFAZ): a venda cancela
      await a.emTenant(dono.tenantId, (tx) => tx.updateTable("nota_fiscal").set({ status: "cancelada" }).where("id", "=", notaId).execute());
      expect((await req("POST", `/v1/vendas/${vid}/cancelar`, { motivo: "cliente desistiu" }, dono.token)).status).toBe(200);
    });

    it("fechamento cego: esperado x declarado", async () => {
      // dinheiro na gaveta: 100 (abertura) + 15,18 + 9,00 (vendas, a 1ª foi cancelada) + 50 (suprimento) - 30 (sangria) = 144,18
      const r = await req("POST", "/v1/caixa/fechar", { declarado: { dinheiro: 14400, pix: 1385 } });
      expect(r.status, JSON.stringify(r.json)).toBe(200);
      expect(r.json.esperado.dinheiro).toBe(14418);
      expect(r.json.esperado.pix).toBe(1385);
      expect(r.json.esperado.crediario).toBeUndefined();
      expect(r.json.diferencas.dinheiro).toBe(-18);
      expect(r.json.diferenca).toBe(-18);
      expect((await req("GET", "/v1/caixa/atual")).json.sessao).toBeNull();
      expect((await vender({ itens: [{ produto_id: refri }], pagamentos: [{ forma: "dinheiro", valor: 1000 }] })).status).toBe(409);
    });
  });
}
