/**
 * Diploma digital (spec 91 §9.7, spec 92 §5). A faculdade (emissora) gera a Documentação Acadêmica v1.05 do MEC com os
 * dados que o sistema já tem (aluno, Educacenso, histórico), os dirigentes assinam os DadosDiploma com o A3 pelo app
 * instalado (preparar → o app assina no Windows → concluir) e a IES fecha com o e-CNPJ A1 (o mesmo da nota fiscal).
 * O arquivo vai para a registradora (universidade/RNP), que registra e devolve o código de validação.
 */
import { assinarXades, concluirXadesPreparado, prepararXades, verificarXml, xmlDocumentacaoAcademica, type CertificadoSelo, type DadosDocumentacaoMec } from "@caixai/assinatura";
import { dadosCenso, uuidv7 } from "@caixai/core";
import type { Tx } from "@caixai/db";
import { lerPfx } from "@caixai/fiscal";
import { z } from "zod";
import type { Contexto } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { auditar } from "../servicos/empresa.js";
import { decifrar } from "../servicos/cofre.js";

const json = <T>(t: string | null | undefined, p: T): T => {
  try {
    return t ? (JSON.parse(t) as T) : p;
  } catch {
    return p;
  }
};
const Ato = z.object({ tipo: z.enum(["Parecer", "Resolução", "Decreto", "Portaria", "Deliberação", "Lei Federal", "Lei Estadual", "Lei Municipal", "Ato Próprio"]), numero: z.string().trim().min(1).max(40), data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) });
const Endereco = z.object({ logradouro: z.string().trim().min(2).max(150), numero: z.string().trim().max(60).nullable().optional(), bairro: z.string().trim().min(2).max(60), codigo_municipio: z.string().regex(/^\d{7}$/, "Código IBGE com 7 números"), municipio: z.string().trim().min(2), uf: z.string().length(2), cep: z.string().transform((x) => x.replace(/\D/g, "")).pipe(z.string().length(8, "CEP com 8 números")) });
const Ies = z.object({ nome: z.string().trim().min(3).max(255), codigo_mec: z.number().int().positive(), cnpj: z.string(), endereco: Endereco, credenciamento: Ato });
const CursoMec = z.object({ codigo_emec: z.number().int().positive(), modalidade: z.enum(["Presencial", "EAD"]), titulo: z.enum(["Licenciado", "Tecnólogo", "Bacharel", "Médico"]), grau: z.enum(["Tecnólogo", "Bacharelado", "Licenciatura", "Curso sequencial"]), endereco: Endereco, autorizacao: Ato, reconhecimento: Ato, codigo_curriculo: z.string().trim().min(1).max(40), carga_horaria: z.number().positive() });

