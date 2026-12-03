import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

// Spec 78: ficha do cliente (prontuário/ficha do salão) separada da OS.
const AGORA = Date.UTC(2026, 10, 30, 10, 0); // segunda 30/11/2026, 07:00 em Brasília
const SEG = "2026-11-30";
const PDF = "data:application/pdf;base64,JVBERi0xLjQKJcTl8uXrCg==";
const FOTO = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=";

describe("ficha do cliente", () => {
  let a: Armazem;
  let app: AppCaixai;
  let dono: string;
  const tk: Record<string, string> = {};
  let limpeza: string;
  let dra: string;
  const req = async (m: string, c: string, corpo?: unknown, t: string | null = dono) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", ...(t ? { authorization: `Bearer ${t}` } : {}) }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const x = await r.text();
    let json: any = null; // eslint-disable-line @typescript-eslint/no-explicit-any
    try {
      json = x ? JSON.parse(x) : null;
    } catch {
      json = x;
    }
    return { status: r.status, json };
  };

  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => AGORA });
    app = criarApp(a, { permiteCadastro: true });
    dono = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Clínica Ficha", nome: "Dona", email: "dona@f.com", senha: "senha-forte-1" }) })).json()).token;
    const perfis = (await req("GET", "/v1/perfis")).json as { id: string; nome: string; telas: string[] }[];
    const loja = (await req("GET", "/v1/lojas")).json[0].id;
    expect(perfis.find((p) => p.nome === "Profissional")!.telas).toContain("ficha_clientes");
    const uid: Record<string, string> = {};
    for (const [k, perfil] of [["recepcao", "Recepção"], ["dra", "Profissional"]] as const) {
      uid[k] = (await req("POST", "/v1/usuarios", { nome: k === "dra" ? "Dra. Lia" : "Recepção", email: `${k}@f.com`, senha: "senha-forte-1", perfis: [perfis.find((p) => p.nome === perfil)!.id], lojas: [loja] })).json.id;
      tk[k] = (await (await app.request("/v1/sessoes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: `${k}@f.com`, senha: "senha-forte-1" }) })).json()).token;
    }
    limpeza = (await req("POST", "/v1/produtos", { descricao: "Limpeza", tipo: "servico", preco: 25000, duracao_min: 60, agenda_online: true })).json.id;
    dra = (await req("POST", "/v1/agenda/profissionais", { nome: "Dra. Lia", usuario_id: uid.dra, jornada: { "1": [["08:00", "18:00"]] } })).json.id;
  });
  afterAll(async () => a.fechar());

  it("sem ficha ligada, iniciar o atendimento continua abrindo OS; com a ficha, recusa a OS e abre a ficha criando o cliente", async () => {
    const g1 = (await req("POST", "/v1/agenda", { profissional_id: dra, servico_id: limpeza, dia: SEG, hora: "09:00", cliente_nome: "Paula Reis", telefone: "(62) 98888-0001" }, tk.recepcao)).json.id;
    expect((await req("POST", `/v1/agenda/${g1}/atender`)).json.erro).toBe("sem_ficha");
    expect((await req("PUT", "/v1/agenda/config", { ficha_modelo: "saude" })).status).toBe(200);
    expect((await req("GET", "/v1/agenda/config")).json.ficha_modelo).toBe("saude");
    const r = await req("POST", `/v1/agenda/${g1}/atender`, undefined, tk.recepcao);
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ agendamento_id: g1, ficha_modelo: "saude" });
    const cli = (await req("GET", `/v1/clientes?q=Paula`)).json[0];
    expect(cli).toMatchObject({ id: r.json.cliente_id, nome: "Paula Reis", telefone: "62988880001" });
    // a mesma pessoa marcando de novo cai no mesmo cadastro (pelo telefone)
    const g2 = (await req("POST", "/v1/agenda", { profissional_id: dra, servico_id: limpeza, dia: SEG, hora: "14:00", cliente_nome: "Paula", telefone: "62988880001" }, tk.recepcao)).json.id;
    expect((await req("POST", `/v1/agenda/${g2}/atender`, undefined, tk.recepcao)).json.cliente_id).toBe(r.json.cliente_id);
  });

  it("registro imutável e com autor; correção aponta o anterior; recepção vê visitas, não o conteúdo; leitura auditada", async () => {
    const cli = (await req("GET", `/v1/clientes?q=Paula`)).json[0].id;
    const g = (await req("GET", `/v1/fichas/${cli}`, undefined, tk.dra)).json.visitas[0].id;
    const reg = await req("POST", `/v1/fichas/${cli}/registros`, { texto: "Profilaxia completa. Gengivite leve no quadrante 3.", agendamento_id: g }, tk.dra);
    expect(reg.status).toBe(201);
    expect((await req("POST", `/v1/fichas/${cli}/registros`, { texto: "Correção: gengivite no quadrante 4.", substitui_id: reg.json.id }, tk.dra)).status).toBe(201);
    expect((await req("PATCH", `/v1/fichas/${cli}/registros/${reg.json.id}`, { texto: "x" }, tk.dra)).status).toBe(404);
    expect((await req("PUT", `/v1/fichas/${cli}`, { alertas: "Alergia a dipirona", preferencias: "Prefere horário da tarde" }, tk.dra)).status).toBe(200);
    const f = (await req("GET", `/v1/fichas/${cli}`, undefined, tk.dra)).json;
    expect(f.ficha).toMatchObject({ alertas: "Alergia a dipirona", preferencias: "Prefere horário da tarde" });
    expect(f.registros).toHaveLength(2);
    expect(f.registros[1]).toMatchObject({ tipo: "atendimento", autor: "Dra. Lia", profissional: "Dra. Lia" });
    expect(f.registros[0]).toMatchObject({ tipo: "correcao", substitui_id: reg.json.id });
    const rec = (await req("GET", `/v1/fichas/${cli}`, undefined, tk.recepcao)).json;
    expect(rec).toMatchObject({ pode_ler: false, registros: null, ficha: null });
    expect(rec.visitas.length).toBeGreaterThan(0);
    expect((await req("POST", `/v1/fichas/${cli}/registros`, { texto: "Recepção tentando" }, tk.recepcao)).status).toBe(403);
    const aud = await a.semTenant((tx) => tx.selectFrom("auditoria").select("acao").where("acao", "=", "ver_ficha").execute());
    expect(aud.length).toBeGreaterThanOrEqual(2);
  });

  it("anexos: PDF e foto; tipo errado e arquivo grande recusados; conteúdo só com a tela da ficha", async () => {
    const cli = (await req("GET", `/v1/clientes?q=Paula`)).json[0].id;
    const ex = await req("POST", `/v1/fichas/${cli}/anexos`, { nome: "Radiografia panorâmica.pdf", conteudo: PDF, legenda: "Panorâmica 11/2026" }, tk.dra);
    expect(ex.status).toBe(201);
    expect((await req("POST", `/v1/fichas/${cli}/anexos`, { nome: "Foto", conteudo: FOTO }, tk.dra)).status).toBe(201);
    expect((await req("POST", `/v1/fichas/${cli}/anexos`, { nome: "x.exe", conteudo: "data:application/x-msdownload;base64,AAAA" }, tk.dra)).status).toBe(422);
    expect((await req("POST", `/v1/fichas/${cli}/anexos`, { nome: "grande.pdf", conteudo: "data:application/pdf;base64," + "A".repeat(4_300_000) }, tk.dra)).status).toBe(422);
    expect((await req("GET", `/v1/fichas/anexos/${ex.json.id}`, undefined, tk.dra)).json).toMatchObject({ nome: "Radiografia panorâmica.pdf", mime: "application/pdf", conteudo: PDF });
    expect((await req("GET", `/v1/fichas/anexos/${ex.json.id}`, undefined, tk.recepcao)).status).toBe(403);
    expect((await req("GET", `/v1/fichas/${cli}`, undefined, tk.dra)).json.anexos).toHaveLength(2);
  });

  it("concluir e cobrar: gera a venda do serviço e fecha o horário; soma errada recusada; lista mostra a última visita", async () => {
    const cli = (await req("GET", `/v1/clientes?q=Paula`)).json[0].id;
    const g = (await req("GET", `/v1/fichas/${cli}`, undefined, tk.dra)).json.visitas.find((v: { inicio: number }) => v.inicio < AGORA + 5 * 3600_000).id;
    expect((await req("POST", `/v1/agenda/${g}/concluir`, { pagamentos: [{ forma: "pix", valor: 20000 }] }, tk.recepcao)).json.erro).toBe("valor_diferente");
    const r = await req("POST", `/v1/agenda/${g}/concluir`, { pagamentos: [{ forma: "pix", valor: 25000 }] }, tk.recepcao);
    expect(r.status).toBe(201);
    expect(r.json.venda_id).toBeTruthy();
    const f = (await req("GET", `/v1/fichas/${cli}`, undefined, tk.recepcao)).json;
    expect(f.visitas.find((v: { id: string }) => v.id === g)).toMatchObject({ status: "concluido", valor_pago: 25000 });
    const lista = (await req("GET", "/v1/fichas", undefined, tk.dra)).json as { id: string; visitas: number }[];
    expect(lista.find((x) => x.id === cli)!.visitas).toBeGreaterThan(0);
    // a recepção cobrou, mas no relatório por vendedor a venda é da profissional que atendeu
    const rel = (await req("GET", `/v1/relatorios/vendas?agrupar=operador&de=${AGORA - 86_400_000}&ate=${AGORA + 86_400_000}`)).json;
    expect(rel.linhas).toEqual([expect.objectContaining({ nome: "Dra. Lia", total: 25000 })]);
  });
});
