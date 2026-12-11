import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { hojeEm } from "@caixai/core";
import { abrirSqliteNode, criarArmazem, type Armazem } from "@caixai/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarApp, type AppCaixai } from "../src/index.js";

/** Dia de vencimento que cai daqui a 3 dias (1 a 28): a 1a mensalidade entra na janela de 10 dias em qualquer dia do mes. */
const VENCE_LOGO = (() => {
  const d = Number(new Date(Date.now() - 3 * 3_600_000 + 3 * 86_400_000).toISOString().slice(8, 10));
  return d > 28 ? 1 : d;
})();

/** O gerador de verdade (apps/horario, Python + OR-Tools), quando a máquina tem. */
const PYTHON = process.env.PYTHON ?? "python";
const temGerador = (() => {
  try {
    execFileSync(PYTHON, ["-c", "import ortools"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();
const portaLivre = () =>
  new Promise<number>((r) => {
    const s = createServer().listen(0, () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => r(p));
    });
  });

describe.skipIf(!temGerador)("escolas (spec 91): da secretaria à área do aluno, com o gerador de horário de verdade", () => {
  let a: Armazem;
  let app: AppCaixai;
  let tk = "";
  let gerador: ChildProcess;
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

  beforeAll(async () => {
    const porta = await portaLivre();
    gerador = spawn(PYTHON, ["-m", "horario.servidor"], { cwd: resolve(__dirname, "../../horario"), env: { ...process.env, HORARIO_PORTA: String(porta), HORARIO_HOST: "127.0.0.1", HORARIO_TOKEN: "tk-horario", HORARIO_TRABALHADORES: "4" }, stdio: "ignore" });
    for (let i = 0; i < 100; i++) {
      const ok = await fetch(`http://127.0.0.1:${porta}/saude`).then((r) => r.ok).catch(() => false);
      if (ok) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    a = criarArmazem("sqlite", (await abrirSqliteNode(":memory:")).db, { no: "nuvem" });
    // Sócio falso: acha o id do Beto na lista que a API mandou e devolve a regra em JSON (com texto em volta, como modelo real faz)
    const ia = {
      async *responder(msgs: { role: string; content: unknown }[]) {
        const sis = String(msgs[0]!.content);
        const beto = /"id":"([0-9a-f-]{36})","nome":"Beto Português"/.exec(sis)?.[1];
        const pedido = String(msgs.at(-1)!.content);
        if (!beto || !pedido.includes("Beto")) return void (yield '{"acoes":[],"explicacao":"Não achei o professor."}');
        yield "Claro! ";
        yield JSON.stringify({ acoes: [{ tipo: "indisponivel", professor_id: beto, marcas: ["manha-4-1", "manha-4-2", "manha-4-3", "manha-4-4", "manha-4-5"], valor: null }, { tipo: "indisponivel", professor_id: "00000000-0000-7000-8000-000000000000", marcas: ["manha-0-1"] }], explicacao: "Beto não dá aula na sexta de manhã." });
      },
    };
    app = criarApp(a, { permiteCadastro: true, ia: ia as never, horario: { url: `http://127.0.0.1:${porta}`, token: "tk-horario" }, canais: { gateway: null, chave: new Uint8Array(32).fill(5), urlPublica: "https://escola.test" } });
    tk = (await (await app.request("/v1/empresas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ empresa: "Colégio Aurora", nome: "Diretora Lia", email: "lia@aurora.com", senha: "senha-forte-1" }) })).json()).token;
  }, 60_000);
  afterAll(async () => {
    gerador?.kill();
    await a.fechar();
  });

  it("configuração da avaliação: a escola escolhe nota ou conceito (validada)", async () => {
    expect((await req("GET", "/v1/escola/config")).json.avaliacao).toMatchObject({ tipo: "nota", periodos: 4, media_aprovacao: 6 });
    const ruim = await req("PUT", "/v1/escola/config", { avaliacao: { tipo: "conceito", periodos: 4, media_aprovacao: 6, media_recuperacao: null, pesos_periodo: [], frequencia_minima: 75, conceitos: [{ conceito: "A", minimo: 8 }], parecer_descritivo: false, casas: 1 }, aviso_falta: true, recado_whatsapp: true, sabado: false });
    expect(ruim.status).toBe(422);
    expect(ruim.json.mensagem).toContain("pelo menos dois conceitos");
    const ok = await req("PUT", "/v1/escola/config", { avaliacao: { tipo: "nota", periodos: 4, media_aprovacao: 6, media_recuperacao: null, pesos_periodo: [], frequencia_minima: 75, conceitos: [{ conceito: "A", minimo: 9 }, { conceito: "B", minimo: 7 }, { conceito: "C", minimo: 5 }, { conceito: "D", minimo: 0 }], parecer_descritivo: false, casas: 1 }, aviso_falta: true, recado_whatsapp: true, sabado: false });
    expect(ok.status).toBe(200);
  });

  it("cadastros: ano letivo (conta da LDB), tempos, curso, série, disciplinas, grade, salas, professores, turmas", async () => {
    ids.ano = await criar("/v1/escola/anos", { nome: "2027", inicio: "2027-02-01", fim: "2027-12-10", periodos: [{ nome: "1º bimestre", inicio: "2027-02-01", fim: "2027-04-15" }], sem_aula: ["2027-04-21", "2027-09-07"], minutos_por_dia: 250 });
    const cal = (await req("GET", `/v1/escola/anos/${ids.ano}/calendario`)).json;
    expect(cal.dias_letivos).toBeGreaterThanOrEqual(200);
    expect(cal.ok).toBe(true);
    for (let o = 1; o <= 5; o++) await criar("/v1/escola/tempos", { turno: "manha", ordem: o, inicio: `0${6 + o}:00`.slice(-5), fim: `0${6 + o}:50`.slice(-5) });
    ids.curso = await criar("/v1/escola/cursos", { nome: "Ensino Fundamental II", nivel: "fundamental" });
    ids.serie = await criar("/v1/escola/series", { curso_id: ids.curso, nome: "6º ano", ordem: 6, mensalidade: 80000 });
    ids.mat = await criar("/v1/escola/disciplinas", { curso_id: ids.curso, nome: "Matemática", pesada: true });
    ids.por = await criar("/v1/escola/disciplinas", { curso_id: ids.curso, nome: "Português" });
    ids.cie = await criar("/v1/escola/disciplinas", { curso_id: ids.curso, nome: "Ciências", tipo_sala: "laboratorio" });
    expect((await req("PUT", `/v1/escola/series/${ids.serie}/grade`, [{ disciplina_id: ids.mat, aulas_semana: 5 }, { disciplina_id: ids.por, aulas_semana: 5 }, { disciplina_id: ids.cie, aulas_semana: 3 }])).status).toBe(200);
    ids.lab = await criar("/v1/escola/salas", { nome: "Laboratório", tipo: "laboratorio" });
    ids.ana = await criar("/v1/escola/professores", { nome: "Ana Matemática", max_dia: 4 });
    ids.beto = await criar("/v1/escola/professores", { nome: "Beto Português", indisponivel: ["manha-0-1", "manha-0-2"] });
    ids.cris = await criar("/v1/escola/professores", { nome: "Cris Ciências" });
    ids.t6a = await criar("/v1/escola/turmas", { ano_id: ids.ano, serie_id: ids.serie, nome: "6º A", turno: "manha", capacidade: 30 });
    ids.t6b = await criar("/v1/escola/turmas", { ano_id: ids.ano, serie_id: ids.serie, nome: "6º B", turno: "manha", capacidade: 30 });
    for (const t of [ids.t6a, ids.t6b]) {
      expect((await req("POST", `/v1/escola/turmas/${t}/da-grade`)).json.criadas).toBe(3);
      expect((await req("PUT", `/v1/escola/turmas/${t}/disciplinas`, [{ disciplina_id: ids.mat, professor_id: ids.ana, aulas_semana: 5 }, { disciplina_id: ids.por, professor_id: ids.beto, aulas_semana: 5 }, { disciplina_id: ids.cie, professor_id: ids.cris, aulas_semana: 3 }])).status).toBe(200);
    }
    const tds = (await req("GET", `/v1/escola/turmas/${ids.t6a}/disciplinas`)).json;
    expect(tds.map((x: { professor: string }) => x.professor).sort()).toEqual(["Ana Matemática", "Beto Português", "Cris Ciências"]);
    ids.td_mat6a = tds.find((x: { disciplina: string }) => x.disciplina === "Matemática").id;
  });

  it("o Sócio traduz a regra dita em português; só muda depois de aplicar; id inventado é descartado", async () => {
    const r = await req("POST", "/v1/escola/horario/regra", { texto: "O Beto não pode dar aula na sexta de manhã" });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json.acoes).toHaveLength(1);
    expect(r.json.acoes[0]).toMatchObject({ tipo: "indisponivel", professor: "Beto Português" });
    expect(r.json.explicacao).toContain("sexta");
    let beto = (await req("GET", "/v1/escola/professores")).json.find((p: { nome: string }) => p.nome === "Beto Português");
    expect(beto.indisponivel).toEqual(["manha-0-1", "manha-0-2"]);
    const ap = await req("POST", "/v1/escola/horario/regra/aplicar", { acoes: r.json.acoes.map(({ professor, ...x }: { professor: string }) => x) });
    expect(ap.status, JSON.stringify(ap.json)).toBe(200);
    beto = (await req("GET", "/v1/escola/professores")).json.find((p: { nome: string }) => p.nome === "Beto Português");
    expect(beto.indisponivel).toEqual(["manha-0-1", "manha-0-2", "manha-4-1", "manha-4-2", "manha-4-3", "manha-4-4", "manha-4-5"]);
    expect((await req("POST", "/v1/escola/horario/regra", { texto: "a Joana sai cedo" })).json.acoes).toEqual([]);
  });

  it("pré-requisito em círculo é recusado", async () => {
    const x = await criar("/v1/escola/disciplinas", { nome: "X", pre_requisitos: [] });
    const y = await criar("/v1/escola/disciplinas", { nome: "Y", pre_requisitos: [x] });
    const r = await req("PATCH", `/v1/escola/disciplinas/${x}`, { pre_requisitos: [y] });
    expect(r.status).toBe(422);
    expect(r.json.mensagem).toContain("círculo");
  });

  it("matrícula: aluno novo, mensalidade com desconto de irmão, um login por aluno; turma cheia e duplicada recusadas", async () => {
    const r = await req("POST", "/v1/escola/matriculas", { turma_id: ids.t6a, aluno: { nome: "João Pedro Lima", telefone: "(62) 99911-2233" }, mensalidade: { valor: 80000, dia_vencimento: VENCE_LOGO, forma: "boleto", inicio: hojeEm("America/Sao_Paulo"), meses: 11 }, desconto_pct: 10, motivo_desconto: "irmão" });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    ids.joao = r.json.aluno_id;
    ids.mjoao = r.json.id;
    expect(r.json.acesso.login).toBe("5562999112233");
    ids.area = r.json.acesso.link.split("/#/cliente/")[1];
    ids.senha = r.json.acesso.senha_provisoria;
    const rec = await a.semTenant((tx) => tx.selectFrom("recorrencia").select(["valor", "fim"]).where("id", "=", r.json.recorrencia_id).executeTakeFirstOrThrow());
    const fim = new Date(`${hojeEm("America/Sao_Paulo")}T12:00:00Z`);
    fim.setUTCMonth(fim.getUTCMonth() + 10);
    expect(rec).toEqual({ valor: 72000, fim: fim.toISOString().slice(0, 10) });
    expect((await req("POST", "/v1/escola/matriculas", { turma_id: ids.t6a, aluno_id: ids.joao })).json.erro).toBe("ja_matriculado");
    const m2 = await req("POST", "/v1/escola/matriculas", { turma_id: ids.t6a, aluno: { nome: "Maria Clara", email: "maria@familia.com" }, dar_acesso: false });
    expect(m2.status).toBe(201);
    ids.mmaria = m2.json.id;
    expect(m2.json.acesso).toBeNull();
    expect((await req("GET", `/v1/escola/matriculas?turma_id=${ids.t6a}`)).json.map((x: { aluno: string }) => x.aluno)).toEqual(["João Pedro Lima", "Maria Clara"]);
    const dec = (await req("GET", `/v1/escola/matriculas/${ids.mjoao}/declaracao`)).json;
    expect(dec).toMatchObject({ escola: "Colégio Aurora", aluno: "João Pedro Lima", turma: "6º A", ano: "2027", situacao: "ativa" });
  });

  it("horário: gera pelo serviço apartado, confere, recusa ajuste com conflito e publica", async () => {
    const inst = (await req("GET", `/v1/escola/horario/instancia?ano_id=${ids.ano}&turno=manha`)).json;
    expect(inst.inst.aulas).toHaveLength(6);
    expect(inst.diagnostico).toEqual([]);
    const g = await req("POST", "/v1/escola/horario/gerar", { ano_id: ids.ano, turno: "manha", tempo_max_s: 10 });
    expect(g.status, JSON.stringify(g.json)).toBe(201);
    ids.versao = g.json.id;
    const v = (await req("GET", `/v1/escola/horario/versoes/${ids.versao}`)).json;
    expect(v.conflitos).toEqual([]);
    expect(v.aulas).toHaveLength(26);
    // Beto nunca na segunda nas 2 primeiras aulas; Ciências sempre no laboratório
    expect(v.aulas.filter((x: { professor: string; dia: number; ordem: number }) => x.professor === "Beto Português" && x.dia === 0 && x.ordem <= 2)).toEqual([]);
    expect(v.aulas.filter((x: { disciplina: string }) => x.disciplina === "Ciências").every((x: { sala: string }) => x.sala === "Laboratório")).toBe(true);
    // mover uma aula da Ana de 6º A para o horário em que ela está no 6º B: conflito
    const aulaA = v.aulas.find((x: { turma: string; professor: string }) => x.turma === "6º A" && x.professor === "Ana Matemática");
    const aulaB = v.aulas.find((x: { turma: string; professor: string; slot: number }) => x.turma === "6º B" && x.professor === "Ana Matemática");
    const mover = await req("PATCH", `/v1/escola/horario/versoes/${ids.versao}/aulas/${aulaA.id}`, { slot: aulaB.slot });
    expect(mover.status).toBe(409);
    expect(mover.json.mensagem).toMatch(/Ana Matemática está em duas turmas|6º A tem duas aulas/);
    expect((await req("POST", `/v1/escola/horario/versoes/${ids.versao}/publicar`)).status).toBe(200);
    expect((await req("PATCH", `/v1/escola/horario/versoes/${ids.versao}/aulas/${aulaA.id}`, { travada: true })).json.erro).toBe("publicado");
  }, 60_000);

  it("impossível de propósito: diz o que trava (sem chamar o gerador)", async () => {
    const ano = await criar("/v1/escola/anos", { nome: "Teste", inicio: "2027-02-01", fim: "2027-06-30", periodos: [], sem_aula: [], minutos_por_dia: 200 });
    await criar("/v1/escola/tempos", { turno: "tarde", ordem: 1, inicio: "13:00", fim: "13:50" });
    const t = await criar("/v1/escola/turmas", { ano_id: ano, nome: "Reforço", turno: "tarde" });
    await req("PUT", `/v1/escola/turmas/${t}/disciplinas`, [{ disciplina_id: ids.mat, professor_id: ids.ana, aulas_semana: 9 }]);
    const r = await req("POST", "/v1/escola/horario/gerar", { ano_id: ano, turno: "tarde", tempo_max_s: 5 });
    expect(r.status).toBe(422);
    expect(r.json.mensagem).toContain("Não dá para montar o horário");
  });

  it("professor: perfil Professor só lança nas aulas dele; chamada com falta, conteúdo e tarefa", async () => {
    const perfis = (await req("GET", "/v1/perfis")).json as { id: string; nome: string }[];
    const loja = (await req("GET", "/v1/lojas")).json[0].id;
    const u = await req("POST", "/v1/usuarios", { nome: "Ana Matemática", email: "ana@aurora.com", senha: "senha-forte-ana1", perfis: [perfis.find((p) => p.nome === "Professor")!.id], lojas: [loja] });
    expect(u.status, JSON.stringify(u.json)).toBe(201);
    await req("PATCH", `/v1/escola/professores/${ids.ana}`, { usuario_id: u.json.id });
    const tkAna = (await req("POST", "/v1/sessoes", { email: "ana@aurora.com", senha: "senha-forte-ana1" }, null)).json.token;
    // o dia mais recente (até hoje) em que a Ana tem aula
    let data = "";
    let aulas: { td_id: string; ordem: number; turma: string }[] = [];
    for (let i = 0; i < 7 && !aulas.length; i++) {
      const d = hojeEm("America/Sao_Paulo", Date.now() - i * 86_400_000);
      const r = (await req("GET", `/v1/escola/minhas-aulas?data=${d}`, undefined, tkAna)).json;
      if (r.aulas.length) {
        data = d;
        aulas = r.aulas;
      }
    }
    expect(aulas.length).toBeGreaterThan(0);
    const aula = aulas.find((x) => x.turma === "6º A") ?? aulas[0]!;
    const ch = (await req("GET", `/v1/escola/chamada?td_id=${aula.td_id}&data=${data}&tempo=${aula.ordem}`, undefined, tkAna)).json;
    expect(ch.alunos.length).toBeGreaterThan(0);
    const presencas = ch.alunos.map((al: { matricula_id: string; aluno: string }) => ({ matricula_id: al.matricula_id, presenca: al.aluno.startsWith("João") ? "F" : "P" }));
    const salvo = await req("PUT", "/v1/escola/chamada", { td_id: aula.td_id, data, tempo: aula.ordem, conteudo: "Frações equivalentes", tarefa: "Exercícios 1 a 10 da página 42", presencas }, tkAna);
    expect(salvo.status, JSON.stringify(salvo.json)).toBe(200);
    expect(salvo.json.avisados).toBe(0); // sem WhatsApp conectado o aviso não sai, mas fica marcado
    // Ana não lança na aula de Português
    const tdPor = (await req("GET", `/v1/escola/turmas/${ids.t6a}/disciplinas`)).json.find((x: { disciplina: string }) => x.disciplina === "Português").id;
    expect((await req("GET", `/v1/escola/chamada?td_id=${tdPor}&data=${data}&tempo=1`, undefined, tkAna)).status).toBe(403);
    ids.tkAna = tkAna;
    ids.td_aula = aula.td_id;
  });

  it("avaliações e notas: média do bimestre e boletim do aluno", async () => {
    const td = ids.td_aula!;
    const p1 = (await req("POST", `/v1/escola/diario/${td}/avaliacoes`, { periodo: 1, nome: "Prova 1", peso: 2 }, ids.tkAna)).json.id;
    const t1 = (await req("POST", `/v1/escola/diario/${td}/avaliacoes`, { periodo: 1, nome: "Trabalho", peso: 1 }, ids.tkAna)).json.id;
    expect((await req("POST", `/v1/escola/diario/${td}/avaliacoes`, { periodo: 5, nome: "X" }, ids.tkAna)).status).toBe(422);
    const mats = (await req("GET", `/v1/escola/diario/${td}/notas`, undefined, ids.tkAna)).json.alunos as { matricula_id: string; aluno: string }[];
    const joao = mats.find((m) => m.aluno.startsWith("João"))!.matricula_id;
    expect((await req("PUT", `/v1/escola/avaliacoes/${p1}/notas`, [{ matricula_id: joao, valor: 8 }], ids.tkAna)).status).toBe(200);
    expect((await req("PUT", `/v1/escola/avaliacoes/${t1}/notas`, [{ matricula_id: joao, valor: 5 }], ids.tkAna)).status).toBe(200);
    const mapa = (await req("GET", `/v1/escola/diario/${td}/notas`, undefined, ids.tkAna)).json;
    const lj = mapa.alunos.find((m: { aluno: string }) => m.aluno.startsWith("João"));
    expect(lj.medias[0]).toBe(7);
    expect(lj.faltas).toBe(1);
    expect(lj.situacao).toBe("cursando");
    const bol = (await req("GET", `/v1/escola/alunos/${ids.joao}/boletim`)).json;
    expect(bol[0].disciplinas.find((d: { td_id: string }) => d.td_id === td)).toMatchObject({ medias: [7, null, null, null], faltas: 1, aulas_dadas: 1, frequencia: 0 });
  });

  it("recados com confirmação de leitura; ocorrência de saúde fica restrita", async () => {
    const r = await req("POST", "/v1/escola/recados", { titulo: "Reunião de pais", texto: "Sexta às 19h no auditório.", alvo: "turma", alvo_id: ids.t6a }, ids.tkAna);
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    expect(r.json.destinatarios).toBe(2);
    ids.recado = r.json.id;
    expect((await req("POST", "/v1/escola/recados", { titulo: "Geral", texto: "x", alvo: "escola" }, ids.tkAna)).status).toBe(403);
    const oc = await req("POST", `/v1/escola/matriculas/${ids.mjoao}/ocorrencias`, { tipo: "saude", texto: "Alergia a amendoim", restrita: false, visivel_aluno: true }, ids.tkAna);
    expect(oc.status).toBe(201);
    const lista = (await req("GET", `/v1/escola/matriculas/${ids.mjoao}/ocorrencias`)).json;
    expect(lista[0]).toMatchObject({ restrita: true, visivel_aluno: false });
  });

  it("área do aluno: entra com o login dele, vê horário, boletim, tarefa, recado e financeiro; marca o recado como lido", async () => {
    const ent = await req("POST", `/v1/publico/area/${ids.area}/entrar`, { login: "(62) 99911-2233", senha: ids.senha }, null);
    expect(ent.status).toBe(200);
    const h = { "x-area-sessao": ent.json.sessao };
    const e = (await req("GET", `/v1/publico/area/${ids.area}/escola`, undefined, null, h)).json;
    expect(e.matriculas[0].turma).toBe("6º A");
    expect(e.horario.length).toBe(13);
    expect(e.recados).toEqual([expect.objectContaining({ titulo: "Reunião de pais", lido: false })]);
    expect(e.tarefas[0]).toMatchObject({ tarefa: "Exercícios 1 a 10 da página 42", disciplina: "Matemática" });
    expect(e.financeiro.length).toBeGreaterThan(0);
    expect(e.financeiro.every((t: { valor: number }) => t.valor === 72000)).toBe(true);
    expect(e.ocorrencias).toEqual([]); // saúde nunca aparece
    expect(e.aviso_menor).toContain("responsável");
    expect((await req("POST", `/v1/publico/area/${ids.area}/escola/recados/${ids.recado}/lido`, {}, null, h)).status).toBe(200);
    const leit = (await req("GET", `/v1/escola/recados/${ids.recado}/leituras`)).json;
    expect(leit.find((x: { aluno: string }) => x.aluno.startsWith("João")).lido_em).toBeTruthy();
    expect((await req("GET", "/v1/escola/recados")).json[0]).toMatchObject({ total: 2, lidos: 1 });
    expect((await req("GET", `/v1/publico/area/${ids.area}/escola`, undefined, null)).status).toBe(401);
  });

  it("escola que usa conceito: lança A/B/C e o boletim mostra o conceito", async () => {
    await req("PUT", "/v1/escola/config", { avaliacao: { tipo: "conceito", periodos: 4, media_aprovacao: 6, media_recuperacao: null, pesos_periodo: [], frequencia_minima: 75, conceitos: [{ conceito: "A", minimo: 9 }, { conceito: "B", minimo: 7 }, { conceito: "C", minimo: 5 }, { conceito: "D", minimo: 0 }], parecer_descritivo: false, casas: 1 }, aviso_falta: true, recado_whatsapp: true, sabado: false });
    const av = (await req("POST", `/v1/escola/diario/${ids.td_aula}/avaliacoes`, { periodo: 2, nome: "Projeto" })).json.id;
    expect((await req("PUT", `/v1/escola/avaliacoes/${av}/notas`, [{ matricula_id: ids.mjoao, conceito: "Z" }])).status).toBe(422);
    expect((await req("PUT", `/v1/escola/avaliacoes/${av}/notas`, [{ matricula_id: ids.mjoao, conceito: "A" }])).status).toBe(200);
    const bol = (await req("GET", `/v1/escola/alunos/${ids.joao}/boletim`)).json;
    expect(bol[0].tipo).toBe("conceito");
    expect(bol[0].disciplinas.find((d: { td_id: string }) => d.td_id === ids.td_aula).medias[1]).toBe(9.5);
  });

  it("faculdade: matriz com pré-requisito, turmas ofertadas, horário da noite e o aluno monta a grade", async () => {
    const curso = await criar("/v1/escola/cursos", { nome: "Sistemas de Informação", nivel: "superior", creditos_total: 12, creditos_min: 4, creditos_max: 8 });
    const sem = await criar("/v1/escola/anos", { nome: "2027/1", inicio: "2027-02-01", fim: "2027-06-30", periodos: [], sem_aula: [], minutos_por_dia: 200 });
    for (let o = 1; o <= 4; o++) await criar("/v1/escola/tempos", { turno: "noite", ordem: o, inicio: `${18 + o}:00`, fim: `${18 + o}:50` });
    const calc1 = await criar("/v1/escola/disciplinas", { curso_id: curso, nome: "Cálculo I", creditos: 4, semestre: 1 });
    const calc2 = await criar("/v1/escola/disciplinas", { curso_id: curso, nome: "Cálculo II", creditos: 4, semestre: 2, pre_requisitos: [calc1] });
    const prog = await criar("/v1/escola/disciplinas", { curso_id: curso, nome: "Programação", creditos: 4, semestre: 1 });
    const prof = await criar("/v1/escola/professores", { nome: "Dr. Rui" });
    const prof2 = await criar("/v1/escola/professores", { nome: "Dra. Sol" });
    const oferta = async (nome: string, disc: string, p: string) => {
      const t = await criar("/v1/escola/turmas", { ano_id: sem, curso_id: curso, nome, turno: "noite", capacidade: 2, oferta: true });
      await req("PUT", `/v1/escola/turmas/${t}/disciplinas`, [{ disciplina_id: disc, professor_id: p, aulas_semana: 2 }]);
      return t;
    };
    const tCalc1 = await oferta("Cálculo I - N1", calc1, prof);
    const tProg = await oferta("Programação - N1", prog, prof2);
    const tCalc2 = await oferta("Cálculo II - N1", calc2, prof);
    const g = await req("POST", "/v1/escola/horario/gerar", { ano_id: sem, turno: "noite", tempo_max_s: 10 });
    expect(g.status, JSON.stringify(g.json)).toBe(201);
    expect((await req("POST", `/v1/escola/horario/versoes/${g.json.id}/publicar`)).status).toBe(200);
    // Cálculo I e Programação são do 1º semestre: o gerador não põe no mesmo horário
    const v = (await req("GET", `/v1/escola/horario/versoes/${g.json.id}`)).json;
    const sl = (n: string) => v.aulas.filter((x: { turma: string }) => x.turma === n).map((x: { slot: number }) => x.slot);
    expect(sl("Cálculo I - N1").some((s: number) => sl("Programação - N1").includes(s))).toBe(false);
    // calouro matriculado pela secretaria em Cálculo I, monta o resto pela área
    const m = await req("POST", "/v1/escola/matriculas", { turma_id: tCalc1, aluno: { nome: "Bia Calouro", email: "bia@uni.com" } });
    const area = m.json.acesso.link.split("/#/cliente/")[1];
    const ent = await req("POST", `/v1/publico/area/${area}/entrar`, { login: "bia@uni.com", senha: m.json.acesso.senha_provisoria }, null);
    const h = { "x-area-sessao": ent.json.sessao };
    const grade = (await req("GET", `/v1/publico/area/${area}/escola/grade`, undefined, null, h)).json;
    expect(grade.liberadas.map((d: { nome: string }) => d.nome)).toEqual(["Programação"]);
    expect(grade.ofertas.map((x: { disciplina: string }) => x.disciplina).sort()).toEqual(["Cálculo I", "Programação"]);
    expect(grade.integralizacao).toMatchObject({ feitos: 0, total: 12 });
    const ruim = (await req("POST", `/v1/publico/area/${area}/escola/grade/conferir`, { turmas: [tCalc2] }, null, h)).json;
    expect(ruim.ok).toBe(false);
    const bom = (await req("POST", `/v1/publico/area/${area}/escola/grade/conferir`, { turmas: [tCalc1, tProg] }, null, h)).json;
    expect(bom).toMatchObject({ ok: true, creditos: 8 });
    expect((await req("POST", `/v1/publico/area/${area}/escola/grade/matricular`, { turmas: [tCalc1, tProg] }, null, h)).status).toBe(200);
    const mats = (await req("GET", `/v1/escola/matriculas?aluno_id=${m.json.aluno_id}`)).json.filter((x: { situacao: string }) => x.situacao === "ativa");
    expect(mats.map((x: { turma: string }) => x.turma).sort()).toEqual(["Cálculo I - N1", "Programação - N1"]);
  }, 60_000);

  it("trancar a matrícula para a mensalidade", async () => {
    expect((await req("PATCH", `/v1/escola/matriculas/${ids.mjoao}`, { situacao: "trancada" })).status).toBe(200);
    const m = await a.semTenant((tx) => tx.selectFrom("esc_matricula").select("recorrencia_id").where("id", "=", ids.mjoao!).executeTakeFirstOrThrow());
    const rec = await a.semTenant((tx) => tx.selectFrom("recorrencia").select("status").where("id", "=", m.recorrencia_id!).executeTakeFirstOrThrow());
    expect(rec.status).toBe("cancelada");
  });
});
