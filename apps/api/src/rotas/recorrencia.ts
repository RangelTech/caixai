/**
 * Cobrança recorrente (spec 73 §9.6): a mensalidade de cada cliente vira um título a receber por período, gerado com 10
 * dias de antecedência. Boleto sai sozinho pelo lote de boletos (banco ou Mercado Pago); os avisos vêm da régua.
 * `situacao` (em dia / atrasado / bloqueado) é o que a catraca consulta em /v1/acesso.
 */
import { exigirTela, precoShape, SHAPE_URL, PERIODICIDADES, primeiroVencimento, situacaoRecorrente, uuidv7, vencimentosAGerar, type Periodicidade } from "@caixai/core";
import type { Armazem, Tx } from "@caixai/db";
import { z } from "zod";
import type { Contexto, Sessao } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { auditar } from "../servicos/empresa.js";
import { enviarEmSegundoPlano } from "../servicos/email.js";
import { clienteShape, fimDoDia, SHAPE_TOLERANCIA_DIAS, type OpcoesShape } from "../servicos/shape.js";

const ANTECEDENCIA_DIAS = 10;
const hojeBr = (ms: number) => new Date(ms - 3 * 3_600_000).toISOString().slice(0, 10);
const somaDias = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Gera os títulos que já entraram na janela (idempotente: não repete o mesmo vencimento). */
export async function gerarTitulosRecorrentes(a: Armazem, tx: Tx, tenantId: string, recorrenciaId?: string): Promise<number> {
  const hoje = hojeBr(a.agora());
  let q = tx.selectFrom("recorrencia").selectAll().where("tenant_id", "=", tenantId).where("status", "=", "ativa").where("apagado_em", "is", null).where("proximo_vencimento", "<=", somaDias(hoje, ANTECEDENCIA_DIAS));
  if (recorrenciaId) q = q.where("id", "=", recorrenciaId);
  let n = 0;
  for (const r of await q.execute()) {
    const g = vencimentosAGerar({ proximo: r.proximo_vencimento, ate: somaDias(hoje, ANTECEDENCIA_DIAS), fim: r.fim, periodicidade: r.periodicidade as Periodicidade, dia: r.dia_vencimento });
    const ja = new Set((await tx.selectFrom("titulo_receber").select("vencimento").where("tenant_id", "=", tenantId).where("origem_tipo", "=", "recorrencia").where("origem_id", "=", r.id).execute()).map((t) => t.vencimento));
    for (const v of g.vencimentos) {
      if (ja.has(v)) continue;
      const boleto = r.forma === "boleto";
      await tx
        .insertInto("titulo_receber")
        .values({ id: uuidv7(), tenant_id: tenantId, loja_id: r.loja_id, cliente_id: r.cliente_id, origem_tipo: "recorrencia", origem_id: r.id, parcela: 1, parcelas: 1, vencimento: v, valor: r.valor, status: "aberto", momento: a.agora(), forma: boleto ? "boleto" : null, boleto_status: boleto ? "a_emitir" : null, ...a.controle() })
        .execute();
      n++;
    }
    const fim = r.fim && g.proximo > r.fim;
    const ctl = a.controle();
    await tx
      .updateTable("recorrencia")
      .set({ proximo_vencimento: g.proximo, ...(fim ? { status: "encerrada" } : {}), atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc })
      .where("id", "=", r.id)
      .execute();
  }
  return n;
}

/** Situação de pagamento de cada cliente com recorrência ativa (mais antigo vencido em aberto). */
async function situacoes(tx: Tx, tenantId: string, hoje: string, clienteIds: string[]) {
  const m = new Map<string, string>();
  if (!clienteIds.length) return m;
  const ts = await tx.selectFrom("titulo_receber").select(["id", "cliente_id", "vencimento", "valor"]).where("tenant_id", "=", tenantId).where("origem_tipo", "=", "recorrencia").where("status", "=", "aberto").where("cliente_id", "in", clienteIds).where("vencimento", "<", hoje).execute();
  const pagos = new Map<string, number>();
  if (ts.length) for (const b of await tx.selectFrom("baixa").select(["titulo_id", "valor"]).where("tenant_id", "=", tenantId).where("titulo_id", "in", ts.map((t) => t.id)).execute()) pagos.set(b.titulo_id, (pagos.get(b.titulo_id) ?? 0) + b.valor);
  for (const t of ts) {
    if (t.valor - (pagos.get(t.id) ?? 0) <= 0) continue;
    const atual = m.get(t.cliente_id);
    if (!atual || t.vencimento < atual) m.set(t.cliente_id, t.vencimento);
  }
  return m;
}

