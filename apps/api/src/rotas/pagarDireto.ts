/**
 * Pagar conta pelo banco, DIRETO na API (spec 95 §5): segunda opção ao lado do PagFor por arquivo (spec 72 §10).
 * Fluxo: consulta o boleto no banco (valor, vencimento, beneficiário) → alguém SOLICITA → o DONO APROVA → o banco paga
 * ou agenda → a rotina confere a situação e dá baixa. Travas: só o dono aprova; se quem aprova é quem pediu, ele digita
 * o valor de novo; limite por pagamento e por dia da conta; nada é reenviado sozinho (erro incerto vira "conferir no banco").
 */
import { uuidv7 } from "@caixai/core";
import type { Tx } from "@caixai/db";
import { sql } from "kysely";
import { z } from "zod";
import type { Contexto } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { contaDireta, PROVEDOR_DIRETO, type MetaDireta } from "../servicos/bancoDireto/contas.js";
import { ErroBanco, type OpcoesDireto, type SituacaoPagamento } from "../servicos/bancoDireto/index.js";
import { auditar } from "../servicos/empresa.js";

interface PedidoDireto {
  conta_id: string;
  linha: string;
  valor: number;
  vencimento: string | null;
  data: string;
  beneficiario: string | null;
  documento_beneficiario: string | null;
  taxa: number | null;
  solicitante_id: string;
  solicitado_em: number;
  aprovador_id?: string;
  aprovado_em?: number;
  banco_id?: string;
}
const ler = <T,>(j: unknown): T => (typeof j === "string" ? JSON.parse(j) : (j ?? {})) as T;
/** situação do banco → pagfor_status do título */
const STATUS: Record<SituacaoPagamento, string> = { aguardando_aprovacao: "aprovar_banco", agendado: "agendado", processando: "enviado", pago: "pago", cancelado: "cancelado", recusado: "rejeitado" };
const EM_ANDAMENTO = ["aprovacao", "aprovar_banco", "agendado", "enviado", "conferir"];

