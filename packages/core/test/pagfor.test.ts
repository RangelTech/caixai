import { describe, expect, it } from "vitest";
import { avisosDoRetornoPagFor, faltaParaPagar, formaLancamento, lerLinhaDigitavel, montarIniPagFor, seuNumeroDe, situacaoPagFor } from "../src/pagfor.js";

/** Código de barras com o DV geral certo (módulo 11). */
function barrasCom(sem43: string) {
  let s = 0;
  let p = 2;
  for (let i = sem43.length - 1; i >= 0; i--) {
    s += Number(sem43[i]) * p;
    p = p === 9 ? 2 : p + 1;
  }
  const r = 11 - (s % 11);
  const dv = r === 0 || r === 10 || r === 11 ? 1 : r;
  return sem43.slice(0, 4) + dv + sem43.slice(4);
}

describe("PagFor: pagar fornecedores pelo banco (spec 72 §10)", () => {
  it("linha digitável: converte para o código de barras igual ao gerador da NeXT; lê valor e vencimento", () => {
    // fator 1000 = 22/02/2025 (fator reiniciado) — R$ 249,90
    const barras = barrasCom("3419" + "1000" + "0000024990" + "1090090000111234567890000");
    const l = lerLinhaDigitavel(barras, "2025-03-01")!;
    expect(l).toMatchObject({ banco: "341", valor: 24990, vencimento: "2025-02-22" });
    expect(lerLinhaDigitavel(barras.slice(0, 4) + ((Number(barras[4]) + 1) % 10) + barras.slice(5))).toBeNull();
    expect(lerLinhaDigitavel("8" + "1".repeat(47))).toBeNull();
  });

  it("forma de lançamento Febraban: Pix 45, boleto do mesmo banco 30 e de outro 31, TED 41 e crédito em conta 01", () => {
    expect(formaLancamento({ forma: "pix" }, "341")).toBe("45");
    expect(formaLancamento({ forma: "boleto", linha: "341..." }, "341")).toBe("30");
    expect(formaLancamento({ forma: "boleto", linha: "237..." }, "341")).toBe("31");
    expect(formaLancamento({ forma: "ted", conta: { banco: "237", agencia: "1", conta: "2", contaDv: "3" } }, "341")).toBe("41");
    expect(formaLancamento({ forma: "ted", conta: { banco: "341", agencia: "1", conta: "2", contaDv: "3" } }, "341")).toBe("01");
  });

  it("INI: um lote por forma, segmentos A+B (TED e Pix) e J+J52 (boleto), SeuNumero para a baixa", () => {
    const barras = barrasCom("2379" + "1500" + "0000015000" + "1234567890123456789012345");
    const ini = montarIniPagFor({
      banco: "341",
      nomeBanco: "Itaú Unibanco",
      sequencia: 7,
      agora: Date.UTC(2026, 11, 1, 13),
      pagamentos: [
        { seuNumero: "AAA", forma: "ted", valor: 150000, data: "2026-12-05", nome: "Fornecedor Ação Ltda", documento: "22.333.444/0001-81", conta: { banco: "237", agencia: "1234", conta: "56789", contaDv: "0" } },
        { seuNumero: "BBB", forma: "pix", valor: 35000, data: "2026-12-05", nome: "José", documento: "", pixChave: "jose@exemplo.com", mensagem: "Frete" },
        { seuNumero: "CCC", forma: "boleto", valor: 15000, data: "2026-12-05", nome: "Distribuidora", documento: "33444555000181", linha: barras, vencimento: "2026-12-10" },
      ],
    });
    expect(ini).toContain("[Geral]\nBanco=341");
    expect(ini).toContain("Arquivo.Sequencia=7");
    expect(ini).toContain("Arquivo.DataGeracao=01/12/2026");
    expect(ini).toMatch(/\[Lote\.1\][^[]*FormaLancamento=41[^[]*Registro5\.Valor=1500,00/);
    expect(ini).toContain("Favorecido.Nome=FORNECEDOR ACAO LTDA");
    expect(ini).toContain("CodigoTED=00005");
    expect(ini).toMatch(/\[Lote\.2\][^[]*FormaLancamento=45/);
    expect(ini).toContain("PixTipoChave=02\nPixChave=jose@exemplo.com\nPixMensagem=FRETE");
    expect(ini).toMatch(/\[Lote\.3\][^[]*FormaLancamento=31/);
    expect(ini).toContain(`CodigoBarras=${barras}`);
    expect(ini).toContain("ReferenciaSacado=CCC");
    expect(ini).toContain("[Lote.3.SegmentoJ.1.SegmentoJ52.1]");
  });

  it("o que falta para pagar", () => {
    expect(faltaParaPagar({ seuNumero: "x", forma: "pix", valor: 100, data: "2026-12-01", nome: "A", documento: "", pixChave: "nada" })).toEqual(["chave Pix válida"]);
    expect(faltaParaPagar({ seuNumero: "x", forma: "boleto", valor: 100, data: "2026-12-01", nome: "A", documento: "", linha: "123" })).toEqual(["linha digitável do boleto"]);
    expect(faltaParaPagar({ seuNumero: "x", forma: "ted", valor: 100, data: "2026-12-01", nome: "A", documento: "123" })).toHaveLength(2);
  });

  it("retorno: avisos com a situação (formato real do LerRetorno da NeXT)", () => {
    const ini = {
      Retorno: { Banco: "341", Avisos: "3" },
      "Registro0.Aviso.1": { CodigoRetorno: "00", MensagemRetorno: "PAGAMENTO EFETUADO", Segmento: "A", SeuNumero: "PAG000001" },
      "Registro0.Aviso.2": { CodigoRetorno: "BD", MensagemRetorno: "PAGAMENTO AGENDADO", Segmento: "A", SeuNumero: "PAG000002" },
      "Registro0.Aviso.3": { CodigoRetorno: "AP", MensagemRetorno: "DATA DE PAGAMENTO INVÁLIDA", Segmento: "J", SeuNumero: "NF 1001" },
    };
    expect(avisosDoRetornoPagFor(ini).map((x) => [x.seuNumero, x.situacao])).toEqual([
      ["PAG000001", "pago"],
      ["PAG000002", "agendado"],
      ["NF 1001", "rejeitado"],
    ]);
    expect(situacaoPagFor(" 00 ")).toBe("pago");
    expect(seuNumeroDe("0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b")).toHaveLength(20);
  });
});
