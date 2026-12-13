// Banco do aparelho (spec 97 §4): o que gera token aleatório (login, troca de garçom pelo PIN, ativação) só responde
// depois de salvar a cópia; refeito pelo diário daria outro token e o app cairia na tela de Entrar (T4, 13/12).
import { describe, expect, it } from "vitest";
import { abrirAparelho, type Guarda, type ItemDiario } from "../src/aparelho.js";

function guardaEmMemoria() {
  let copia: Blob | null = null;
  let marca = 0;
  let diario: ItemDiario[] = [];
  const g: Guarda & { copias: number; diarioAgora: () => ItemDiario[] } = {
    copias: 0,
    diarioAgora: () => diario,
    lerCopia: async () => copia,
    gravarCopia: async (c, m) => ((copia = c), (marca = m), g.copias++),
    marcador: async () => marca,
    anotar: async (i) => void diario.push(i),
    diario: async () => diario,
    zerarDiario: async (ate) => void (diario = diario.filter((i) => i.seq > ate)),
    apagarTudo: async () => ((copia = null), (diario = [])),
  };
  return g;
}

const pgFalso = () => ({ waitReady: Promise.resolve(), exec: async () => undefined, dumpDataDir: async () => new Blob([new Uint8Array([0x1f, 0x8b, 1])]), close: async () => undefined });
const appFalso = () => ({ request: async () => new Response(JSON.stringify({ token: crypto.randomUUID() }), { status: 201, headers: { "content-type": "application/json" } }) });

describe("aparelho: token aleatório só sai depois da cópia salva", async () => {
  for (const caminho of ["/v1/sessoes", "/v1/sessoes/pin", "/local/ativar"]) {
    it(`POST ${caminho}`, async () => {
      const g = guardaEmMemoria();
      const ap = await abrirAparelho({ guarda: g, abrirPg: async () => pgFalso(), ddl: [], copiaInicial: async () => new Blob([new Uint8Array([0x1f, 0x8b, 0])]), montarApp: appFalso, esperaCopiaMs: 60_000 });
      const antes = g.copias;
      const r = await ap.request(caminho, { method: "POST", body: "{}" });
      expect(r.status).toBe(201);
      expect(g.copias).toBe(antes + 1);
      expect(g.diarioAgora()).toEqual([]);
    });
  }

  it("gravação comum responde na hora (a cópia sai depois, em segundo plano)", async () => {
    const g = guardaEmMemoria();
    const ap = await abrirAparelho({ guarda: g, abrirPg: async () => pgFalso(), ddl: [], copiaInicial: async () => new Blob([new Uint8Array([0x1f, 0x8b, 0])]), montarApp: appFalso, esperaCopiaMs: 60_000 });
    const antes = g.copias;
    await ap.request("/v1/mesas/x/itens", { method: "POST", body: "{}" });
    expect(g.copias).toBe(antes);
    expect(g.diarioAgora()).toHaveLength(1);
  });
});
