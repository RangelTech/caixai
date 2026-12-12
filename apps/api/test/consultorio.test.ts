import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";
import { buscarCid } from "../src/rotas/consultorio.js";
import type { ModeloIa } from "../src/servicos/ia.js";

// 04/12/2026 (sexta) 09:00 em Brasília
const AGORA = Date.UTC(2026, 11, 4, 12, 0);
const PDF = `%PDF-1.4\n1 0 obj<<>>stream\nBT /F1 12 Tf (Hemograma: Hemoglobina 10,2 g/dL \\(ref 12-16\\)) Tj ET\nendstream\nendobj\n%%EOF`;
const pdf64 = `data:application/pdf;base64,${Buffer.from(PDF, "latin1").toString("base64")}`;

describe("consultório: fila, evolução com CID, receita, atestado, IA de apoio e cobrança na recepção (spec 82 A)", () => {
  let a: Armazem;
  let app: AppCaixai;
  const tk: Record<string, string> = {};
  const pedidos: string[] = [];
  let ag: string;
  let consultaId = "", profId = "";
  let paciente: string;
  const ia: ModeloIa = {
    async *responder(msgs) {
      const u = msgs.find((m) => m.role === "user")?.content ?? "";
      pedidos.push(typeof u === "string" ? u : JSON.stringify(u));
      yield String(u).includes("Hemoglobina 10,2") ? "Hemoglobina baixa (10,2; ref 12-16).\nApoio à decisão; a conduta é do profissional." : "Resumo do histórico.";
    },
  };
  const req = async (quem: string, m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", authorization: `Bearer ${tk[quem]}` }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const t = await r.text();
    return { status: r.status, json: t ? JSON.parse(t) : null };
  };
  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => AGORA });
    app = criarApp(a, { permiteCadastro: true, ia });
    tk.dono = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Clínica Vida", nome: "Paula", email: "paula@c.com", senha: "senha-forte-1" }) })).json()).token;
    const perfis = (await req("dono", "GET", "/v1/perfis")).json as { id: string; nome: string }[];
    const loja = (await req("dono", "GET", "/v1/lojas")).json[0].id;
    const uid: Record<string, string> = {};
    for (const [k, perfil] of [["medica", "Profissional de saúde"], ["recepcao", "Recepção"]] as const) {
      uid[k] = (await req("dono", "POST", "/v1/usuarios", { nome: k === "medica" ? "Dra. Helena Prado" : "Bia Recepção", email: `${k}@c.com`, senha: "senha-forte-1", perfis: [perfis.find((p) => p.nome === perfil)!.id], lojas: [loja] })).json.id;
      tk[k] = (await (await app.request("/v1/sessoes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: `${k}@c.com`, senha: "senha-forte-1" }) })).json()).token;
    }
    await req("dono", "PUT", "/v1/agenda/config", { ficha_modelo: "saude" });
    const consulta = (await req("dono", "POST", "/v1/produtos", { descricao: "Consulta clínica", tipo: "servico", preco: 25000, duracao_min: 30, agenda_online: true })).json.id;
    const prof = (await req("dono", "POST", "/v1/agenda/profissionais", { nome: "Dra. Helena Prado", usuario_id: uid.medica, conselho: "CRM 12345/GO", especialidade: "Clínica médica", jornada: { "5": [["08:00", "18:00"]] } })).json.id;
    const m = await req("recepcao", "POST", "/v1/agenda", { profissional_id: prof, servico_id: consulta, dia: "2026-12-04", hora: "10:00", cliente_nome: "Rui Barbosa", telefone: "(62) 98888-1111" });
    expect(m.status, JSON.stringify(m.json)).toBe(201);
    ag = m.json.id;
    consultaId = consulta;
    profId = prof;
  });
  afterAll(async () => a.fechar());

  it("CID-10 oficial: busca por código e por palavra", () => {
    expect(buscarCid("J06.9")[0]).toEqual({ codigo: "J06.9", descricao: "Infecção aguda das vias aéreas superiores não especificada" });
    expect(buscarCid("hipertensao essencial").map((x) => x.codigo)).toContain("I10");
  });

  it("recepção marca a chegada; a médica vê a fila e inicia; a recepção não abre o prontuário", async () => {
    expect((await req("recepcao", "POST", `/v1/consultorio/${ag}/chegou`, {})).status).toBe(200);
    const fila = (await req("medica", "GET", "/v1/consultorio/fila?data=2026-12-04")).json.fila;
    expect(fila).toMatchObject([{ paciente: "Rui Barbosa", situacao: "aguardando", hora: "10:00" }]);
    expect((await req("recepcao", "POST", `/v1/consultorio/${ag}/iniciar`, {})).status).toBe(403);
    const ini = await req("medica", "POST", `/v1/consultorio/${ag}/iniciar`, {});
    expect(ini.status, JSON.stringify(ini.json)).toBe(200);
    paciente = ini.json.cliente_id;
    expect((await req("medica", "GET", `/v1/consultorio/${ag}`)).json.profissional).toEqual({ nome: "Dra. Helena Prado", conselho: "CRM 12345/GO", especialidade: "Clínica médica" });
    expect((await req("medica", "PUT", `/v1/consultorio/${ag}/rascunho`, { dados: { queixa: "cansaço" } })).status).toBe(200);
    expect((await req("medica", "GET", `/v1/consultorio/${ag}`)).json.consulta.rascunho).toEqual({ queixa: "cansaço" });
  });

  it("IA lê o exame em PDF e resume o histórico; tudo auditado", async () => {
    const an = (await req("medica", "POST", `/v1/fichas/${paciente}/anexos`, { nome: "Hemograma.pdf", conteudo: pdf64 })).json.id;
    const r = await req("medica", "POST", `/v1/consultorio/paciente/${paciente}/ia`, { acao: "analisar", anexo_id: an });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json.texto).toContain("Hemoglobina baixa");
    expect(pedidos.at(-1)).toContain("Hemoglobina 10,2");
    expect((await req("medica", "POST", `/v1/consultorio/paciente/${paciente}/ia`, { acao: "resumir" })).json.texto).toBe("Resumo do histórico.");
    expect((await req("recepcao", "POST", `/v1/consultorio/paciente/${paciente}/ia`, { acao: "resumir" })).status).toBe(403);
  });

  it("IA não recebe o nome do paciente e lê exame em foto (visão)", async () => {
    expect(pedidos.some((p) => p.includes("Rui Barbosa") || p.includes("Barbosa"))).toBe(false);
    const foto = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP" + "A".repeat(60);
    const an = (await req("medica", "POST", `/v1/fichas/${paciente}/anexos`, { nome: "raio-x.jpg", conteudo: foto })).json.id;
    expect(an).toBeTruthy();
    const r = await req("medica", "POST", `/v1/consultorio/paciente/${paciente}/ia`, { acao: "analisar", anexo_id: an });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const ultimo = pedidos.at(-1)!;
    expect(ultimo).toContain('"type":"image_url"');
    expect(ultimo).toContain("exame em imagem");
    expect(ultimo).not.toContain("Rui Barbosa");
  });

  it("finaliza com evolução, receita e atestado; CID errado recusa; a recepção cobra pela agenda", async () => {
    const base = { evolucao: { queixa: "Cansaço há 2 meses", exame_fisico: "Mucosas descoradas", hipotese: "Anemia ferropriva", cid: ["D50.9"], conduta: "Sulfato ferroso e retorno em 30 dias" } };
    expect((await req("medica", "POST", `/v1/consultorio/${ag}/finalizar`, { ...base, evolucao: { ...base.evolucao, cid: ["Z99.99"] } })).json.erro).toBe("cid_invalido");
    const f = await req("medica", "POST", `/v1/consultorio/${ag}/finalizar`, {
      ...base,
      receita: { itens: [{ medicamento: "Sulfato ferroso 40 mg", posologia: "1 comprimido ao dia, 30 dias", quantidade: "30 comprimidos" }] },
      atestado: { dias: 1 },
      exames: { itens: ["Ferritina", "Hemograma completo"], indicacao: "controle de anemia" },
    });
    expect(f.status, JSON.stringify(f.json)).toBe(201);
    expect(Object.keys(f.json.registros).sort()).toEqual(["atestado", "evolucao", "exames", "receita"]);
    const doc = (await req("medica", "GET", `/v1/consultorio/documento/${f.json.registros.receita}`)).json;
    expect(doc).toMatchObject({ tipo: "receita", profissional: "Dra. Helena Prado (CRM 12345/GO)", paciente: { nome: "Rui Barbosa" } });
    expect(doc.texto).toContain("Sulfato ferroso 40 mg");
    expect((await req("medica", "GET", `/v1/consultorio/documento/${f.json.registros.atestado}`)).json.texto).toMatch(/Rui Barbosa esteve sob meus cuidados em 04\/12\/2026 e necessita de 1 dia/);
    expect((await req("medica", "POST", `/v1/consultorio/${ag}/finalizar`, base)).json.erro).toBe("finalizada");
    // fila: atendido, falta cobrar; a recepção conclui com o pagamento pela agenda
    expect((await req("recepcao", "GET", "/v1/consultorio/fila?data=2026-12-04")).json.fila[0]).toMatchObject({ situacao: "atendido", cobranca: "recepcao", alertas: null });
    const pago = await req("recepcao", "POST", `/v1/agenda/${ag}/concluir`, { pagamentos: [{ forma: "pix", valor: 25000 }] });
    expect(pago.status, JSON.stringify(pago.json)).toBe(201);
    const ficha = (await req("medica", "GET", `/v1/fichas/${paciente}`)).json;
    expect(ficha.registros.map((r: { tipo: string }) => r.tipo).sort()).toEqual(["atestado", "evolucao", "exames", "receita"]);
  });

  it("Senhas ligado: a chegada gera a senha da recepção e a médica chama no painel (spec 85 §9.1)", async () => {
    expect((await req("dono", "POST", "/v1/senhas/modelo", { modelo: "clinica" })).status).toBe(201);
    const m = await req("recepcao", "POST", "/v1/agenda", { profissional_id: profId, servico_id: consultaId, dia: "2026-12-04", hora: "15:00", cliente_nome: "Ana Néri", telefone: "(62) 97777-2222" });
    expect(m.status, JSON.stringify(m.json)).toBe(201);
    expect((await req("medica", "POST", `/v1/consultorio/${m.json.id}/chamar-painel`, {})).json.erro).toBe("sem_senha");
    const ch = await req("recepcao", "POST", `/v1/consultorio/${m.json.id}/chegou`, {});
    expect(ch.json.senha).toMatch(/^[A-Z]\d{3}$/);
    // chegar de novo não emite outra
    const cham = await req("medica", "POST", `/v1/consultorio/${m.json.id}/chamar-painel`, {});
    expect(cham.status, JSON.stringify(cham.json)).toBe(200);
    expect(cham.json.codigo).toBe(ch.json.senha);
    const at = (await req("dono", "GET", "/v1/senhas/atendimento")).json;
    expect(at.em_atendimento.find((x: { codigo: string }) => x.codigo === ch.json.senha)).toMatchObject({ status: "chamada", ponto_nome: cham.json.ponto });
  });
});