/** Quem pode passar na catraca da loja agora: plano ativo e não bloqueado (usado pelo servidor local e pela nuvem). */
export async function liberadosDaLoja(tx: Tx, tenantId: string, loja: string, hoje: string) {
  const ativos = await tx.selectFrom("recorrencia as r").innerJoin("cliente as c", "c.id", "r.cliente_id").select(["c.id", "c.nome", "c.documento"]).where("r.tenant_id", "=", tenantId).where("r.loja_id", "=", loja).where("r.status", "=", "ativa").where("r.apagado_em", "is", null).where("c.apagado_em", "is", null).execute();
  const unicos = [...new Map(ativos.map((x) => [x.id, x])).values()];
  const sit = await situacoes(tx, tenantId, hoje, unicos.map((x) => x.id));
  return unicos.filter((x) => x.documento && situacaoRecorrente(sit.get(x.id) ?? null, hoje).situacao !== "bloqueado").map((x) => ({ cliente_id: x.id, documento: x.documento!.replace(/\D/g, ""), nome: x.nome }));
}

function lojaDa(s: Sessao, pedida: string | undefined): string {
  const loja = pedida ?? (s.acesso.lojas.length === 1 ? s.acesso.lojas[0] : undefined);
  if (!loja) throw new ErroApi(422, "escolher_loja", "Escolha a loja.");
  exigirTela(s.acesso, "contas_receber", loja);
  return loja;
}

const REVOGADO = "revogado";

/**
 * App Shape (spec 76 §3): manda ao Shape até quando cada aluno com acesso pode usar o app. Só fala com o Shape quando a
 * data mudou (pagou a mensalidade, atrasou, cancelou). Na primeira liberação, manda o link ao aluno.
 */