export function registrarEscolaDiploma({ a, rota, corpo, idDaRota }: Contexto, o: { chaveFiscal?: Uint8Array | null; certificadoIes?: CertificadoSelo | null }) {
  const TELA = { tela: "escola" } as const;

  async function censo(tx: Tx, tenantId: string, alvo: string, id: string) {
    const r = await tx.selectFrom("esc_censo").select(["id", "dados"]).where("tenant_id", "=", tenantId).where("alvo", "=", alvo).where("alvo_id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
    return { id: r?.id ?? null, dados: json<Record<string, unknown>>(r?.dados, {}) };
  }
  async function gravarCenso(tx: Tx, tenantId: string, alvo: string, id: string, dados: Record<string, unknown>) {
    const ja = await censo(tx, tenantId, alvo, id);
    const v = JSON.stringify({ ...ja.dados, ...dados });
    if (ja.id) await tx.updateTable("esc_censo").set({ dados: v, atualizado_em: a.agora() }).where("id", "=", ja.id).execute();
    else await tx.insertInto("esc_censo").values({ id: uuidv7(), tenant_id: tenantId, alvo, alvo_id: id, dados: v, inep_id: null, ...a.controle() }).execute();
  }
  async function certIes(tx: Tx, tenantId: string): Promise<CertificadoSelo | null> {
    if (o.certificadoIes) return o.certificadoIes;
    if (!o.chaveFiscal) return null;
    const cf = await tx.selectFrom("config_fiscal").select(["certificado_cifrado", "senha_cifrada"]).where("tenant_id", "=", tenantId).where("certificado_cifrado", "is not", null).where("apagado_em", "is", null).executeTakeFirst();
    if (!cf?.certificado_cifrado || !cf.senha_cifrada) return null;
    const c = lerPfx(decifrar(o.chaveFiscal, cf.certificado_cifrado), decifrar(o.chaveFiscal, cf.senha_cifrada).toString("utf8"));
    return { chavePem: c.chavePem, certPem: c.certPem };
  }

  rota("GET", "/v1/escola/diploma/config", TELA, async (c) => {
    const s = c.get("sessao");
    return c.json(await a.emTenant(s.tenantId, async (tx) => {
      const cursos = await tx.selectFrom("esc_curso").select(["id", "nome"]).where("tenant_id", "=", s.tenantId).where("nivel", "=", "superior").where("apagado_em", "is", null).orderBy("nome").execute();
      return { ies: (await censo(tx, s.tenantId, "ies", s.tenantId)).dados, cursos: await Promise.all(cursos.map(async (x) => ({ ...x, mec: (await censo(tx, s.tenantId, "curso", x.id)).dados }))), tem_certificado: !!(await certIes(tx, s.tenantId).catch(() => null)) };
    }));
  });
  rota("PUT", "/v1/escola/diploma/ies", TELA, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, Ies);
    await a.emTenant(s.tenantId, (tx) => gravarCenso(tx, s.tenantId, "ies", s.tenantId, e));
    return c.json({ ok: true });
  });
  rota("PUT", "/v1/escola/diploma/curso/:id", TELA, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, CursoMec);
    await a.emTenant(s.tenantId, (tx) => gravarCenso(tx, s.tenantId, "curso", id, e));
    return c.json({ ok: true });
  });

  const NovoDiploma = z.object({
    aluno_id: z.uuid(), curso_id: z.uuid(),
    rg: z.object({ numero: z.string().regex(/^[A-Za-z0-9]{4,15}$/, "RG com 4 a 15 letras e números"), uf: z.string().length(2), orgao: z.string().max(20).nullable().optional() }),
    nacionalidade: z.string().min(2).default("Brasileira"),
    naturalidade: z.object({ codigo_municipio: z.string().regex(/^\d{7}$/), municipio: z.string().min(2), uf: z.string().length(2) }),
    conclusao: z.object({ data_conclusao: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), data_colacao: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), data_expedicao: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }),
    ingresso: z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), forma: z.enum(["Vestibular", "Enem", "Avaliação Seriada", "Seleção Simplificada", "Transferência Ex Officio", "Decisão judicial"]) }),
    enade: z.array(z.object({ condicao: z.enum(["Ingressante", "Concluinte"]), edicao: z.number().int() })).max(4).default([]),
    documentos: z.array(z.object({ tipo: z.enum(["DocumentoIdentidadeDoAluno", "ProvaConclusaoEnsinoMedio", "ProvaColacao", "CertidaoNascimento", "Outros"]), pdf_base64: z.string().min(100).max(8_000_000) })).min(1, "Anexe pelo menos o documento de identidade (PDF)."),
  });
  /** Monta a documentação com o que o sistema tem; o que falta volta numa lista, sem gerar nada. */
  rota("POST", "/v1/escola/diplomas", TELA, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, NovoDiploma);
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const aluno = await tx.selectFrom("cliente").select(["id", "nome", "documento"]).where("tenant_id", "=", s.tenantId).where("id", "=", e.aluno_id).executeTakeFirst();
      if (!aluno) throw naoEncontrado("Aluno");
      const curso = await tx.selectFrom("esc_curso").select(["id", "nome"]).where("tenant_id", "=", s.tenantId).where("id", "=", e.curso_id).executeTakeFirst();
      if (!curso) throw naoEncontrado("Curso");
      const ies = Ies.safeParse((await censo(tx, s.tenantId, "ies", s.tenantId)).dados);
      const cm = CursoMec.safeParse((await censo(tx, s.tenantId, "curso", e.curso_id)).dados);
      // dados pessoais do aluno no cadastro do Educacenso (chaves "registro.campo" do leiaute; as antigas são convertidas)
      const dc = dadosCenso((await censo(tx, s.tenantId, "aluno", e.aluno_id)).dados as Record<string, string>);
      const al = { nascimento: dc["30.7"], sexo: dc["30.11"], mae: dc["30.9"], pai: dc["30.10"] };
      const falta: string[] = [];
      if (!ies.success) falta.push("Dados da faculdade no MEC (código, credenciamento, endereço)");
      if (!cm.success) falta.push(`Dados do curso ${curso.nome} no e-MEC (código, atos, título, grau, currículo)`);
      if (!aluno.documento || aluno.documento.replace(/\D/g, "").length !== 11) falta.push("CPF do aluno");
      if (!al.nascimento) falta.push("Data de nascimento do aluno (Educacenso)");
      if (!al.sexo) falta.push("Sexo do aluno (Educacenso)");
      if (!al.mae && !al.pai) falta.push("Filiação do aluno (Educacenso)");
      // histórico: disciplinas do curso cursadas pelo aluno, com nota, carga, período e docente
      const linhas = await tx.selectFrom("esc_matricula as m").innerJoin("esc_turma as t", "t.id", "m.turma_id").innerJoin("esc_turma_disciplina as td", "td.turma_id", "t.id").innerJoin("esc_disciplina as d", "d.id", "td.disciplina_id").leftJoin("esc_professor as p", "p.id", "td.professor_id").leftJoin("esc_ano as an", "an.id", "t.ano_id")
        .select(["m.id as matricula_id", "td.id as td_id", "d.id as disciplina_id", "d.nome as disciplina", "d.creditos", "td.aulas_semana", "p.nome as professor", "p.id as professor_id", "an.nome as periodo"])
        .where("m.tenant_id", "=", s.tenantId).where("m.aluno_id", "=", e.aluno_id).where("t.curso_id", "=", e.curso_id).where("m.apagado_em", "is", null).execute();
      if (!linhas.length) falta.push("Nenhuma disciplina do curso no histórico do aluno");
      const notas = new Map<string, number | null>();
      for (const n of await tx.selectFrom("esc_nota as n").innerJoin("esc_avaliacao as av", "av.id", "n.avaliacao_id").select(["av.td_id", "n.matricula_id", "n.valor"]).where("n.tenant_id", "=", s.tenantId).where("n.matricula_id", "in", linhas.length ? linhas.map((l) => l.matricula_id) : ["-"]).execute()) {
        const k = `${n.matricula_id}:${n.td_id}`;
        if (n.valor != null) notas.set(k, Math.max(notas.get(k) ?? 0, n.valor / 100));
      }
      const titulacoes = new Map((await tx.selectFrom("esc_censo").select(["alvo_id", "dados"]).where("tenant_id", "=", s.tenantId).where("alvo", "=", "professor").execute()).map((x) => [x.alvo_id, json<Record<string, string>>(x.dados, {}).titulacao]));
      if (falta.length) return { falta };
      const ccm = cm.data!;
      const cursado = linhas.reduce((t, l) => t + (l.creditos ?? 0) * 15, 0);
      const d: DadosDocumentacaoMec = {
        diplomado: { id: aluno.id.replace(/-/g, "").slice(-20), nome: aluno.nome, sexo: al.sexo === "1" || al.sexo === "M" ? "M" : "F", nacionalidade: e.nacionalidade, naturalidade: e.naturalidade, cpf: aluno.documento!, rg: { numero: e.rg.numero, uf: e.rg.uf, orgao: e.rg.orgao ?? null }, nascimento: al.nascimento!, genitores: [al.mae ? { nome: al.mae, sexo: "F" as const } : null, al.pai ? { nome: al.pai, sexo: "M" as const } : null].filter((x): x is { nome: string; sexo: "F" | "M" } => !!x) },
        curso: { nome: curso.nome, codigo_emec: ccm.codigo_emec, modalidade: ccm.modalidade, titulo: ccm.titulo, grau: ccm.grau, endereco: { ...ccm.endereco, numero: ccm.endereco.numero ?? null }, autorizacao: ccm.autorizacao, reconhecimento: ccm.reconhecimento },
        ies: { ...ies.data!, endereco: { ...ies.data!.endereco, numero: ies.data!.endereco.numero ?? null } },
        conclusao: e.conclusao,
        historico: {
          codigo_curriculo: ccm.codigo_curriculo,
          disciplinas: linhas.map((l) => {
            const nota = notas.get(`${l.matricula_id}:${l.td_id}`) ?? null;
            return { codigo: l.disciplina_id.replace(/-/g, "").slice(0, 12).toUpperCase(), nome: l.disciplina, periodo: l.periodo ?? "-", carga_horas: (l.creditos ?? l.aulas_semana) * 15, nota, situacao: nota == null ? "pendente" : nota >= 6 ? "aprovado" : "reprovado", docente: { nome: l.professor ?? "Coordenação do curso", titulacao: (titulacoes.get(l.professor_id ?? "") as "Mestrado" | undefined) ?? "Especialização" } };
          }),
          carga_integralizada: Math.min(cursado, ccm.carga_horaria) || ccm.carga_horaria, carga_curso: ccm.carga_horaria, ingresso: e.ingresso, emitido_em: new Date(a.agora()), enade: e.enade,
        },
        documentos: e.documentos,
      };
      const g = xmlDocumentacaoAcademica(d);
      const id = uuidv7();
      await tx.insertInto("esc_diploma").values({ id, tenant_id: s.tenantId, aluno_id: e.aluno_id, curso_id: e.curso_id, estado: "rascunho", xml: g.xml, id_diploma: g.idDiploma, id_requisicao: g.idRequisicao, pendente: null, assinantes: "[]", codigo_validacao: null, dados: JSON.stringify({ ...e, documentos: e.documentos.map((x) => x.tipo) }), ...a.controle() }).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "escola", acao: "diploma_gerado", entidade: "esc_diploma", entidadeId: id, depois: { aluno: aluno.nome, curso: curso.nome } });
      return { id, id_diploma: g.idDiploma };
    });
    if ("falta" in r) throw new ErroApi(422, "faltam_dados", `Para gerar o diploma falta: ${r.falta.join("; ")}.`);
    return c.json(r, 201);
  });

  async function diplomaDa(tx: Tx, tenantId: string, id: string) {
    const d = await tx.selectFrom("esc_diploma").selectAll().where("tenant_id", "=", tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
    if (!d) throw naoEncontrado("Diploma");
    return d;
  }
  rota("GET", "/v1/escola/diplomas", TELA, async (c) => {
    const s = c.get("sessao");
    return c.json(await a.emTenant(s.tenantId, async (tx) => (await tx.selectFrom("esc_diploma as d").innerJoin("cliente as cl", "cl.id", "d.aluno_id").innerJoin("esc_curso as cu", "cu.id", "d.curso_id").select(["d.id", "cl.nome as aluno", "cu.nome as curso", "d.estado", "d.assinantes", "d.codigo_validacao", "d.criado_em"]).where("d.tenant_id", "=", s.tenantId).where("d.apagado_em", "is", null).orderBy("d.criado_em", "desc").execute()).map((x) => ({ ...x, assinantes: json<string[]>(x.assinantes, []) }))));
  });

  /** A3: o servidor prepara; o app instalado assina no Windows o texto devolvido e manda o valor em /concluir. */
  rota("POST", "/v1/escola/diplomas/:id/preparar", TELA, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ cert_pem: z.string().includes("BEGIN CERTIFICATE").max(20_000) }));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const d = await diplomaDa(tx, s.tenantId, id);
      if (d.estado !== "rascunho" && d.estado !== "assinando") throw new ErroApi(409, "estado", "Este diploma já foi fechado pela faculdade.");
      const p = prepararXades(d.xml, d.id_diploma, e.cert_pem, { independente: true });
      await tx.updateTable("esc_diploma").set({ pendente: JSON.stringify({ xml: p.xmlPreparado, id: p.idAssinatura }), estado: "assinando", atualizado_em: a.agora() }).where("id", "=", id).execute();
      return { assinar_base64: Buffer.from(p.assinarIsto, "utf8").toString("base64") };
    });
    return c.json(r);
  });
  rota("POST", "/v1/escola/diplomas/:id/concluir", TELA, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ assinatura_base64: z.string().regex(/^[A-Za-z0-9+/=]+$/).max(4000) }));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const d = await diplomaDa(tx, s.tenantId, id);
      const p = json<{ xml: string; id: string } | null>(d.pendente, null);
      if (!p) throw new ErroApi(409, "sem_preparo", "Prepare a assinatura antes.");
      const xml = concluirXadesPreparado(p.xml, p.id, e.assinatura_base64);
      const v = verificarXml(xml).at(-1);
      if (!v?.valida) throw new ErroApi(422, "assinatura_invalida", "A assinatura não confere com o certificado escolhido.");
      const assinantes = [...json<string[]>(d.assinantes, []), v.titular];
      await tx.updateTable("esc_diploma").set({ xml, pendente: null, assinantes: JSON.stringify(assinantes), atualizado_em: a.agora() }).where("id", "=", id).execute();
      return { assinantes };
    });
    return c.json(r);
  });
  /** A faculdade fecha com o e-CNPJ A1 (o mesmo da nota fiscal): assina os DadosDiploma e a requisição inteira. */
  rota("POST", "/v1/escola/diplomas/:id/fechar", TELA, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const d = await diplomaDa(tx, s.tenantId, id);
      if (d.estado === "assinado" || d.estado === "enviado" || d.estado === "registrado") throw new ErroApi(409, "estado", "Já fechado.");
      if (!json<string[]>(d.assinantes, []).length) throw new ErroApi(409, "sem_dirigentes", "Antes, os dirigentes (reitor ou diretor e secretário) assinam com o certificado deles.");
      const cert = await certIes(tx, s.tenantId);
      if (!cert) throw new ErroApi(409, "sem_certificado", "Cadastre o e-CNPJ A1 da faculdade em Fiscal para fechar o diploma.");
      let xml = assinarXades(d.xml, d.id_diploma, cert, { independente: true });
      xml = assinarXades(xml, d.id_requisicao, cert, { pai: "DocumentacaoAcademicaRegistro" });
      const v = verificarXml(xml);
      if (!v.every((x) => x.valida)) throw new ErroApi(500 as never, "assinaturas", "Alguma assinatura não confere.");
      await tx.updateTable("esc_diploma").set({ xml, estado: "assinado", assinantes: JSON.stringify([...json<string[]>(d.assinantes, []), `${v.at(-1)!.titular} (IES)`]), atualizado_em: a.agora() }).where("id", "=", id).execute();
      return { assinaturas: v.length };
    });
    return c.json(r);
  });
  rota("GET", "/v1/escola/diplomas/:id/xml", TELA, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const d = await a.emTenant(s.tenantId, (tx) => diplomaDa(tx, s.tenantId, id));
    return c.body(new TextEncoder().encode(d.xml), 200, { "content-type": "application/xml; charset=utf-8", "content-disposition": `attachment; filename="documentacao-academica-${d.id_diploma}.xml"` });
  });
  rota("PATCH", "/v1/escola/diplomas/:id", TELA, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ estado: z.enum(["enviado", "registrado"]), codigo_validacao: z.string().trim().max(80).nullable().default(null) }));
    await a.emTenant(s.tenantId, (tx) => tx.updateTable("esc_diploma").set({ estado: e.estado, codigo_validacao: e.codigo_validacao, atualizado_em: a.agora() }).where("tenant_id", "=", s.tenantId).where("id", "=", id).execute());
    return c.json({ ok: true });
  });
}
