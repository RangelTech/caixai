/**
 * Rematrícula online e matrícula nova pelo link (spec 91 §9.5). A secretaria abre a campanha; o sistema propõe a série
 * (aprovado → próxima; reprovado → a mesma; última série → não recebe). O responsável financeiro recebe o link, confere,
 * escolhe a turma, autoriza (ou não) o uso de imagem e assina o contrato de serviços educacionais pelo fluxo de
 * assinatura (spec 92). Com o contrato assinado, a matrícula do ano novo e o título da taxa nascem sozinhos.
 * Débito: padrão "só avisar"; a escola pode ligar "bloquear rematrícula com débito" (Lei 9.870/1999, art. 5º).
 */
import { createHash, randomBytes } from "node:crypto";
import { CONFIG_AVALIACAO_PADRAO, hojeEm, uuidv7 } from "@caixai/core";
import type { Tx } from "@caixai/db";
import { z } from "zod";
import type { Contexto, Sessao } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { auditar } from "../servicos/empresa.js";
import { quandoConcluirContrato } from "./contratos.js";
import { configDaEscola } from "./escola.js";
import { gravarAutorizacaoImagem } from "./escolaPais.js";

const sha = (t: string) => createHash("sha256").update(`remat:${t}`).digest("hex");
const reais = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const Data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Modelo de referência (revisar com o advogado da escola antes de usar). Variáveis entre {{ }}. */
export const CONTRATO_EDUCACIONAL_PADRAO = [
  "# Contrato de prestação de serviços educacionais",
  "CLÁUSULA 1 - DAS PARTES",
  "CONTRATADA: {{escola}}. CONTRATANTE (responsável financeiro): {{responsavel}}, CPF {{cpf}}. ALUNO(A): {{aluno}}.",
  "CLÁUSULA 2 - DO OBJETO",
  "Prestação de serviços educacionais no ano letivo {{ano}}, {{serie}}, turma {{turma}}, conforme o calendário e o regimento escolar.",
  "CLÁUSULA 3 - DO PREÇO (Lei 9.870/1999)",
  "Anuidade dividida em {{parcelas}} parcelas mensais de {{mensalidade}}, com vencimento no dia {{vencimento}}. Taxa de rematrícula de {{taxa}}, que integra a anuidade.",
  "CLÁUSULA 4 - DO ATRASO",
  "Parcela paga em atraso tem multa de 2% e juros de 1% ao mês (CDC, art. 52, §1º). A falta de pagamento não suspende provas nem retém documentos (Lei 9.870/1999, art. 6º).",
  "CLÁUSULA 5 - DA RESCISÃO",
  "O contratante pode desistir a qualquer tempo, pagando as parcelas vencidas até o mês da comunicação por escrito.",
  "CLÁUSULA 6 - DA IMAGEM",
  "O uso da imagem do aluno no mural interno da turma segue a autorização dada separadamente pelo contratante ({{imagem}}).",
  "CLÁUSULA 7 - DO FORO E DA ASSINATURA",
  "Fica eleito o foro da comarca da escola. As partes aceitam assinar este contrato por meio eletrônico (MP 2.200-2/2001, art. 10, §2º).",
].join("\n");