export function criarSincronizacaoShape({ a, correio, whatsapp }: Pick<Contexto, "a" | "correio" | "whatsapp">, op: OpcoesShape | null) {
  const shape = op ? clienteShape(op) : null;
  async function sincronizar(tenantId: string, filtro: { recorrenciaId?: string; reenviar?: boolean } = {}): Promise<{ enviados: number; erros: string[] }> {
    const out = { enviados: 0, erros: [] as string[] };
    if (!shape) return out;
    const dados = await a.emTenant(tenantId, async (tx) => {
      // quem tem o app marcado e quem já teve (para revogar ao desmarcar ou cancelar)
      let q = tx.selectFrom("recorrencia").selectAll().where("tenant_id", "=", tenantId).where("apagado_em", "is", null).where((eb) => eb.or([eb("shape", "=", 1), eb("shape_ate", "is not", null)]));
      if (filtro.recorrenciaId) q = q.where("id", "=", filtro.recorrenciaId);
      const rs = await q.execute();
      if (!rs.length) return null;
      const lojas = new Map((await tx.selectFrom("loja").select(["id", "nome", "shape_ativo", "shape_plano"]).where("tenant_id", "=", tenantId).execute()).map((l) => [l.id, l]));
      const cls = new Map((await tx.selectFrom("cliente").select(["id", "nome", "email", "telefone"]).where("tenant_id", "=", tenantId).where("id", "in", [...new Set(rs.map((r) => r.cliente_id))]).execute()).map((x) => [x.id, x]));
      const abertos = await tx.selectFrom("titulo_receber").select(["origem_id", "vencimento"]).where("tenant_id", "=", tenantId).where("origem_tipo", "=", "recorrencia").where("status", "=", "aberto").where("origem_id", "in", rs.map((r) => r.id)).execute();
      const maisAntigo = new Map<string, string>();
      for (const t of abertos) if (t.origem_id && (!maisAntigo.has(t.origem_id) || t.vencimento < maisAntigo.get(t.origem_id)!)) maisAntigo.set(t.origem_id, t.vencimento);
      return { rs, lojas, cls, maisAntigo };
    });
    if (!dados) return out;
    for (const r of dados.rs) {
      const loja = dados.lojas.get(r.loja_id);
      const cl = dados.cls.get(r.cliente_id);
      const vale = r.shape === 1 && r.status === "ativa" && loja?.shape_ativo === 1;
      // até: o vencimento em aberto mais antigo (ou o próximo a gerar) + a tolerância da catraca
      const ate = vale ? somaDias(dados.maisAntigo.get(r.id) ?? r.proximo_vencimento, SHAPE_TOLERANCIA_DIAS) : REVOGADO;
      if (!filtro.reenviar && (ate === r.shape_ate || (ate === REVOGADO && !r.shape_ate))) continue;
      if (!cl || (!cl.email && !cl.telefone)) {
        out.erros.push(`${cl?.nome ?? "?"}: sem e-mail nem WhatsApp`);
        continue;
      }
      try {
        const res = await shape.liberar({ academia: tenantId, email: cl.email, whatsapp: cl.email ? null : cl.telefone, plano: loja?.shape_plano === "elite" ? "elite" : "pro", ate: ate === REVOGADO ? Math.floor(a.agora() / 1000) - 1 : fimDoDia(ate) });
        const primeira = !r.shape_link;
        await a.emTenant(tenantId, (tx) => tx.updateTable("recorrencia").set({ shape_ate: ate, shape_link: res.link }).where("tenant_id", "=", tenantId).where("id", "=", r.id).execute());
        if (ate !== REVOGADO && (primeira || filtro.reenviar)) {
          const nomeLoja = loja?.nome ?? "Sua academia";
          const texto = `${nomeLoja}: o seu app Shape está liberado. Treino, dieta e evolução no celular, por conta da academia. Entre por aqui: ${res.link}`;
          const foi = await whatsapp.avisar(tenantId, cl.id, cl.telefone, texto).catch(() => false);
          if (cl.email) enviarEmSegundoPlano(correio, { para: cl.email, loja: nomeLoja, assunto: "Seu app Shape está liberado", titulo: `Olá, ${cl.nome.split(" ")[0]}! O seu Shape chegou.`, linhas: ["A academia liberou para você o Shape: treino da semana, dieta e evolução no celular.", "Toque no botão para entrar. No primeiro acesso, crie a sua senha."], botao: { texto: "Entrar no Shape", url: res.link } });
          if (foi || cl.email) out.enviados++;
        }
      } catch (e) {
        out.erros.push(`${cl.nome}: ${e instanceof Error ? e.message : e}`);
      }
    }
    return out;
  }
  /** Rotina de hora em hora: todas as academias com alunos no Shape. */
  async function deTodos(): Promise<number> {
    if (!shape) return 0;
    const ts = await a.semTenant((tx) => tx.selectFrom("recorrencia").select("tenant_id").where("apagado_em", "is", null).where((eb) => eb.or([eb("shape", "=", 1), eb("shape_ate", "is not", null)])).groupBy("tenant_id").execute());
    let n = 0;
    for (const t of ts) n += (await sincronizar(t.tenant_id)).enviados;
    return n;
  }
  return { sincronizar, deTodos, ligado: !!shape };
}

