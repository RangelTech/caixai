import { describe, expect, it } from "vitest";
import { TODAS_TELAS } from "../src/permissoes/telas.js";
import { COTA_TESTE, DIAS_TESTE_GRATIS, PERGUNTAS_RAMO, RAMOS_ONBOARDING, emailCanonico, emailDescartavel, primeirosPassosDoRamo, ramoDoCnae, telasOcultasDoOnboarding, telasVisiveisDoOnboarding, telefoneCanonico } from "../src/onboarding.js";

describe("onboarding (spec 89 §3)", () => {
  it("a atividade do CNPJ sugere o ramo", () => {
    expect(ramoDoCnae("5611-2/01")).toBe("food");
    expect(ramoDoCnae("4771701")).toBe("farmacia");
    expect(ramoDoCnae("9602-5/01")).toBe("beleza");
    expect(ramoDoCnae("4520-0/01")).toBe("auto");
    expect(ramoDoCnae("6202-3/00")).toBeNull();
    expect(ramoDoCnae(null)).toBeNull();
  });
  it("as perguntas ligam telas que existem", () => {
    for (const r of RAMOS_ONBOARDING) for (const p of PERGUNTAS_RAMO[r]) for (const t of p.liga) expect(TODAS_TELAS).toContain(t);
  });
  it("food com mesas e delivery mostra mesas, cozinha e delivery; sem eles, não", () => {
    const sim = telasVisiveisDoOnboarding("food", { mesas: true, delivery: true }, "empresa");
    expect(sim).toEqual(expect.arrayContaining(["pdv", "mesas_comandas", "cozinha", "delivery"]));
    const nao = telasVisiveisDoOnboarding("food", {}, "empresa");
    expect(nao).not.toContain("mesas_comandas");
    expect(nao).not.toContain("delivery");
  });
  it("visíveis e ocultas somam todas as telas, sem repetir", () => {
    for (const r of RAMOS_ONBOARDING) {
      const v = telasVisiveisDoOnboarding(r, {}, "empresa");
      const o = telasOcultasDoOnboarding(r, {}, "empresa");
      expect([...v, ...o].sort()).toEqual([...TODAS_TELAS].sort());
    }
  });
  it("quem entra só com CPF não vê nota fiscal", () => {
    expect(telasVisiveisDoOnboarding("beleza", {}, "pessoa")).not.toContain("notas");
    expect(telasVisiveisDoOnboarding("beleza", {}, "empresa")).toContain("notas");
  });
  it("clínica começa pela agenda e pelo consultório, não pelo caixa", () => {
    const v = telasVisiveisDoOnboarding("clinica", { agenda: true }, "empresa");
    expect(v).toEqual(expect.arrayContaining(["consultorio", "agenda"]));
    expect(v).not.toContain("pdv");
    expect(primeirosPassosDoRamo("clinica", { agenda: true }).map((p) => p.id)).toEqual(expect.arrayContaining(["servicos", "agenda"]));
  });
  it("os primeiros passos do food falam de cardápio e do Sócio", () => {
    const p = primeirosPassosDoRamo("food", { mesas: true });
    expect(p.find((x) => x.id === "produtos")?.titulo).toBe("Cadastrar o cardápio");
    expect(p.map((x) => x.id)).toContain("socio");
  });
});

describe("teste grátis (spec 89 §2)", () => {
  it("3 dias e a cota aprovada", () => {
    expect(DIAS_TESTE_GRATIS).toBe(3);
    expect(COTA_TESTE).toEqual({ socioPedidosDia: 30, tarefasAgente: 1, vozMinutosDia: 10 });
  });
  it("o truque do +tag e dos pontos do Gmail não abre outro teste", () => {
    expect(emailCanonico("Lucas.Rangel+teste@Gmail.com")).toBe("lucasrangel@gmail.com");
    expect(emailCanonico("lucasrangel@googlemail.com")).toBe("lucasrangel@gmail.com");
    expect(emailCanonico("ana.souza+x@empresa.com.br")).toBe("ana.souza@empresa.com.br");
  });
  it("e-mail descartável é recusado", () => {
    expect(emailDescartavel("x@mailinator.com")).toBe(true);
    expect(emailDescartavel("x@gmail.com")).toBe(false);
  });
  it("o mesmo celular escrito de jeitos diferentes conta igual", () => {
    expect(telefoneCanonico("(62) 98561-3482")).toBe(telefoneCanonico("+55 62 985613482"));
  });
});

describe("ramo Escola (spec 91)", () => {
  it("CNAE de educação sugere escola; o menu traz a secretaria, o horário, o diário e os recados", async () => {
    const { ramoDoCnae, telasVisiveisDoOnboarding, primeirosPassosDoRamo } = await import("../src/index.js");
    expect(ramoDoCnae("8513-9/00")).toBe("escola");
    expect(ramoDoCnae("8532500")).toBe("escola");
    expect(ramoDoCnae("8593-7/00")).toBe("escola");
    expect(ramoDoCnae("8591-1/00")).toBe("academia");
    const v = telasVisiveisDoOnboarding("escola", { reunioes: true }, "empresa");
    expect(v).toEqual(expect.arrayContaining(["escola", "escola_horario", "escola_diario", "escola_recados", "agenda", "contas_receber"]));
    expect(primeirosPassosDoRamo("escola", {}).map((p) => p.caminho)).toEqual(expect.arrayContaining(["/escola/cadastros", "/escola/horario", "/escola/avaliacao"]));
  });
});
