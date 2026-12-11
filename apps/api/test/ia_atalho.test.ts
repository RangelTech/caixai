import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { gerarNota, type DadosNota } from "@caixai/fiscal";
import { gerarXlsx } from "@caixai/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";
import { atalhoArquivo, lerClientes, tabelaCsv, tabelaXlsx } from "../src/servicos/atalhoArquivo.js";

const AGORA = Date.UTC(2026, 11, 11, 15);
const end = { logradouro: "Rua 9", numero: "1", bairro: "Centro", cMun: "5208707", municipio: "Goiania", uf: "GO", cep: "74000000" };
const nota = (numero: number, unidade = "UN") =>
  gerarNota({
    ambiente: 2, modelo: 55, serie: 1, numero, cNF: 1234, dhEmi: "2026-12-08T10:00:00-03:00",
    emitente: { cnpj: "11222333000181", razao: "Atacadista Goias Ltda", fantasia: "Atacadista Goiás", ie: "101112223", regime: "presumido", endereco: end },
    destinatario: { cnpj: "65505647000110", nome: "Mercadinho", indIEDest: 1, ie: "101234567", endereco: end },
    itens: [{ codigo: unidade === "UN" ? "ARZ5" : "ARZ-FARDO", descricao: "Arroz tipo 1 5kg", unidade, entrada: { ncm: "10063021", origem: 0, quantidade: 20000, valor_unitario: 2290, perfil: { icms: "tributado", aliq_icms_bp: 1200, pis_cofins: "aliquota_zero" } } }] as DadosNota["itens"],
    pagamentos: [{ tPag: "15", valor: 45800 }],
  }).xml.replace("<pag>", "<cobr><dup><nDup>001</nDup><dVenc>2026-12-20</dVenc><vDup>458.00</vDup></dup></cobr><pag>");

describe("caminho rápido do Sócio para arquivo (spec 94 §5.7)", () => {
  let a: Armazem, app: AppCaixai, tk: string;
  const chamar = async (c: string, m = "GET", b?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, ...(b !== undefined ? { body: JSON.stringify(b) } : {}) });
    const t = await r.text();
    return { status: r.status, json: t ? JSON.parse(t) : null };
  };
  const pedir = (mensagem: string, arq?: { nome: string; dados: string | Uint8Array }, quem = "t:u:c") => atalhoArquivo({ quem, mensagem, arquivos: arq ? [{ nome: arq.nome, base64: Buffer.from(arq.dados as string).toString("base64") }] : [], chamar: chamar as never, agora: AGORA });
  const clientes = async () => (await chamar("/v1/clientes?limite=200")).json as { nome: string; documento: string | null; telefone: string | null; observacao: string | null }[];
  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => AGORA });
    app = criarApp(a, { permiteCadastro: true, fiscal: { chave: Buffer.alloc(32, 1) } });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Mercadinho", nome: "Ana", email: "ana@m.com", senha: "senha-forte-1" }) })).json()).token;
    await chamar("/v1/fiscal/config", "PUT", { cnpj: "65505647000110", ie: "101234567", regime: "presumido", razao_social: "Mercadinho Ltda", endereco: { ...end, cep: "74000-000" } });
  });
  afterAll(async () => a.fechar());

  it("planilha: junta repetidos, resume sem gravar, e só grava depois do sim (uma vez)", async () => {
    const csv = "Nome do cliente;Fone;CPF;Cidade\nAna Paula Reis;(62) 90000-0100;;Goiânia\nBruno Costa;62900000101;529.982.247-25;Goiânia\nANA PAULA REIS;62 90000-0100;;\nCarla Dias;;11111111111;Anápolis\n;;;x\n";
    const p = (await pedir("Cadastra esse Excel de clientes.", { nome: "clientes.csv", dados: csv }))!;
    expect(p.pediuOk).toBe(true);
    expect(p.texto).toMatch(/3 clientes/);
    expect(p.texto).toMatch(/1 linha repetida/);
    expect(p.texto).toMatch(/1 documento inválido/);
    expect(await clientes()).toHaveLength(0);
    // outra pessoa (ou outra conversa) não confirma por ele; "não" e pedido de mudança não gravam
    expect(await pedir("sim", undefined, "t:outro:c")).toBeNull();
    expect(await pedir("não, espera")).toBeNull();
    expect(await pedir("sim, mas muda o nome da Carla")).toBeNull();
    expect(await clientes()).toHaveLength(0);
    const s = (await pedir("Sim, pode cadastrar"))!;
    expect(s.texto).toContain("3 clientes cadastrados");
    expect(s.feitos).toHaveLength(1);
    const l = await clientes();
    expect(l.map((c) => c.nome)).toEqual(["Ana Paula Reis", "Bruno Costa", "Carla Dias"]);
    expect(l[1]).toMatchObject({ documento: "52998224725", telefone: "62900000101", observacao: "Cidade: Goiânia" });
    expect(l[2]!.documento).toBeNull();
    expect(await pedir("sim")).toBeNull();
    // a mesma planilha de novo: nada a fazer
    expect((await pedir("Cadastra esse Excel de clientes.", { nome: "clientes.csv", dados: csv }))!.texto).toMatch(/Todos já estão/);
  });

  it("xlsx: célula vazia não empurra a coluna; planilha de produto segue para o agente", async () => {
    const x = gerarXlsx([{ aba: "Plan1", colunas: ["Cliente", "CPF", "Celular"], linhas: [["Diego Alves", "", "62900000103"], ["Elaine Souza", "", "62900000104"]] }] as never);
    const t = tabelaXlsx(Buffer.from(x));
    expect(lerClientes(t)!.lidos[0]).toMatchObject({ nome: "Diego Alves", documento: null, telefone: "62900000103" });
    expect(lerClientes(tabelaCsv(Buffer.from("Nome;Preço;Estoque;Contato\nArroz;10;5;x")))).toBeNull();
    expect(await pedir("Cadastra esses produtos", { nome: "p.csv", dados: "Nome;Fone\nArroz;1" })).toBeNull();
  });

  it("200 clientes entram em poucos segundos", async () => {
    const csv = "nome,telefone\n" + Array.from({ length: 200 }, (_, i) => `Cliente Lote ${i},6291${String(i).padStart(7, "0")}`).join("\n");
    await pedir("importa essa planilha de clientes", { nome: "l.csv", dados: csv });
    const t0 = Date.now();
    expect((await pedir("ok"))!.texto).toContain("200 clientes cadastrados");
    expect(Date.now() - t0).toBeLessThan(10_000);
  });

  it("nota (XML): resume sem mexer no estoque; com o sim dá entrada e lança a conta; caixa sem quantidade vai para o agente", async () => {
    const p = (await pedir("Lança essa nota.", { nome: "nfe.xml", dados: nota(4512) }))!;
    expect(p.texto).toMatch(/4512/);
    expect(p.texto).toContain("20/12/2026");
    expect((await chamar("/v1/pagar")).json.contas).toHaveLength(0);
    const s = (await pedir("pode"))!;
    expect(s.texto, s.texto).toMatch(/1 item entrou no estoque/);
    expect((await chamar("/v1/pagar")).json.contas.map((c: { valor: number; vencimento: string }) => [c.valor, c.vencimento])).toEqual([[45800, "2026-12-20"]]);
    expect((await pedir("Lança essa nota.", { nome: "nfe.xml", dados: nota(4512) }))!.texto).toMatch(/já foi lançada/);
    expect(await pedir("Lança essa nota.", { nome: "nfe2.xml", dados: nota(4600, "CX") })).toBeNull();
  });
});