export function registrarEscolaRematricula(
  { a, rota, corpo, idDaRota, whatsapp, correio }: Contexto,
  o: {
    urlPublica: string;
    matricularTx: (tx: Tx, s: { tenantId: string; usuarioId: string; loja?: string | null }, e: never) => Promise<{ id: string; aluno_id: string }>;
    boletimDoAluno: (tenantId: string, alunoId: string, anoId: string | null) => Promise<{ disciplinas: { situacao: string }[] }[]>;
    salvarTexto: (tx: Tx, s: Pick<Sessao, "tenantId" | "usuarioId">, e: { contrato_id: string | null; titulo: string; texto: string }) => Promise<{ id: string; codigo: string }>;
    enviarPeloSistema: (tx: Tx, tenantId: string, contratoId: string, sigs: { papel: string; nome: string; documento: string | null; email: string | null; telefone: string | null; cliente_id: string | null }[]) => Promise<{ link: string }[]>;
  },
) {
  const TELA = { tela: "escola" } as const;
  const hoje = () => hojeEm("America/Sao_Paulo", a.agora());
  const url = (c: string) => `${o.urlPublica.replace(/\/$/, "")}/#${c}`;

  async function debitoDo(tx: Tx, tenantId: string, alunoId: string) {
    const t = await tx.selectFrom("titulo_receber").select(["valor"]).where("tenant_id", "=", tenantId).where("cliente_id", "=", alunoId).where("status", "=", "aberto").where("vencimento", "<", hoje()).execute();
    return t.reduce((s, x) => s + x.valor, 0);
  }
  /** Quem assina e paga: o responsável financeiro ativo; sem ele, o próprio aluno. */
  async function pagador(tx: Tx, tenantId: string, alunoId: string) {
    const r = await tx.selectFrom("esc_responsavel as r").innerJoin("cliente as cl", "cl.id", "r.responsavel_id").select(["cl.id", "cl.nome", "cl.documento", "cl.email", "cl.telefone"]).where("r.tenant_id", "=", tenantId).where("r.aluno_id", "=", alunoId).where("r.financeiro", "=", 1).where("r.ativo", "=", 1).where("r.apagado_em", "is", null).executeTakeFirst();
    if (r) return r;
    return tx.selectFrom("cliente").select(["id", "nome", "documento", "email", "telefone"]).where("tenant_id", "=", tenantId).where("id", "=", alunoId).executeTakeFirstOrThrow();
  }

  // ---------------- secretaria: campanha ----------------
  rota("POST", "/v1/escola/campanhas", TELA, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ nome: z.string().trim().min(3).max(80), ano_origem_id: z.uuid(), ano_destino_id: z.uuid(), prazo: Data, taxa: z.number().int().min(0).default(0), contrato: z.string().trim().min(50).max(50_000).nullable().default(null) }));
    if (e.ano_origem_id === e.ano_destino_id) throw new ErroApi(422, "anos", "O ano de destino tem que ser outro.");
    // 1) leitura; 2) boletim de cada aluno FORA da transação (o boletim abre a dele; aninhar trava o SQLite); 3) gravação
    const { series, mats } = await a.emTenant(s.tenantId, async (tx) => ({
      series: await tx.selectFrom("esc_serie").select(["id", "curso_id", "ordem", "nome"]).where("tenant_id", "=", s.tenantId).where("apagado_em", "is", null).execute(),
      mats: await tx.selectFrom("esc_matricula as m").innerJoin("esc_turma as t", "t.id", "m.turma_id").select(["m.id", "m.aluno_id", "t.serie_id"]).where("m.tenant_id", "=", s.tenantId).where("m.ano_id", "=", e.ano_origem_id).where("m.situacao", "in", ["ativa", "concluida"]).where("m.apagado_em", "is", null).execute(),
    }));
    const reprovados = new Set<string>();
    for (const m of mats) {
      if (!series.some((x) => x.id === m.serie_id)) continue;
      const bol = await o.boletimDoAluno(s.tenantId, m.aluno_id, e.ano_origem_id);
      if (bol.some((b) => b.disciplinas.some((d) => d.situacao.startsWith("reprovado")))) reprovados.add(m.id);
    }
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const id = uuidv7();
      await tx.insertInto("esc_campanha").values({ id, tenant_id: s.tenantId, nome: e.nome, ano_origem_id: e.ano_origem_id, ano_destino_id: e.ano_destino_id, prazo: e.prazo, taxa: e.taxa, situacao: "aberta", contrato: e.contrato, ...a.controle() }).execute();
      let n = 0;
      let formandos = 0;
      for (const m of mats) {
        const se = series.find((x) => x.id === m.serie_id);
        if (!se) continue; // curso livre/faculdade: a matrícula do semestre é pela grade
        const reprovou = reprovados.has(m.id);
        const destino = reprovou ? se : series.filter((x) => x.curso_id === se.curso_id && x.ordem > se.ordem).sort((a2, b2) => a2.ordem - b2.ordem)[0];
        if (!destino) {
          formandos++;
          continue;
        }
        const turma = await tx.selectFrom("esc_turma").select("id").where("tenant_id", "=", s.tenantId).where("ano_id", "=", e.ano_destino_id).where("serie_id", "=", destino.id).where("apagado_em", "is", null).orderBy("nome").executeTakeFirst();
        await tx.insertInto("esc_rematricula").values({ id: uuidv7(), tenant_id: s.tenantId, campanha_id: id, matricula_id: m.id, aluno_id: m.aluno_id, serie_destino_id: destino.id, turma_destino_id: turma?.id ?? null, estado: "pendente", token: sha(randomBytes(16).toString("hex")), debito: await debitoDo(tx, s.tenantId, m.aluno_id), contrato_id: null, titulo_taxa_id: null, nova_matricula_id: null, confirmada_em: null, dados: JSON.stringify({ reprovou }), lembretes: 0, ultimo_lembrete: null, ...a.controle() }).execute();
        n++;
      }
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "escola", acao: "campanha_rematricula", entidade: "esc_campanha", entidadeId: id, depois: { alunos: n, formandos } });
      return { id, alunos: n, formandos };
    });
    return c.json(r, 201);
  });

  rota("GET", "/v1/escola/campanhas", TELA, async (c) => {
    const s = c.get("sessao");
    return c.json(await a.emTenant(s.tenantId, (tx) => tx.selectFrom("esc_campanha").select(["id", "nome", "prazo", "taxa", "situacao", "ano_destino_id"]).where("tenant_id", "=", s.tenantId).where("apagado_em", "is", null).orderBy("criado_em", "desc").execute()));
  });

  /** Painel da campanha: quem já fez, quem falta, quem tem débito. */
  rota("GET", "/v1/escola/campanhas/:id", TELA, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    return c.json(await a.emTenant(s.tenantId, async (tx) => {
      const cp = await tx.selectFrom("esc_campanha").selectAll().where("tenant_id", "=", s.tenantId).where("id", "=", id).executeTakeFirst();
      if (!cp) throw naoEncontrado("Campanha");
      const rs = await tx.selectFrom("esc_rematricula as r").innerJoin("cliente as cl", "cl.id", "r.aluno_id").leftJoin("esc_serie as se", "se.id", "r.serie_destino_id").leftJoin("esc_turma as t", "t.id", "r.turma_destino_id")
        .select(["r.id", "r.aluno_id", "cl.nome as aluno", "se.nome as serie", "t.nome as turma", "r.estado", "r.debito", "r.contrato_id", "r.lembretes", "r.dados"]).where("r.campanha_id", "=", id).where("r.apagado_em", "is", null).orderBy("cl.nome").execute();
      const cfg = await configDaEscola(tx, s.tenantId);
      const conta = (e: string) => rs.filter((r) => r.estado === e).length;
      return { ...cp, bloqueia_debito: cfg.rematricula_bloqueia, totais: { total: rs.length, concluidas: conta("concluida"), assinando: conta("assinando"), enviadas: conta("enviada"), pendentes: conta("pendente"), com_debito: rs.filter((r) => r.debito > 0 && r.estado !== "concluida").length }, alunos: rs.map((r) => ({ ...r, dados: r.dados ? JSON.parse(r.dados) : {} })) };
    }));
  });

  rota("PATCH", "/v1/escola/rematriculas/:id", TELA, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ serie_destino_id: z.uuid().nullable(), turma_destino_id: z.uuid().nullable(), estado: z.enum(["pendente", "fora"]) }).partial());
    await a.emTenant(s.tenantId, async (tx) => {
      const n = await tx.updateTable("esc_rematricula").set({ ...e, atualizado_em: a.agora() }).where("tenant_id", "=", s.tenantId).where("id", "=", id).where("estado", "in", ["pendente", "enviada", "fora"]).executeTakeFirst();
      if (!Number(n.numUpdatedRows)) throw new ErroApi(409, "estado", "Esta rematrícula já foi confirmada pela família.");
    });
    return c.json({ ok: true });
  });

  /** Manda (ou lembra) o link para as famílias que ainda não fizeram. */
  rota("POST", "/v1/escola/campanhas/:id/enviar", TELA, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const cp = await tx.selectFrom("esc_campanha").selectAll().where("tenant_id", "=", s.tenantId).where("id", "=", id).executeTakeFirst();
      if (!cp) throw naoEncontrado("Campanha");
      const escola = (await tx.selectFrom("tenant").select("nome").where("id", "=", s.tenantId).executeTakeFirst())?.nome ?? "A escola";
      const alvo = await tx.selectFrom("esc_rematricula as r").innerJoin("cliente as cl", "cl.id", "r.aluno_id").select(["r.id", "r.aluno_id", "r.lembretes", "cl.nome as aluno"]).where("r.campanha_id", "=", id).where("r.estado", "in", ["pendente", "enviada"]).where("r.apagado_em", "is", null).execute();
      const links = [];
      for (const x of alvo) {
        const token = randomBytes(18).toString("base64url");
        await tx.updateTable("esc_rematricula").set({ token: sha(token), estado: "enviada", lembretes: x.lembretes + 1, ultimo_lembrete: a.agora(), atualizado_em: a.agora() }).where("id", "=", x.id).execute();
        const p = await pagador(tx, s.tenantId, x.aluno_id);
        const link = url(`/rematricula/${token}`);
        const texto = `${escola}: a rematrícula de ${x.aluno.split(" ")[0]} para ${cp.nome.replace(/^Rematr[ií]cula\s*/i, "")} está aberta até ${cp.prazo.split("-").reverse().join("/")}. Confira e confirme pelo link: ${link}`;
        let entregue = p.telefone ? await whatsapp.avisar(s.tenantId, p.id, p.telefone, texto).catch(() => false) : false;
        if (!entregue && p.email && correio) entregue = await correio.enviar({ para: p.email, assunto: `Rematrícula de ${x.aluno.split(" ")[0]}`, loja: escola, titulo: "Rematrícula aberta", linhas: [texto.replace(link, "").trim()], botao: { texto: "Fazer a rematrícula", url: link } }).then(() => true).catch(() => false);
        links.push({ rematricula_id: x.id, aluno: x.aluno, para: p.nome, link, entregue });
      }
      return { links };
    });
    return c.json(r);
  });

  // ---------------- família: link público ----------------
  async function porToken(token: string) {
    const r = await a.semTenant((tx) => tx.selectFrom("esc_rematricula").select(["id", "tenant_id"]).where("token", "=", sha(token)).where("apagado_em", "is", null).executeTakeFirst());
    if (!r) throw new ErroApi(404, "link", "Este link de rematrícula não vale mais. Peça um novo à escola.");
    return r;
  }
  async function contexto(tx: Tx, tenantId: string, id: string) {
    const r = await tx.selectFrom("esc_rematricula").selectAll().where("id", "=", id).executeTakeFirstOrThrow();
    const cp = await tx.selectFrom("esc_campanha").selectAll().where("id", "=", r.campanha_id).executeTakeFirstOrThrow();
    const aluno = await tx.selectFrom("cliente").select(["id", "nome"]).where("id", "=", r.aluno_id).executeTakeFirstOrThrow();
    const serie = r.serie_destino_id ? await tx.selectFrom("esc_serie").select(["id", "nome", "mensalidade"]).where("id", "=", r.serie_destino_id).executeTakeFirst() : null;
    const turmas = serie ? await tx.selectFrom("esc_turma").select(["id", "nome", "turno", "mensalidade", "capacidade"]).where("tenant_id", "=", tenantId).where("ano_id", "=", cp.ano_destino_id).where("serie_id", "=", serie.id).where("apagado_em", "is", null).orderBy("nome").execute() : [];
    const ano = await tx.selectFrom("esc_ano").select(["nome", "inicio"]).where("id", "=", cp.ano_destino_id).executeTakeFirstOrThrow();
    const origem = r.matricula_id ? await tx.selectFrom("esc_matricula").select(["desconto_pct", "bolsa_pct", "motivo_desconto"]).where("id", "=", r.matricula_id).executeTakeFirst() : null;
    const escola = (await tx.selectFrom("tenant").select("nome").where("id", "=", tenantId).executeTakeFirst())?.nome ?? "Escola";
    const cfg = await configDaEscola(tx, tenantId);
    return { r, cp, aluno, serie, turmas, ano, origem, escola, cfg };
  }

  rota("GET", "/v1/publico/rematricula/:token", { publica: true }, async (c) => {
    const ref = await porToken(c.req.param("token") ?? "");
    return c.json(await a.emTenant(ref.tenant_id, async (tx) => {
      const x = await contexto(tx, ref.tenant_id, ref.id);
      const p = await pagador(tx, ref.tenant_id, x.aluno.id);
      const debito = await debitoDo(tx, ref.tenant_id, x.aluno.id);
      const desconto = (x.origem?.desconto_pct ?? 0) + (x.origem?.bolsa_pct ?? 0);
      return {
        escola: x.escola,
        campanha: x.cp.nome,
        prazo: x.cp.prazo,
        vencido: x.cp.prazo < hoje(),
        estado: x.r.estado,
        aluno: x.aluno.nome,
        responsavel: { nome: p.nome, email: p.email, telefone: p.telefone, tem_cpf: !!p.documento },
        ano: x.ano.nome,
        serie: x.serie?.nome ?? null,
        turmas: x.turmas.map((t) => ({ id: t.id, nome: t.nome, turno: t.turno, mensalidade: Math.round(((t.mensalidade ?? x.serie?.mensalidade ?? 0) * (100 - desconto)) / 100) })),
        turma_sugerida: x.r.turma_destino_id,
        desconto_pct: desconto,
        motivo_desconto: x.origem?.motivo_desconto ?? null,
        taxa: x.cp.taxa,
        debito,
        bloqueado: debito > 0 && x.cfg.rematricula_bloqueia,
        aviso_debito: debito > 0 ? `Há ${reais(debito)} em aberto.${x.cfg.rematricula_bloqueia ? " Regularize com a secretaria para fazer a rematrícula." : " A secretaria vai falar com você sobre isso."}` : null,
      };
    }));
  });

  rota("POST", "/v1/publico/rematricula/:token/confirmar", { publica: true }, async (c) => {
    const ref = await porToken(c.req.param("token") ?? "");
    const e = await corpo(c, z.object({ turma_id: z.uuid(), nome: z.string().trim().min(3).max(120), documento: z.string().trim().max(20), email: z.email().nullable().default(null), telefone: z.string().trim().max(30).nullable().default(null), autoriza_imagem: z.boolean(), aceite_dados: z.literal(true) }));
    const cpf = e.documento.replace(/\D/g, "");
    if (cpf.length !== 11) throw new ErroApi(422, "cpf", "Informe o CPF do responsável financeiro.");
    if (!e.email && !e.telefone) throw new ErroApi(422, "contato", "Informe o WhatsApp ou o e-mail para receber o contrato.");
    const r = await a.emTenant(ref.tenant_id, async (tx) => {
      const x = await contexto(tx, ref.tenant_id, ref.id);
      if (!["enviada", "pendente", "assinando"].includes(x.r.estado)) throw new ErroApi(409, "estado", "Esta rematrícula já foi feita.");
      if (x.cp.prazo < hoje()) throw new ErroApi(409, "prazo", "O prazo da rematrícula acabou. Fale com a secretaria.");
      const turma = x.turmas.find((t) => t.id === e.turma_id);
      if (!turma) throw new ErroApi(422, "turma", "Escolha uma das turmas oferecidas.");
      const debito = await debitoDo(tx, ref.tenant_id, x.aluno.id);
      if (debito > 0 && x.cfg.rematricula_bloqueia) throw new ErroApi(409, "debito", `Há ${reais(debito)} em aberto. Regularize com a secretaria para fazer a rematrícula.`);
      // o pagador atualiza os dados (responsável financeiro ou o próprio aluno)
      const p = await pagador(tx, ref.tenant_id, x.aluno.id);
      await tx.updateTable("cliente").set({ nome: e.nome, documento: cpf, email: e.email ?? p.email, telefone: e.telefone ?? p.telefone, atualizado_em: a.agora() }).where("id", "=", p.id).execute();
      await gravarAutorizacaoImagem(a, tx, ref.tenant_id, x.aluno.id, e.autoriza_imagem, p.id);
      const desconto = (x.origem?.desconto_pct ?? 0) + (x.origem?.bolsa_pct ?? 0);
      const mensal = Math.round(((turma.mensalidade ?? x.serie?.mensalidade ?? 0) * (100 - desconto)) / 100);
      const vars: Record<string, string> = { escola: x.escola, responsavel: e.nome, cpf: e.documento, aluno: x.aluno.nome, ano: x.ano.nome, serie: x.serie?.nome ?? "", turma: turma.nome, parcelas: "12", mensalidade: reais(mensal), vencimento: "10", taxa: reais(x.cp.taxa), imagem: e.autoriza_imagem ? "autorizado" : "não autorizado" };
      const texto = (x.cp.contrato ?? CONTRATO_EDUCACIONAL_PADRAO).replace(/\{\{(\w+)\}\}/g, (_, k: string) => vars[k] ?? `[${k}]`);
      const dono = await tx.selectFrom("usuario").select("id").where("tenant_id", "=", ref.tenant_id).orderBy("criado_em").executeTakeFirstOrThrow();
      const ct = await o.salvarTexto(tx, { tenantId: ref.tenant_id, usuarioId: dono.id }, { contrato_id: null, titulo: `Contrato ${x.ano.nome}: ${x.aluno.nome}`, texto });
      await tx.updateTable("ctr_contrato").set({ fonte: "registro", vinculo_tipo: "rematricula", vinculo_id: x.r.id }).where("id", "=", ct.id).execute();
      const links = await o.enviarPeloSistema(tx, ref.tenant_id, ct.id, [{ papel: "Contratante (responsável financeiro)", nome: e.nome, documento: cpf, email: e.email ?? p.email, telefone: e.telefone ?? p.telefone, cliente_id: p.id }]);
      await tx.updateTable("esc_rematricula").set({ estado: "assinando", turma_destino_id: turma.id, contrato_id: ct.id, debito, dados: JSON.stringify({ ...JSON.parse(x.r.dados ?? "{}"), mensalidade: mensal, autoriza_imagem: e.autoriza_imagem }), atualizado_em: a.agora() }).where("id", "=", x.r.id).execute();
      return { assinar: links[0]!.link, contrato: ct.codigo };
    });
    return c.json(r);
  });

  // contrato da rematrícula assinado → matrícula do ano novo + título da taxa
  quandoConcluirContrato("rematricula", async (tx, tenantId, ct) => {
    if (!ct.vinculo_id) return;
    const x = await contexto(tx, tenantId, ct.vinculo_id);
    if (x.r.estado === "concluida" || !x.r.turma_destino_id) return;
    const turma = x.turmas.find((t) => t.id === x.r.turma_destino_id);
    const dono = await tx.selectFrom("usuario").select("id").where("tenant_id", "=", tenantId).orderBy("criado_em").executeTakeFirstOrThrow();
    const valor = turma?.mensalidade ?? x.serie?.mensalidade ?? 0;
    const m = await o.matricularTx(tx, { tenantId, usuarioId: dono.id, loja: null }, {
      turma_id: x.r.turma_destino_id, aluno_id: x.aluno.id, mensalidade: valor > 0 ? { valor, dia_vencimento: 10, forma: "boleto", inicio: x.ano.inicio, meses: 12 } : undefined,
      desconto_pct: x.origem?.desconto_pct ?? 0, bolsa_pct: x.origem?.bolsa_pct ?? 0, motivo_desconto: x.origem?.motivo_desconto ?? null, dar_acesso: false, forcar: true,
    } as never);
    let tituloId: string | null = null;
    if (x.cp.taxa > 0) {
      tituloId = uuidv7();
      const loja = (await tx.selectFrom("loja").select("id").where("tenant_id", "=", tenantId).executeTakeFirstOrThrow()).id;
      const p = await pagador(tx, tenantId, x.aluno.id);
      void p;
      await tx.insertInto("titulo_receber").values({ id: tituloId, tenant_id: tenantId, loja_id: loja, cliente_id: x.aluno.id, origem_tipo: "rematricula", origem_id: x.r.id, parcela: 1, parcelas: 1, vencimento: hoje(), valor: x.cp.taxa, status: "aberto", momento: a.agora(), forma: null, boleto_status: null, ...a.controle() }).execute();
    }
    await tx.updateTable("esc_rematricula").set({ estado: "concluida", nova_matricula_id: m.id, titulo_taxa_id: tituloId, confirmada_em: a.agora(), atualizado_em: a.agora() }).where("id", "=", x.r.id).execute();
  });

  // ---------------- matrícula nova pelo link público da escola ----------------
  rota("POST", "/v1/escola/link-matricula", TELA, async (c) => {
    const s = c.get("sessao");
    const token = randomBytes(9).toString("base64url");
    await a.emTenant(s.tenantId, async (tx) => {
      const ja = await tx.selectFrom("esc_config").select("id").where("tenant_id", "=", s.tenantId).executeTakeFirst();
      // escola que ainda não salvou a configuração: nasce com o padrão (nota 0 a 10, avisos ligados)
      if (ja) await tx.updateTable("esc_config").set({ link_matricula: token, atualizado_em: a.agora() }).where("id", "=", ja.id).execute();
      else await tx.insertInto("esc_config").values({ id: uuidv7(), tenant_id: s.tenantId, avaliacao: JSON.stringify(CONFIG_AVALIACAO_PADRAO), aviso_falta: 1, recado_whatsapp: 1, sabado: 0, rematricula_bloqueia: 0, mural_aprovacao: 0, mural_resumo: 1, link_matricula: token, inep_codigo: null, ...a.controle() }).execute();
    });
    return c.json({ link: url(`/matricula/${token}`) });
  });

  async function escolaDoLink(token: string) {
    const r = await a.semTenant((tx) => tx.selectFrom("esc_config").select(["tenant_id"]).where("link_matricula", "=", token).executeTakeFirst());
    if (!r || !token) throw new ErroApi(404, "link", "Este link de matrícula não existe.");
    return r.tenant_id;
  }
  rota("GET", "/v1/publico/matricula/:token", { publica: true }, async (c) => {
    const tenantId = await escolaDoLink(c.req.param("token") ?? "");
    return c.json(await a.emTenant(tenantId, async (tx) => {
      const ano = await tx.selectFrom("esc_ano").select(["id", "nome"]).where("tenant_id", "=", tenantId).where("situacao", "=", "aberto").where("apagado_em", "is", null).orderBy("inicio", "desc").executeTakeFirst();
      const series = await tx.selectFrom("esc_serie as s").innerJoin("esc_curso as cu", "cu.id", "s.curso_id").select(["s.id", "s.nome", "s.mensalidade", "cu.nome as curso"]).where("s.tenant_id", "=", tenantId).where("s.apagado_em", "is", null).orderBy("cu.nome").orderBy("s.ordem").execute();
      return { escola: (await tx.selectFrom("tenant").select("nome").where("id", "=", tenantId).executeTakeFirst())?.nome, ano: ano?.nome ?? null, series };
    }));
  });
  rota("POST", "/v1/publico/matricula/:token", { publica: true }, async (c) => {
    const tenantId = await escolaDoLink(c.req.param("token") ?? "");
    const e = await corpo(c, z.object({ serie_id: z.uuid(), aluno: z.object({ nome: z.string().trim().min(3).max(120), nascimento: Data.nullable().default(null) }), responsavel: z.object({ nome: z.string().trim().min(3).max(120), documento: z.string().trim().max(20), telefone: z.string().trim().min(10).max(30), email: z.email().nullable().default(null) }), autoriza_imagem: z.boolean(), aceite_dados: z.literal(true) }));
    const id = uuidv7();
    await a.emTenant(tenantId, async (tx) => {
      const se = await tx.selectFrom("esc_serie").select("id").where("tenant_id", "=", tenantId).where("id", "=", e.serie_id).executeTakeFirst();
      if (!se) throw new ErroApi(422, "serie", "Escolha a série.");
      await tx.insertInto("esc_prematricula").values({ id, tenant_id: tenantId, serie_id: e.serie_id, turma_id: null, dados: JSON.stringify(e), estado: "nova", contrato_id: null, aluno_id: null, matricula_id: null, ...a.controle() }).execute();
    });
    return c.json({ id, mensagem: "Recebemos o pedido de matrícula. A secretaria confere os documentos e entra em contato." }, 201);
  });
  rota("GET", "/v1/escola/prematriculas", TELA, async (c) => {
    const s = c.get("sessao");
    return c.json(await a.emTenant(s.tenantId, async (tx) => (await tx.selectFrom("esc_prematricula as p").leftJoin("esc_serie as s", "s.id", "p.serie_id").select(["p.id", "p.estado", "p.dados", "p.criado_em", "s.nome as serie", "p.matricula_id"]).where("p.tenant_id", "=", s.tenantId).where("p.apagado_em", "is", null).orderBy("p.criado_em", "desc").execute()).map((p) => ({ ...p, dados: JSON.parse(p.dados) }))));
  });
  /** A secretaria confere e confirma: cria aluno, responsável (login dos pais) e a matrícula na turma escolhida. */
  rota("POST", "/v1/escola/prematriculas/:id/confirmar", TELA, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ turma_id: z.uuid() }));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const p = await tx.selectFrom("esc_prematricula").selectAll().where("tenant_id", "=", s.tenantId).where("id", "=", id).where("estado", "=", "nova").executeTakeFirst();
      if (!p) throw naoEncontrado("Pré-matrícula");
      const d = JSON.parse(p.dados) as { aluno: { nome: string; nascimento: string | null }; responsavel: { nome: string; documento: string; telefone: string; email: string | null }; autoriza_imagem: boolean };
      const turma = await tx.selectFrom("esc_turma").select(["mensalidade"]).where("tenant_id", "=", s.tenantId).where("id", "=", e.turma_id).executeTakeFirst();
      const serie = await tx.selectFrom("esc_serie").select("mensalidade").where("id", "=", p.serie_id ?? "").executeTakeFirst();
      const ano = await tx.selectFrom("esc_turma as t").innerJoin("esc_ano as an", "an.id", "t.ano_id").select("an.inicio").where("t.id", "=", e.turma_id).executeTakeFirstOrThrow();
      const valor = turma?.mensalidade ?? serie?.mensalidade ?? 0;
      const m = await o.matricularTx(tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, loja: s.acesso.lojas[0] ?? null }, { turma_id: e.turma_id, aluno: { nome: d.aluno.nome, telefone: null, email: null, documento: null }, mensalidade: valor > 0 ? { valor, dia_vencimento: 10, forma: "boleto", inicio: ano.inicio > hoje() ? ano.inicio : hoje(), meses: 12 } : undefined, desconto_pct: 0, bolsa_pct: 0, motivo_desconto: null, dar_acesso: false, forcar: false } as never);
      const doc = d.responsavel.documento.replace(/\D/g, "");
      const ja = doc ? await tx.selectFrom("cliente").select("id").where("tenant_id", "=", s.tenantId).where("documento", "=", doc).where("apagado_em", "is", null).executeTakeFirst() : null;
      const respId = ja?.id ?? uuidv7();
      if (!ja) await tx.insertInto("cliente").values({ id: respId, tenant_id: s.tenantId, nome: d.responsavel.nome, documento: doc || null, telefone: d.responsavel.telefone, email: d.responsavel.email, endereco_json: null, limite_credito: 0, bloqueado: 0, observacao: "Responsável", ativo: 1, busca: `${d.responsavel.nome} ${doc} ${d.responsavel.telefone}`.toLowerCase(), ...a.controle() }).execute();
      await tx.insertInto("esc_responsavel").values({ id: uuidv7(), tenant_id: s.tenantId, aluno_id: m.aluno_id, responsavel_id: respId, parentesco: "responsavel_legal", financeiro: 1, pedagogico: 1, pode_buscar: 0, ativo: 1, ...a.controle() }).execute();
      if (d.aluno.nascimento) await tx.insertInto("esc_censo").values({ id: uuidv7(), tenant_id: s.tenantId, alvo: "aluno", alvo_id: m.aluno_id, dados: JSON.stringify({ nascimento: d.aluno.nascimento }), inep_id: null, ...a.controle() }).execute();
      await gravarAutorizacaoImagem(a, tx, s.tenantId, m.aluno_id, d.autoriza_imagem, respId);
      await tx.updateTable("esc_prematricula").set({ estado: "confirmada", aluno_id: m.aluno_id, matricula_id: m.id, turma_id: e.turma_id, atualizado_em: a.agora() }).where("id", "=", id).execute();
      return { matricula_id: m.id, aluno_id: m.aluno_id, responsavel_id: respId };
    });
    return c.json(r);
  });
}
