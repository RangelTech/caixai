import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

const AGORA = Date.UTC(2026, 11, 4, 12, 0);

// Regressão de 04/12: grade pública com serviço inválido dava 500; quem perde o horário no link nunca vê o agendamento do outro.
describe("link público da agenda: erros claros", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  let link: string;
  let corte: string;
  const req = async (m: string, c: string, corpo?: unknown, comToken = true) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", ...(comToken ? { authorization: `Bearer ${tk}` } : {}) }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const t = await r.text();
    return { status: r.status, json: t ? JSON.parse(t) : null };
  };
  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => AGORA });
    app = criarApp(a, { permiteCadastro: true });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Barbearia do Zé", nome: "Zé", email: "ze@b.com", senha: "senha-forte-1" }) })).json()).token;
    await req("PUT", "/v1/agenda/config", { intervalo_min: 30, antecedencia_min: 30 });
    corte = (await req("POST", "/v1/produtos", { descricao: "Corte", tipo: "servico", preco: 4500, duracao_min: 30, agenda_online: true, controla_estoque: false })).json.id;
    await req("POST", "/v1/agenda/profissionais", { nome: "Zé Navalha", jornada: { "1": [["09:00", "18:00"]] } });
    link = (await req("POST", "/v1/agenda/link", { ligado: true })).json.token;
  });
  afterAll(async () => a.fechar());

  it("serviço inválido na grade pública: 422, não 500", async () => {
    const r = await req("GET", `/v1/publico/agenda/${link}/livres?servico=undefined&dia=2026-12-07`, undefined, false);
    expect(r.status).toBe(422);
  });

  it("segundo cliente no mesmo horário recebe 'escolha outro', sem o nome de quem marcou", async () => {
    const vagas = (await req("GET", `/v1/publico/agenda/${link}/livres?servico=${corte}&dia=2026-12-07`, undefined, false)).json as { inicio: number }[];
    const v = vagas[0]!;
    expect((await req("POST", `/v1/publico/agenda/${link}/marcar`, { servico_id: corte, inicio: v.inicio, nome: "Carlos Primeiro", telefone: "62988880001" }, false)).status).toBe(201);
    const r2 = await req("POST", `/v1/publico/agenda/${link}/marcar`, { servico_id: corte, inicio: v.inicio, nome: "Davi Segundo", telefone: "62988880002" }, false);
    expect(r2.status).toBe(409);
    expect(r2.json.erro).toBe("horario_indisponivel");
    expect(JSON.stringify(r2.json)).not.toContain("Carlos");
  });
});
