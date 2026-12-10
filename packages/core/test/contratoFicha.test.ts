import { describe, expect, it } from "vitest";
import { ajustarFicha, validarFicha, type FichaContrato } from "../src/index.js";

const base: FichaContrato = {
  tipo: "prestacao_servico",
  partes: [{ papel: "Contratante", nome: "Maria Silva", documento: "529.982.247-25" }, { papel: "Contratada", nome: "Oficina Boa", documento: "11.222.333/0001-81", representante: "Carlos Boa" }],
  objeto: { descricao: "Manutenção mensal" },
  pagamento: { total_centavos: 360000, parcelas: Array.from({ length: 12 }, () => ({ valor_centavos: 30000 })) },
  foro: "Goiânia/GO",
  testemunhas: 2,
};

describe("validador do contrato (spec 92 §3.4): código acusa, IA só redige", () => {
  it("contrato certo não tem alerta", () => {
    expect(validarFicha(base)).toEqual([]);
  });
  it("imóvel acima de 30 salários mínimos bloqueia (escritura pública)", () => {
    const r = validarFicha({ ...base, tipo: "compra_venda_imovel", objeto: { descricao: "Casa", valor_centavos: 50_000_000 } });
    expect(r.find((x) => x.codigo === "escritura")).toMatchObject({ nivel: "bloqueante", regra: "CC art. 108" });
  });
  it("menor sem representante bloqueia; CPF inválido bloqueia; empresa sem representante avisa", () => {
    const r = validarFicha({ ...base, partes: [{ papel: "Aluno", nome: "Léo", documento: "52998224725", menor: true }, { papel: "Escola", nome: "Colégio", documento: "11.222.333/0001-81" }, { papel: "X", nome: "Zé", documento: "111.111.111-11" }] });
    expect(r.map((x) => `${x.codigo}:${x.nivel}`)).toEqual(expect.arrayContaining(["menor:Léo:bloqueante", "pj:Colégio:aviso", "documento_invalido:Zé:bloqueante"]));
  });
  it("soma das parcelas errada: avisa e o sistema ajusta sozinho (sobra na última)", () => {
    const f = { ...base, pagamento: { total_centavos: 100000, parcelas: [{ valor_centavos: 30000 }, { valor_centavos: 30000 }, { valor_centavos: 30000 }] } };
    expect(validarFicha(f).map((x) => x.codigo)).toContain("soma_parcelas");
    const aj = ajustarFicha(f, "soma_parcelas")!;
    expect(aj.ficha.pagamento!.parcelas!.map((p) => p.valor_centavos)).toEqual([33333, 33333, 33334]);
    expect(validarFicha(aj.ficha).map((x) => x.codigo)).not.toContain("soma_parcelas");
    expect(aj.mudou).toContain("3 de");
  });
  it("multa acima de 2% com consumidor e na escola; foro ajustável pela cidade da empresa", () => {
    const f = { ...base, consumidor: true, multa_pct: 10, foro: null };
    const cods = validarFicha(f).map((x) => x.codigo);
    expect(cods).toEqual(expect.arrayContaining(["multa_cdc", "foro"]));
    expect(ajustarFicha(f, "multa_cdc")!.ficha.multa_pct).toBe(2);
    expect(ajustarFicha(f, "foro", { cidadeEmpresa: "Trindade/GO" })!.ficha.foro).toBe("Trindade/GO");
    expect(ajustarFicha(f, "testemunhas")).toBeNull();
    expect(validarFicha({ ...base, tipo: "servicos_educacionais", multa_pct: 5 }).map((x) => x.codigo)).toContain("multa_escola");
  });
  it("veículo sem placa/Renavam/chassi e sem testemunhas avisam", () => {
    const r = validarFicha({ ...base, tipo: "compra_venda_veiculo", objeto: { descricao: "Gol 2015", placa: "ABC1D23" }, testemunhas: 0 });
    expect(r.map((x) => x.codigo)).toEqual(expect.arrayContaining(["veiculo", "testemunhas"]));
  });
});
