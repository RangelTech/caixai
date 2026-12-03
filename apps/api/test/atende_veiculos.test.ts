import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai, type MensagemModelo, type ModeloIa } from "../src/index.js";

describe("IA do atendimento na revenda: estoque de veículos (spec 79 §6)", () => {
  let a: Armazem;
  let app: AppCaixai;
  let dono: string;
  const vistos: MensagemModelo[][] = [];
  let args = '{"preco_max":140000,"cambio":"Automático"}';
  const ia: ModeloIa = {
    async *responder(msgs, _s, ferr) {
      vistos.push(msgs);
      if (ferr && !msgs.some((m) => m.role === "tool")) yield { id: "c1", nome: "estoque_de_veiculos", argumentos: args };
      else yield "ok";
    },
  };
  const req = async (m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${dono}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const x = await r.text();
    return { status: r.status, json: x ? JSON.parse(x) : null };
  };
  const base = { combustivel: "Flex", km: 38500, portas: 4, situacao: "seminovo", cor: "Prata", opcionais: ["Câmera de ré"] };
  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem" });
    app = criarApp(a, { permiteCadastro: true, ia });
    dono = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Revenda", nome: "Dono", email: "d@r.com", senha: "senha-forte-1" }) })).json()).token;
    expect((await req("POST", "/v1/veiculos", { ...base, marca: "Toyota", modelo: "Corolla Cross", versao: "XRE", ano_fabricacao: 2022, ano_modelo: 2022, cambio: "Automático", placa: "RTX4F22", preco: 13990000, preco_minimo: 13400000 })).status).toBe(201);
    expect((await req("POST", "/v1/veiculos", { ...base, marca: "Jeep", modelo: "Compass", versao: "Limited", ano_fabricacao: 2021, ano_modelo: 2021, cambio: "Automático", placa: "JPC2B21", preco: 15990000 })).status).toBe(201);
    expect((await req("POST", "/v1/veiculos", { ...base, marca: "Fiat", modelo: "Strada", versao: "Volcano", ano_fabricacao: 2022, ano_modelo: 2023, cambio: "Manual", placa: "FST3C33", preco: 9490000 })).status).toBe(201);
  });
  afterAll(async () => a.fechar());

  it("filtra por preço e câmbio, sem placa nem preço mínimo", async () => {
    expect((await req("POST", "/v1/atendimento/testar", { mensagens: [{ de: "cliente", texto: "tem SUV automático até 140 mil?" }] })).status).toBe(200);
    const tool = vistos.at(-1)!.find((m) => m.role === "tool")!;
    const lista = JSON.parse(String(tool.content));
    expect(lista.map((v: { veiculo: string }) => v.veiculo)).toEqual(["Toyota Corolla Cross XRE"]);
    expect(lista[0]).toMatchObject({ preco: "R$ 139.900,00", cambio: "Automático" });
    expect(String(tool.content)).not.toContain("RTX4F22");
    expect(String(tool.content)).not.toContain("134");
  });
});
