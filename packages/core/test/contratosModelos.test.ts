import { describe, expect, it } from "vitest";
import { MODELOS_CONTRATO, modelosDoRamo, preencherModelo } from "../src/index.js";

describe("modelos de contrato por ramo (spec 94 §2.1)", () => {
  it("todo marcador do texto é um campo do modelo ou um dado da empresa; ids únicos", () => {
    const empresa = new Set(["empresa_nome", "empresa_documento", "empresa_endereco", "cidade", "data"]);
    expect(new Set(MODELOS_CONTRATO.map((m) => m.id)).size).toBe(MODELOS_CONTRATO.length);
    for (const m of MODELOS_CONTRATO) {
      const campos = new Set(m.campos.map((c) => c.chave));
      for (const [, k] of m.texto.matchAll(/\{\{(\w+)\}\}/g)) expect(campos.has(k!) || empresa.has(k!), `${m.id}: {{${k}}}`).toBe(true);
      for (const c of m.campos) expect(m.texto.includes(`{{${c.chave}}}`), `${m.id}: campo ${c.chave} sem uso`).toBe(true);
      expect(m.texto).toContain("ASSINATURA ELETRÔNICA");
    }
  });
  it("cada ramo da spec tem o seu modelo específico primeiro", () => {
    expect(modelosDoRamo("auto").recomendados[0]!.id).toBe("oficina-servico-garantia");
    expect(modelosDoRamo("clinica").recomendados[0]!.id).toBe("clinica-servicos-consentimento");
    expect(modelosDoRamo("escola").recomendados[0]!.id).toBe("escola-servicos-educacionais");
    expect(modelosDoRamo("academia").recomendados[0]!.id).toBe("academia-plano");
    expect(modelosDoRamo("food").recomendados[0]!.id).toBe("buffet-evento");
    const outro = modelosDoRamo(null).recomendados.map((m) => m.id);
    expect(outro).toEqual(expect.arrayContaining(["prestacao-servicos", "locacao-bem-movel", "locacao-imovel"]));
    const t = modelosDoRamo("escola");
    expect(t.recomendados.length + t.outros.length).toBe(MODELOS_CONTRATO.length);
  });
  it("preenche, aponta o que falta e deixa lacuna no opcional", () => {
    const m = MODELOS_CONTRATO.find((x) => x.id === "oficina-servico-garantia")!;
    const r = preencherModelo(m, { empresa_nome: "Oficina Boa Vista", contratante_nome: "Maria Silva", bem: "HB20" });
    expect(r.faltam).toEqual(expect.arrayContaining(["CPF ou CNPJ do cliente", "Valor total"]));
    expect(r.texto).toContain("CONTRATADA: Oficina Boa Vista");
    expect(r.texto).toContain("terá ____ dias para retirar");
    expect(r.titulo).toBe("Ordem de serviço com garantia - Maria Silva");
    expect(r.texto).not.toMatch(/\{\{/);
  });
});