export function registrarRecorrencia({ a, rota, corpo, whatsapp }: Contexto, shapeSync: ReturnType<typeof criarSincronizacaoShape>) {
  const Entrada = z.object({
    loja_id: z.uuid().optional(),
    cliente_id: z.uuid(),
    descricao: z.string().trim().min(2).max(120),
    valor: z.number().int().positive(),
    periodicidade: z.enum(PERIODICIDADES).default("mensal"),
    dia_vencimento: z.number().int().min(1).max(28),
    forma: z.enum(["boleto", "link", "crediario"]).default("boleto"),
    inicio: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    fim: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    observacao: z.string().trim().max(500).optional(),
    /** Dar o app Shape ao aluno (academia com Shape ligado). Padrão: sim. */
    shape: z.boolean().optional(),
  });

  /** Lista com a situação de pagamento (em dia / atrasado / bloqueado) e o total recorrente do mês. */
  /** App Shape para os alunos (spec 75 §2.1): link, liga/desliga e o valor pela quantidade de alunos ativos. */
  rota("GET", "/v1/academia/shape", { tela: "contas_receber" }, async (c) => {
    const s = c.get("sessao");
    const loja = c.req.query("loja") ?? s.acesso.lojas[0]!;
    exigirTela(s.acesso, "contas_receber", loja);
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const l = await tx.selectFrom("loja").select(["shape_ativo", "shape_plano"]).where("tenant_id", "=", s.tenantId).where("id", "=", loja).executeTakeFirst();
      const n = await tx.selectFrom("recorrencia").select((x) => x.fn.count<number>("cliente_id").distinct().as("n")).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("status", "=", "ativa").where("apagado_em", "is", null).executeTakeFirst();
      const comApp = await tx.selectFrom("recorrencia").select((x) => x.fn.count<number>("cliente_id").distinct().as("n")).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("status", "=", "ativa").where("shape", "=", 1).where("apagado_em", "is", null).executeTakeFirst();
      return { ativo: l?.shape_ativo === 1, plano: l?.shape_plano === "elite" ? "elite" : "pro", alunos: Number(n?.n ?? 0), com_app: Number(comApp?.n ?? 0) };
    });
    // o cobrado é quem tem o app liberado (antes da integração: todos os alunos ativos)
    return c.json({ ...r, ...precoShape(r.com_app || r.alunos, r.plano as "pro" | "elite"), automatico: shapeSync.ligado, link: `${SHAPE_URL}/?academia=${s.tenantId}` });
  });

  rota("PUT", "/v1/academia/shape", { tela: "contas_receber" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ loja_id: z.uuid().optional(), ativo: z.boolean(), plano: z.enum(["pro", "elite"]).optional() }));
    const loja = e.loja_id ?? s.acesso.lojas[0]!;
    exigirTela(s.acesso, "contas_receber", loja);
    await a.emTenant(s.tenantId, async (tx) => {
      const ctl = a.controle();
      await tx.updateTable("loja").set({ shape_ativo: e.ativo ? 1 : 0, ...(e.plano ? { shape_plano: e.plano } : {}), atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("tenant_id", "=", s.tenantId).where("id", "=", loja).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "contas_receber", acao: "shape", entidade: "loja", entidadeId: loja, depois: { ativo: e.ativo, plano: e.plano } });
    });
    // desligou: os alunos perdem o acesso; ligou: quem já estava marcado recebe
    void shapeSync.sincronizar(s.tenantId).catch(() => undefined);
    return c.json({ ok: true });
  });

  rota("GET", "/v1/recorrencias", { tela: "contas_receber" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDa(s, c.req.query("loja"));
    const hoje = hojeBr(a.agora());
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const rs = await tx.selectFrom("recorrencia").selectAll().where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("apagado_em", "is", null).orderBy("status").orderBy("criado_em", "desc").execute();
      const cids = [...new Set(rs.map((x) => x.cliente_id))];
      const cls = new Map(cids.length ? (await tx.selectFrom("cliente").select(["id", "nome", "telefone"]).where("tenant_id", "=", s.tenantId).where("id", "in", cids).execute()).map((x) => [x.id, x]) : []);
      const sit = await situacoes(tx, s.tenantId, hoje, cids);
      const lista = rs.map((x) => ({ ...x, cliente: cls.get(x.cliente_id)?.nome ?? "?", telefone: cls.get(x.cliente_id)?.telefone ?? null, ...situacaoRecorrente(sit.get(x.cliente_id) ?? null, hoje) }));
      const mensal = rs.filter((x) => x.status === "ativa").reduce((t, x) => t + Math.round(x.valor / { mensal: 1, bimestral: 2, trimestral: 3, semestral: 6, anual: 12 }[x.periodicidade as Periodicidade]), 0);
      return { recorrencias: lista, ativas: rs.filter((x) => x.status === "ativa").length, receita_mensal: mensal, atrasados: lista.filter((x) => x.status === "ativa" && x.situacao !== "em_dia").length };
    });
    return c.json(r);
  });

  // ---------------- alunos que sumiram (spec 94 §5.4): plano ativo e sem passar na catraca há N dias ----------------
  const sumidos = async (tenantId: string, loja: string, dias: number) =>
    a.emTenant(tenantId, async (tx) => {
      const ativos = await tx.selectFrom("recorrencia").select(["cliente_id", "criado_em"]).where("tenant_id", "=", tenantId).where("loja_id", "=", loja).where("status", "=", "ativa").where("apagado_em", "is", null).execute();
      if (!ativos.length) return [];
      const ids = [...new Set(ativos.map((x) => x.cliente_id))];
      const passagens = await tx.selectFrom("acesso_passagem").select(["cliente_id", (eb) => eb.fn.max("momento").as("ultima")]).where("tenant_id", "=", tenantId).where("liberado", "=", 1).where("cliente_id", "in", ids).groupBy("cliente_id").execute();
      const ultima = new Map(passagens.map((p) => [p.cliente_id, Number(p.ultima)]));
      const cls = new Map((await tx.selectFrom("cliente").select(["id", "nome", "telefone"]).where("tenant_id", "=", tenantId).where("id", "in", ids).execute()).map((x) => [x.id, x]));
      const agora = a.agora();
      const limite = agora - dias * 864e5;
      return ids
        .map((id) => {
          const u = ultima.get(id) ?? null;
          const desde = u ?? Math.min(...ativos.filter((x) => x.cliente_id === id).map((x) => x.criado_em));
          return { cliente_id: id, nome: cls.get(id)?.nome ?? "?", telefone: cls.get(id)?.telefone ?? null, ultima_visita: u, dias: Math.floor((agora - desde) / 864e5), nunca_veio: u === null };
        })
        .filter((x) => (x.ultima_visita ?? x.dias * 0) < limite && x.dias >= dias)
        .sort((x, y) => y.dias - x.dias);
    });
  rota("GET", "/v1/academia/sumidos", { tela: "contas_receber" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDa(s, c.req.query("loja"));
    const dias = Math.min(Math.max(Number(c.req.query("dias") ?? 10) || 10, 3), 90);
    return c.json({ dias, alunos: await sumidos(s.tenantId, loja, dias) });
  });
  rota("POST", "/v1/academia/sumidos/chamar", { tela: "contas_receber" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ loja: z.uuid().optional(), dias: z.number().int().min(3).max(90).default(10), clientes: z.array(z.uuid()).min(1).max(200), mensagem: z.string().trim().min(10).max(1000) }));
    const loja = lojaDa(s, e.loja);
    const lista = (await sumidos(s.tenantId, loja, e.dias)).filter((x) => e.clientes.includes(x.cliente_id));
    const conectado = await whatsapp.conectado(s.tenantId);
    const resultado: { cliente_id: string; nome: string; enviado: boolean; link: string | null }[] = [];
    for (const x of lista) {
      const texto = e.mensagem.replace(/\{nome\}/g, x.nome.split(" ")[0]!);
      const enviado = conectado && x.telefone ? await whatsapp.avisar(s.tenantId, x.cliente_id, x.telefone, texto).catch(() => false) : false;
      const fone = (x.telefone ?? "").replace(/\D/g, "");
      resultado.push({ cliente_id: x.cliente_id, nome: x.nome, enviado, link: !enviado && fone ? `https://wa.me/${fone.length <= 11 ? "55" + fone : fone}?text=${encodeURIComponent(texto)}` : null });
    }
    return c.json({ whatsapp_conectado: conectado, enviados: resultado.filter((x) => x.enviado).length, resultado });
  });

  rota("POST", "/v1/recorrencias", { tela: "contas_receber" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, Entrada);
    const loja = lojaDa(s, e.loja_id);
    if (e.fim && e.fim < e.inicio) throw new ErroApi(422, "fim_invalido", "O fim do contrato vem antes do início.");
    const id = uuidv7();
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const cl = await tx.selectFrom("cliente").select(["id", "email", "telefone"]).where("tenant_id", "=", s.tenantId).where("id", "=", e.cliente_id).where("apagado_em", "is", null).executeTakeFirst();
      if (!cl) throw naoEncontrado("Cliente");
      const l = await tx.selectFrom("loja").select("shape_ativo").where("tenant_id", "=", s.tenantId).where("id", "=", loja).executeTakeFirst();
      const comShape = l?.shape_ativo === 1 && e.shape !== false;
      if (comShape && e.shape === true && !cl.email && !cl.telefone) throw new ErroApi(422, "shape_sem_contato", "Para dar o app Shape, cadastre o e-mail ou o WhatsApp do aluno.");
      await tx
        .insertInto("recorrencia")
        .values({ id, tenant_id: s.tenantId, loja_id: loja, cliente_id: e.cliente_id, descricao: e.descricao, valor: e.valor, periodicidade: e.periodicidade, dia_vencimento: e.dia_vencimento, forma: e.forma, status: "ativa", inicio: e.inicio, fim: e.fim ?? null, proximo_vencimento: primeiroVencimento(e.inicio, e.dia_vencimento), produto_id: null, observacao: e.observacao ?? null, cancelada_em: null, shape: comShape && (cl.email || cl.telefone) ? 1 : null, shape_ate: null, shape_link: null, ...a.controle() })
        .execute();
      const gerados = await gerarTitulosRecorrentes(a, tx, s.tenantId, id);
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: loja, tela: "contas_receber", acao: "criar_recorrencia", entidade: "recorrencia", entidadeId: id, depois: { valor: e.valor, periodicidade: e.periodicidade } });
      return { id, titulos_gerados: gerados };
    });
    const sh = c.req.header("x-caixai-sincrono") ? await shapeSync.sincronizar(s.tenantId, { recorrenciaId: id }) : (void shapeSync.sincronizar(s.tenantId, { recorrenciaId: id }).catch(() => undefined), null);
    return c.json({ ...r, ...(sh ? { shape: sh } : {}) }, 201);
  });

  /** App Shape de um aluno: ligar, desligar ou mandar o link de novo. */
  rota("POST", "/v1/recorrencias/:id/shape", { tela: "contas_receber" }, async (c) => {
    const s = c.get("sessao");
    const id = z.uuid().parse(c.req.param("id"));
    const e = await corpo(c, z.object({ acao: z.enum(["ligar", "desligar", "reenviar"]) }));
    await a.emTenant(s.tenantId, async (tx) => {
      const r = await tx.selectFrom("recorrencia as r").innerJoin("cliente as c", "c.id", "r.cliente_id").select(["r.loja_id", "c.email", "c.telefone"]).where("r.tenant_id", "=", s.tenantId).where("r.id", "=", id).where("r.apagado_em", "is", null).executeTakeFirst();
      if (!r) throw naoEncontrado("Recorrência");
      exigirTela(s.acesso, "contas_receber", r.loja_id);
      if (e.acao === "ligar" && !r.email && !r.telefone) throw new ErroApi(422, "shape_sem_contato", "Para dar o app Shape, cadastre o e-mail ou o WhatsApp do aluno.");
      if (e.acao !== "reenviar") await tx.updateTable("recorrencia").set({ shape: e.acao === "ligar" ? 1 : 0 }).where("tenant_id", "=", s.tenantId).where("id", "=", id).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: r.loja_id, tela: "contas_receber", acao: `shape_${e.acao}`, entidade: "recorrencia", entidadeId: id });
    });
    const res = await shapeSync.sincronizar(s.tenantId, { recorrenciaId: id, reenviar: e.acao === "reenviar" });
    return c.json(res);
  });

  /** Pausar, retomar ou cancelar. Cancelar não apaga os títulos já gerados (o que venceu continua devido). */
  /**
   * Editar a mensalidade (spec 77, achado na jornada da academia): reajuste de valor, nome do plano, dia ou forma.
   * As cobranças já geradas e ainda em aberto (sem boleto emitido) passam a ter o valor novo; as pagas não mudam.
   */
  rota("PATCH", "/v1/recorrencias/:id", { tela: "contas_receber" }, async (c) => {
    const s = c.get("sessao");
    const id = z.uuid().parse(c.req.param("id"));
    const e = await corpo(c, z.object({ descricao: z.string().trim().min(2).max(120).optional(), valor: z.number().int().positive().optional(), dia_vencimento: z.number().int().min(1).max(28).optional(), forma: z.enum(["boleto", "link", "crediario"]).optional() }));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const atual = await tx.selectFrom("recorrencia").select(["loja_id", "status", "valor", "descricao", "dia_vencimento", "forma"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
      if (!atual) throw naoEncontrado("Recorrência");
      exigirTela(s.acesso, "contas_receber", atual.loja_id);
      if (atual.status === "cancelada" || atual.status === "encerrada") throw new ErroApi(409, "encerrada", "Esta cobrança já foi encerrada.");
      const ctl = a.controle();
      await tx.updateTable("recorrencia").set({ ...(e.descricao ? { descricao: e.descricao } : {}), ...(e.valor ? { valor: e.valor } : {}), ...(e.dia_vencimento ? { dia_vencimento: e.dia_vencimento } : {}), ...(e.forma ? { forma: e.forma } : {}), atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", id).execute();
      let ajustadas = 0;
      if (e.valor && e.valor !== atual.valor) {
        const abertas = await tx.selectFrom("titulo_receber").select("id").where("tenant_id", "=", s.tenantId).where("origem_tipo", "=", "recorrencia").where("origem_id", "=", id).where("status", "=", "aberto").where("apagado_em", "is", null).where((w) => w.or([w("boleto_status", "is", null), w("boleto_status", "=", "a_emitir")])).execute();
        for (const t of abertas) await tx.updateTable("titulo_receber").set({ valor: e.valor, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", t.id).execute();
        ajustadas = abertas.length;
      }
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: atual.loja_id, tela: "contas_receber", acao: "editar_recorrencia", entidade: "recorrencia", entidadeId: id, antes: { valor: atual.valor, descricao: atual.descricao, dia: atual.dia_vencimento, forma: atual.forma }, depois: e });
      return { ok: true, cobrancas_ajustadas: ajustadas };
    });
    return c.json(r);
  });

  rota("POST", "/v1/recorrencias/:id/:acao", { tela: "contas_receber" }, async (c) => {
    const s = c.get("sessao");
    const id = z.uuid().parse(c.req.param("id"));
    const acao = z.enum(["pausar", "retomar", "cancelar"]).parse(c.req.param("acao"));
    await a.emTenant(s.tenantId, async (tx) => {
      const r = await tx.selectFrom("recorrencia").select(["loja_id", "status", "proximo_vencimento", "periodicidade", "dia_vencimento"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
      if (!r) throw naoEncontrado("Recorrência");
      exigirTela(s.acesso, "contas_receber", r.loja_id);
      if (r.status === "cancelada" || r.status === "encerrada") throw new ErroApi(409, "encerrada", "Esta cobrança já foi encerrada.");
      const ctl = a.controle();
      const hoje = hojeBr(a.agora());
      // ao retomar, não cobra os meses parados: o próximo vencimento pula para frente
      let prox = r.proximo_vencimento;
      if (acao === "retomar") while (prox < hoje) prox = vencimentosAGerar({ proximo: prox, ate: prox, periodicidade: r.periodicidade as Periodicidade, dia: r.dia_vencimento }).proximo;
      await tx
        .updateTable("recorrencia")
        .set({ status: acao === "pausar" ? "pausada" : acao === "retomar" ? "ativa" : "cancelada", ...(acao === "cancelar" ? { cancelada_em: a.agora() } : {}), proximo_vencimento: prox, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc })
        .where("id", "=", id)
        .execute();
      if (acao === "retomar") await gerarTitulosRecorrentes(a, tx, s.tenantId, id);
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: r.loja_id, tela: "contas_receber", acao: `${acao}_recorrencia`, entidade: "recorrencia", entidadeId: id });
    });
    // pausou ou cancelou: o app Shape do aluno acompanha
    void shapeSync.sincronizar(s.tenantId, { recorrenciaId: id }).catch(() => undefined);
    return c.json({ ok: true });
  });

  /**
   * Catraca e controle de acesso (spec 73 §9.5): o cliente está liberado? Consulta pelo CPF/CNPJ ou pelo id. Em dia ou
   * na tolerância libera; passou da tolerância bloqueia. Quem não tem recorrência ativa não entra.
   */
  // ---- catracas (spec 75 §2.2) ----
  const Catraca = z.object({ loja_id: z.uuid().optional(), nome: z.string().trim().min(2).max(60), fabricante: z.enum(["controlid", "topdata", "henry", "toletus"]), endereco: z.string().trim().min(3).max(120), porta: z.number().int().min(1).max(65535).nullable().optional(), usuario: z.string().max(60).nullable().optional(), senha: z.string().max(120).nullable().optional(), ativo: z.boolean().optional() });
  rota("GET", "/v1/catracas", { tela: "perifericos" }, async (c) => {
    const s = c.get("sessao");
    const r = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("catraca").select(["id", "loja_id", "nome", "fabricante", "endereco", "porta", "usuario", "ativo", "situacao", "sincronizado_em"]).where("tenant_id", "=", s.tenantId).where("apagado_em", "is", null).execute());
    return c.json(r.filter((x) => s.acesso.dono || s.acesso.lojas.includes(x.loja_id)));
  });
  rota("POST", "/v1/catracas", { tela: "perifericos" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, Catraca);
    const loja = e.loja_id ?? s.acesso.lojas[0]!;
    exigirTela(s.acesso, "perifericos", loja);
    const id = uuidv7();
    await a.emTenant(s.tenantId, (tx) => tx.insertInto("catraca").values({ id, tenant_id: s.tenantId, loja_id: loja, nome: e.nome, fabricante: e.fabricante, endereco: e.endereco, porta: e.porta ?? null, usuario: e.usuario ?? null, senha: e.senha ?? null, ativo: e.ativo === false ? 0 : 1, situacao: "aguardando o caixa instalado", sincronizado_em: null, enviados_json: null, ...a.controle() }).execute());
    return c.json({ id }, 201);
  });
  rota("PATCH", "/v1/catracas/:id", { tela: "perifericos" }, async (c) => {
    const s = c.get("sessao");
    const id = z.uuid().parse(c.req.param("id"));
    const e = await corpo(c, Catraca.partial());
    const ctl = a.controle();
    await a.emTenant(s.tenantId, (tx) =>
      tx.updateTable("catraca").set({ ...(e.nome ? { nome: e.nome } : {}), ...(e.fabricante ? { fabricante: e.fabricante } : {}), ...(e.endereco ? { endereco: e.endereco } : {}), ...(e.porta !== undefined ? { porta: e.porta } : {}), ...(e.usuario !== undefined ? { usuario: e.usuario } : {}), ...(e.senha ? { senha: e.senha } : {}), ...(e.ativo !== undefined ? { ativo: e.ativo ? 1 : 0 } : {}), atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("tenant_id", "=", s.tenantId).where("id", "=", id).execute(),
    );
    return c.json({ ok: true });
  });
  /** Lista de quem pode passar (o servidor local manda para a catraca). */
  rota("GET", "/v1/acesso/liberados", { telas: ["perifericos", "contas_receber"] }, async (c) => {
    const s = c.get("sessao");
    const loja = c.req.query("loja") ?? s.acesso.lojas[0]!;
    const r = await a.emTenant(s.tenantId, (tx) => liberadosDaLoja(tx, s.tenantId, loja, hojeBr(a.agora())));
    return c.json(r);
  });
  rota("GET", "/v1/acesso/passagens", { tela: "contas_receber" }, async (c) => {
    const s = c.get("sessao");
    const loja = c.req.query("loja") ?? s.acesso.lojas[0]!;
    const r = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("acesso_passagem as p").leftJoin("cliente as c", "c.id", "p.cliente_id").select(["p.id", "p.identificador", "p.momento", "p.liberado", "c.nome"]).where("p.tenant_id", "=", s.tenantId).where("p.loja_id", "=", loja).orderBy("p.momento", "desc").limit(200).execute());
    return c.json(r);
  });

  rota("GET", "/v1/acesso/liberar", { tela: "contas_receber" }, async (c) => {
    const s = c.get("sessao");
    const doc = (c.req.query("documento") ?? "").replace(/\D/g, "");
    const cid = c.req.query("cliente_id");
    const hoje = hojeBr(a.agora());
    const r = await a.emTenant(s.tenantId, async (tx) => {
      let q = tx.selectFrom("cliente").select(["id", "nome"]).where("tenant_id", "=", s.tenantId).where("apagado_em", "is", null);
      q = cid ? q.where("id", "=", cid) : q.where("documento", "=", doc);
      const cl = doc || cid ? await q.executeTakeFirst() : undefined;
      if (!cl) return { liberado: false, motivo: "Cliente não encontrado." };
      const ativa = await tx.selectFrom("recorrencia").select("descricao").where("tenant_id", "=", s.tenantId).where("cliente_id", "=", cl.id).where("status", "=", "ativa").where("apagado_em", "is", null).executeTakeFirst();
      if (!ativa) return { liberado: false, cliente: cl.nome, cliente_id: cl.id, motivo: "Sem plano ativo." };
      const sit = situacaoRecorrente((await situacoes(tx, s.tenantId, hoje, [cl.id])).get(cl.id) ?? null, hoje);
      return { liberado: sit.situacao !== "bloqueado", cliente: cl.nome, cliente_id: cl.id, plano: ativa.descricao, ...sit, motivo: sit.situacao === "bloqueado" ? `Mensalidade atrasada há ${sit.dias_atraso} dias.` : null };
    });
    return c.json(r);
  });
}

/** Tarefa de hora em hora: gera os títulos de todas as empresas (cada uma na sua transação). */
export async function gerarRecorrenciasDeTodos(a: Armazem): Promise<number> {
  const hoje = hojeBr(a.agora());
  const tenants = await a.semTenant((tx) => tx.selectFrom("recorrencia").select("tenant_id").where("status", "=", "ativa").where("apagado_em", "is", null).where("proximo_vencimento", "<=", somaDias(hoje, ANTECEDENCIA_DIAS)).groupBy("tenant_id").execute());
  let n = 0;
  for (const t of tenants) n += await a.emTenant(t.tenant_id, (tx) => gerarTitulosRecorrentes(a, tx, t.tenant_id));
  return n;
}
