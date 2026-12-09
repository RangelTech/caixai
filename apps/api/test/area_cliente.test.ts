import { PGlite } from "@electric-sql/pglite";
import { uuidv7 } from "@caixai/core";
import { gerarDdl, criarArmazem, kyselyPglite, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

let agora = 1_796_000_000_000;
let nuvem: Armazem;
let app: AppCaixai;
let dono: { token: string; tenantId: string; lojaId: string; usuarioId: string };
let outra: { token: string; tenantId: string };
let clienteId = "";
let registroId = "";
let acesso: { link: string; login: string; senha_provisoria: string };
let token = "";
let sessao = "";

const req = async (metodo: string, caminho: string, corpo?: unknown, tk?: string, extra: Record<string, string> = {}) => {
  const r = await app.request(caminho, { method: metodo, headers: { "content-type": "application/json", ...(tk ? { authorization: `Bearer ${tk}` } : {}), ...extra }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
  const t = await r.text();
  return { status: r.status, json: t ? JSON.parse(t) : null };
};
const pub = (metodo: string, caminho: string, corpo?: unknown) => req(metodo, caminho, corpo, undefined, sessao ? { "x-area-sessao": sessao } : {});

beforeAll(async () => {
  const pgl = new PGlite();
  for (const s of gerarDdl("postgres")) await pgl.exec(s);
  nuvem = criarArmazem("postgres", kyselyPglite(pgl), { no: "nuvem", agora: () => agora });
  app = criarApp(nuvem, { permiteCadastro: true, urlPublica: "https://faturei.test" } as never);
  dono = (await req("POST", "/v1/empresas", { empresa: "Clínica Sorriso", nome: "Dra. Bia", email: "bia@sorriso.com", senha: "senha-forte-1" })).json;
  outra = (await req("POST", "/v1/empresas", { empresa: "Oficina Outra", nome: "Zé", email: "ze@outra.com", senha: "senha-forte-1" })).json;
  clienteId = (await req("POST", "/v1/clientes", { nome: "Maria Souza", telefone: "(62) 99999-1234" }, dono.token)).json.id;
  registroId = uuidv7();
  await nuvem.emTenant(dono.tenantId, (tx) =>
    tx.insertInto("ficha_registro").values({ id: registroId, tenant_id: dono.tenantId, loja_id: dono.lojaId, cliente_id: clienteId, agendamento_id: null, profissional: "Dra. Bia - CRO 1234", usuario_id: dono.usuarioId, autor: "Dra. Bia", tipo: "receita", titulo: "Receita", texto: "Amoxicilina 500mg, 1 cápsula de 8/8h por 7 dias.", momento: agora, substitui_id: null, dados_json: null, ...nuvem.controle() } as never).execute(),
  );
});
afterAll(async () => {
  await nuvem.fechar();
});

describe("área do cliente (spec 90 §2)", () => {
  it("cliente sem WhatsApp nem e-mail não recebe acesso", async () => {
    const semContato = (await req("POST", "/v1/clientes", { nome: "Sem Contato" }, dono.token)).json.id;
    expect((await req("POST", `/v1/area-cliente/clientes/${semContato}/acesso`, {}, dono.token)).json.erro).toBe("sem_contato");
  });

  it("a loja dá o acesso: link, login e senha provisória (com a mensagem pronta)", async () => {
    const r = await req("POST", `/v1/area-cliente/clientes/${clienteId}/acesso`, {}, dono.token);
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    acesso = r.json;
    token = acesso.link.split("/#/cliente/")[1]!;
    expect(acesso.login).toBe("5562999991234");
    expect(acesso.senha_provisoria).toHaveLength(8);
    expect(r.json.mensagem).toContain(acesso.senha_provisoria);
    expect((await pub("GET", `/v1/publico/area/${token}`)).json.empresa).toBe("Clínica Sorriso");
  });

  it("senha errada 5 vezes trava 15 minutos", async () => {
    for (let i = 0; i < 5; i++) expect((await pub("POST", `/v1/publico/area/${token}/entrar`, { login: "62 99999-1234", senha: "errada" })).status).toBe(401);
    expect((await pub("POST", `/v1/publico/area/${token}/entrar`, { login: "62 99999-1234", senha: acesso.senha_provisoria })).status).toBe(429);
    agora += 15 * 60_000 + 1;
  });

  it("entra com a provisória (login escrito de outro jeito) e é obrigado a trocar", async () => {
    const r = await pub("POST", `/v1/publico/area/${token}/entrar`, { login: "+55 (62) 99999-1234", senha: acesso.senha_provisoria });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    sessao = r.json.sessao;
    expect(r.json.trocar_senha).toBe(true);
    expect((await pub("POST", `/v1/publico/area/${token}/senha`, { nova: "minha-senha-9" })).status).toBe(200);
  });

  it("sem documento publicado, a aba fica vazia; publicado, aparece; despublicado, some", async () => {
    expect((await pub("GET", `/v1/publico/area/${token}/itens`)).json.documentos).toEqual([]);
    const pubItem = await req("POST", "/v1/area-cliente/itens", { ref_id: registroId }, dono.token);
    expect(pubItem.status).toBe(201);
    const itens = (await pub("GET", `/v1/publico/area/${token}/itens`)).json;
    expect(itens).toMatchObject({ cliente: "Maria Souza", empresa: "Clínica Sorriso" });
    expect(itens.documentos).toHaveLength(1);
    const doc = await pub("GET", `/v1/publico/area/${token}/documento/${itens.documentos[0].id}`);
    expect(doc.json).toMatchObject({ tipo: "receita", paciente: { nome: "Maria Souza" } });
    expect(doc.json.texto).toContain("Amoxicilina");
    await req("DELETE", `/v1/area-cliente/itens/${pubItem.json.id}`, undefined, dono.token);
    expect((await pub("GET", `/v1/publico/area/${token}/itens`)).json.documentos).toEqual([]);
    expect((await pub("GET", `/v1/publico/area/${token}/documento/${itens.documentos[0].id}`)).status).toBe(404);
  });

  it("o download fica registrado (dado de saúde)", async () => {
    const reg = await nuvem.semTenant((tx) => tx.selectFrom("area_cliente_acesso").select("acao").where("acao", "=", "baixar").execute());
    expect(reg.length).toBe(1);
  });

  it("outra empresa não enxerga nem publica nada deste cliente", async () => {
    expect((await req("GET", `/v1/area-cliente/clientes/${clienteId}`, undefined, outra.token)).status).toBe(404);
    expect((await req("POST", "/v1/area-cliente/itens", { ref_id: registroId }, outra.token)).status).toBe(404);
  });

  it("sem sessão (link encaminhado) não abre nada", async () => {
    expect((await req("GET", `/v1/publico/area/${token}/itens`)).status).toBe(401);
  });

  it("esqueci a senha não revela quem tem acesso; loja bloqueia o acesso", async () => {
    expect((await pub("POST", `/v1/publico/area/${token}/esqueci`, { login: "62 90000-0000" })).json.ok).toBe(true);
    expect((await req("PATCH", `/v1/area-cliente/clientes/${clienteId}`, { bloqueado: true }, dono.token)).status).toBe(200);
    expect((await pub("GET", `/v1/publico/area/${token}/itens`)).status).toBe(403);
  });

  it("sair de todos os aparelhos derruba a sessão", async () => {
    await req("PATCH", `/v1/area-cliente/clientes/${clienteId}`, { bloqueado: false }, dono.token);
    expect((await pub("POST", `/v1/publico/area/${token}/sair`, { todos: true })).status).toBe(200);
    expect((await pub("GET", `/v1/publico/area/${token}/itens`)).status).toBe(401);
  });
});
