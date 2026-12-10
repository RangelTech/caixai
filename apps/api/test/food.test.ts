import { PGlite } from "@electric-sql/pglite";
import { abrirSqliteNode, criarArmazem, gerarDdl, kyselyPglite, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

const AGORA = Date.UTC(2026, 10, 27, 20, 0);
const bancos: Record<string, () => Promise<Armazem>> = {
  SQLite: async () => criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => AGORA }),
  Postgres: async () => {
    const pgl = new PGlite();
    for (const s of gerarDdl("postgres")) await pgl.exec(s);
    return criarArmazem("postgres", kyselyPglite(pgl), { no: "nuvem", agora: () => AGORA });
  },
};

for (const [nome, fabrica] of Object.entries(bancos)) {
  describe(`Food: mesas, QR, garçom, produção e conta (${nome})`, () => {
    let a: Armazem;
    let app: AppCaixai;
    let tk: string;
    let tkOutra: string;
    let mesas: { id: string; numero: number; token_qr: string; situacao: string; comanda_id: string | null; total: number; chamados: { id: string; tipo: string }[]; prontos: number }[];
    let chopp: string;
    let burger: string;
    let agua: string;
    const req = async (m: string, c: string, corpo?: unknown, t: string | null = tk) => {
      const r = await app.request(c, { method: m, headers: { "content-type": "application/json", ...(t ? { authorization: `Bearer ${t}` } : {}) }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
      const txt = await r.text();
      return { status: r.status, json: txt ? JSON.parse(txt) : null };
    };
    const cadastrar = async (empresa: string, email: string) =>
      (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa, nome: "Ana", email, senha: "senha-forte-1" }) })).json()).token as string;
    const listar = async () => (mesas = (await req("GET", "/v1/mesas")).json);

    beforeAll(async () => {
      a = await fabrica();
      app = criarApp(a, { permiteCadastro: true });
      tk = await cadastrar("Bar do Zé", "ze@bar.com");
      tkOutra = await cadastrar("Outro Bar", "outro@bar.com");
      const bebidas = (await req("POST", "/v1/categorias", { nome: "Bebidas" })).json.id;
      const lanches = (await req("POST", "/v1/categorias", { nome: "Lanches" })).json.id;
      chopp = (await req("POST", "/v1/produtos", { descricao: "Chopp 300ml", preco: 1200, categoria_id: bebidas, setor: "bar", controla_estoque: false })).json.id;
      burger = (await req("POST", "/v1/produtos", { descricao: "X-Burguer", preco: 3200, categoria_id: lanches, setor: "cozinha", controla_estoque: false })).json.id;
      agua = (await req("POST", "/v1/produtos", { descricao: "Água 500ml", preco: 500, categoria_id: bebidas, controla_estoque: false })).json.id;
    });
    afterAll(async () => a.fechar());

    it("cria as mesas em lote, cada uma com o seu QR", async () => {
      expect((await req("POST", "/v1/mesas", { de: 1, ate: 6, area: "Salão" })).json).toEqual({ criadas: 6 });
      expect((await req("POST", "/v1/mesas", { de: 5, ate: 8 })).json).toEqual({ criadas: 2 }); // 5 e 6 já existem
      await listar();
      expect(mesas.map((m) => m.numero)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
      expect(new Set(mesas.map((m) => m.token_qr)).size).toBe(8);
      expect(mesas.every((m) => m.situacao === "livre" && m.token_qr.length >= 20)).toBe(true);
    });

    it("cliente abre o QR da mesa 3, vê o cardápio por categoria e pede pelo celular", async () => {
      const qr = mesas[2]!.token_qr;
      const pub = await req("GET", `/v1/publico/mesas/${qr}`, undefined, null);
      expect(pub.status).toBe(200);
      expect(pub.json).toMatchObject({ loja: expect.any(String), mesa: { numero: 3 }, comanda: null });
      expect(pub.json.cardapio.map((g: { nome: string }) => g.nome)).toEqual(["Bebidas", "Lanches"]);
      expect(JSON.stringify(pub.json)).not.toContain("custo");
      const ped = await req("POST", `/v1/publico/mesas/${qr}/pedido`, { itens: [{ produto_id: chopp, quantidade: 2000 }, { produto_id: burger, obs: "sem cebola" }], nome: "Carla" }, null);
      expect(ped.status, JSON.stringify(ped.json)).toBe(201);
      const depois = (await req("GET", `/v1/publico/mesas/${qr}`, undefined, null)).json;
      expect(depois.comanda).toMatchObject({ status: "aberta", subtotal: 5600, taxa_servico: 560, total_com_taxa: 6160 });
      await listar();
      expect(mesas[2]).toMatchObject({ situacao: "ocupada", total: 5600 });
    });

    it("o pedido do QR chega na produção certa: chopp no bar, lanche na cozinha (com a observação)", async () => {
      const bar = (await req("GET", "/v1/producao?setor=bar")).json;
      const cozinha = (await req("GET", "/v1/producao?setor=cozinha")).json;
      expect(bar).toEqual([expect.objectContaining({ descricao: "Chopp 300ml", quantidade: 2000, mesa: 3, status: "pendente", canal: "qr" })]);
      expect(cozinha).toEqual([expect.objectContaining({ descricao: "X-Burguer", obs: "sem cebola", mesa: 3, cliente_nome: "Carla" })]);
      expect((await req("POST", `/v1/producao/${cozinha[0].id}/status`, { status: "preparo" })).status).toBe(204);
      expect((await req("POST", `/v1/producao/${cozinha[0].id}/status`, { status: "pronto" })).status).toBe(204);
      await listar();
      expect(mesas[2]!.prontos).toBe(1);
    });

    it("o garçom lança na mesma mesa; item sem setor (água) já sai entregue; cancela item com motivo", async () => {
      const r = await req("POST", `/v1/mesas/${mesas[2]!.id}/itens`, { itens: [{ produto_id: agua }, { produto_id: chopp }], pessoas: 2 });
      expect(r.status).toBe(201);
      expect(r.json.itens).toHaveLength(4);
      expect(r.json.itens.find((i: { descricao: string }) => i.descricao === "Água 500ml").status).toBe("entregue");
      expect(r.json.pessoas).toBe(2);
      const choppGarcom = r.json.itens.filter((i: { descricao: string; canal: string }) => i.descricao === "Chopp 300ml" && i.canal === "garcom")[0];
      expect((await req("POST", `/v1/comandas/${r.json.id}/itens/${choppGarcom.id}/cancelar`, { motivo: "x" })).status).toBe(422);
      const c = await req("POST", `/v1/comandas/${r.json.id}/itens/${choppGarcom.id}/cancelar`, { motivo: "pediu errado" });
      expect(c.json.subtotal).toBe(5600 + 500);
    });

    it("cliente chama o garçom e pede a conta pelo celular; o garçom vê na mesa", async () => {
      const qr = mesas[2]!.token_qr;
      await req("POST", `/v1/publico/mesas/${qr}/chamar`, { tipo: "garcom" }, null);
      await req("POST", `/v1/publico/mesas/${qr}/chamar`, { tipo: "garcom" }, null); // não duplica
      await req("POST", `/v1/publico/mesas/${qr}/chamar`, { tipo: "conta" }, null);
      await listar();
      expect(mesas[2]!.situacao).toBe("conta");
      expect(mesas[2]!.chamados.map((x) => x.tipo).sort()).toEqual(["conta", "garcom"]);
      const garcom = mesas[2]!.chamados.find((x) => x.tipo === "garcom")!;
      expect((await req("POST", `/v1/chamados/${garcom.id}/atender`)).status).toBe(204);
      await listar();
      expect(mesas[2]!.chamados.map((x) => x.tipo)).toEqual(["conta"]);
    });

    it("transferir: mesa 3 vai para a 5 (livre); juntar: mesa 4 junta na 5", async () => {
      const cm3 = mesas[2]!.comanda_id!;
      expect((await req("POST", `/v1/comandas/${cm3}/transferir`, { mesa_id: mesas[4]!.id })).json.mesa).toEqual({ numero: 5, nome: null });
      await req("POST", `/v1/mesas/${mesas[3]!.id}/itens`, { itens: [{ produto_id: agua }] });
      await listar();
      const cm4 = mesas[3]!.comanda_id!;
      const junta = await req("POST", `/v1/comandas/${cm4}/transferir`, { mesa_id: mesas[4]!.id });
      expect(junta.json.id).toBe(cm3);
      expect(junta.json.subtotal).toBe(6100 + 500);
      await listar();
      expect(mesas.filter((m) => m.situacao !== "livre").map((m) => m.numero)).toEqual([5]);
    });

    it("fecha a conta: vira venda com a taxa de serviço, mesa livre e chamados encerrados", async () => {
      const cm = mesas[4]!.comanda_id!;
      const d = (await req("GET", `/v1/comandas/${cm}`)).json;
      expect(d).toMatchObject({ subtotal: 6600, taxa_servico: 660, total_com_taxa: 7260 });
      expect((await req("POST", `/v1/comandas/${cm}/fechar`, { pagamentos: [{ forma: "dinheiro", valor: 7260 }] })).json.erro).toBe("caixa_fechado");
      const f = await req("POST", `/v1/comandas/${cm}/fechar`, { pagamentos: [{ forma: "pix", valor: 7260 }] });
      expect(f.status, JSON.stringify(f.json)).toBe(201);
      const venda = (await req("GET", `/v1/vendas/${f.json.venda.id}`)).json;
      expect(venda.total).toBe(7260);
      expect(venda.itens.map((i: { descricao: string }) => i.descricao)).toContain("Taxa de serviço (10%)");
      await listar();
      expect(mesas.every((m) => m.situacao === "livre" && m.chamados.length === 0)).toBe(true);
      expect((await req("POST", `/v1/comandas/${cm}/fechar`, { pagamentos: [{ forma: "pix", valor: 1 }] })).json.erro).toBe("comanda_fechada");
      // sem taxa
      await req("POST", `/v1/mesas/${mesas[0]!.id}/itens`, { itens: [{ produto_id: agua }] });
      await listar();
      const s = await req("POST", `/v1/comandas/${mesas[0]!.comanda_id}/fechar`, { pagamentos: [{ forma: "pix", valor: 500 }], taxa_servico: false });
      expect(s.status).toBe(201);
      // a taxa de serviço não aparece no cardápio
      expect(JSON.stringify((await req("GET", "/v1/cardapio")).json)).not.toContain("Taxa de serviço");
    });

    it("totem: pedido sem mesa vira senha, vai para a produção e aparece no balcão; fecha como venda", async () => {
      const t = await req("POST", "/v1/totem/pedido", { itens: [{ produto_id: burger }, { produto_id: agua, quantidade: 2000 }], nome: "Bia", viagem: true });
      expect(t.status, JSON.stringify(t.json)).toBe(201);
      expect(t.json).toMatchObject({ total: 4200, nome: "Bia" });
      expect(t.json.senha).toBeGreaterThan(0);
      expect((await req("POST", "/v1/totem/pedido", { itens: [{ produto_id: agua }], nome: "" })).status).toBe(422);
      const coz = (await req("GET", "/v1/producao?setor=cozinha")).json.find((i: { cliente_nome: string }) => i.cliente_nome === "Bia (viagem)");
      expect(coz).toMatchObject({ descricao: "X-Burguer", mesa: null, comanda_numero: t.json.senha, canal: "totem" });
      const balcao = (await req("GET", "/v1/comandas")).json;
      expect(balcao).toEqual([expect.objectContaining({ id: t.json.comanda_id, numero: t.json.senha, cliente_nome: "Bia (viagem)", subtotal: 4200 })]);
      // o caixa acrescenta um item no balcão e fecha sem taxa de serviço
      expect((await req("POST", `/v1/comandas/${t.json.comanda_id}/itens`, { itens: [{ produto_id: agua }] })).json.subtotal).toBe(4700);
      const f = await req("POST", `/v1/comandas/${t.json.comanda_id}/fechar`, { pagamentos: [{ forma: "pix", valor: 4700 }], taxa_servico: false });
      expect(f.status, JSON.stringify(f.json)).toBe(201);
      expect((await req("GET", "/v1/comandas")).json).toEqual([]);
    });

    it("adicionais: aparecem no cardápio, somam no preço e vão no nome do item para a cozinha", async () => {
      expect((await req("PUT", `/v1/produtos/${burger}/adicionais`, { adicionais: [{ nome: "Bacon", preco: 400 }, { nome: "Queijo extra", preco: 300 }] })).status).toBe(200);
      const card = (await req("GET", "/v1/cardapio")).json.flatMap((g: { produtos: unknown[] }) => g.produtos) as { id: string; descricao: string; adicionais: { id: string; nome: string; preco: number }[] }[];
      const xb = card.find((p) => p.id === burger)!;
      expect(xb.adicionais.map((x) => x.nome)).toEqual(["Bacon", "Queijo extra"]);
      expect(card.some((p) => p.descricao.startsWith("Taxa"))).toBe(false);
      const ms = (await req("GET", "/v1/mesas")).json;
      const cm = (await req("POST", `/v1/mesas/${ms[5].id}/itens`, { itens: [{ produto_id: burger, quantidade: 2000, adicionais: [xb.adicionais[0]!.id] }] })).json;
      const it = cm.itens.at(-1);
      expect(it).toMatchObject({ descricao: "X-Burguer + Bacon", total: 2 * (3200 + 400) });
      expect((await req("POST", `/v1/mesas/${ms[5].id}/itens`, { itens: [{ produto_id: chopp, adicionais: [xb.adicionais[0]!.id] }] })).json.erro).toBe("adicional_indisponivel");
      // tirar da lista desliga
      await req("PUT", `/v1/produtos/${burger}/adicionais`, { adicionais: [{ id: xb.adicionais[1]!.id, nome: "Queijo extra", preco: 350 }] });
      expect((await req("GET", `/v1/produtos/${burger}/adicionais`)).json).toEqual([{ id: xb.adicionais[1]!.id, nome: "Queijo extra", preco: 350, grupo: null, grupo_min: null, grupo_max: null }]);
    });

    it("combo: escolha obrigatória de uma opção por grupo (bebida), extras opcionais somam", async () => {
      const combo = (await req("POST", "/v1/produtos", { descricao: "Combo Burguer", preco: 3900, setor: "cozinha", controla_estoque: false })).json.id;
      await req("PUT", `/v1/produtos/${combo}/adicionais`, {
        adicionais: [
          { nome: "Coca", preco: 0, grupo: "Bebida" },
          { nome: "Suco natural", preco: 300, grupo: "Bebida" },
          { nome: "Bacon", preco: 400 },
        ],
      });
      const ads = (await req("GET", `/v1/produtos/${combo}/adicionais`)).json as { id: string; nome: string; grupo: string | null }[];
      const id = (n: string) => ads.find((x) => x.nome === n)!.id;
      expect(ads.find((x) => x.nome === "Coca")!.grupo).toBe("Bebida");
      const ms = (await req("GET", "/v1/mesas")).json;
      const lancar = (adicionais: string[]) => req("POST", `/v1/mesas/${ms[1].id}/itens`, { itens: [{ produto_id: combo, adicionais }] });
      expect((await lancar([])).json.erro).toBe("escolha_obrigatoria");
      expect((await lancar([id("Coca"), id("Suco natural")])).json.erro).toBe("escolha_demais");
      const ok = (await lancar([id("Suco natural"), id("Bacon")])).json;
      expect(ok.itens.at(-1)).toMatchObject({ descricao: "Combo Burguer + Suco natural, Bacon", total: 3900 + 300 + 400 });
    });

    it("passa só alguns itens para outra mesa; a mesa que esvazia fica livre", async () => {
      const ms = (await req("GET", "/v1/mesas")).json;
      const m7 = ms.find((m: { numero: number }) => m.numero === 7);
      const m8 = ms.find((m: { numero: number }) => m.numero === 8);
      const cm = (await req("POST", `/v1/mesas/${m7.id}/itens`, { itens: [{ produto_id: chopp }, { produto_id: agua }] })).json;
      const [i1, i2] = cm.itens.map((i: { id: string }) => i.id);
      expect((await req("POST", `/v1/comandas/${cm.id}/itens/transferir`, { itens: [i1], mesa_id: m7.id })).json.erro).toBe("mesma_mesa");
      const r = await req("POST", `/v1/comandas/${cm.id}/itens/transferir`, { itens: [i1], mesa_id: m8.id });
      expect(r.status, JSON.stringify(r.json)).toBe(200);
      expect(r.json.origem.itens.filter((i: { status: string }) => i.status !== "cancelado")).toHaveLength(1);
      expect(r.json.destino.itens.map((i: { id: string }) => i.id)).toEqual([i1]);
      const r2 = await req("POST", `/v1/comandas/${cm.id}/itens/transferir`, { itens: [i2], mesa_id: m8.id });
      expect(r2.json.origem).toBeNull();
      expect(r2.json.destino.itens).toHaveLength(2);
      const depois = (await req("GET", "/v1/mesas")).json;
      expect(depois.find((m: { numero: number }) => m.numero === 7).comanda_id).toBeNull();
      expect((await req("POST", `/v1/comandas/${cm.id}/itens/transferir`, { itens: [i2], mesa_id: m7.id })).status).toBe(404);
    });

    it("totem pago no Pix: só vai para a produção depois de pago e já sai como venda", async () => {
      const cob = (await req("POST", "/v1/cobrancas", { tipo: "pix", valor: 1200, descricao: "Totem" })).json;
      const itens = [{ produto_id: chopp }];
      expect((await req("POST", "/v1/totem/pedido", { itens, nome: "Rui", pagamento: { cobranca_id: cob.id, forma: "pix" } })).json.erro).toBe("nao_pago");
      await req("POST", `/v1/cobrancas/${cob.id}/simular-pago`);
      const t = await req("POST", "/v1/totem/pedido", { itens, nome: "Rui", pagamento: { cobranca_id: cob.id, forma: "pix" } });
      expect(t.status, JSON.stringify(t.json)).toBe(201);
      expect(t.json).toMatchObject({ pago: true, total: 1200 });
      const cm = (await req("GET", `/v1/comandas/${t.json.comanda_id}`)).json;
      expect(cm.status).toBe("fechada");
      expect((await req("GET", "/v1/producao")).json.some((i: { comanda_id: string }) => i.comanda_id === t.json.comanda_id)).toBe(true);
      expect((await req("POST", "/v1/totem/pedido", { itens, nome: "Rui", pagamento: { cobranca_id: cob.id, forma: "pix" } })).json.erro).toBe("pagamento_usado");
    });

    it("totem pago no pinpad (TEF, spec 94 §3): aprovada vira venda; reusar ou negada não grava; login só de totem funciona", async () => {
      expect((await req("PUT", "/v1/tef/config", { provedor: "simulador", ambiente: "homologacao" })).status).toBe(200);
      const passar = async (t: string | null, valor: number, forma = "debito") => {
        const { id } = (await req("POST", "/v1/tef/transacoes", { operacao: "venda", valor, forma, parcelas: 1 }, t)).json;
        for (let i = 0; i < 400; i++) {
          const x = (await req("GET", `/v1/tef/transacoes/${id}`, undefined, t)).json;
          if (x.status !== "andamento" && x.status !== "pergunta") return x;
          await new Promise((r) => setTimeout(r, 10));
        }
        throw new Error("TEF não terminou");
      };
      const itens = [{ produto_id: burger }];
      const x = await passar(tk, 3200);
      expect(x.status).toBe("aprovada");
      const t = await req("POST", "/v1/totem/pedido", { itens, nome: "Lia", tef: { id: x.id, forma: "cartao_debito" } });
      expect(t.status, JSON.stringify(t.json)).toBe(201);
      expect(t.json).toMatchObject({ pago: true, total: 3200 });
      expect((await req("GET", `/v1/comandas/${t.json.comanda_id}`)).json.status).toBe("fechada");
      expect((await req("POST", `/v1/tef/transacoes/${x.id}/confirmar`, {})).json.status).toBe("confirmada");
      // a mesma transação não paga outro pedido
      expect((await req("POST", "/v1/totem/pedido", { itens, nome: "Lia", tef: { id: x.id, forma: "cartao_debito" } })).json.erro).toBe("nao_pago");
      // valor menor que o pedido: recusa e o totem desfaz
      const menor = await passar(tk, 100);
      expect((await req("POST", "/v1/totem/pedido", { itens, nome: "Lia", tef: { id: menor.id, forma: "cartao_debito" } })).json.erro).toBe("valor_diferente");
      expect((await req("POST", `/v1/tef/transacoes/${menor.id}/desfazer`, { motivo: "outro" })).json.status).toBe("desfeita");
      // negada no roteiro do simulador (R$ 1.000,01) não vira pedido
      const negada = await passar(tk, 100001);
      expect(negada.status).toBe("negada");
      expect((await req("POST", "/v1/totem/pedido", { itens, nome: "Lia", tef: { id: negada.id, forma: "cartao_debito" } })).json.erro).toBe("nao_pago");
      // perfil só com a tela "totem": cardápio, TEF e pedido funcionam; o PDV não
      const perfil = (await req("POST", "/v1/perfis", { nome: "Totem", telas: ["totem"] })).json;
      const eu = (await req("GET", "/v1/eu")).json;
      const loja = eu.lojas[0];
      const u = await req("POST", "/v1/usuarios", { nome: "Totem da loja", email: "totem@bar.com", senha: "senha-forte-1", perfis: [perfil.id], lojas: [loja] });
      expect(u.status, JSON.stringify({ u: u.json, perfil, loja })).toBe(201);
      const tkTotem = (await req("POST", "/v1/sessoes", { email: "totem@bar.com", senha: "senha-forte-1" }, null)).json.token as string;
      expect(tkTotem).toBeTruthy();
      expect((await req("GET", "/v1/cardapio", undefined, tkTotem)).status).toBe(200);
      const y = await passar(tkTotem, 3200, "credito");
      expect(y.status).toBe("aprovada");
      const t2 = await req("POST", "/v1/totem/pedido", { itens, nome: "Caio", tef: { id: y.id, forma: "cartao_credito" } }, tkTotem);
      expect(t2.status, JSON.stringify(t2.json)).toBe(201);
      expect((await req("POST", `/v1/tef/transacoes/${y.id}/confirmar`, {}, tkTotem)).json.status).toBe("confirmada");
      expect((await req("GET", "/v1/vendas", undefined, tkTotem)).status).toBe(403);
    });

    it("segurança do QR: token inválido, QR trocado, mesa desativada e outra empresa", async () => {
      expect((await req("GET", "/v1/publico/mesas/nao-existe-esse-token-aqui", undefined, null)).status).toBe(404);
      const antigo = mesas[1]!.token_qr;
      const novo = (await req("PATCH", `/v1/mesas/${mesas[1]!.id}`, { novo_qr: true })).json.token_qr;
      expect(novo).not.toBe(antigo);
      expect((await req("GET", `/v1/publico/mesas/${antigo}`, undefined, null)).status).toBe(404);
      expect((await req("GET", `/v1/publico/mesas/${novo}`, undefined, null)).status).toBe(200);
      await req("PATCH", `/v1/mesas/${mesas[1]!.id}`, { ativa: false });
      expect((await req("POST", `/v1/publico/mesas/${novo}/pedido`, { itens: [{ produto_id: agua }] }, null)).status).toBe(404);
      // a outra empresa não enxerga as mesas nem lança nelas
      expect((await req("GET", "/v1/mesas", undefined, tkOutra)).json).toEqual([]);
      expect((await req("POST", `/v1/mesas/${mesas[2]!.id}/itens`, { itens: [{ produto_id: agua }] }, tkOutra)).status).toBe(404);
      // produto de outra empresa não entra pelo QR
      const outroProd = (await req("POST", "/v1/produtos", { descricao: "Coisa", preco: 100 }, tkOutra)).json.id;
      expect((await req("POST", `/v1/publico/mesas/${mesas[2]!.token_qr}/pedido`, { itens: [{ produto_id: outroProd }] }, null)).json.erro).toBe("produto_indisponivel");
    });
  });
}
