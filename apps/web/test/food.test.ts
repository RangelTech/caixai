import { describe, expect, it } from "vitest";
import { proximoStatus, setoresDe, type ItemProducao } from "../src/food/Cozinha";
import { ordenarMesas, type MesaResumo } from "../src/food/Garcom";
import { urlDaMesa } from "../src/food/MesasQr";

const mesa = (numero: number, x: Partial<MesaResumo> = {}): MesaResumo => ({ id: String(numero), numero, nome: null, area: null, ativa: true, token_qr: "t", situacao: "livre", comanda_id: null, aberta_em: null, total: 0, prontos: 0, chamados: [], ...x });

describe("food na tela", () => {
  it("mesas: quem chama primeiro, depois conta, depois prontos; inativas somem", () => {
    const m = ordenarMesas([mesa(1), mesa(2, { prontos: 1, situacao: "ocupada" }), mesa(3, { situacao: "conta" }), mesa(4, { chamados: [{ id: "c", tipo: "garcom", momento: 0 }] }), mesa(5, { ativa: false })]);
    expect(m.map((x) => x.numero)).toEqual([4, 3, 2, 1]);
  });
  it("produção: setores e próximo passo", () => {
    const it = (setor: string, status: ItemProducao["status"]) => ({ setor, status }) as ItemProducao;
    expect(setoresDe([it("cozinha", "pendente"), it("bar", "pronto"), it("cozinha", "preparo")])).toEqual(["bar", "cozinha"]);
    expect([proximoStatus("pendente"), proximoStatus("preparo"), proximoStatus("pronto")]).toEqual(["preparo", "pronto", null]);
  });
  it("QR aponta para o cardápio da mesa nesta instalação", () => {
    expect(urlDaMesa("abc123", "https://caixai.app/")).toBe("https://caixai.app/#/m/abc123");
  });
});

describe("totem: teclado da tela", () => {
  it("primeira letra maiúscula, espaço e apagar", async () => {
    const { teclar } = await import("../src/food/Totem");
    let v = "";
    for (const t of ["A", "N", "A", "espaco", "B"]) v = teclar(v, t);
    expect(v).toBe("Ana B");
    expect(teclar(v, "apagar")).toBe("Ana ");
    expect(teclar("", "espaco")).toBe("");
  });
});

describe("dividir a conta", () => {
  it("partes iguais e o centavo que sobra fica com os primeiros", async () => {
    const { dividirConta } = await import("../src/food/Garcom");
    expect(dividirConta(9000, 3)).toEqual([3000, 3000, 3000]);
    expect(dividirConta(10000, 3)).toEqual([3334, 3333, 3333]);
    expect(dividirConta(10000, 3).reduce((a, b) => a + b, 0)).toBe(10000);
    expect(dividirConta(500, 1)).toEqual([500]);
  });
});

describe("aparelhos e downloads", () => {
  it("cada aparelho só aparece para quem tem a tela; endereço da tela", async () => {
    const { aparelhosDoUsuario, enderecoTela } = await import("../src/telas/Aparelhos");
    expect(aparelhosDoUsuario(["pdv"])).toEqual({ caixa: true, garcom: false, cozinha: false, totem: false, qrMesas: false, vendedor: false, delivery: false, canais: false, maquininha: false });
    expect(aparelhosDoUsuario(["delivery", "canais"])).toMatchObject({ delivery: true, canais: true, maquininha: false });
    expect(aparelhosDoUsuario(["mesas_comandas", "cozinha"])).toMatchObject({ garcom: true, cozinha: true, totem: true, caixa: false });
    expect(enderecoTela("/mesas", "https://loja.caixai.app/")).toBe("https://loja.caixai.app/#/mesas");
  });
});

describe("OS na tela", () => {
  it("link do orçamento e mensagem de WhatsApp com DDI", async () => {
    const { linkOrcamento, linkWhatsApp } = await import("../src/telas/Os");
    expect(linkOrcamento("tok123", "https://x.app/")).toBe("https://x.app/#/o/tok123");
    expect(linkWhatsApp("(62) 99999-0000", "oi")).toBe("https://wa.me/5562999990000?text=oi");
    expect(linkWhatsApp(null, "a b")).toBe("https://wa.me/?text=a%20b");
  });
});

describe("relatórios na tela", () => {
  it("períodos em Brasília e CSV para o Excel", async () => {
    const { intervalo, paraCsv } = await import("../src/telas/Relatorios");
    const agora = Date.UTC(2026, 10, 27, 15, 0); // 12h em Brasília
    expect(intervalo("hoje", agora)).toEqual({ de: Date.UTC(2026, 10, 27, 3), ate: agora });
    expect(intervalo("mes", agora).de).toBe(Date.UTC(2026, 10, 1, 3));
    expect(intervalo("mes_passado", agora)).toEqual({ de: Date.UTC(2026, 9, 1, 3), ate: Date.UTC(2026, 10, 1, 3) - 1 });
    expect(paraCsv(["a", "b"], [["x;y", 1], [null, 'diz "oi"']])).toBe('﻿a;b\r\n"x;y";1\r\n;"diz ""oi"""');
  });
});
