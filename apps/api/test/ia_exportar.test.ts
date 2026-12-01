import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";
import { arquivoGuardado, executarExportar } from "../src/servicos/exportarIa.js";
import type { ChamarApi } from "../src/servicos/ferramentas.js";

describe("IA gera a planilha para baixar (spec 73 §8.4)", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => Date.UTC(2026, 11, 1, 15) });
    app = criarApp(a, { permiteCadastro: true });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Loja", nome: "Dono", email: "dono@l.com", senha: "senha-forte-1" }) })).json()).token;
    const end = (municipio: string, uf: string) => ({ logradouro: "Rua A", numero: "1", bairro: "Centro", cMun: "3550308", municipio, uf, cep: "01000-000" });
    for (const [nome, cid, uf] of [["Leandro", "São Paulo", "SP"], ["Lúcia", "Goiânia", "GO"], ["Marta", "Santos", "SP"]] as const) {
      await app.request("/v1/clientes", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${tk}` }, body: JSON.stringify({ nome, endereco: end(cid, uf) }) });
    }
  });
  afterAll(async () => a.fechar());

  const chamar: ChamarApi = async (caminho) => {
    const r = await app.request(caminho, { headers: { authorization: `Bearer ${tk}` } });
    return { status: r.status, json: await r.json() };
  };

  it("clientes de SP: gera o xlsx, guarda e a rota pública entrega o arquivo", async () => {
    const r = await executarExportar(JSON.stringify({ lista: "clientes", uf: "SP" }), chamar, "t1");
    expect(r.resumo).toMatch(/^arquivo: clientes-\d{4}-\d{2}-\d{2}\.xlsx\|\/v1\/ia\/arquivo\/[\w-]{32}$/);
    const info = JSON.parse(r.conteudo);
    expect(info.linhas).toBe(2);
    expect(JSON.stringify(info.amostra)).not.toContain("Lúcia");
    const url = r.resumo.split("|")[1]!;
    const resp = await app.request(url);
    expect(resp.status).toBe(200);
    expect(resp.headers.get("content-disposition")).toContain(".xlsx");
    const b = new Uint8Array(await resp.arrayBuffer());
    expect([b[0], b[1]]).toEqual([0x50, 0x4b]);
  });

  it("CSV, lista inválida, sem acesso e link vencido", async () => {
    const csv = await executarExportar(JSON.stringify({ lista: "clientes", inicial: "l", formato: "csv" }), chamar, "t1");
    expect(csv.resumo).toContain(".csv|");
    expect(JSON.parse(csv.conteudo).linhas).toBe(2);
    expect((await executarExportar(JSON.stringify({ lista: "senhas" }), chamar, "t1")).resumo).toBe("lista inválida");
    const negado = await executarExportar(JSON.stringify({ lista: "clientes" }), async () => ({ status: 403, json: {} }), "t1");
    expect(JSON.parse(negado.conteudo).erro).toContain("não tem acesso");
    const tok = csv.resumo.split("/").pop()!;
    expect(arquivoGuardado(tok, Date.now() + 2 * 3_600_000)).toBeNull();
    expect((await app.request("/v1/ia/arquivo/nao-existe")).status).toBe(404);
  });
});
