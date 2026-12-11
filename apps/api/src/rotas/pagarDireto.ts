/**
 * Pagar conta pelo banco, DIRETO na API (spec 95 §5): segunda opção ao lado do PagFor por arquivo (spec 72 §10).
 * Boleto pela linha digitável ou Pix pela chave do fornecedor.
 * Fluxo: consulta o boleto no banco (valor, vencimento, beneficiário) → alguém SOLICITA → o DONO APROVA → o banco paga
 * ou agenda → a rotina confere a situação e dá baixa. Travas: só o dono aprova; se quem aprova é quem pediu, ele digita
 * o valor de novo; limite por pagamento e por dia da conta; nada é reenviado sozinho (erro incerto vira "conferir no banco").
 */
import { BANCOS_DIRETOS, exigirTela, normalizarChavePix, uuidv7 } from "@caixai/core";
import type { Tx } from "@caixai/db";
import { sql } from "kysely";
import { z } from "zod";
import type { Contexto, Sessao } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { contaDireta, PROVEDOR_DIRETO, type MetaDireta } from "../servicos/bancoDireto/contas.js";
import { ErroBanco, type OpcoesDireto, type SituacaoPagamento } from "../servicos/bancoDireto/index.js";
import { auditar } from "../servicos/empresa.js";

