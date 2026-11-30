import { describe, expect, it } from "vitest";
import {
  apelidoDe,
  contraste,
  linkRastreio,
  mesclarTema,
  normalizarTema,
  opcoesFrete,
  podeDesistir,
  problemaApelido,
  regiaoDoCep,
  TEMA_PADRAO,
  textoSobre,
  type ConfigFrete,
} from "../src/index.js";

describe("apelido da loja", () => {
  it("gera do nome: sem acento, minúsculo, gruda nome curto", () => {
    expect(apelidoDe("Loja da Juju")).toBe("lojadajuju");
    expect(apelidoDe("Açaí & Cia Ltda")).toBe("acaiecia");
    expect(apelidoDe("Distribuidora de Alimentos São Jorge")).toBe(
      "distribuidora-de-alimentos-sao-jorge",
    );
    expect(apelidoDe("  ")).toBe("");
  });
  it("valida tamanho, caracteres e reservados", () => {
    expect(problemaApelido("lojadajuju")).toBeNull();
    expect(problemaApelido("ab")).toMatch(/3 letras/);
    expect(problemaApelido("Loja")).toMatch(/minúsculas/);
    expect(problemaApelido("-loja")).toMatch(/hífen/);
    expect(problemaApelido("lo--ja")).toMatch(/dois hífens/);
    expect(problemaApelido("admin")).toMatch(/reservado/);
    expect(problemaApelido("a".repeat(41))).toMatch(/40/);
  });
});

describe("tema", () => {
  it("contraste WCAG", () => {
    expect(contraste("#000000", "#ffffff")).toBeCloseTo(21, 0);
    expect(contraste("#ffffff", "#ffffff")).toBeCloseTo(1, 5);
    expect(textoSobre("#18181b")).toBe("#ffffff");
    expect(textoSobre("#fde68a")).toBe("#18181b");
  });
  it("texto ilegível sobre o fundo vira preto ou branco e avisa", () => {
    const { tema, ajustes } = normalizarTema({
      cores: {
        primaria: "#0ea5e9",
        fundo: "#fef3c7",
        texto: "#fde68a",
        destaque: "#f59e0b",
      },
    });
    expect(tema.cores.texto).toBe("#18181b");
    expect(ajustes.join(" ")).toMatch(/difícil de ler/);
  });
  it("cor inválida, fonte fora da lista, HTML no texto, banners demais e seções repetidas", () => {
    const { tema, ajustes } = normalizarTema({
      cores: {
        primaria: "red",
        fundo: "#ffffff",
        texto: "#111111",
        destaque: "#00ff00",
      },
      fonte: "Comic Sans" as never,
      textos: {
        titulo: "<b>Oi</b><script>x</script>",
        subtitulo: null,
        rodape: null,
      },
      banners: Array.from({ length: 5 }, (_, i) => ({
        titulo: `B${i}`,
        texto: null,
        imagem: "javascript:alert(1)",
        botao: null,
        destino: "x",
      })),
      secoes: [
        { tipo: "sobre", visivel: true },
        { tipo: "sobre", visivel: false },
        { tipo: "xpto" as never, visivel: true },
      ],
    });
    expect(tema.cores.primaria).toBe(TEMA_PADRAO.cores.primaria);
    expect(tema.fonte).toBe("Inter");
    expect(tema.textos.titulo).toBe("Oix");
    expect(tema.banners).toHaveLength(3);
    expect(tema.banners[0]!.imagem).toBeNull();
    expect(tema.banners[0]!.destino).toBeNull();
    expect(tema.secoes[0]).toEqual({ tipo: "sobre", visivel: true });
    expect(tema.secoes.filter((s) => s.tipo === "sobre")).toHaveLength(1);
    expect(tema.secoes).toHaveLength(TEMA_PADRAO.secoes.length);
    expect(ajustes.length).toBeGreaterThanOrEqual(3);
  });
  it("patch da IA mexe só no que veio", () => {
    const { tema } = mesclarTema(TEMA_PADRAO, {
      cores: { primaria: "#047857" } as never,
      textos: { titulo: "Verão" } as never,
    });
    expect(tema.cores.primaria).toBe("#047857");
    expect(tema.cores.fundo).toBe(TEMA_PADRAO.cores.fundo);
    expect(tema.textos.titulo).toBe("Verão");
    expect(tema.fonte).toBe("Inter");
  });
});

describe("frete", () => {
  const cfg: ConfigFrete = {
    retirada: true,
    entrega_propria: true,
    tabela: [
      {
        nome: "Goiânia e região",
        cep_de: "74000000",
        cep_ate: "74999999",
        valor: 1500,
        prazo_dias: 2,
      },
      {
        nome: "Centro-Oeste",
        ufs: ["GO", "DF", "MT", "MS"],
        valor: 2900,
        prazo_dias: 5,
      },
      { nome: "Brasil", ufs: ["SP", "RJ", "MG"], valor: 4500, prazo_dias: 8 },
    ],
    gratis_acima: 30000,
  };
  it("faixa de CEP ganha da UF", () => {
    expect(regiaoDoCep(cfg.tabela, "74.230-010", "GO")!.nome).toBe(
      "Goiânia e região",
    );
    expect(regiaoDoCep(cfg.tabela, "75000-000", "GO")!.nome).toBe(
      "Centro-Oeste",
    );
    expect(regiaoDoCep(cfg.tabela, "01000000", "sp")!.nome).toBe("Brasil");
    expect(regiaoDoCep(cfg.tabela, "69000000", "AM")).toBeNull();
  });
  it("opções com retirada, entrega própria e tabela; grátis acima do limite", () => {
    const abaixo = opcoesFrete(cfg, 10000, { cep: "74230010", uf: "GO" }, 800);
    expect(abaixo.map((o) => [o.tipo, o.valor])).toEqual([
      ["retirada", 0],
      ["entrega_propria", 800],
      ["tabela", 1500],
    ]);
    const acima = opcoesFrete(cfg, 30000, { cep: "74230010", uf: "GO" }, 800);
    expect(acima.map((o) => o.valor)).toEqual([0, 0, 0]);
    const fora = opcoesFrete(
      { ...cfg, retirada: false },
      100,
      { cep: "69000000", uf: "AM" },
      null,
    );
    expect(fora).toEqual([]);
  });
});

describe("pedido online", () => {
  it("link de rastreio por transportadora", () => {
    expect(linkRastreio("correios", "AA123456789BR")).toContain(
      "AA123456789BR",
    );
    expect(linkRastreio("outra", "X1")).toBeNull();
    expect(linkRastreio(null, "X1")).toBeNull();
  });
  it("desistência só até 7 dias depois de receber", () => {
    const dia = 86_400_000;
    expect(podeDesistir(null, 1)).toBe(false);
    expect(podeDesistir(0, 7 * dia)).toBe(true);
    expect(podeDesistir(0, 7 * dia + 1)).toBe(false);
  });
});
