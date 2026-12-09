import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";
import { lerResposta } from "../src/rotas/reparador.js";
import type { MensagemModelo, ModeloIa } from "../src/servicos/ia.js";

let a: Armazem;
let app: AppCaixai;
const tk: Record<string, string> = {};
const recebido: MensagemModelo[][] = [];
const ia: ModeloIa = {
  async *responder(msgs) {
    recebido.push(msgs);
    yield 'Segue: {"causas":[{"causa":"Vela de ignição gasta","chance":"alta"},{"causa":"Bobina com falha","chance":"média"}],"testes":["Trocar a vela de cilindro e ver se a falha acompanha"],"passos":["Retirar as velas","Conferir a folga"],"pecas":[{"nome":"Vela de ignição","quantidade":4}],"tempo":"40 min","cuidados":["Torque: conferir no manual"],"fonte":"geral"}';
  },
};
const req = async (quem: string, m: string, c: string, corpo?: unknown) => {
  const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk[quem]}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
  const t = await r.text();
  return { status: r.status, json: t ? JSON.parse(t) : null };
};
const FOTO = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP" + "A".repeat(40);

beforeAll(async () => {
  a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem" });
  app = criarApp(a, { permiteCadastro: true, ia });
  tk.dono = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Oficina do Zé", nome: "Zé", email: "ze@of.com", senha: "senha-forte-1" }) })).json()).token;
  const perfis = (await req("dono", "GET", "/v1/perfis")).json as { id: string; nome: string }[];
  const loja = (await req("dono", "GET", "/v1/lojas")).json[0].id;
  for (const [k, perfil] of [["mecanico", "Técnico"], ["caixa", "Caixa"]] as const) {
    await req("dono", "POST", "/v1/usuarios", { nome: k, email: `${k}@of.com`, senha: "senha-forte-1", perfis: [perfis.find((p) => p.nome === perfil)!.id], lojas: [loja] });
    tk[k] = (await (await app.request("/v1/sessoes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: `${k}@of.com`, senha: "senha-forte-1" }) })).json()).token;
  }
  await req("dono", "POST", "/v1/produtos", { descricao: "Vela de Ignição NGK BKR6E", unidade: "UN", preco: 3500, custo: 2000, ncm: "85111000" });
});
afterAll(async () => {
  await a.fechar();
});

describe("assistente do reparador (spec 90 §3)", () => {
  let os1 = "";
  it("a OS guarda o veículo (placa normalizada, ano, motor, km)", async () => {
    const r = await req("mecanico", "POST", "/v1/os", { cliente_nome: "Carlos", equipamento: "Gol", marca_modelo: "VW Gol 1.6", placa: "abc-1d23", veiculo_ano: "2015", veiculo_motor: "1.6 MSI", km: "98000", defeito: "Falhando em marcha lenta" });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    os1 = r.json.id;
    expect(r.json).toMatchObject({ placa: "ABC1D23", veiculo_ano: "2015", km: "98000" });
    await req("mecanico", "PATCH", `/v1/os/${os1}`, { laudo: "Trocado filtro de ar" });
  });
  it("a placa puxa o histórico do carro", async () => {
    const r = await req("mecanico", "GET", "/v1/reparador/historico?placa=ABC1D23");
    expect(r.json.servicos).toHaveLength(1);
    expect(r.json.veiculo).toMatchObject({ modelo: "VW Gol 1.6", ano: "2015" });
  });
  it("pergunta com foto: o modelo recebe a foto, o carro e o histórico; a resposta vem estruturada", async () => {
    const r = await req("mecanico", "POST", "/v1/reparador/perguntar", { os_id: os1, pergunta: "Carro morrendo em marcha lenta, o que pode ser?", fotos: [FOTO] });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const msgs = recebido.at(-1)!;
    const user = msgs.find((m) => m.role === "user")!;
    expect(Array.isArray(user.content)).toBe(true);
    const partes = user.content as { type: string; text?: string }[];
    expect(partes.some((p) => p.type === "image_url")).toBe(true);
    const txt = partes.find((p) => p.type === "text")!.text!;
    expect(txt).toContain("VW Gol 1.6");
    expect(txt).toContain("ABC1D23");
    expect(txt).toContain("Trocado filtro de ar");
    expect(txt).toContain("Base de manutenção: nada encontrado");
    expect(r.json.sem_base).toBe(true);
    expect(r.json.resposta.causas[0]).toEqual({ causa: "Vela de ignição gasta", chance: "alta" });
    expect(r.json.resposta.fonte).toBe("geral");
  });
  it("as peças sugeridas são conferidas no estoque", async () => {
    const r = await req("mecanico", "POST", "/v1/reparador/perguntar", { os_id: os1, pergunta: "Quais peças trocar?" });
    expect(r.json.resposta.pecas[0]).toMatchObject({ nome: "Vela de ignição", quantidade: 4, produto: { descricao: "Vela de Ignição NGK BKR6E" } });
  });
  it("quem não tem a tela (caixa) não usa o assistente", async () => {
    expect((await req("caixa", "POST", "/v1/reparador/perguntar", { pergunta: "teste de acesso" })).status).toBe(403);
  });
  it("resposta sem JSON não quebra", () => {
    expect(lerResposta("sem json aqui")).toBeNull();
    expect(lerResposta('{"causas":[],"pecas":[{"nome":"Óleo","quantidade":"x"}]}')?.pecas[0]?.quantidade).toBe(1);
  });
});
