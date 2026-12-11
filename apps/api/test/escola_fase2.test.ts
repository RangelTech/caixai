import { hojeEm } from "@caixai/core";
import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

/** Dia de vencimento que cai daqui a 3 dias (1 a 28): a 1a mensalidade entra na janela de 10 dias em qualquer dia do mes. */
const VENCE_LOGO = (() => {
  const d = Number(new Date(Date.now() - 3 * 3_600_000 + 3 * 86_400_000).toISOString().slice(8, 10));
  return d > 28 ? 1 : d;
})();

/** Escolas, fase 2 (spec 91 §9): área dos pais, mural da turma, avisos da LDB, rematrícula, Educacenso. */
describe("escolas fase 2 (spec 91 §9)", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk = "";
  const ids: Record<string, string> = {};
  const codigos: string[] = [];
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
    app = criarApp(a, { permiteCadastro: true, canais: { gateway: null, chave: new Uint8Array(32).fill(5), urlPublica: "https://escola.test" }, contratos: { aoEnviarCodigo: (_d, c) => void codigos.push(c) } });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Colégio Horizonte", nome: "Diretora Rosa", email: "rosa@horizonte.com", senha: "senha-forte-1" }) })).json()).token;
    ids.ano = await criar("/v1/escola/anos", { nome: "2027", inicio: dia(-30), fim: dia(300), periodos: [], sem_aula: [], minutos_por_dia: 250 });
    ids.curso = await criar("/v1/escola/cursos", { nome: "Fundamental I", nivel: "fundamental" });
    ids.serie = await criar("/v1/escola/series", { curso_id: ids.curso, nome: "3º ano", ordem: 3, mensalidade: 90000 });
    ids.t3a = await criar("/v1/escola/turmas", { ano_id: ids.ano, serie_id: ids.serie, nome: "3º A", turno: "manha", capacidade: 30, mensalidade: 90000 });
    ids.t3b = await criar("/v1/escola/turmas", { ano_id: ids.ano, serie_id: ids.serie, nome: "3º B", turno: "manha", capacidade: 30, mensalidade: 90000 });
    const mens = { valor: 90000, dia_vencimento: VENCE_LOGO, forma: "boleto", inicio: hoje(), meses: 11 };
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

  describe("rematrícula online e matrícula nova (§9.5)", () => {
    it("campanha propõe a série seguinte e manda o link à família", async () => {
      ids.ano28 = await criar("/v1/escola/anos", { nome: "2028", inicio: dia(330), fim: dia(650), periodos: [], sem_aula: [], minutos_por_dia: 250 });
      ids.serie4 = await criar("/v1/escola/series", { curso_id: ids.curso, nome: "4º ano", ordem: 4, mensalidade: 95000 });
      ids.t4a = await criar("/v1/escola/turmas", { ano_id: ids.ano28, serie_id: ids.serie4, nome: "4º A", turno: "manha", capacidade: 30, mensalidade: 95000 });
      ids.t4b = await criar("/v1/escola/turmas", { ano_id: ids.ano28, serie_id: ids.serie4, nome: "4º B", turno: "tarde", capacidade: 30, mensalidade: 90000 });
      const cp = await req("POST", "/v1/escola/campanhas", { nome: "Rematrícula 2028", ano_origem_id: ids.ano, ano_destino_id: ids.ano28, prazo: dia(60), taxa: 20000 });
      expect(cp.status, JSON.stringify(cp.json)).toBe(201);
      expect(cp.json.alunos).toBe(3);
      ids.campanha = cp.json.id;
      const painel = (await req("GET", `/v1/escola/campanhas/${ids.campanha}`)).json;
      expect(painel.alunos.find((x: { aluno: string }) => x.aluno === "Ana Clara Souza")).toMatchObject({ serie: "4º ano", turma: "4º A", estado: "pendente" });
      const env = await req("POST", `/v1/escola/campanhas/${ids.campanha}/enviar`);
      expect(env.json.links).toHaveLength(3);
      ids.linkAna = env.json.links.find((l: { aluno: string }) => l.aluno === "Ana Clara Souza").link.split("/#/rematricula/")[1];
      ids.linkLeo = env.json.links.find((l: { aluno: string }) => l.aluno === "Léo Souza").link.split("/#/rematricula/")[1];
      expect(env.json.links.find((l: { aluno: string }) => l.aluno === "Ana Clara Souza").para).toBe("Marta Souza"); // responsável financeiro
    });

    it("débito: padrão só avisa; com o bloqueio ligado pela escola, não deixa confirmar", async () => {
      const tLeo = (await req("GET", "/v1/escola/matriculas")).json.find((m: { aluno: string }) => m.aluno === "Léo Souza");
      await a.semTenant(async (tx) => {
        const t = await tx.selectFrom("titulo_receber").select(["id"]).where("cliente_id", "=", tLeo.aluno_id).orderBy("vencimento").executeTakeFirstOrThrow();
        await tx.updateTable("titulo_receber").set({ vencimento: dia(-20) }).where("id", "=", t.id).execute();
      });
      const p1 = (await req("GET", `/v1/publico/rematricula/${ids.linkLeo}`, undefined, null)).json;
      expect(p1).toMatchObject({ bloqueado: false, serie: "4º ano" });
      expect(p1.aviso_debito).toContain("secretaria vai falar");
      const cfg = (await req("GET", "/v1/escola/config")).json;
      await req("PUT", "/v1/escola/config", { avaliacao: cfg.avaliacao, aviso_falta: true, recado_whatsapp: true, sabado: false, rematricula_bloqueia: true });
      const p2 = (await req("GET", `/v1/publico/rematricula/${ids.linkLeo}`, undefined, null)).json;
      expect(p2.bloqueado).toBe(true);
      const conf = await req("POST", `/v1/publico/rematricula/${ids.linkLeo}/confirmar`, { turma_id: ids.t4a, nome: "Marta Souza", documento: "529.982.247-25", email: "marta@x.com", autoriza_imagem: true, aceite_dados: true }, null);
      expect(conf.json.erro).toBe("debito");
      await req("PUT", "/v1/escola/config", { avaliacao: cfg.avaliacao, aviso_falta: true, recado_whatsapp: true, sabado: false, rematricula_bloqueia: false });
    });

    it("a família confirma, assina o contrato pelo link e a matrícula do ano novo nasce com a taxa", async () => {
      const pg = (await req("GET", `/v1/publico/rematricula/${ids.linkAna}`, undefined, null)).json;
      expect(pg).toMatchObject({ aluno: "Ana Clara Souza", serie: "4º ano", taxa: 20000, responsavel: { nome: "Marta Souza" } });
      expect(pg.turmas.map((t: { nome: string; mensalidade: number }) => `${t.nome}:${t.mensalidade}`)).toEqual(["4º A:95000", "4º B:90000"]);
      expect((await req("POST", `/v1/publico/rematricula/${ids.linkAna}/confirmar`, { turma_id: ids.t3a, nome: "Marta Souza", documento: "52998224725", email: "marta@x.com", autoriza_imagem: true, aceite_dados: true }, null)).json.erro).toBe("turma");
      const c = await req("POST", `/v1/publico/rematricula/${ids.linkAna}/confirmar`, { turma_id: ids.t4b, nome: "Marta Souza", documento: "529.982.247-25", email: "marta@x.com", autoriza_imagem: false, aceite_dados: true }, null);
      expect(c.status, JSON.stringify(c.json)).toBe(200);
      const tk = c.json.assinar.split("/#/assinar/")[1];
      expect((await req("GET", `/v1/publico/assinar/${tk}`, undefined, null)).json.titulo).toBe("Contrato 2028: Ana Clara Souza");
      await req("POST", `/v1/publico/assinar/${tk}/codigo`, {}, null);
      const ass = await req("POST", `/v1/publico/assinar/${tk}`, { codigo: codigos.at(-1), nome: "Marta Souza", documento: "529.982.247-25", aceite: true }, null);
      expect(ass.json).toEqual({ ok: true, concluido: true });
      const painel = (await req("GET", `/v1/escola/campanhas/${ids.campanha}`)).json;
      expect(painel.alunos.find((x: { aluno: string }) => x.aluno === "Ana Clara Souza")).toMatchObject({ estado: "concluida", turma: "4º B" });
      expect(painel.totais).toMatchObject({ concluidas: 1, total: 3 });
      const m4 = (await req("GET", `/v1/escola/matriculas?turma_id=${ids.t4b}`)).json;
      expect(m4.map((m: { aluno: string }) => m.aluno)).toEqual(["Ana Clara Souza"]);
      const taxa = await a.semTenant((tx) => tx.selectFrom("titulo_receber").select(["valor"]).where("origem_tipo", "=", "rematricula").execute());
      expect(taxa.map((t) => t.valor)).toEqual([20000]);
      // a autorização de imagem mudou para "não" pela família
      expect((await req("GET", `/v1/escola/alunos/${ids.ana}/responsaveis`)).json.imagem.autorizado).toBe(false);
      expect((await req("POST", `/v1/publico/rematricula/${ids.linkAna}/confirmar`, { turma_id: ids.t4b, nome: "Marta Souza", documento: "529.982.247-25", email: "marta@x.com", autoriza_imagem: false, aceite_dados: true }, null)).json.erro).toBe("estado");
    });

    it("matrícula nova pelo link público vira pré-matrícula; a secretaria confirma e nasce aluno, responsável e matrícula", async () => {
      const link = (await req("POST", "/v1/escola/link-matricula")).json.link.split("/#/matricula/")[1];
      const pub = (await req("GET", `/v1/publico/matricula/${link}`, undefined, null)).json;
      expect(pub.series.map((s: { nome: string }) => s.nome)).toEqual(["3º ano", "4º ano"]);
      const p = await req("POST", `/v1/publico/matricula/${link}`, { serie_id: ids.serie4, aluno: { nome: "Davi Novo", nascimento: "2018-05-02" }, responsavel: { nome: "Rita Novo", documento: "111.444.777-35", telefone: "(62) 95555-4444", email: null }, autoriza_imagem: true, aceite_dados: true }, null);
      expect(p.status, JSON.stringify(p.json)).toBe(201);
      const lista = (await req("GET", "/v1/escola/prematriculas")).json;
      expect(lista[0]).toMatchObject({ estado: "nova", serie: "4º ano" });
      const cf = await req("POST", `/v1/escola/prematriculas/${lista[0].id}/confirmar`, { turma_id: ids.t4a });
      expect(cf.status, JSON.stringify(cf.json)).toBe(200);
      const resp = (await req("GET", `/v1/escola/alunos/${cf.json.aluno_id}/responsaveis`)).json;
      expect(resp.responsaveis[0]).toMatchObject({ nome: "Rita Novo", financeiro: true });
      expect(resp.imagem.autorizado).toBe(true);
      expect((await req("GET", `/v1/publico/matricula/nao-existe`, undefined, null)).status).toBe(404);
    });
  });

  describe("Educacenso (§9.6) — leiaute oficial do Inep", () => {
    it("conferência mostra o que falta; preenchido, o arquivo sai no leiaute oficial e o retorno grava o ID do Inep", async () => {
      const r1 = (await req("GET", `/v1/escola/educacenso?ano_id=${ids.ano}`)).json;
      expect(r1.leiaute).toMatchObject({ situacao: "oficial", ano: 2026 });
      expect(r1.campos.escola.some((c: { chave: string }) => c.chave === "10.3")).toBe(true);
      const ana = r1.pessoas.find((p: { nome: string }) => p.nome === "Ana Clara Souza");
      expect(ana.faltam).toBeGreaterThan(3);
      expect(r1.problemas.some((p: { chave: string | null }) => p.chave === "00.2")).toBe(false); // INEP gravado antes no teste da config
      // chave antiga (sexo) ainda é aceita; o resto no formato "registro.campo"
      const put = await req("PUT", `/v1/escola/educacenso/aluno/${ids.ana}`, { "30.7": "2019-03-10", sexo: "2", "30.12": "3", "30.14": "1", "30.16": "5208707", "30.17": "0", "30.29": "0", "30.9": "Marta Souza", "60.22": "0" });
      expect(put.status, JSON.stringify(put.json)).toBe(200);
      expect((await req("PUT", `/v1/escola/educacenso/aluno/${ids.ana}`, { "20.24": "16" })).status).toBe(422); // campo de turma no cadastro do aluno
      const t3a = r1.pessoas.find((p: { alvo: string; nome: string }) => p.alvo === "turma" && p.nome === "3º A");
      expect((await req("PUT", `/v1/escola/educacenso/turma/${t3a.id}`, { "20.24": "16" })).status).toBe(200);
      const r2 = (await req("GET", `/v1/escola/educacenso?ano_id=${ids.ano}`)).json;
      const ana2 = r2.pessoas.find((p: { nome: string }) => p.nome === "Ana Clara Souza");
      expect(ana2.faltam, JSON.stringify(r2.problemas.filter((p: { id: string }) => p.id === ids.ana))).toBe(0);
      expect(ana2.valores["30.11"]).toBe("2");
      expect(r2.pessoas.find((p: { alvo: string; nome: string }) => p.alvo === "turma" && p.nome === "3º A").valores["20.23"]).toBe("302");
      const arq = await app.request(`/v1/escola/educacenso/arquivo?ano_id=${ids.ano}`, { headers: { authorization: `Bearer ${tk}` } });
      expect(arq.headers.get("content-disposition")).toContain("educacenso_2026.txt");
      expect(arq.headers.get("content-type")).toContain("iso-8859-1");
      const txt = new TextDecoder("latin1").decode(await arq.arrayBuffer());
      const ls = txt.trimEnd().split(/\r?\n/);
      expect(ls[0]!.startsWith("00|52012345|1|")).toBe(true);
      expect(ls.at(-1)).toBe("99|");
      const conta: Record<string, number> = { "00": 53, "10": 187, "20": 66, "30": 110, "40": 7, "50": 38, "60": 33 };
      for (const l of ls.slice(0, -1)) expect(l.split("|").length).toBe(conta[l.slice(0, 2)]);
      const linhaAna = ls.find((l) => l.startsWith("30|") && l.includes("|ANA CLARA SOUZA|"))!;
      expect(linhaAna).toContain("|ANA CLARA SOUZA|10/03/2019|1|MARTA SOUZA|PAULO SOUZA|2|3||1|76|5208707|0|");
      const codAna = linhaAna.split("|")[2]!;
      const ident = await app.request(`/v1/escola/educacenso/identificacao?ano_id=${ids.ano}`, { headers: { authorization: `Bearer ${tk}` } });
      const lIdent = (await ident.text()).split(/\r?\n/).find((l) => l.startsWith(`${codAna}|`))!;
      expect(lIdent.split("|")).toHaveLength(9);
      const ret = await req("POST", "/v1/escola/educacenso/retorno", { texto: `30|52012345|${codAna}|123456789012|` });
      expect(ret.json).toMatchObject({ lidos: 1, gravados: 1 });
      expect((await req("GET", `/v1/escola/educacenso?ano_id=${ids.ano}`)).json.pessoas.find((p: { nome: string }) => p.nome === "Ana Clara Souza").inep_id).toBe("123456789012");
    });
  });

});
