/**
 * Cobrança recorrente (spec 73 §9.6): a mensalidade de cada cliente vira um título a receber por período, gerado com 10
 * dias de antecedência. Boleto sai sozinho pelo lote de boletos (banco ou Mercado Pago); os avisos vêm da régua.
 * `situacao` (em dia / atrasado / bloqueado) é o que a catraca consulta em /v1/acesso.
 */
import { exigirTela, PERIODICIDADES, primeiroVencimento, situacaoRecorrente, uuidv7, vencimentosAGerar, type Periodicidade } from "@caixai/core";
import type { Armazem, Tx } from "@caixai/db";
import { z } from "zod";
import type { Contexto, Sessao } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { auditar } from "../servicos/empresa.js";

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

function lojaDa(s: Sessao, pedida: string | undefined): string {
  const loja = pedida ?? (s.acesso.lojas.length === 1 ? s.acesso.lojas[0] : undefined);
  if (!loja) throw new ErroApi(422, "escolher_loja", "Escolha a loja.");
  exigirTela(s.acesso, "contas_receber", loja);
  return loja;
}

export function registrarRecorrencia({ a, rota, corpo }: Contexto) {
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
  });

  /** Lista com a situação de pagamento (em dia / atrasado / bloqueado) e o total recorrente do mês. */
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

  rota("POST", "/v1/recorrencias", { tela: "contas_receber" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, Entrada);
    const loja = lojaDa(s, e.loja_id);
    if (e.fim && e.fim < e.inicio) throw new ErroApi(422, "fim_invalido", "O fim do contrato vem antes do início.");
    const id = uuidv7();
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const cl = await tx.selectFrom("cliente").select("id").where("tenant_id", "=", s.tenantId).where("id", "=", e.cliente_id).where("apagado_em", "is", null).executeTakeFirst();
      if (!cl) throw naoEncontrado("Cliente");
      await tx
        .insertInto("recorrencia")
        .values({ id, tenant_id: s.tenantId, loja_id: loja, cliente_id: e.cliente_id, descricao: e.descricao, valor: e.valor, periodicidade: e.periodicidade, dia_vencimento: e.dia_vencimento, forma: e.forma, status: "ativa", inicio: e.inicio, fim: e.fim ?? null, proximo_vencimento: primeiroVencimento(e.inicio, e.dia_vencimento), produto_id: null, observacao: e.observacao ?? null, cancelada_em: null, ...a.controle() })
        .execute();
      const gerados = await gerarTitulosRecorrentes(a, tx, s.tenantId, id);
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: loja, tela: "contas_receber", acao: "criar_recorrencia", entidade: "recorrencia", entidadeId: id, depois: { valor: e.valor, periodicidade: e.periodicidade } });
      return { id, titulos_gerados: gerados };
    });
    return c.json(r, 201);
  });

  /** Pausar, retomar ou cancelar. Cancelar não apaga os títulos já gerados (o que venceu continua devido). */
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
    return c.json({ ok: true });
  });

  /**
   * Catraca e controle de acesso (spec 73 §9.5): o cliente está liberado? Consulta pelo CPF/CNPJ ou pelo id. Em dia ou
   * na tolerância libera; passou da tolerância bloqueia. Quem não tem recorrência ativa não entra.
   */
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
      if (!ativa) return { liberado: false, cliente: cl.nome, motivo: "Sem plano ativo." };
      const sit = situacaoRecorrente((await situacoes(tx, s.tenantId, hoje, [cl.id])).get(cl.id) ?? null, hoje);
      return { liberado: sit.situacao !== "bloqueado", cliente: cl.nome, plano: ativa.descricao, ...sit, motivo: sit.situacao === "bloqueado" ? `Mensalidade atrasada há ${sit.dias_atraso} dias.` : null };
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
