import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";
import { executarAcao } from "../src/servicos/acoes.js";

// 04/12/2026 09:00 em Brasília
const AGORA = Date.UTC(2026, 11, 4, 12, 0);
const FOTO = `data:image/jpeg;base64,${Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from("foto-de-teste-jpeg")]).toString("base64")}`;
const ASSINATURA = `data:image/png;base64,${Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("assinatura-de-teste")]).toString("base64")}`;
const end = { logradouro: "Rua 10", numero: "250", bairro: "Setor Oeste", cidade: "Goiânia", uf: "GO", referencia: "portão azul" };

describe("técnico em campo: chamado, despacho, passo a passo, evidências, cobrança e acompanhamento (spec 81 itens 85 a 95)", () => {
  let a: Armazem;
  let app: AppCaixai;
  const tk: Record<string, string> = {};
  const uid: Record<string, string> = {};
  /** avisos ao cliente ficam na linha do tempo da OS (sem WhatsApp ligado no teste: "aviso_cliente_falhou") */
  const avisos = async (os: string) => ((await req("suporte", "GET", `/v1/campo/os/${os}`)).json.eventos as { etapa: string; obs: string }[]).filter((x) => x.etapa.startsWith("aviso_cliente")).map((x) => x.obs);
  let loja: string;
  let tipo: string;
  let visita: string;
  let os1: string;
  let token: string;
  const req = async (quem: string, m: string, c: string, corpo?: unknown) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", ...(quem ? { authorization: `Bearer ${tk[quem]}` } : {}) }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const t = await r.text();
    return { status: r.status, json: t ? JSON.parse(t) : null };
  };
  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem", agora: () => AGORA });
    app = criarApp(a, { permiteCadastro: true });
    tk.dono = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Fibra Rápida Telecom", nome: "Rita", email: "rita@f.com", senha: "senha-forte-1" }) })).json()).token;
    const perfis = (await req("dono", "GET", "/v1/perfis")).json as { id: string; nome: string }[];
    loja = (await req("dono", "GET", "/v1/lojas")).json[0].id;
    for (const [k, perfil] of [["suporte", "Despacho / Suporte"], ["joao", "Técnico de campo"], ["pedro", "Técnico de campo"]] as const) {
      uid[k] = (await req("dono", "POST", "/v1/usuarios", { nome: k === "joao" ? "João Técnico" : k === "pedro" ? "Pedro Técnico" : "Suporte", email: `${k}@f.com`, senha: "senha-forte-1", perfis: [perfis.find((p) => p.nome === perfil)!.id], lojas: [loja] })).json.id;
      tk[k] = (await (await app.request("/v1/sessoes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: `${k}@f.com`, senha: "senha-forte-1" }) })).json()).token;
    }
    visita = (await req("dono", "POST", "/v1/produtos", { descricao: "Visita técnica", tipo: "servico", preco: 8000 })).json.id;
  });
  afterAll(async () => a.fechar());

  it("suporte cadastra o tipo com evidências e abre o chamado; o cliente recebe a marcação; conflito de horário avisa", async () => {
    tipo = (await req("suporte", "POST", "/v1/campo/tipos", { nome: "Sem sinal na fibra", exigencias: { fotos_antes: true, fotos_depois: true, serial: true, medicoes: ["Potência (dBm)"], checklist: ["Testei a navegação"], assinatura: true } })).json.id;
    expect((await req("suporte", "GET", "/v1/campo/tecnicos")).json.map((t: { nome: string }) => t.nome)).toEqual(["João Técnico", "Pedro Técnico"]);
    const r = await req("suporte", "POST", "/v1/campo/chamados", { cliente_nome: "Marcos Lima", telefone: "62999990001", contrato: "FIB-1020", endereco: end, problema: "Internet caiu desde ontem", tipo_id: tipo, data: "2026-12-04", janela_ini: "10:00", janela_fim: "12:00", tecnico_id: uid.joao, itens: [{ produto_id: visita }] });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    os1 = r.json.id;
    token = r.json.token;
    expect((await avisos(os1)).at(-1)).toMatch(/Marcos! .*04\/12\/2026, das 10:00 às 12:00/);
    const ch = await req("suporte", "POST", "/v1/campo/chamados", { cliente_nome: "Ana", endereco: end, problema: "Lentidão", data: "2026-12-04", janela_ini: "11:00", janela_fim: "13:00", tecnico_id: uid.joao });
    expect(ch.status).toBe(409);
    expect(ch.json.erro).toBe("conflito_horario");
    // sugestão: o Pedro está livre
    expect((await req("suporte", "GET", "/v1/campo/sugestao?data=2026-12-04&janela_ini=11:00&janela_fim=13:00")).json.map((t: { nome: string }) => t.nome)).toEqual(["Pedro Técnico"]);
    const sem = await req("suporte", "POST", "/v1/campo/chamados", { cliente_nome: "Ana", endereco: end, problema: "Lentidão", cobranca: "nao_cobrar", cobranca_motivo: "contrato" });
    expect(sem.status).toBe(201);
    const d = (await req("suporte", "GET", "/v1/campo/despacho?data=2026-12-04")).json;
    expect(d.os).toHaveLength(1);
    expect(d.fila.map((x: { cliente_nome: string }) => x.cliente_nome)).toEqual(["Ana"]);
  });

  it("técnico vê só a agenda dele; o outro técnico não abre a OS", async () => {
    expect((await req("joao", "GET", "/v1/campo/agenda?data=2026-12-04")).json.os.map((x: { id: string }) => x.id)).toEqual([os1]);
    expect((await req("pedro", "GET", "/v1/campo/agenda?data=2026-12-04")).json.os).toEqual([]);
    expect((await req("pedro", "GET", `/v1/campo/os/${os1}`)).status).toBe(403);
    expect((await req("joao", "GET", "/v1/campo/despacho")).status).toBe(403);
  });

  it("aceitar, a caminho (avisa o cliente), cheguei com GPS; sem evidências não conclui; com tudo, cobra Pix e vira venda", async () => {
    expect((await req("joao", "POST", `/v1/campo/os/${os1}/etapa`, { etapa: "cheguei" })).status).toBe(409);
    await req("joao", "POST", `/v1/campo/os/${os1}/etapa`, { etapa: "aceitar" });
    await req("joao", "POST", `/v1/campo/os/${os1}/etapa`, { etapa: "a_caminho", lat: -16.68, lng: -49.26 });
    expect((await avisos(os1)).at(-1)).toMatch(/João está a caminho/);
    const ch = (await req("joao", "POST", `/v1/campo/os/${os1}/etapa`, { etapa: "cheguei", lat: -16.6869, lng: -49.2648 })).json;
    expect(ch).toMatchObject({ etapa: "no_local", status: "execucao", visitas: 1 });
    expect(ch.faltando).toEqual(["foto de antes", "foto de depois", "foto do equipamento/serial", "medição: Potência (dBm)", "checklist: Testei a navegação"]);
    const sem = await req("joao", "POST", `/v1/campo/os/${os1}/concluir`, { assinatura: ASSINATURA, assinatura_nome: "Marcos Lima", pagamentos: [{ forma: "pix", valor: 8000 }] });
    expect(sem.json.erro).toBe("faltam_evidencias");
    for (const t of ["antes", "depois", "equipamento"]) await req("joao", "POST", `/v1/campo/os/${os1}/fotos`, { tipo: t, imagem: FOTO, lat: -16.6869, lng: -49.2648 });
    const reg = (await req("joao", "PUT", `/v1/campo/os/${os1}/registro`, { diagnostico: "Conector sujo na caixa", laudo: "Limpei e refiz a emenda", medicoes: { "Potência (dBm)": "-19,5" }, checklist: { "Testei a navegação": true } })).json;
    expect(reg.faltando).toEqual([]);
    expect((await req("joao", "POST", `/v1/campo/os/${os1}/concluir`, { pagamentos: [{ forma: "pix", valor: 8000 }] })).json.erro).toBe("falta_assinatura");
    const fim = await req("joao", "POST", `/v1/campo/os/${os1}/concluir`, { assinatura: ASSINATURA, assinatura_nome: "Marcos Lima", assinatura_doc: "123", pagamentos: [{ forma: "pix", valor: 8000 }], lat: -16.6869, lng: -49.2648 });
    expect(fim.status, JSON.stringify(fim.json)).toBe(201);
    expect(fim.json).toMatchObject({ etapa: "concluida", status: "entregue", total: 8000 });
    expect(fim.json.venda_id).toBeTruthy();
    expect((await avisos(os1)).at(-1)).toMatch(/concluído \(R\$ 80,00\)/);
  });

  it("não atendida volta para a fila; cliente acompanha e avalia; relatório por técnico", async () => {
    const ana = (await req("suporte", "GET", "/v1/campo/despacho")).json.fila[0].id;
    await req("suporte", "PATCH", `/v1/campo/os/${ana}`, { tecnico_id: uid.pedro, data: "2026-12-04", janela_ini: "14:00", janela_fim: "16:00" });
    await req("pedro", "POST", `/v1/campo/os/${ana}/etapa`, { etapa: "a_caminho" });
    expect((await req("pedro", "POST", `/v1/campo/os/${ana}/nao-atendida`, { motivo: "cliente_ausente", obs: "ninguém atendeu" })).json.etapa).toBe("nao_atendida");
    expect((await req("suporte", "GET", "/v1/campo/despacho")).json.fila.map((x: { id: string }) => x.id)).toEqual([ana]);
    // cliente final
    const pub = (await req("", "GET", `/v1/publico/campo/${token}`)).json;
    expect(pub).toMatchObject({ empresa: expect.any(String), etapa: "concluida", tecnico: "João", feito: "Limpei e refiz a emenda" });
    expect(pub.fotos).toHaveLength(2);
    expect((await req("", "POST", `/v1/publico/campo/${token}/avaliacao`, { nota: 5, comentario: "rápido" })).status).toBe(200);
    expect((await req("", "POST", `/v1/publico/campo/${token}/avaliacao`, { nota: 4 })).json.erro).toBe("ja_avaliou");
    const rel = (await req("suporte", "GET", "/v1/campo/relatorio?de=2026-12-01&ate=2026-12-31")).json;
    const joao = rel.tecnicos.find((t: { tecnico: string }) => t.tecnico === "João Técnico");
    expect(joao).toMatchObject({ os: 1, concluidas: 1, primeira_visita_pct: 100, valor_cobrado: 8000, avaliacao_media: 5 });
    expect(rel.tecnicos.find((t: { tecnico: string }) => t.tecnico === "Pedro Técnico")).toMatchObject({ nao_atendidas: 1 });
    expect(rel.nao_atendidas_por_motivo).toEqual({ cliente_ausente: 1 });
  });

  it("a IA do sistema abre o chamado com confirmação em dois passos", async () => {
    const chamar = async (caminho: string, metodo = "GET", corpo?: unknown) => req("suporte", metodo, caminho, corpo);
    const args = { cliente_nome: "Carla Souza", telefone: "62988887777", rua: "Av. T-9", numero: "1200", bairro: "Bueno", cidade: "Goiânia", problema: "Roteador piscando vermelho", dia: "2026-12-05", janela_ini: "08:00", janela_fim: "10:00", tecnico: "pedro" };
    const previa = JSON.parse((await executarAcao("abrir_chamado_campo", JSON.stringify({ ...args, confirmado: false }), chamar as never)).conteudo);
    expect(previa.nao_gravado).toBe(true);
    const feito = JSON.parse((await executarAcao("abrir_chamado_campo", JSON.stringify({ ...args, confirmado: true }), chamar as never)).conteudo);
    expect(feito).toMatchObject({ feito: true, numero: expect.any(Number) });
    expect((await req("pedro", "GET", "/v1/campo/agenda?data=2026-12-05")).json.os.map((x: { cliente_nome: string }) => x.cliente_nome)).toEqual(["Carla Souza"]);
  });

  it("montador de relatórios: fonte do campo por técnico", async () => {
    const r = await req("dono", "POST", "/v1/montador/consulta", { fonte: "campo", de: AGORA - 86_400_000, ate: AGORA + 86_400_000, agrupar: [{ campo: "tecnico" }], medidas: [{ agregacao: "contar" }, { agregacao: "soma", campo: "cobrado" }] });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(JSON.stringify(r.json)).toContain("João Técnico");
  });
});
