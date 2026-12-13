// Spec 97 §1.4.3: terceiro pacote de ferramentas do Sócio, contra a API de verdade (rota, campo e permissão reais).
import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";
import { executarGestao, NOMES_GESTAO } from "../src/servicos/acoesGestao.js";

let a: Armazem, app: AppCaixai, tk = "";
const req = async (m: string, c: string, corpo?: unknown) => {
  const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
  const t = await r.text();
  return { status: r.status, json: t ? JSON.parse(t) : null };
};
const chamar = ((c: string, m = "GET", corpo?: unknown) => req(m, c, corpo)) as never;
const fazer = async (nome: string, args: Record<string, unknown>) => {
  const p = JSON.parse((await executarGestao(nome, JSON.stringify({ ...args, confirmado: false }), chamar)).conteudo);
  expect(p.nao_gravado, `${nome}: ${JSON.stringify(p)}`).toBe(true);
  const r = await executarGestao(nome, JSON.stringify({ ...args, confirmado: true }), chamar);
  return { resumo: r.resumo, j: JSON.parse(r.conteudo) };
};
const ler = async (nome: string, args: Record<string, unknown> = {}) => JSON.parse((await executarGestao(nome, JSON.stringify(args), chamar)).conteudo);
/** Próximo dia útil (segunda a sexta) a partir de amanhã, em AAAA-MM-DD (horário de Brasília). */
const diaUtil = (pular = 1) => {
  let t = Date.now() - 3 * 3_600_000;
  let achados = 0;
  for (;;) {
    t += 86_400_000;
    const d = new Date(t).getUTCDay();
    if (d >= 1 && d <= 5 && ++achados === pular) return new Date(t).toISOString().slice(0, 10);
  }
};

beforeAll(async () => {
  a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem" });
  app = criarApp(a, { permiteCadastro: true, fiscal: { chave: Buffer.alloc(32, 5) } });
  tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Bar e Distribuidora", nome: "Rui", email: "rui@b.com", senha: "senha-forte-1" }) })).json()).token;
  for (const [descricao, preco] of [["X-Burguer", 2500], ["Refrigerante lata", 600], ["Cerveja long neck", 900], ["Caixa de água 12un", 3000]] as const) await req("POST", "/v1/produtos", { descricao, preco, controla_estoque: false });
  await req("POST", "/v1/clientes", { nome: "Mercado Bom Preço", documento: "11222333000181" });
  await req("POST", "/v1/caixa/abrir", { valor_abertura: 0 });
  await req("POST", "/v1/mesas", { de: 1, ate: 6 });
  await req("PUT", "/v1/delivery/bairros", { bairros: [{ bairro: "Centro", taxa: 500 }] });
  await req("POST", "/v1/entregadores", { nome: "Carlos Moto", telefone: "62988887777", comissao_tipo: "percentual", comissao_valor: 5000 });
});
afterAll(async () => a.fechar());

