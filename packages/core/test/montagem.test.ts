import { describe, expect, it } from "vitest";
import { aplicarModulos, checklistMontagem, MODULOS_RAMO, RAMOS_ONBOARDING, TODAS_TELAS, TUTORIAIS, telasVisiveisDoOnboarding, tutoriaisDoRamo, usoSugerido } from "../src/index.js";

const vazio = { produtos: 0, pix: false, logo: false, loja_online: false, whatsapp: false, mesas: 0, agenda: false, turmas: 0, vendas: 0, os: 0 };

describe("módulos por ramo (spec 94 §6)", () => {
  it("todo ramo tem módulos, um essencial, e só telas que existem", () => {
    for (const r of RAMOS_ONBOARDING) {
      const ms = MODULOS_RAMO[r];
      expect(ms.length, r).toBeGreaterThan(3);
      expect(ms.filter((m) => m.essencial).length, r).toBe(1);
      for (const m of ms) for (const t of m.telas) expect(TODAS_TELAS, `${r}/${m.id}/${t}`).toContain(t);
    }
  });
  it("sugestão segue as respostas: sim liga, não perguntado vira experimentar", () => {
    const u = usoSugerido("food", { mesas: true, delivery: false });
    expect(u.caixa).toBe("dia_a_dia");
    expect(u.mesas).toBe("dia_a_dia");
    expect(u.delivery).toBe("nao");
    expect(u.whatsapp).toBe("dia_a_dia");
    expect(u.estoque).toBe("experimentar");
    expect(u.totem).toBe("nao");
  });
  it("totem existe para qualquer ramo de balcão e liga a tela própria", () => {
    for (const r of ["food", "mercado", "moda", "farmacia", "eletronicos"] as const) expect(MODULOS_RAMO[r].map((m) => m.id), r).toContain("totem");
    const v = aplicarModulos(telasVisiveisDoOnboarding("mercado", {}, "empresa"), "mercado", { totem: "dia_a_dia" });
    expect(v).toContain("totem");
  });
  it("'agora não' tira as telas do menu, mas não a que outro módulo usa", () => {
    const base = telasVisiveisDoOnboarding("moda", { loja_online: true }, "empresa");
    const v = aplicarModulos(base, "moda", { loja_online: "nao", estoque: "dia_a_dia" });
    expect(v).not.toContain("loja_online");
    expect(v).toContain("estoque");
    expect(v).toContain("pdv");
  });
  it("essencial não sai nem marcado como 'agora não'", () => {
    const base = telasVisiveisDoOnboarding("auto", { os: true }, "empresa");
    expect(aplicarModulos(base, "auto", { os: "nao" })).toContain("ordens_servico");
  });
});

describe("checklist Montar com o Sócio", () => {
  it("loja de roupa: logo, produtos com grade, Pix, loja online, WhatsApp, primeira venda", () => {
    const itens = checklistMontagem("moda", usoSugerido("moda", { loja_online: true }), vazio);
    expect(itens.map((i) => i.id)).toEqual(["logo", "produtos", "pix", "loja_online", "whatsapp", "primeira_venda"]);
    expect(itens.find((i) => i.id === "produtos")!.tutorial).toBe("produto_grade");
    expect(itens.every((i) => !i.feito && i.pedido_socio.length > 10)).toBe(true);
  });
  it("lê o que já está feito", () => {
    const itens = checklistMontagem("food", usoSugerido("food", { mesas: true }), { ...vazio, produtos: 3, mesas: 10, pix: true });
    const f = Object.fromEntries(itens.map((i) => [i.id, i.feito]));
    expect(f).toMatchObject({ produtos: true, mesas: true, pix: true, logo: false });
  });
  it("escola e clínica começam pelo que é delas", () => {
    expect(checklistMontagem("escola", {}, vazio)[1]!.id).toBe("turmas");
    expect(checklistMontagem("clinica", {}, vazio)[1]!.id).toBe("agenda");
  });
  it("módulo 'agora não' não vira item", () => {
    expect(checklistMontagem("moda", { loja_online: "nao", whatsapp: "nao" }, vazio).map((i) => i.id)).not.toContain("loja_online");
  });
  it("todo item aponta para um tutorial que existe", () => {
    const ids = new Set(TUTORIAIS.map((t) => t.id));
    for (const r of RAMOS_ONBOARDING) for (const i of checklistMontagem(r, usoSugerido(r, {}), vazio)) expect(ids, `${r}/${i.id}`).toContain(i.tutorial);
  });
  it("tutoriais do ramo vêm primeiro", () => {
    expect(tutoriaisDoRamo("moda")[1]!.id).toBe("produto_grade");
  });
});