interface PedidoDireto {
  /** ausente nos pedidos antigos = boleto */
  forma?: "boleto" | "pix";
  conta_id: string;
  linha: string;
  pix_chave?: string;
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
/** Bancos que fazem Pix de saída pela conexão direta. */
const CAPAZ_PIX = new Set(BANCOS_DIRETOS.filter((b) => b.capacidades.includes("pagar_pix")).map((b) => b.id as string));
const CAPAZ_BOLETO = new Set(BANCOS_DIRETOS.filter((b) => b.capacidades.includes("pagar")).map((b) => b.id as string));
/** situação do banco → pagfor_status do título */
const STATUS: Record<SituacaoPagamento, string> = { aguardando_aprovacao: "aprovar_banco", agendado: "agendado", processando: "enviado", pago: "pago", cancelado: "cancelado", recusado: "rejeitado" };
/** Pagamento pedido ou no banco: o PagFor (remessa) e a troca da forma de pagar não mexem nele. */
export const EM_ANDAMENTO = ["aprovacao", "aprovar_banco", "agendado", "enviado", "conferir", "remessa"];

/** Estados em que dá para pedir (ou pedir de novo): nunca pedido, recusado ou cancelado pelo banco. */
const LIVRES = ["rejeitado", "cancelado"];

export function registrarPagarDireto({ a, rota, corpo, idDaRota }: Contexto, op: OpcoesDireto | null) {
  const exigir = () => {
    if (!op) throw new ErroApi(503, "sem_cofre", "A conexão direta com bancos ainda não está ligada neste servidor.");
    return op;
  };
  const hoje = () => new Date(a.agora() - 3 * 3_600_000).toISOString().slice(0, 10);

  async function titulo(tx: Tx, s: { tenantId: string; acesso?: Sessao["acesso"] }, id: string) {
    const tenantId = s.tenantId;
    const t = await tx.selectFrom("titulo_pagar").select(["id", "loja_id", "fornecedor_id", "valor", "status", "descricao", "vencimento", "pagar_json", "pagfor_status", "pagfor_ref"]).where("tenant_id", "=", tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
    if (!t) throw naoEncontrado("Conta a pagar");
    if (s.acesso) exigirTela(s.acesso, "contas_pagar", t.loja_id);
    return t;
  }

  /** O que falta pagar da conta. */
  async function saldoDe(tx: Tx, tenantId: string, t: { id: string; valor: number }) {
    return t.valor - Number((await tx.selectFrom("pagamento_conta").select(sql<string>`coalesce(sum(valor), 0)`.as("v")).where("tenant_id", "=", tenantId).where("titulo_id", "=", t.id).executeTakeFirst())?.v ?? 0);
  }

  /** Baixa a conta a pagar (o que falta) como paga pelo banco. */
  async function baixar(tx: Tx, tenantId: string, t: { id: string; loja_id: string; valor: number; status: string }, usuarioId: string, forma: "boleto" | "pix" = "boleto") {
    if (t.status !== "aberto") return false;
    // quem muda o título para "pago" grava o pagamento: duas conferências ao mesmo tempo não baixam duas vezes
    const c0 = a.controle();
    const tomou = await tx.updateTable("titulo_pagar").set({ status: "pago", pagfor_status: "pago", pagfor_erro: null, atualizado_em: c0.atualizado_em, versao: c0.versao, origem: c0.origem, sinc: c0.sinc }).where("tenant_id", "=", tenantId).where("id", "=", t.id).where("status", "=", "aberto").executeTakeFirst();
    if (Number(tomou.numUpdatedRows) !== 1) return false;
    const saldo = await saldoDe(tx, tenantId, t);
    if (saldo > 0) await tx.insertInto("pagamento_conta").values({ id: uuidv7(), tenant_id: tenantId, loja_id: t.loja_id, titulo_id: t.id, valor: saldo, juros: 0, desconto: 0, forma, sessao_id: null, usuario_id: usuarioId, momento: a.agora(), ...a.controle() }).execute();
    return true;
  }

  /** Muda a situação no banco. Com `de`, só se o título ainda estiver num desses estados (devolve se mudou). */
  const marcar = async (tx: Tx, id: string, st: string | null, erro: string | null, extra: Record<string, unknown> = {}, de?: string[], ouNulo = false) => {
    const ctl = a.controle();
    let q = tx.updateTable("titulo_pagar").set({ pagfor_status: st, pagfor_erro: erro, ...extra, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", id);
    if (de) q = q.where("status", "=", "aberto").where((w) => w.or([w("pagfor_status", "in", de), ...(ouNulo ? [w("pagfor_status", "is", null)] : [])]));
    return Number((await q.executeTakeFirst()).numUpdatedRows) === 1;
  };

  /** Contas diretas que pagam pela API. */
  rota("GET", "/v1/pagar/banco-direto/contas", { tela: "contas_pagar" }, async (c) => {
    const s = c.get("sessao");
    const contas = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("conta_pagamento").select(["id", "conta", "banco_json"]).where("tenant_id", "=", s.tenantId).where("provedor", "=", PROVEDOR_DIRETO).where("apagado_em", "is", null).execute());
    return c.json(contas.map((k) => ({ id: k.id, nome: k.conta, ...ler<MetaDireta>(k.banco_json) })).filter((k) => k.pagar?.ativo).map((k) => ({ id: k.id, nome: k.nome, banco: k.banco, ambiente: k.ambiente, limite_pagamento: k.pagar?.limite_pagamento ?? null, limite_dia: k.pagar?.limite_dia ?? null, pix: CAPAZ_PIX.has(k.banco), boleto: CAPAZ_BOLETO.has(k.banco) })));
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
      await titulo(tx, s, id);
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
    const e = await corpo(c, z.object({ conta_id: z.uuid(), forma: z.enum(["boleto", "pix"]).default("boleto"), linha: z.string().trim().min(44).max(60).optional(), pix_chave: z.string().trim().max(77).optional(), data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }));
    const data = e.data ?? hoje();
    if (data < hoje()) throw new ErroApi(422, "data_passada", "A data do pagamento não pode ser antes de hoje.");
    const ct = await a.emTenant(s.tenantId, (tx) => contaDireta(a, o, tx, s.tenantId, e.conta_id));
    if (!(e.forma === "pix" ? ct?.prov.pagarPix : ct?.prov.pagar) || !ct?.meta.pagar?.ativo) throw new ErroApi(409, "sem_pagar", e.forma === "pix" ? "Esta conta não faz Pix de pagamento pela conexão direta." : "Esta conta não paga boletos pela conexão direta.");
    const t0 = await a.emTenant(s.tenantId, async (tx) => {
      const t = await titulo(tx, s, id);
      const f = t.fornecedor_id ? await tx.selectFrom("fornecedor").select(["nome", "documento", "banco_json"]).where("tenant_id", "=", s.tenantId).where("id", "=", t.fornecedor_id).executeTakeFirst() : undefined;
      return { t, f, saldo: await saldoDe(tx, s.tenantId, t) };
    });
    const { linha, info, chave } = await (async () => {
      if (e.forma === "pix") {
        // Pix: a chave digitada ou a do cadastro do fornecedor; paga o que falta da conta
        if (!ct.prov.pagarPix) throw new ErroApi(409, "sem_pix", "Esta conta não faz Pix de pagamento pela conexão direta.");
        const k = normalizarChavePix(e.pix_chave || ler<{ pix_chave?: string }>(t0.f?.banco_json).pix_chave || "");
        if (!k) throw new ErroApi(422, "chave_invalida", e.pix_chave ? "Essa chave Pix não parece válida." : "Informe a chave Pix do fornecedor (ou grave no cadastro dele).");
        if (t0.saldo <= 0) throw new ErroApi(409, "nao_aberto", "Esta conta não tem saldo a pagar.");
        return { linha: "", chave: k.chave, info: { valor: t0.saldo, vencimento: null, beneficiario: t0.f?.nome ?? null, documentoBeneficiario: null, taxa: null } };
      }
      if (!e.linha) throw new ErroApi(422, "sem_linha", "Informe a linha digitável do boleto.");
      const i = await ct.prov.pagar!.consultar(e.linha).catch((err: unknown) => {
        throw new ErroApi(422, "banco_recusou", `O banco não leu este boleto: ${err instanceof Error ? err.message : "erro"}.`);
      });
      // boleto sem valor (o pagador escolhe): paga o que falta da conta
      return { linha: e.linha.replace(/\D/g, ""), chave: undefined, info: i.valor > 0 ? i : { ...i, valor: t0.saldo } };
    })();
    const pedido: PedidoDireto = { forma: e.forma, ...(chave ? { pix_chave: chave } : {}), conta_id: ct.id, linha, valor: info.valor, vencimento: info.vencimento, data, beneficiario: info.beneficiario, documento_beneficiario: info.documentoBeneficiario, taxa: info.taxa, solicitante_id: s.usuarioId, solicitado_em: a.agora() };
    await a.emTenant(s.tenantId, async (tx) => {
      const t = await titulo(tx, s, id);
      if (t.status !== "aberto") throw new ErroApi(409, "nao_aberto", "Esta conta não está em aberto.");
      // a condição vai no UPDATE: se alguém pediu, aprovou ou pôs na remessa nesse meio tempo, este pedido não entra
      const tomou = await marcar(tx, id, "aprovacao", null, { pagar_json: JSON.stringify({ ...ler<Record<string, unknown>>(t.pagar_json), forma: e.forma, ...(e.forma === "pix" ? { pix_chave: chave } : { linha }), direto: pedido }) }, LIVRES, true);
      if (!tomou) throw new ErroApi(409, "ja_pedido", "Já existe um pagamento em andamento para esta conta.");
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: t.loja_id, tela: "contas_pagar", acao: "pagar_banco_solicitado", entidade: "titulo_pagar", entidadeId: id, depois: { conta: ct.id, forma: e.forma, valor: pedido.valor, data, beneficiario: pedido.beneficiario } });
    });
    return c.json({ status: "aprovacao", ...pedido, diferenca: pedido.valor - t0.saldo });
  });

  /** O dono desiste do pedido (antes de aprovar). */
  rota("POST", "/v1/pagar/:id/banco-direto/recusar", { tela: "contas_pagar" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    await a.emTenant(s.tenantId, async (tx) => {
      const t = await titulo(tx, s, id);
      if (t.pagfor_status !== "aprovacao") throw new ErroApi(409, "sem_pedido", "Não há pedido esperando aprovação.");
      const pj = ler<{ direto?: PedidoDireto }>(t.pagar_json);
      if (!s.acesso.dono && pj.direto?.solicitante_id !== s.usuarioId) throw new ErroApi(403, "so_dono", "Só o dono ou quem pediu cancela o pedido.");
      if (!(await marcar(tx, id, null, null, {}, ["aprovacao"]))) throw new ErroApi(409, "ja_enviado", "Este pagamento já foi aprovado e está indo para o banco.");
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: t.loja_id, tela: "contas_pagar", acao: "pagar_banco_recusado", entidade: "titulo_pagar", entidadeId: id, depois: null });
    });
    return c.body(null, 204);
  });

  /**
   * Pagamento "conferir no banco" (o banco não respondeu com clareza): o dono olhou no internet banking e diz o que
   * aconteceu. Pago = dá baixa; não pago = libera a conta para pedir de novo.
   */
  rota("POST", "/v1/pagar/:id/banco-direto/resolver", { tela: "contas_pagar" }, async (c) => {
    const s = c.get("sessao");
    if (!s.acesso.dono) throw new ErroApi(403, "so_dono", "Só o dono resolve um pagamento em dúvida.");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ pago: z.boolean() }));
    await a.emTenant(s.tenantId, async (tx) => {
      const t = await titulo(tx, s, id);
      const d = ler<{ direto?: PedidoDireto }>(t.pagar_json).direto;
      if (t.pagfor_status !== "conferir" || !d) throw new ErroApi(409, "sem_duvida", "Esta conta não tem pagamento para conferir.");
      // acabou de sair para o banco: espera a resposta dele antes de aceitar a palavra de alguém
      if (d.aprovado_em && a.agora() - d.aprovado_em < 2 * 60_000) throw new ErroApi(409, "aguarde", "O pagamento acabou de ser enviado. Espere 2 minutos e confira no internet banking.");
      if (e.pago) await baixar(tx, s.tenantId, t, s.usuarioId, d.forma ?? "boleto");
      else if (!(await marcar(tx, id, null, null, {}, ["conferir"]))) throw new ErroApi(409, "mudou", "A situação mudou. Atualize a tela.");
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: t.loja_id, tela: "contas_pagar", acao: "pagar_banco_resolvido", entidade: "titulo_pagar", entidadeId: id, depois: { pago: e.pago, valor: d.valor } });
    });
    return c.json({ ok: true });
  });

  /** Aprovação do dono: confere os limites e manda ao banco. */
  rota("POST", "/v1/pagar/:id/banco-direto/aprovar", { tela: "contas_pagar" }, async (c) => {
    const s = c.get("sessao");
    const o = exigir();
    if (!s.acesso.dono) throw new ErroApi(403, "so_dono", "Só o dono aprova pagamento pelo banco.");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ valor_digitado: z.number().int().min(1).optional() }));
    const prep = await a.emTenant(s.tenantId, async (tx) => {
      const t = await titulo(tx, s, id);
      if (t.pagfor_status !== "aprovacao") throw new ErroApi(409, "sem_pedido", "Não há pedido esperando aprovação.");
      const p = ler<{ direto?: PedidoDireto }>(t.pagar_json).direto;
      if (!p) throw new ErroApi(409, "sem_pedido", "Não há pedido esperando aprovação.");
      // quem pediu e aprova sozinho confirma o valor digitando de novo (o segundo olho, numa empresa de uma pessoa só)
      if (p.solicitante_id === s.usuarioId && e.valor_digitado !== p.valor) throw new ErroApi(422, "confirme_valor", "Você mesmo pediu este pagamento: digite o valor para confirmar.");
      const ct = await contaDireta(a, o, tx, s.tenantId, p.conta_id);
      if (!ct || !(p.forma === "pix" ? ct.prov.pagarPix : ct.prov.pagar)) throw new ErroApi(409, "sem_pagar", "A conta do banco deste pedido não está mais conectada.");
      if (p.data < hoje()) p.data = hoje(); // pedido de ontem aprovado hoje: paga hoje
      const lim = ct.meta.pagar;
      if (lim?.limite_pagamento && p.valor > lim.limite_pagamento) throw new ErroApi(422, "limite_pagamento", `Passa do limite por pagamento desta conta (R$ ${(lim.limite_pagamento / 100).toFixed(2)}).`);
      if (lim?.limite_dia) {
        const doDia = await tx.selectFrom("titulo_pagar").select(["pagar_json"]).where("tenant_id", "=", s.tenantId).where("pagfor_status", "in", ["enviado", "agendado", "aprovar_banco", "pago", "conferir"]).where("atualizado_em", ">=", Date.parse(`${hoje()}T03:00:00Z`)).execute();
        const soma = doDia.map((x) => ler<{ direto?: PedidoDireto }>(x.pagar_json).direto).filter((d) => d?.conta_id === ct.id && (d.aprovado_em ?? 0) >= Date.parse(`${hoje()}T03:00:00Z`)).reduce((acc, d) => acc + (d?.valor ?? 0), 0);
        if (soma + p.valor > lim.limite_dia) throw new ErroApi(422, "limite_dia", `Passa do limite do dia desta conta (R$ ${(lim.limite_dia / 100).toFixed(2)}; já foram R$ ${(soma / 100).toFixed(2)}).`);
      }
      // Trava contra pagar duas vezes: só UMA aprovação consegue tirar o título de "aprovacao" (a condição vai no UPDATE;
      // ler e depois gravar deixaria dois cliques simultâneos passarem). Quem perde a corrida não fala com o banco.
      const ctl = a.controle();
      const aprovado = a.agora();
      const tomou = await tx.updateTable("titulo_pagar")
        .set({ pagfor_status: "conferir", pagfor_erro: "Enviando ao banco…", pagar_json: JSON.stringify({ ...ler<Record<string, unknown>>(t.pagar_json), direto: { ...p, aprovador_id: s.usuarioId, aprovado_em: aprovado } }), atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc })
        .where("tenant_id", "=", s.tenantId).where("id", "=", id).where("status", "=", "aberto").where("pagfor_status", "=", "aprovacao").executeTakeFirst();
      if (Number(tomou.numUpdatedRows) !== 1) throw new ErroApi(409, "ja_enviado", "Este pagamento já está sendo enviado ao banco.");
      return { t, p, ct, aprovado };
    });
    let feito;
    try {
      // a idempotência leva a hora da aprovação: repetir a chamada não paga de novo, mas um pedido novo é outro pagamento
      const idempotencia = `${id}:${prep.aprovado}`;
      feito = prep.p.forma === "pix"
        ? await prep.ct.prov.pagarPix!.pagar({ chave: prep.p.pix_chave!, valor: prep.p.valor, data: prep.p.data, descricao: prep.t.descricao, idempotencia })
        : await prep.ct.prov.pagar!.pagar({ linha: prep.p.linha, valor: prep.p.valor, data: prep.p.data, vencimento: prep.p.vencimento, documentoBeneficiario: prep.p.documento_beneficiario, idempotencia, descricao: prep.t.descricao });
    } catch (err) {
      // 4xx = o banco recusou com certeza; rede/5xx = não dá para saber: fica "conferir no banco" (nunca reenvia sozinho)
      // 408 (tempo esgotado) e 409 (conflito) também são incertos: o banco pode ter recebido o pedido
      const certo = err instanceof ErroBanco && err.http >= 400 && err.http < 500 && err.http !== 408 && err.http !== 409;
      const msg = err instanceof Error ? err.message : "erro";
      await a.emTenant(s.tenantId, async (tx) => {
        await marcar(tx, id, certo ? "rejeitado" : "conferir", certo ? msg : `Sem resposta clara do banco: confira no internet banking antes de pagar de novo. (${msg})`);
        await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: prep.t.loja_id, tela: "contas_pagar", acao: "pagar_banco_erro", entidade: "titulo_pagar", entidadeId: id, depois: { erro: msg, certo } });
      });
      throw new ErroApi(422, certo ? "banco_recusou" : "banco_incerto", certo ? `O banco recusou o pagamento: ${msg}.` : "O banco não respondeu com clareza. Confira no internet banking antes de tentar de novo.");
    }
    const st = STATUS[feito.situacao];
    await a.emTenant(s.tenantId, async (tx) => {
      const t = await titulo(tx, s, id);
      await marcar(tx, id, st, feito.mensagem, { pagfor_ref: feito.id, pagar_json: JSON.stringify({ ...ler<Record<string, unknown>>(t.pagar_json), direto: { ...ler<{ direto: PedidoDireto }>(t.pagar_json).direto, banco_id: feito.id } }) });
      if (feito.situacao === "pago") await baixar(tx, s.tenantId, t, s.usuarioId, prep.p.forma ?? "boleto");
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
              if (!ct) {
                // a conta foi desconectada com o pagamento no meio: ninguém mais consegue perguntar ao banco, o dono confere
                await marcar(tx, p.id, "conferir", "A conta do banco foi desconectada antes de o pagamento terminar. Confira no internet banking e diga se foi pago.", {}, ["enviado", "agendado", "aprovar_banco"]);
                return 0;
              }
              const via = d.forma === "pix" ? ct.prov.pagarPix : ct.prov.pagar;
              if (!via) return 0;
              const q = await via.situacao(p.pagfor_ref!).catch(() => null);
              if (!q) return 0;
              const st = STATUS[q.situacao];
              if (q.situacao === "pago") {
                return (await baixar(tx, t.id, p, d.aprovador_id ?? d.solicitante_id, d.forma ?? "boleto")) ? 1 : 0;
              }
              await marcar(tx, p.id, st, q.mensagem, {}, ["enviado", "agendado", "aprovar_banco"]);
              return 0;
            })
            .catch(() => 0);
        }
      }
      return n;
    },
  };
}
