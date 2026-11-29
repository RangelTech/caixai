import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";
import { executarFerramenta, FERRAMENTAS_LEITURA } from "../src/servicos/ferramentas.js";
import { instrucoesSistema } from "../src/servicos/ia.js";

describe("IA sabe a reforma: ferramentas de NCM, CEST, cClassTrib e conferência do produto", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  const chamar = async (c: string) => {
    const r = await app.request(c, { headers: { authorization: `Bearer ${tk}` } });
    const t = await r.text();
    return { status: r.status, json: t ? JSON.parse(t) : null };
  };
  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem" });
    app = criarApp(a, { permiteCadastro: true });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Empório", nome: "Rui", email: "rui@e.com", senha: "senha-forte-1" }) })).json()).token;
    await app.request("/v1/produtos", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, body: JSON.stringify({ descricao: "Mel puro 500 g", preco: 2500, controla_estoque: false, ncm: "04090000" }) });
  });
  afterAll(async () => a.fechar());

  it("as quatro ferramentas existem e as instruções citam a LC 214 e o caminho na tela", () => {
    const nomes = FERRAMENTAS_LEITURA.map((f) => f.function.name);
    expect(nomes).toEqual(expect.arrayContaining(["buscar_ncm", "tributacao_do_ncm", "consultar_cclasstrib", "conferir_tributacao_produto"]));
    const t = instrucoesSistema({ empresa: "X", usuario: "Y", hoje: "2026-11-28", telas: [], contexto: "" });
    expect(t).toContain("200034");
    expect(t).toContain("Usar essa tributação");
  });

  it("tributacao_do_ncm: mel tem redução de 60% (Anexo VII), sem CEST", async () => {
    const r = await executarFerramenta("tributacao_do_ncm", JSON.stringify({ ncm: "0409.00.00" }), chamar);
    const j = JSON.parse(r.conteudo);
    expect(r.resumo).toContain("0409.00.00");
    expect(j.reforma.sugestoes[0]).toMatchObject({ anexo: "VII", cclass_trib: "200034", reducao_pct: 60 });
    expect(j.cest).toEqual([]);
  });

  it("buscar_ncm e consultar_cclasstrib vêm das tabelas oficiais", async () => {
    expect(JSON.parse((await executarFerramenta("buscar_ncm", JSON.stringify({ termo: "cerveja" }), chamar)).conteudo).dados.itens[0].codigo).toMatch(/^2203/);
    expect(JSON.parse((await executarFerramenta("consultar_cclasstrib", JSON.stringify({ termo: "200003" }), chamar)).conteudo).dados[0]).toMatchObject({ cst: "200" });
  });

  it("conferir_tributacao_produto: sem modelo aponta o problema e sugere a reforma", async () => {
    const j = JSON.parse((await executarFerramenta("conferir_tributacao_produto", JSON.stringify({ termo: "mel" }), chamar)).conteudo);
    expect(j.produto).toMatchObject({ ncm: "04090000" });
    expect(j.problemas).toContain("sem modelo tributário (nem padrão)");
    expect(j.reforma_sugerida.sugestoes[0].cclass_trib).toBe("200034");
  });
});

describe("consultar_vendas agrupado (qual caixa vendeu mais)", () => {
  it("com agrupar=operador usa o relatório de vendas por operador", async () => {
    const vistos: string[] = [];
    const chamar = async (c: string) => (vistos.push(c), { status: 200, json: { linhas: [] } });
    const r = await executarFerramenta("consultar_vendas", JSON.stringify({ de: "2026-11-29", ate: "2026-11-29", agrupar: "operador" }), chamar as never);
    expect(vistos[0]).toMatch(/^\/v1\/relatorios\/vendas\?de=\d+&ate=\d+&agrupar=operador$/);
    expect(r.resumo).toBe("vendas de 29/11/2026 por operador");
    await executarFerramenta("consultar_vendas", JSON.stringify({ de: "2026-11-29", ate: "2026-11-29", agrupar: "qualquer" }), chamar as never);
    expect(vistos[1]).toMatch(/^\/v1\/vendas\/resumo/);
  });
});
