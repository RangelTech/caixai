import { describe, expect, it } from "vitest";
import { conferirFormasCaixa, formasCaixaPadrao, formasDoCaixa, formasLigadas, lerFormasCaixa } from "../src/index.js";

describe("formas de pagamento do caixa", () => {
  it("padrão: dinheiro, Pix, débito, crédito e crediário ligados; Pix configurado e Point", () => {
    const p = formasCaixaPadrao();
    expect(formasLigadas(p)).toEqual(["dinheiro", "pix", "cartao_debito", "cartao_credito", "crediario"]);
    expect(p).toMatchObject({ pix: "configurado", cartao: "point" });
    expect(lerFormasCaixa(null)).toEqual(p);
    expect(lerFormasCaixa("{quebrado")).toEqual(p);
  });
  it("lê o gravado: ordem do dono, forma desconhecida sai, forma que faltou entra desligada", () => {
    const f = lerFormasCaixa(JSON.stringify({ formas: [{ forma: "pix", ligada: true }, { forma: "vale_refeicao", ligada: true }, { forma: "bitcoin", ligada: true }, { forma: "pix", ligada: false }], pix: "registrar", cartao: "maquininha" }));
    expect(formasLigadas(f)).toEqual(["pix", "vale_refeicao"]);
    expect(f.formas.map((x) => x.forma).slice(0, 3)).toEqual(["pix", "vale_refeicao", "dinheiro"]);
    expect(f.formas).toHaveLength(10);
    expect(f).toMatchObject({ pix: "registrar", cartao: "maquininha" });
  });
  it("o computador do caixa sobrepõe a loja; sem nada ligado é recusado", () => {
    const loja = { formas: [{ forma: "dinheiro", ligada: true }] };
    const term = { formas: [{ forma: "cartao_debito", ligada: true }], cartao: "point" };
    expect(formasLigadas(formasDoCaixa(loja, null))).toEqual(["dinheiro"]);
    expect(formasLigadas(formasDoCaixa(loja, term))).toEqual(["cartao_debito"]);
    expect(conferirFormasCaixa(lerFormasCaixa({ formas: [{ forma: "pix", ligada: false }] }))).toMatch(/pelo menos uma/);
  });
});
