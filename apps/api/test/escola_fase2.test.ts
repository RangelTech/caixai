import { hojeEm } from "@caixai/core";
import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

/** Escolas, fase 2 (spec 91 §9): área dos pais, mural da turma, avisos da LDB, rematrícula, Educacenso. */
describe("escolas fase 2 (spec 91 §9)", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk = "";
  const ids: Record<string, string> = {};
  const req = async (m: string, c: string, corpo?: unknown, t: string | null = tk, h: Record<string, string> = {}) => {
    const r = await app.request(c, { method: m, headers: { "content-type": "application/json", ...(t ? { authorization: `Bearer ${t}` } : {}), ...h }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const txt = await r.text();
    return { status: r.status, json: txt ? JSON.parse(txt) : null };
  };
  const criar = async (caminho: string, corpo: unknown) => {
    const r = await req("POST", caminho, corpo);
    expect(r.status, `${caminho} ${JSON.stringify(r.json)}`).toBe(201);
    return r.json.id as string;
  };
  const hoje = () => hojeEm("America/Sao_Paulo");
  const dia = (d: number) => {
    const x = new Date(`${hoje()}T12:00:00Z`);
    x.setUTCDate(x.getUTCDate() + d);
    return x.toISOString().slice(0, 10);
  };
  /** Entra na área do cliente com o link e a senha provisória; devolve o token da área e o cabeçalho da sessão. */
  const entrar = async (acesso: { link: string; login: string; senha_provisoria: string }) => {
    const area = acesso.link.split("/#/cliente/")[1]!;
    const ent = await req("POST", `/v1/publico/area/${area}/entrar`, { login: acesso.login, senha: acesso.senha_provisoria }, null);
    expect(ent.status, JSON.stringify(ent.json)).toBe(200);
    return { area, h: { "x-area-sessao": ent.json.sessao as string } };
  };

  beforeAll(async () => {
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem" });
    app = criarApp(a, { permiteCadastro: true, canais: { gateway: null, chave: new Uint8Array(32).fill(5), urlPublica: "https://escola.test" } });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Colégio Horizonte", nome: "Diretora Rosa", email: "rosa@horizonte.com", senha: "senha-forte-1" }) })).json()).token;
    ids.ano = await criar("/v1/escola/anos", { nome: "2027", inicio: dia(-30), fim: dia(300), periodos: [], sem_aula: [], minutos_por_dia: 250 });
    ids.curso = await criar("/v1/escola/cursos", { nome: "Fundamental I", nivel: "fundamental" });
    ids.serie = await criar("/v1/escola/series", { curso_id: ids.curso, nome: "3º ano", ordem: 3, mensalidade: 90000 });
    ids.t3a = await criar("/v1/escola/turmas", { ano_id: ids.ano, serie_id: ids.serie, nome: "3º A", turno: "manha", capacidade: 30, mensalidade: 90000 });
    ids.t3b = await criar("/v1/escola/turmas", { ano_id: ids.ano, serie_id: ids.serie, nome: "3º B", turno: "manha", capacidade: 30, mensalidade: 90000 });
    const mens = { valor: 90000, dia_vencimento: 10, forma: "boleto", inicio: hoje(), meses: 11 };
    for (const [k, turma, nome] of [["ana", ids.t3a, "Ana Clara Souza"], ["leo", ids.t3b, "Léo Souza"], ["bia", ids.t3b, "Bia Martins"]] as const) {
      const r = await req("POST", "/v1/escola/matriculas", { turma_id: turma, aluno: { nome }, mensalidade: mens, dar_acesso: false });
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      ids[k] = r.json.aluno_id;
      ids[`m${k}`] = r.json.id;
    }
  }, 60_000);
  afterAll(async () => {
    await a.fechar();
  });

  describe("área dos pais (§9.2)", () => {
    it("liga a mãe aos dois filhos (reaproveita o cadastro pelo CPF) e entrega o login dela", async () => {
      const r1 = await req("POST", `/v1/escola/alunos/${ids.ana}/responsaveis`, { nome: "Marta Souza", telefone: "(62) 98888-1111", documento: "529.982.247-25", parentesco: "mae" });
      expect(r1.status, JSON.stringify(r1.json)).toBe(201);
      expect(r1.json.acesso.login).toBe("5562988881111");
      ids.marta = r1.json.responsavel_id;
      ids.acessoMarta = JSON.stringify(r1.json.acesso);
      const r2 = await req("POST", `/v1/escola/alunos/${ids.leo}/responsaveis`, { nome: "Marta Souza", documento: "52998224725", parentesco: "mae", dar_acesso: false });
      expect(r2.json.responsavel_id).toBe(ids.marta);
      // pai só pedagógico (não vê mensalidade)
      const r3 = await req("POST", `/v1/escola/alunos/${ids.ana}/responsaveis`, { nome: "Paulo Souza", telefone: "(62) 97777-2222", parentesco: "pai", financeiro: false });
      ids.paulo = r3.json.responsavel_id;
      ids.acessoPaulo = JSON.stringify(r3.json.acesso);
      const lista = (await req("GET", `/v1/escola/alunos/${ids.ana}/responsaveis`)).json;
      expect(lista.responsaveis.map((x: { nome: string }) => x.nome)).toEqual(["Marta Souza", "Paulo Souza"]);
      expect(lista.pais_ligados).toBe(true);
      expect((await req("POST", `/v1/escola/alunos/${ids.ana}/responsaveis`, { cliente_id: ids.ana })).status).toBe(422);
    });

    it("a mãe troca de filho e vê horário, notas, recados e mensalidade de cada um", async () => {
      const { area, h } = await entrar(JSON.parse(ids.acessoMarta!));
      const e1 = (await req("GET", `/v1/publico/area/${area}/escola`, undefined, null, h)).json;
      expect(e1.papel).toBe("responsavel");
      expect(e1.filhos.map((f: { nome: string }) => f.nome)).toEqual(["Ana Clara Souza", "Léo Souza"]);
      expect(e1.aluno.nome).toBe("Ana Clara Souza");
      expect(e1.matriculas[0].turma).toBe("3º A");
      expect(e1.ve_financeiro).toBe(true);
      expect(e1.financeiro.length).toBeGreaterThan(0);
      expect(e1.aviso_menor).toBeNull();
      const e2 = (await req("GET", `/v1/publico/area/${area}/escola?aluno=${ids.leo}`, undefined, null, h)).json;
      expect(e2.aluno.nome).toBe("Léo Souza");
      expect(e2.matriculas[0].turma).toBe("3º B");
      // filho de outra família: cai no primeiro filho, nunca no aluno pedido
      const e3 = (await req("GET", `/v1/publico/area/${area}/escola?aluno=${ids.bia}`, undefined, null, h)).json;
      expect(e3.aluno.id).toBe(ids.ana);
      // o "li" da mãe conta para o recado da turma do filho
      const rec = await req("POST", "/v1/escola/recados", { titulo: "Passeio", texto: "Sexta, zoológico.", alvo: "turma", alvo_id: ids.t3b, whatsapp: false });
      expect((await req("POST", `/v1/publico/area/${area}/escola/recados/${rec.json.id}/lido?aluno=${ids.leo}`, {}, null, h)).status).toBe(200);
      const leit = (await req("GET", `/v1/escola/recados/${rec.json.id}/leituras`)).json;
      expect(leit.find((x: { aluno: string }) => x.aluno === "Léo Souza").lido_em).toBeTruthy();
      expect(leit.find((x: { aluno: string }) => x.aluno === "Bia Martins").lido_em).toBeNull();
    });

    it("o pai sem 'financeiro' não vê mensalidade; desligar os pais tira o acesso", async () => {
      const { area, h } = await entrar(JSON.parse(ids.acessoPaulo!));
      const e = (await req("GET", `/v1/publico/area/${area}/escola`, undefined, null, h)).json;
      expect(e.ve_financeiro).toBe(false);
      expect(e.financeiro).toEqual([]);
      expect(e.ve_pedagogico).toBe(true);
      expect((await req("PUT", `/v1/escola/alunos/${ids.ana}/pais`, { ligado: false })).status).toBe(200);
      expect((await req("GET", `/v1/publico/area/${area}/escola`, undefined, null, h)).status).toBe(404);
      expect((await req("PUT", `/v1/escola/alunos/${ids.ana}/pais`, { ligado: true })).status).toBe(200);
      expect((await req("GET", `/v1/publico/area/${area}/escola`, undefined, null, h)).status).toBe(200);
    });

    it("configuração nova não apaga o que a tela antiga não manda", async () => {
      const cfg = (await req("GET", "/v1/escola/config")).json;
      expect(cfg).toMatchObject({ rematricula_bloqueia: false, mural_aprovacao: false, mural_resumo: true });
      expect((await req("PUT", "/v1/escola/config", { avaliacao: cfg.avaliacao, aviso_falta: true, recado_whatsapp: true, sabado: false, rematricula_bloqueia: true, inep_codigo: "52012345" })).status).toBe(200);
      expect((await req("PUT", "/v1/escola/config", { avaliacao: cfg.avaliacao, aviso_falta: true, recado_whatsapp: true, sabado: false })).status).toBe(200);
      expect((await req("GET", "/v1/escola/config")).json).toMatchObject({ rematricula_bloqueia: true, inep_codigo: "52012345" });
      await req("PUT", "/v1/escola/config", { avaliacao: cfg.avaliacao, aviso_falta: true, recado_whatsapp: true, sabado: false, rematricula_bloqueia: false });
    });
  });

  describe("avisos da LDB (§9.4): avisam, nunca travam", () => {
    it("ano curto e professor sem formação aparecem; salvar continua livre", async () => {
      const curto = await criar("/v1/escola/anos", { nome: "2028 (curto)", inicio: dia(400), fim: dia(520), periodos: [], sem_aula: [], minutos_por_dia: 200 });
      const t = await criar("/v1/escola/turmas", { ano_id: curto, serie_id: ids.serie, nome: "3º C", turno: "tarde", capacidade: 30 });
      const disc = await criar("/v1/escola/disciplinas", { curso_id: ids.curso, nome: "Matemática" });
      const prof = await criar("/v1/escola/professores", { nome: "Prof. Sem Formação" });
      expect((await req("PUT", `/v1/escola/turmas/${t}/disciplinas`, [{ disciplina_id: disc, professor_id: prof, aulas_semana: 5 }])).status).toBe(200);
      const r = (await req("GET", "/v1/escola/conferencias")).json;
      const cods = r.avisos.map((x: { codigo: string; alvo: { nome: string } }) => `${x.codigo}:${x.alvo.nome}`);
      expect(cods).toContain("dias_letivos:2028 (curto)");
      expect(cods).toContain("carga_anual:2028 (curto)");
      expect(cods).toContain("professor_sem_formacao:Prof. Sem Formação");
      expect(cods.some((x: string) => x.startsWith("dias_letivos:2027"))).toBe(false);
      expect(r.observacao).toContain("só avisam");
      // nada trava: matrícula na turma do ano curto entra normal
      expect((await req("POST", "/v1/escola/matriculas", { turma_id: t, aluno: { nome: "Caio Teste" }, dar_acesso: false })).status).toBe(201);
    });
  });

  describe("mural da turma (§9.3)", () => {
    const FOTO = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    it("aluno marcado sem autorização de imagem TRAVA o post; com autorização, publica", async () => {
      const sem = await req("POST", "/v1/escola/mural", { turma_id: ids.t3a, legenda: "Feira de ciências", fotos: [FOTO], marcados: [ids.ana] });
      expect(sem.status).toBe(422);
      expect(sem.json.erro).toBe("sem_autorizacao_imagem");
      expect(sem.json.mensagem).toContain("Ana Clara Souza");
      expect((await req("PUT", `/v1/escola/alunos/${ids.ana}/imagem`, { autorizado: true })).status).toBe(200);
      const ok = await req("POST", "/v1/escola/mural", { turma_id: ids.t3a, legenda: "Feira de ciências", fotos: [FOTO, FOTO], marcados: [ids.ana] });
      expect(ok.status, JSON.stringify(ok.json)).toBe(201);
      expect(ok.json.estado).toBe("publicado");
      ids.post = ok.json.id;
      expect((await req("POST", "/v1/escola/mural", { turma_id: ids.t3b, fotos: [FOTO], marcados: [ids.ana] })).status).toBe(422); // Ana não é do 3º B
      expect((await req("POST", "/v1/escola/mural", { turma_id: ids.t3b, fotos: ["data:text/html;base64,PGgxPg=="] })).status).toBe(422);
    });

    it("a mãe vê o post da turma da Ana, curte, comenta e baixa; a família de outra turma não vê nem pela URL", async () => {
      const { area, h } = await entrar(JSON.parse(ids.acessoMarta!));
      const feed = (await req("GET", `/v1/publico/area/${area}/escola/mural?aluno=${ids.ana}`, undefined, null, h)).json;
      expect(feed).toHaveLength(1);
      expect(feed[0]).toMatchObject({ legenda: "Feira de ciências", turma: "3º A", curtidas: 0, eu_curti: false });
      expect(feed[0].fotos).toHaveLength(2);
      ids.foto = feed[0].fotos[0];
      expect((await req("GET", `/v1/publico/area/${area}/escola/mural?aluno=${ids.leo}`, undefined, null, h)).json).toEqual([]);
      expect((await req("POST", `/v1/publico/area/${area}/escola/mural/${ids.post}/curtir?aluno=${ids.ana}`, {}, null, h)).json.curti).toBe(true);
      expect((await req("POST", `/v1/publico/area/${area}/escola/mural/${ids.post}/comentarios?aluno=${ids.ana}`, { texto: "Que lindo!" }, null, h)).status).toBe(201);
      const depois = (await req("GET", `/v1/publico/area/${area}/escola/mural?aluno=${ids.ana}`, undefined, null, h)).json[0];
      expect(depois).toMatchObject({ curtidas: 1, eu_curti: true });
      expect(depois.comentarios[0]).toMatchObject({ nome: "Marta", texto: "Que lindo!", meu: true });
      ids.comentario = depois.comentarios[0].id;
      // a foto: com a sessão no ?s= (o <img> não manda cabeçalho) e para baixar
      const img = await app.request(`/v1/publico/area/${area}/escola/mural/midia/${ids.foto}?aluno=${ids.ana}&s=${h["x-area-sessao"]}&baixar=1`);
      expect(img.status).toBe(200);
      expect(img.headers.get("content-type")).toBe("image/png");
      expect(img.headers.get("content-disposition")).toContain("attachment");
      expect((await app.request(`/v1/publico/area/${area}/escola/mural/midia/${ids.foto}`)).status).toBe(401);
      // família da Bia (3º B)
      const rb = await req("POST", `/v1/escola/alunos/${ids.bia}/responsaveis`, { nome: "Carla Martins", telefone: "(62) 96666-3333", parentesco: "mae" });
      const b = await entrar(rb.json.acesso);
      expect((await req("GET", `/v1/publico/area/${b.area}/escola/mural`, undefined, null, b.h)).json).toEqual([]);
      expect((await app.request(`/v1/publico/area/${b.area}/escola/mural/midia/${ids.foto}?s=${b.h["x-area-sessao"]}`)).status).toBe(403);
      expect((await req("POST", `/v1/publico/area/${b.area}/escola/mural/${ids.post}/curtir`, {}, null, b.h)).status).toBe(404);
    });

    it("a escola apaga comentário; com 'aprovação' ligada a coordenação ainda publica direto", async () => {
      expect((await req("DELETE", `/v1/escola/mural/comentarios/${ids.comentario}`)).status).toBe(200);
      expect((await req("GET", "/v1/escola/mural")).json[0].comentarios).toEqual([]);
      const cfg = (await req("GET", "/v1/escola/config")).json;
      await req("PUT", "/v1/escola/config", { avaliacao: cfg.avaliacao, aviso_falta: true, recado_whatsapp: true, sabado: false, mural_aprovacao: true });
      expect((await req("POST", "/v1/escola/mural", { turma_id: ids.t3b, fotos: [FOTO] })).json.estado).toBe("publicado");
      await req("PUT", "/v1/escola/config", { avaliacao: cfg.avaliacao, aviso_falta: true, recado_whatsapp: true, sabado: false, mural_aprovacao: false });
    });
  });
});