describe("Sócio, pacote 3 (API real)", () => {
  it("as 17 ferramentas novas estão no laço do dia a dia", () => {
    for (const n of ["consultar_mesas", "lancar_na_mesa", "fechar_conta_mesa", "transferir_mesa", "cancelar_item_mesa", "consultar_delivery", "novo_delivery", "andamento_delivery", "remarcar_agendamento", "situacao_agendamento", "criar_orcamento", "aprovar_orcamento", "criar_pedido", "faturar_pedido", "situacao_pedido", "faturamento_e_imposto", "recado_escola"]) expect(NOMES_GESTAO.has(n), n).toBe(true);
  });

  it("mesa: lança, cancela item, transfere, consulta e fecha a conta com os 10%", async () => {
    const l = await fazer("lancar_na_mesa", { mesa: 3, itens: [{ produto: "X-Burguer", quantidade: 2, obs: "sem cebola" }, { produto: "Refrigerante lata", quantidade: 2 }, { produto: "Cerveja", quantidade: 1 }], pessoas: 2 });
    expect(l.resumo, JSON.stringify(l.j)).toBe("feito: lançado na mesa 3");
    const c = await fazer("cancelar_item_mesa", { mesa: 3, item: "cerveja", motivo: "pediu errado" });
    expect(c.resumo, JSON.stringify(c.j)).toMatch(/^feito: Cerveja long neck cancelado/);
    const t = await fazer("transferir_mesa", { de: 3, para: 5 });
    expect(t.resumo, JSON.stringify(t.j)).toBe("feito: conta passada para a mesa 5");
    const m = await ler("consultar_mesas");
    expect(m.ocupadas).toEqual([expect.objectContaining({ mesa: 5, total: expect.stringMatching(/62,00/) })]);
    expect(m.livres).toContain(3);
    const f = await fazer("fechar_conta_mesa", { mesa: 5, forma: "pix" });
    expect(f.resumo, JSON.stringify(f.j)).toMatch(/^feito: conta da mesa 5 fechada/);
    const vendas = (await req("GET", "/v1/vendas")).json as { total: number }[];
    expect(vendas.map((v) => v.total)).toContain(6820); // 62,00 + 10%
  });

  it("delivery: pedido por telefone, sai com o entregador e é entregue", async () => {
    const d = await fazer("novo_delivery", { nome: "Ana Paula", telefone: "62999990000", endereco: "Rua 10, 200", bairro: "Centro", itens: [{ produto: "X-Burguer", quantidade: 1 }], forma: "dinheiro", troco_para: 50 });
    expect(d.resumo, JSON.stringify(d.j)).toMatch(/^feito: entrega nº \d+ lançada/);
    const num = d.j.numero as number;
    expect((await ler("consultar_delivery"))[0]).toMatchObject({ pedido: num, cliente: "Ana Paula" });
    for (let i = 0; i < 4; i++) {
      const etapa = ((await ler("consultar_delivery")) as { pedido: number; etapa: string }[]).find((x) => x.pedido === num)!.etapa;
      if (etapa !== "aguardando") break;
      const sai = await executarGestao("andamento_delivery", JSON.stringify({ pedido: num, acao: "saiu", entregador: "Carlos", confirmado: true }), chamar);
      if (sai.resumo.startsWith("feito")) break;
      await fazer("andamento_delivery", { pedido: num, acao: "avancar" });
    }
    const e = await fazer("andamento_delivery", { pedido: num, acao: "entregue", forma: "dinheiro" });
    expect(e.resumo, JSON.stringify(e.j)).toMatch(/^feito/);
    expect(((await ler("consultar_delivery")) as { pedido: number; etapa: string }[]).find((x) => x.pedido === num)!.etapa).toBe("entregue");
  });

  it("agenda: remarca e confirma pelo nome do cliente", async () => {
    const todos = { "1": [["08:00", "18:00"]], "2": [["08:00", "18:00"]], "3": [["08:00", "18:00"]], "4": [["08:00", "18:00"]], "5": [["08:00", "18:00"]] };
    const prof = (await req("POST", "/v1/agenda/profissionais", { nome: "Marcos Barbeiro", jornada: todos })).json.id as string;
    const d1 = diaUtil(1), d2 = diaUtil(2);
    const m = await req("POST", "/v1/agenda", { profissional_id: prof, dia: d1, hora: "09:00", duracao_min: 30, cliente_nome: "João Lima", telefone: "62999991111" });
    expect(m.status, JSON.stringify(m.json)).toBeLessThan(300);
    const r = await fazer("remarcar_agendamento", { cliente: "joao lima", novo_dia: d2, nova_hora: "14:00" });
    expect(r.resumo, JSON.stringify(r.j)).toBe(`feito: remarcado para ${d2} às 14:00`);
    const s = await fazer("situacao_agendamento", { cliente: "João", para: "confirmado" });
    expect(s.resumo, JSON.stringify(s.j)).toMatch(/^feito: marcado: o horário de João Lima/);
    const ag = (await req("GET", `/v1/agenda?de=${d2}&ate=${d2}`)).json.agendamentos as { hora_inicio: string; status: string }[];
    expect(ag[0]).toMatchObject({ hora_inicio: "14:00", status: "confirmado" });
  });

  it("orçamento vira pedido, o pedido anda e é faturado no boleto", async () => {
    const o = await fazer("criar_orcamento", { cliente: "Bom Preço", itens: [{ produto: "Caixa de água", quantidade: 10 }], validade_dias: 5 });
    expect(o.resumo, JSON.stringify(o.j)).toMatch(/^feito: orçamento nº \d+ de R\$\s?300,00/);
    const ap = await fazer("aprovar_orcamento", { orcamento: o.j.numero, decisao: "aprovar" });
    expect(ap.resumo, JSON.stringify(ap.j)).toMatch(/^feito: orçamento aprovado/);
    const p = await fazer("criar_pedido", { cliente: "Bom Preço", itens: [{ produto: "Refrigerante lata", quantidade: 24 }], previsto_para: diaUtil(1) });
    expect(p.resumo, JSON.stringify(p.j)).toMatch(/^feito: pedido nº \d+ de R\$\s?144,00/);
    const st = await fazer("situacao_pedido", { pedido: p.j.numero, para: "em_separacao" });
    expect(st.resumo, JSON.stringify(st.j)).toBe(`feito: pedido nº ${p.j.numero}: em separacao`);
    const fat = await fazer("faturar_pedido", { pedido: p.j.numero, forma: "boleto", prazos_boleto: [15, 30] });
    expect(fat.resumo, JSON.stringify(fat.j)).toMatch(new RegExp(`^feito: pedido nº ${p.j.numero} faturado`));
    const cli = ((await req("GET", "/v1/clientes?q=Bom")).json as { id: string }[] | { itens: { id: string }[] });
    const cid = (Array.isArray(cli) ? cli : cli.itens)[0]!.id;
    const tit = (await req("GET", `/v1/receber/titulos?cliente_id=${cid}`)).json;
    const l = (Array.isArray(tit) ? tit : tit.titulos ?? tit.itens) as { saldo: number }[];
    expect(l.filter((t) => t.saldo === 7200), JSON.stringify(tit).slice(0, 400)).toHaveLength(2);
  });

  it("faturamento e imposto: Simples (sem regime: avisa) e MEI com o teto", async () => {
    const s = await ler("faturamento_e_imposto", {});
    expect(s).toMatchObject({ anexo: "I (comércio)", faixa: 1, aliquota_efetiva_estimada: "4.00%" });
    expect(s.faturado_no_ano).toMatch(/R\$/);
    const cfg = await req("PUT", "/v1/fiscal/config", { cnpj: "67650454000189", ie: "204351626", regime: "mei", razao_social: "Bar e Distribuidora", endereco: { logradouro: "Avenida A", numero: "48", bairro: "Centro", cMun: "5221403", municipio: "Trindade", uf: "GO", cep: "75383140" } });
    expect(cfg.status, JSON.stringify(cfg.json)).toBeLessThan(300);
    const m = await ler("faturamento_e_imposto", {});
    expect(m.regime).toBe("mei");
    expect(m).toMatchObject({ teto_mei_ano: expect.stringMatching(/81\.000,00/), situacao: "Dentro do teto." });
  });

  it("recado para a escola toda: prévia e envio (ou o motivo claro de não dar)", async () => {
    const r = await fazer("recado_escola", { titulo: "Feriado", texto: "Não haverá aula na sexta.", whatsapp: false });
    expect(r.resumo).toMatch(/^feito: recado enviado|não deu/);
    if (r.resumo.includes("não deu")) expect(r.j.erro).toBeTruthy();
  });
});