export function registrarPagarDireto({ a, rota, corpo, idDaRota }: Contexto, op: OpcoesDireto | null) {
  const exigir = () => {
    if (!op) throw new ErroApi(503, "sem_cofre", "A conexão direta com bancos ainda não está ligada neste servidor.");
    return op;
  };
  const hoje = () => new Date(a.agora() - 3 * 3_600_000).toISOString().slice(0, 10);

  async function titulo(tx: Tx, tenantId: string, id: string) {
    const t = await tx.selectFrom("titulo_pagar").select(["id", "loja_id", "valor", "status", "descricao", "vencimento", "pagar_json", "pagfor_status", "pagfor_ref"]).where("tenant_id", "=", tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
    if (!t) throw naoEncontrado("Conta a pagar");
    return t;
  }

  /** Baixa a conta a pagar (o que falta) como paga pelo banco. */
  async function baixar(tx: Tx, tenantId: string, t: { id: string; loja_id: string; valor: number; status: string }, usuarioId: string) {
    if (t.status !== "aberto") return;
    const pago = Number((await tx.selectFrom("pagamento_conta").select(sql<string>`coalesce(sum(valor), 0)`.as("v")).where("tenant_id", "=", tenantId).where("titulo_id", "=", t.id).executeTakeFirst())?.v ?? 0);
    const saldo = t.valor - pago;
    if (saldo > 0) await tx.insertInto("pagamento_conta").values({ id: uuidv7(), tenant_id: tenantId, loja_id: t.loja_id, titulo_id: t.id, valor: saldo, juros: 0, desconto: 0, forma: "boleto", sessao_id: null, usuario_id: usuarioId, momento: a.agora(), ...a.controle() }).execute();
    const ctl = a.controle();
    await tx.updateTable("titulo_pagar").set({ status: "pago", pagfor_status: "pago", pagfor_erro: null, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", t.id).execute();
  }

  const marcar = (tx: Tx, id: string, st: string | null, erro: string | null, extra: Record<string, unknown> = {}) => {
    const ctl = a.controle();
    return tx.updateTable("titulo_pagar").set({ pagfor_status: st, pagfor_erro: erro, ...extra, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", id).execute();
  };

  /** Contas diretas que pagam pela API. */
  rota("GET", "/v1/pagar/banco-direto/contas", { tela: "contas_pagar" }, async (c) => {
    const s = c.get("sessao");
    const contas = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("conta_pagamento").select(["id", "conta", "banco_json"]).where("tenant_id", "=", s.tenantId).where("provedor", "=", PROVEDOR_DIRETO).where("apagado_em", "is", null).execute());
    return c.json(contas.map((k) => ({ id: k.id, nome: k.conta, ...ler<MetaDireta>(k.banco_json) })).filter((k) => k.pagar?.ativo).map((k) => ({ id: k.id, nome: k.nome, banco: k.banco, ambiente: k.ambiente, limite_pagamento: k.pagar?.limite_pagamento ?? null, limite_dia: k.pagar?.limite_dia ?? null })));
  });

  /** Limites da conta (só o dono): por pagamento e por dia, em centavos; null = sem limite. */
  rota("PUT", "/v1/pagar/banco-direto/contas/:id", { tela: "config_pagamentos" }, async (c) => {
    const s = c.get("sessao");
    if (!s.acesso.dono) throw new ErroApi(403, "so_dono", "Só o dono muda os limites de pagamento.");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ ativo: z.boolean().default(true), limite_pagamento: z.number().int().min(1).nullable(), limite_dia: z.number().int().min(1).nullable() }));
    await a.emTenant(s.tenantId, async (tx) => {
      const k = await tx.selectFrom("conta_pagamento").select(["banco_json"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).where("provedor", "=", PROVEDOR_DIRETO).where("apagado_em", "is", null).executeTakeFirst();
      if (!k) throw naoEncontrado("Conta direta do banco");
      const meta = ler<MetaDireta>(k.banco_json);
      await tx.updateTable("conta_pagamento").set({ banco_json: JSON.stringify({ ...meta, pagar: e }), atualizado_em: a.agora() }).where("id", "=", id).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "config_pagamentos", acao: "limites_pagar_banco", entidade: "conta_pagamento", entidadeId: id, antes: meta.pagar ?? null, depois: e });
    });
    return c.json({ ok: true });
  });

  /** Lê o boleto no banco antes de pedir (valor, vencimento, beneficiário e a tarifa, quando o banco informa). */
  rota("POST", "/v1/pagar/:id/banco-direto/consultar", { tela: "contas_pagar" }, async (c) => {
    const s = c.get("sessao");
    const o = exigir();
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ conta_id: z.uuid(), linha: z.string().trim().min(44).max(60) }));
    const ct = await a.emTenant(s.tenantId, async (tx) => {
      await titulo(tx, s.tenantId, id);
      return contaDireta(a, o, tx, s.tenantId, e.conta_id);
    });
    if (!ct?.prov.pagar) throw new ErroApi(409, "sem_pagar", "Esta conta não paga contas pela conexão direta.");
    try {
      return c.json(await ct.prov.pagar.consultar(e.linha));
    } catch (err) {
      throw new ErroApi(422, "banco_recusou", `O banco não leu este boleto: ${err instanceof Error ? err.message : "erro"}.`);
    }
  });

  /** Pedido de pagamento: fica esperando o dono aprovar. */
  rota("POST", "/v1/pagar/:id/banco-direto/solicitar", { tela: "contas_pagar" }, async (c) => {
    const s = c.get("sessao");
    const o = exigir();
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ conta_id: z.uuid(), linha: z.string().trim().min(44).max(60), data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }));
    const data = e.data ?? hoje();
    if (data < hoje()) throw new ErroApi(422, "data_passada", "A data do pagamento não pode ser antes de hoje.");
    const ct = await a.emTenant(s.tenantId, (tx) => contaDireta(a, o, tx, s.tenantId, e.conta_id));
    if (!ct?.prov.pagar || !ct.meta.pagar?.ativo) throw new ErroApi(409, "sem_pagar", "Esta conta não paga contas pela conexão direta.");
    const info = await ct.prov.pagar.consultar(e.linha).catch((err: unknown) => {
      throw new ErroApi(422, "banco_recusou", `O banco não leu este boleto: ${err instanceof Error ? err.message : "erro"}.`);
    });
    const pedido: PedidoDireto = { conta_id: ct.id, linha: e.linha.replace(/\D/g, ""), valor: info.valor, vencimento: info.vencimento, data, beneficiario: info.beneficiario, documento_beneficiario: info.documentoBeneficiario, taxa: info.taxa, solicitante_id: s.usuarioId, solicitado_em: a.agora() };
    await a.emTenant(s.tenantId, async (tx) => {
      const t = await titulo(tx, s.tenantId, id);
      if (t.status !== "aberto") throw new ErroApi(409, "nao_aberto", "Esta conta não está em aberto.");
      if (t.pagfor_status && EM_ANDAMENTO.includes(t.pagfor_status)) throw new ErroApi(409, "ja_pedido", "Já existe um pagamento em andamento para esta conta.");
      await marcar(tx, id, "aprovacao", null, { pagar_json: JSON.stringify({ ...ler<Record<string, unknown>>(t.pagar_json), forma: "boleto", linha: pedido.linha, direto: pedido }) });
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: t.loja_id, tela: "contas_pagar", acao: "pagar_banco_solicitado", entidade: "titulo_pagar", entidadeId: id, depois: { conta: ct.id, valor: pedido.valor, data, beneficiario: pedido.beneficiario } });
    });
    return c.json({ status: "aprovacao", ...pedido, diferenca: pedido.valor - (await a.emTenant(s.tenantId, (tx) => titulo(tx, s.tenantId, id))).valor });
  });

  /** O dono desiste do pedido (antes de aprovar). */
  rota("POST", "/v1/pagar/:id/banco-direto/recusar", { tela: "contas_pagar" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    await a.emTenant(s.tenantId, async (tx) => {
      const t = await titulo(tx, s.tenantId, id);
      if (t.pagfor_status !== "aprovacao") throw new ErroApi(409, "sem_pedido", "Não há pedido esperando aprovação.");
      const pj = ler<{ direto?: PedidoDireto }>(t.pagar_json);
      if (!s.acesso.dono && pj.direto?.solicitante_id !== s.usuarioId) throw new ErroApi(403, "so_dono", "Só o dono ou quem pediu cancela o pedido.");
      await marcar(tx, id, null, null);
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: t.loja_id, tela: "contas_pagar", acao: "pagar_banco_recusado", entidade: "titulo_pagar", entidadeId: id, depois: null });
    });
    return c.body(null, 204);
  });

  /** Aprovação do dono: confere os limites e manda ao banco. */
  rota("POST", "/v1/pagar/:id/banco-direto/aprovar", { tela: "contas_pagar" }, async (c) => {
    const s = c.get("sessao");
    const o = exigir();
    if (!s.acesso.dono) throw new ErroApi(403, "so_dono", "Só o dono aprova pagamento pelo banco.");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ valor_digitado: z.number().int().min(1).optional() }));
    const prep = await a.emTenant(s.tenantId, async (tx) => {
      const t = await titulo(tx, s.tenantId, id);
      if (t.pagfor_status !== "aprovacao") throw new ErroApi(409, "sem_pedido", "Não há pedido esperando aprovação.");
      const p = ler<{ direto?: PedidoDireto }>(t.pagar_json).direto;
      if (!p) throw new ErroApi(409, "sem_pedido", "Não há pedido esperando aprovação.");
      // quem pediu e aprova sozinho confirma o valor digitando de novo (o segundo olho, numa empresa de uma pessoa só)
      if (p.solicitante_id === s.usuarioId && e.valor_digitado !== p.valor) throw new ErroApi(422, "confirme_valor", "Você mesmo pediu este pagamento: digite o valor do boleto para confirmar.");
      const ct = await contaDireta(a, o, tx, s.tenantId, p.conta_id);
      if (!ct?.prov.pagar) throw new ErroApi(409, "sem_pagar", "A conta do banco deste pedido não está mais conectada.");
      const lim = ct.meta.pagar;
      if (lim?.limite_pagamento && p.valor > lim.limite_pagamento) throw new ErroApi(422, "limite_pagamento", `Passa do limite por pagamento desta conta (R$ ${(lim.limite_pagamento / 100).toFixed(2)}).`);
      if (lim?.limite_dia) {
        const doDia = await tx.selectFrom("titulo_pagar").select(["pagar_json"]).where("tenant_id", "=", s.tenantId).where("pagfor_status", "in", ["enviado", "agendado", "aprovar_banco", "pago", "conferir"]).where("atualizado_em", ">=", Date.parse(`${hoje()}T03:00:00Z`)).execute();
        const soma = doDia.map((x) => ler<{ direto?: PedidoDireto }>(x.pagar_json).direto).filter((d) => d?.conta_id === ct.id && d.aprovado_em).reduce((acc, d) => acc + (d?.valor ?? 0), 0);
        if (soma + p.valor > lim.limite_dia) throw new ErroApi(422, "limite_dia", `Passa do limite do dia desta conta (R$ ${(lim.limite_dia / 100).toFixed(2)}; já foram R$ ${(soma / 100).toFixed(2)}).`);
      }
      // trava contra clique duplo: marca antes de chamar o banco
      await marcar(tx, id, "conferir", "Enviando ao banco…", { pagar_json: JSON.stringify({ ...ler<Record<string, unknown>>(t.pagar_json), direto: { ...p, aprovador_id: s.usuarioId, aprovado_em: a.agora() } }) });
      return { t, p, ct };
    });
    let feito;
    try {
      feito = await prep.ct.prov.pagar!.pagar({ linha: prep.p.linha, valor: prep.p.valor, data: prep.p.data, vencimento: prep.p.vencimento, documentoBeneficiario: prep.p.documento_beneficiario, idempotencia: `${id}:${prep.p.linha}`, descricao: prep.t.descricao });
    } catch (err) {
      // 4xx = o banco recusou com certeza; rede/5xx = não dá para saber: fica "conferir no banco" (nunca reenvia sozinho)
      const certo = err instanceof ErroBanco && err.http >= 400 && err.http < 500;
      const msg = err instanceof Error ? err.message : "erro";
      await a.emTenant(s.tenantId, async (tx) => {
        await marcar(tx, id, certo ? "rejeitado" : "conferir", certo ? msg : `Sem resposta clara do banco: confira no internet banking antes de pagar de novo. (${msg})`);
        await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: prep.t.loja_id, tela: "contas_pagar", acao: "pagar_banco_erro", entidade: "titulo_pagar", entidadeId: id, depois: { erro: msg, certo } });
      });
      throw new ErroApi(422, certo ? "banco_recusou" : "banco_incerto", certo ? `O banco recusou o pagamento: ${msg}.` : "O banco não respondeu com clareza. Confira no internet banking antes de tentar de novo.");
    }
    const st = STATUS[feito.situacao];
    await a.emTenant(s.tenantId, async (tx) => {
      const t = await titulo(tx, s.tenantId, id);
      await marcar(tx, id, st, feito.mensagem, { pagfor_ref: feito.id, pagar_json: JSON.stringify({ ...ler<Record<string, unknown>>(t.pagar_json), direto: { ...ler<{ direto: PedidoDireto }>(t.pagar_json).direto, banco_id: feito.id } }) });
      if (feito.situacao === "pago") await baixar(tx, s.tenantId, t, s.usuarioId);
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: t.loja_id, tela: "contas_pagar", acao: "pagar_banco_aprovado", entidade: "titulo_pagar", entidadeId: id, depois: { banco_id: feito.id, situacao: feito.situacao, valor: prep.p.valor } });
    });
    return c.json({ status: st, banco_id: feito.id, situacao: feito.situacao, aviso: feito.situacao === "aguardando_aprovacao" ? "O banco ainda pede a aprovação no internet banking (regra da sua conta)." : null });
  });

  return {
    /** A cada 15 min: confere no banco os pagamentos em andamento e dá baixa nos pagos. */
    async conferirPendentes() {
      if (!op) return 0;
      const ts = await a.semTenant((tx) => tx.selectFrom("tenant").select("id").where("ativo", "=", 1).execute());
      let n = 0;
      for (const t of ts) {
        const pend = await a.emTenant(t.id, (tx) => tx.selectFrom("titulo_pagar").select(["id", "loja_id", "valor", "status", "pagar_json", "pagfor_ref"]).where("tenant_id", "=", t.id).where("pagfor_status", "in", ["enviado", "agendado", "aprovar_banco"]).where("apagado_em", "is", null).limit(200).execute()).catch(() => []);
        for (const p of pend) {
          const d = ler<{ direto?: PedidoDireto }>(p.pagar_json).direto;
          if (!d || !p.pagfor_ref) continue;
          n += await a
            .emTenant(t.id, async (tx) => {
              const ct = await contaDireta(a, op, tx, t.id, d.conta_id);
              if (!ct?.prov.pagar) return 0;
              const q = await ct.prov.pagar.situacao(p.pagfor_ref!).catch(() => null);
              if (!q) return 0;
              const st = STATUS[q.situacao];
              if (q.situacao === "pago") {
                await baixar(tx, t.id, p, d.aprovador_id ?? d.solicitante_id);
                return 1;
              }
              await marcar(tx, p.id, st, q.mensagem);
              return 0;
            })
            .catch(() => 0);
        }
      }
      return n;
    },
  };
}
