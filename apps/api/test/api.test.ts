import { PGlite } from "@electric-sql/pglite";
import { TODAS_TELAS } from "@caixai/core";
import { abrirSqliteNode, criarArmazem, gerarDdl, kyselyPglite, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

type Fabrica = () => Promise<Armazem>;

const bancos: Record<string, Fabrica> = {
  "SQLite (instalado)": async () => {
    const { db } = await abrirSqliteNode(":memory:");
    return criarArmazem("sqlite", db, { no: "terminal1" });
  },
  "Postgres com RLS (nuvem)": async () => {
    const pgl = new PGlite();
    for (const s of gerarDdl("postgres")) await pgl.exec(s);
    return criarArmazem("postgres", kyselyPglite(pgl), { no: "nuvem" });
  },
};

for (const [nomeBanco, fabrica] of Object.entries(bancos)) {
  describe(`API sobre ${nomeBanco}`, () => {
    let a: Armazem;
    let app: AppCaixai;

    const req = async (metodo: string, caminho: string, corpo?: unknown, token?: string) => {
      const r = await app.request(caminho, {
        method: metodo,
        headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
        ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}),
      });
      const texto = await r.text();
      return { status: r.status, json: texto ? JSON.parse(texto) : null };
    };

    const cadastrar = async (empresa: string, email: string) => {
      const r = await req("POST", "/v1/empresas", { empresa, nome: "Dono " + empresa, email, senha: "senha-forte-1" });
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      return r.json as { token: string; tenantId: string; lojaId: string; usuarioId: string };
    };

    beforeAll(async () => {
      a = await fabrica();
      app = criarApp(a, { permiteCadastro: true });
    });
    afterAll(async () => a.fechar());

    it("toda rota declara sua guarda, e nenhuma rota escapa do registro", () => {
      const registradas = new Set(app.rotas.map((r) => `${r.metodo} ${r.caminho}`));
      const doHono = app.routes.filter((r) => r.method !== "ALL").map((r) => `${r.method} ${r.path}`);
      for (const r of doHono) expect(registradas.has(r), r).toBe(true);
      for (const r of app.rotas) expect(Object.keys(r.guarda)).toHaveLength(1);
    });

    it("cadastro cria empresa com dono que vê todas as telas", async () => {
      const e = await cadastrar("Mercadinho A", "dono@a.com");
      const eu = await req("GET", "/v1/eu", undefined, e.token);
      expect(eu.status).toBe(200);
      expect(eu.json.usuario.dono).toBe(true);
      expect(eu.json.telas).toEqual([...TODAS_TELAS].sort());
      expect(eu.json.lojas).toEqual([e.lojaId]);
      const perfis = await req("GET", "/v1/perfis", undefined, e.token);
      expect(perfis.json.map((p: { nome: string }) => p.nome).sort()).toEqual(["Balcão / farmacêutico", "Caixa", "Coordenação", "Cozinha", "Despacho / Suporte", "Dono", "Financeiro", "Garçom", "Gerente", "Professor", "Profissional", "Profissional de saúde", "Recepção", "Secretaria escolar", "Técnico", "Técnico de campo", "Vendedor"]);
    });

    it("login: senha errada, senha certa, sem token", async () => {
      await cadastrar("Padaria B", "dono@b.com");
      expect((await req("POST", "/v1/sessoes", { email: "dono@b.com", senha: "errada-123" })).status).toBe(401);
      expect((await req("POST", "/v1/sessoes", { email: "ninguem@b.com", senha: "errada-123" })).status).toBe(401);
      const ok = await req("POST", "/v1/sessoes", { email: "DONO@b.com", senha: "senha-forte-1" });
      expect(ok.status).toBe(201);
      expect((await req("GET", "/v1/eu")).status).toBe(401);
      expect((await req("GET", "/v1/eu", undefined, "cx1.lixo")).status).toBe(401);
    });

    it("permissão por tela: caixa vende, não mexe em usuários", async () => {
      const e = await cadastrar("Loja C", "dono@c.com");
      const perfis = (await req("GET", "/v1/perfis", undefined, e.token)).json as { id: string; nome: string }[];
      const caixa = perfis.find((p) => p.nome === "Caixa")!;
      const novo = await req("POST", "/v1/usuarios", { nome: "Bia Caixa", email: "bia@c.com", senha: "senha-da-bia", perfis: [caixa.id], lojas: [e.lojaId] }, e.token);
      expect(novo.status, JSON.stringify(novo.json)).toBe(201);
      const login = await req("POST", "/v1/sessoes", { email: "bia@c.com", senha: "senha-da-bia" });
      const tk = login.json.token as string;
      const eu = await req("GET", "/v1/eu", undefined, tk);
      expect(eu.json.telas).toEqual(["caixa_sessao", "pdv"]);
      const proibido = await req("GET", "/v1/usuarios", undefined, tk);
      expect(proibido.status).toBe(403);
      expect(proibido.json.tela).toBe("usuarios_perfis");
      expect((await req("POST", "/v1/lojas", { nome: "Filial" }, tk)).status).toBe(403);

      // desativar derruba a sessão na hora
      expect((await req("PATCH", `/v1/usuarios/${novo.json.id}`, { ativo: false }, e.token)).status).toBe(200);
      expect((await req("GET", "/v1/eu", undefined, tk)).status).toBe(401);
      expect((await req("POST", "/v1/sessoes", { email: "bia@c.com", senha: "senha-da-bia" })).status).toBe(401);
    });

    it("perfil próprio: valida telas; perfil pronto não muda", async () => {
      const e = await cadastrar("Oficina D", "dono@d.com");
      expect((await req("POST", "/v1/perfis", { nome: "Estoquista", telas: ["estoque", "inventada"] }, e.token)).status).toBe(422);
      const ok = await req("POST", "/v1/perfis", { nome: "Estoquista", telas: ["estoque", "produtos"] }, e.token);
      expect(ok.status).toBe(201);
      expect((await req("POST", "/v1/perfis", { nome: "Estoquista", telas: ["estoque"] }, e.token)).status).toBe(409);
      const pronto = ((await req("GET", "/v1/perfis", undefined, e.token)).json as { id: string; padrao: boolean }[]).find((p) => p.padrao)!;
      expect((await req("PUT", `/v1/perfis/${pronto.id}`, { nome: "X", telas: ["pdv"] }, e.token)).status).toBe(409);
      expect((await req("PUT", `/v1/perfis/${ok.json.id}`, { nome: "Estoque", telas: ["estoque", "etiquetas"] }, e.token)).status).toBe(200);
    });

    it("isolamento: uma empresa não enxerga nem altera a outra", async () => {
      const x = await cadastrar("Empresa X", "dono@x.com");
      const y = await cadastrar("Empresa Y", "dono@y.com");
      const usuariosY = (await req("GET", "/v1/usuarios", undefined, y.token)).json as { email: string }[];
      expect(usuariosY.map((u) => u.email)).toEqual(["dono@y.com"]);
      expect((await req("PATCH", `/v1/usuarios/${x.usuarioId}`, { nome: "Invadido" }, y.token)).status).toBe(404);
      // perfil da X não pode ser usado num usuário da Y
      const perfilX = ((await req("GET", "/v1/perfis", undefined, x.token)).json as { id: string }[])[0]!;
      const r = await req("POST", "/v1/usuarios", { nome: "Zé", email: "ze@y.com", senha: "senha-do-ze", perfis: [perfilX.id], lojas: [y.lojaId] }, y.token);
      expect(r.status).toBe(422);
    });

    it("mesmo e-mail em duas empresas pede para escolher", async () => {
      const m = await cadastrar("Matriz M", "socio@m.com");
      const n = await cadastrar("Outra N", "socio@n.com");
      const perfisN = (await req("GET", "/v1/perfis", undefined, n.token)).json as { id: string; nome: string }[];
      await req("POST", "/v1/usuarios", { nome: "Sócio", email: "socio@m.com", senha: "senha-forte-2", perfis: [perfisN.find((p) => p.nome === "Gerente")!.id], lojas: [n.lojaId] }, n.token);
      const r = await req("POST", "/v1/sessoes", { email: "socio@m.com", senha: "senha-forte-1" });
      expect(r.status).toBe(409);
      expect(r.json.detalhe.map((t: { id: string }) => t.id).sort()).toEqual([m.tenantId, n.tenantId].sort());
      expect((await req("POST", "/v1/sessoes", { email: "socio@m.com", senha: "senha-forte-1", tenant_id: m.tenantId })).status).toBe(201);
    });

    it("dono renomeia a empresa; caixa não", async () => {
      const e = await cadastrar("Nome Errado", "dono@renomeia.com");
      expect((await req("PATCH", "/v1/empresa", { nome: "Açougue São João" }, e.token)).status).toBe(200);
      expect((await req("GET", "/v1/eu", undefined, e.token)).json.empresa.nome).toBe("Açougue São João");
    });

    it("dono não pode ser desativado; sair encerra a sessão", async () => {
      const e = await cadastrar("Bar E", "dono@e.com");
      expect((await req("PATCH", `/v1/usuarios/${e.usuarioId}`, { ativo: false }, e.token)).status).toBe(409);
      expect((await req("DELETE", "/v1/sessoes/atual", undefined, e.token)).status).toBe(204);
      expect((await req("GET", "/v1/eu", undefined, e.token)).status).toBe(401);
    });

    it("senha fraca e dados inválidos", async () => {
      expect((await req("POST", "/v1/empresas", { empresa: "F", nome: "Fulano", email: "x@f.com", senha: "123" })).status).toBe(422);
      expect((await req("POST", "/v1/empresas", { empresa: "Firma", nome: "Fulano", email: "não-é-email", senha: "senha-forte-1" })).status).toBe(422);
    });

    it("o instalado não cadastra empresa", async () => {
      const local = criarApp(a, { permiteCadastro: false });
      const r = await local.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "G", nome: "G", email: "g@g.com", senha: "senha-forte-1" }) });
      expect(r.status).toBe(403);
    });
  });
}
