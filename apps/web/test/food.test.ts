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
