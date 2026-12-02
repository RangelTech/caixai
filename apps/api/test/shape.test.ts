import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

/** App Shape dos alunos (spec 76 §3): a mensalidade paga diz até quando o aluno usa o app. */
describe("Shape automático para a academia", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk: string;
  const agora = Date.UTC(2026, 11, 1, 15); // 01/12/2026
  const chamadas: { email?: string; whatsapp?: string; plano: string; ate: number; academia: string }[] = [];
  const shapeFalso = (async (_url: string, init?: RequestInit) => {
    if (new Headers(init?.headers).get("authorization") !== "Bearer tk-caixai") return new Response(JSON.stringify({ detail: "parceiro" }), { status: 401 });
    const b = JSON.parse(String(init!.body));
    chamadas.push(b);
    return new Response(JSON.stringify({ ok: true, usuario: 7, email: b.email ?? "w@x", plano: b.plano, ativo: b.ate * 1000 > agora, link: `https://shape.test/entrar/tk${chamadas.length}` }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  const req = async (m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk}`, "x-caixai-sincrono": "1" }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    return { status: r.status, json: await r.json().catch(() => null) };
  };
  const dia = (s: number) => new Date(s * 1000 - 3 * 3_600_000).toISOString().slice(0, 10);

  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => agora });
    app = criarApp(a, { permiteCadastro: true, shape: { url: "https://shape.test", token: "tk-caixai", fetch: shapeFalso } });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Academia Forte", nome: "Dono", email: "dono@acad.com", senha: "senha-forte-1" }) })).json()).token;
  });
  afterAll(async () => a.fechar());

  it("academia sem Shape ligado: matrícula não chama o Shape", async () => {
    const cli = (await req("POST", "/v1/clientes", { nome: "Sem App", email: "sem@x.com" })).json.id;
    expect((await req("POST", "/v1/recorrencias", { cliente_id: cli, descricao: "Plano", valor: 9900, dia_vencimento: 5, inicio: "2026-12-01" })).status).toBe(201);
    expect(chamadas).toHaveLength(0);
  });

  it("matrícula com e-mail: cria a conta no plano da academia até o vencimento + tolerância e guarda o link", async () => {
    expect((await req("PUT", "/v1/academia/shape", { ativo: true, plano: "elite" })).status).toBe(200);
    const cli = (await req("POST", "/v1/clientes", { nome: "Bia Atleta", email: "bia@x.com", telefone: "62999991234" })).json.id;
    const r = await req("POST", "/v1/recorrencias", { cliente_id: cli, descricao: "Plano mensal", valor: 9900, dia_vencimento: 5, inicio: "2026-12-01" });
    expect(r.status).toBe(201);
    expect(r.json.shape).toMatchObject({ enviados: 1, erros: [] });
    const c = chamadas.at(-1)!;
    expect(c).toMatchObject({ email: "bia@x.com", plano: "elite" });
    expect(dia(c.ate)).toBe("2026-12-10"); // vence 05/12 + 5 dias da catraca
    const lista = (await req("GET", "/v1/recorrencias")).json.recorrencias as { cliente: string; shape: number; shape_link: string | null }[];
    expect(lista.find((x) => x.cliente === "Bia Atleta")).toMatchObject({ shape: 1, shape_link: "https://shape.test/entrar/tk1" });
    // sem mudança, a rotina não chama de novo
    await app.shape.sincronizar();
    expect(chamadas).toHaveLength(1);
    // pagou a de dezembro: vale até o próximo vencimento (05/01) + 5
    await a.semTenant((tx) => tx.updateTable("titulo_receber").set({ status: "pago" }).where("cliente_id", "=", cli).execute());
    await app.shape.sincronizar();
    expect(chamadas).toHaveLength(2);
    expect(dia(chamadas[1]!.ate)).toBe("2027-01-10");
    // o painel cobra pelos alunos com o app
    expect((await req("GET", "/v1/academia/shape")).json).toMatchObject({ ativo: true, plano: "elite", com_app: 1, automatico: true });
  });

  it("só WhatsApp: a conta fica presa ao WhatsApp; sem contato, não dá para marcar", async () => {
    const cli = (await req("POST", "/v1/clientes", { nome: "Caio Zap", telefone: "(62) 98888-1111" })).json.id;
    expect((await req("POST", "/v1/recorrencias", { cliente_id: cli, descricao: "Plano", valor: 9900, dia_vencimento: 5, inicio: "2026-12-01" })).status).toBe(201);
    expect(chamadas.at(-1)!.whatsapp?.replace(/\D/g, "")).toBe("62988881111");
    expect(chamadas.at(-1)!.email).toBeUndefined();
    const mudo = (await req("POST", "/v1/clientes", { nome: "Sem Contato" })).json.id;
    const r = await req("POST", "/v1/recorrencias", { cliente_id: mudo, descricao: "Plano", valor: 9900, dia_vencimento: 5, inicio: "2026-12-01", shape: true });
    expect(r.status).toBe(422);
    expect(r.json.erro).toBe("shape_sem_contato");
  });

  it("editar a mensalidade: reajuste muda as cobranças em aberto, não as pagas", async () => {
    const cli = (await req("POST", "/v1/clientes", { nome: "Reajuste", email: "re@x.com" })).json.id;
    const id = (await req("POST", "/v1/recorrencias", { cliente_id: cli, descricao: "Plano", valor: 9900, dia_vencimento: 5, inicio: "2026-12-01", forma: "crediario" })).json.id;
    const r = await req("PATCH", `/v1/recorrencias/${id}`, { valor: 12990, descricao: "Plano reajustado" });
    expect(r.json).toMatchObject({ ok: true, cobrancas_ajustadas: 1 });
    const lista = (await req("GET", "/v1/recorrencias")).json.recorrencias as { id: string; valor: number; descricao: string }[];
    expect(lista.find((x) => x.id === id)).toMatchObject({ valor: 12990, descricao: "Plano reajustado" });
    const t = await a.semTenant((tx) => tx.selectFrom("titulo_receber").select(["valor"]).where("origem_id", "=", id).execute());
    expect(t.every((x) => x.valor === 12990)).toBe(true);
    expect((await req("PATCH", `/v1/recorrencias/${id}`, { valor: -1 })).status).toBe(422);
  });

  it("desmarcar ou cancelar revoga na hora; reenviar manda o link de novo", async () => {
    const cli = (await req("POST", "/v1/clientes", { nome: "Duda", email: "duda@x.com" })).json.id;
    const id = (await req("POST", "/v1/recorrencias", { cliente_id: cli, descricao: "Plano", valor: 9900, dia_vencimento: 5, inicio: "2026-12-01" })).json.id;
    const n = chamadas.length;
    expect((await req("POST", `/v1/recorrencias/${id}/shape`, { acao: "reenviar" })).json).toMatchObject({ enviados: 1 });
    expect(chamadas).toHaveLength(n + 1);
    await req("POST", `/v1/recorrencias/${id}/shape`, { acao: "desligar" });
    expect(chamadas.at(-1)!.ate * 1000).toBeLessThan(agora);
    await req("POST", `/v1/recorrencias/${id}/shape`, { acao: "ligar" });
    expect(chamadas.at(-1)!.ate * 1000).toBeGreaterThan(agora);
    await req("POST", `/v1/recorrencias/${id}/cancelar`);
    await app.shape.sincronizar();
    expect(chamadas.at(-1)!.ate * 1000).toBeLessThan(agora);
    const k = chamadas.length;
    await app.shape.sincronizar(); // já revogado: não repete
    expect(chamadas).toHaveLength(k);
  });
});
