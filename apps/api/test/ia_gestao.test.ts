import { describe, expect, it } from "vitest";
import { executarGestao, FERRAMENTAS_GESTAO } from "../src/servicos/acoesGestao.js";

function api() {
  const gravou: [string, string, unknown][] = [];
  const chamar = (async (c: string, m = "GET", corpo?: unknown) => {
    if (m !== "GET") gravou.push([m, c, corpo]);
    if (c === "/v1/notas") return { status: 200, json: [{ id: "n1", modelo: 65, numero: 12, serie: 1, status: "autorizada", total: 4590, chave: "52...", cliente: null }, { id: "n0", modelo: 55, numero: 3, serie: 1, status: "cancelada", total: 100, chave: null, cliente: null }] };
    if (c.startsWith("/v1/fiscal/ncm/")) return { status: c.endsWith("87083090") ? 200 : 404, json: { nome: "Freios (outros)" } };
    if (c.startsWith("/v1/produtos?")) return { status: 200, json: [{ id: "p1", descricao: "Pastilha de freio", ncm: null }] };
    return { status: 200, json: { ok: true } };
  }) as never;
  return { gravou, chamar };
}

describe("pacote de ferramentas do dia a dia", () => {
  it("toda ferramenta que grava pede confirmado", () => {
    const leitura = new Set(["detalhe_nota", "situacao_fiscal", "buscar_venda", "sugestao_compra", "fluxo_caixa_projetado", "extrato_a_identificar", "notas_recebidas", "regua_cobranca", "consultar_mesas", "consultar_delivery", "faturamento_e_imposto", "conferir_pix"]);
    for (const f of FERRAMENTAS_GESTAO) expect((f.function.parameters as { required: string[] }).required.includes("confirmado"), f.function.name).toBe(!leitura.has(f.function.name));
  });
  it("cancelar NFC-e: mostra antes, grava só no sim", async () => {
    const g = api();
    const p = JSON.parse((await executarGestao("cancelar_nota", JSON.stringify({ tipo: "nfce", numero: 12, motivo: "Cliente desistiu da compra no caixa", confirmado: false }), g.chamar)).conteudo);
    expect(p.nao_gravado).toBe(true);
    expect(g.gravou).toHaveLength(0);
    await executarGestao("cancelar_nota", JSON.stringify({ tipo: "nfce", numero: 12, motivo: "Cliente desistiu da compra no caixa", confirmado: true }), g.chamar);
    expect(g.gravou).toEqual([["POST", "/v1/notas/n1/cancelar", { motivo: "Cliente desistiu da compra no caixa" }]]);
  });
  it("não cancela nota já cancelada nem com motivo curto", async () => {
    const g = api();
    expect((await executarGestao("cancelar_nota", JSON.stringify({ tipo: "nfe", numero: 3, motivo: "x".repeat(20), confirmado: true }), g.chamar)).resumo).toMatch(/cancelada/);
    expect((await executarGestao("cancelar_nota", JSON.stringify({ tipo: "nfce", numero: 12, motivo: "curto", confirmado: true }), g.chamar)).conteudo).toMatch(/15 letras/);
    expect(g.gravou).toHaveLength(0);
  });
  it("NCM só da tabela vigente", async () => {
    const g = api();
    expect((await executarGestao("definir_ncm_produto", JSON.stringify({ produto: "pastilha", ncm: "99999999", confirmado: true }), g.chamar)).conteudo).toMatch(/não está na tabela/);
    await executarGestao("definir_ncm_produto", JSON.stringify({ produto: "pastilha", ncm: "8708.30.90", confirmado: true }), g.chamar);
    expect(g.gravou).toEqual([["PATCH", "/v1/produtos/p1", { ncm: "87083090" }]]);
  });
  it("inutilização manda o modelo certo", async () => {
    const g = api();
    await executarGestao("inutilizar_numeracao", JSON.stringify({ tipo: "nfce", serie: 1, inicio: 40, fim: 42, justificativa: "Numeros pulados por falha de internet", confirmado: true }), g.chamar);
    expect(g.gravou[0]![2]).toMatchObject({ modelo: 65, serie: 1, inicio: 40, fim: 42 });
  });
});
