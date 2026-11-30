/**
 * Pagamentos online (spec 67 §21.5): Pix na tela e link de pagamento pela conta Mercado Pago do próprio cliente.
 * Sem conta ligada, o modo é SIMULADO (para treinar e testar): o QR é marcado como teste e o pagamento é confirmado à mão.
 */
import { brCodePix, CANAIS_PIX, canalDaOrigem, escolherModoPix, exigirTela, modosPermitidos, normalizarChavePix, podeAcessar, temOperador, uuidv7, type CanalPix, type EscolhaCanal, type ModoPix } from "@caixai/core";
import type { Tx } from "@caixai/db";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { Contexto, Sessao } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { cifrar, decifrar } from "../servicos/cofre.js";
import { auditar } from "../servicos/empresa.js";
import { receberPorCobranca } from "./receber.js";
import { cancelarOrdem, cobrarCartao, cobrarNaPoint, comissao, motivoRecusa, consultarOrdem, consultarPagamento, contaMercadoPago, criarLink, criarPix, ErroMercadoPago, listarTerminais, pixSimulado, trocarCodigo, urlAutorizacao, type Marketplace } from "../servicos/mercadopago.js";
import { createHmac, timingSafeEqual } from "node:crypto";
import { emailValido, enviarEmSegundoPlano } from "../servicos/email.js";

const reais = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export interface OpcoesPagamentos {
  /** Chave (32 bytes) que cifra o token do Mercado Pago no banco. */
  chave: Uint8Array;
  /** Endereço público da API (para o aviso do Mercado Pago), ex.: https://api.caixai.app */
  urlPublica: string;
  fetch?: typeof fetch;
  /** Aplicação Marketplace do Caixaí: o cliente conecta a conta dele com um clique e a comissão sai de cada pagamento. */
  marketplace?: Marketplace | null;
}

const centavos = z.number().int().min(1).max(100_000_000);

export function registrarPagamentos({ a, rota, corpo, idDaRota, correio, whatsapp, ganchos }: Contexto, o: OpcoesPagamentos | null) {
  /** WhatsApp da loja para o cliente (telefone do cadastro), sem travar quem chamou. */
  const whats = (tenantId: string, clienteId: string | null, texto: string) => {
    if (!clienteId) return;
    void (async () => {
      const cl = await a.emTenant(tenantId, (tx) => tx.selectFrom("cliente").select("telefone").where("tenant_id", "=", tenantId).where("id", "=", clienteId).executeTakeFirst());
      await whatsapp.avisar(tenantId, clienteId, cl?.telefone ?? null, texto);
    })().catch(() => null);
  };
  /** Cliente com e-mail e o nome da loja, para o aviso automático. */
  const paraAviso = async (tx: Tx, tenantId: string, clienteId: string | null, loja: string) => {
    if (!clienteId || !correio) return null;
    const cl = await tx.selectFrom("cliente").select(["nome", "email"]).where("tenant_id", "=", tenantId).where("id", "=", clienteId).executeTakeFirst();
    if (!emailValido(cl?.email)) return null;
    const lj = await tx.selectFrom("loja").select("nome").where("tenant_id", "=", tenantId).where("id", "=", loja).executeTakeFirst();
    return { email: cl!.email!.trim(), nome: cl!.nome, loja: lj?.nome ?? "Sua loja" };
  };
  const lojaPara = (s: Sessao, pedida: string | undefined) => {
    const l = pedida ?? (s.acesso.lojas.length === 1 ? s.acesso.lojas[0] : undefined);
    if (!l) throw new ErroApi(422, "escolher_loja", "Escolha a loja.");
    return l;
  };
  /** Token da conta da loja (null = modo simulado). */
  /** Maquininha Point ligada à loja (só vale com a conta ligada). */
  const terminalDa = async (tx: Tx, tenantId: string, loja: string) =>
    (await tx.selectFrom("config_pagamento").select("point_terminal").where("tenant_id", "=", tenantId).where("loja_id", "=", loja).where("apagado_em", "is", null).executeTakeFirst())?.point_terminal ?? null;
  /**
   * Qual Point recebe a cobrança: a que o aparelho escolheu (cadastrada na loja), a presa ao caixa instalado desta
   * sessão, ou a padrão da loja.
   */
  const pointPara = async (tx: Tx, tenantId: string, loja: string, pedida: string | null, terminalSessao: string | null) => {
    const padrao = await terminalDa(tx, tenantId, loja);
    if (pedida) {
      if (pedida === padrao) return pedida;
      const m = await tx.selectFrom("maquininha").select("point_id").where("tenant_id", "=", tenantId).where("loja_id", "=", loja).where("point_id", "=", pedida).where("apagado_em", "is", null).executeTakeFirst();
      if (m) return m.point_id;
    }
    if (terminalSessao) {
      const m = await tx.selectFrom("maquininha").select("point_id").where("tenant_id", "=", tenantId).where("terminal_id", "=", terminalSessao).where("apagado_em", "is", null).executeTakeFirst();
      if (m) return m.point_id;
    }
    return padrao;
  };
  const tokenDa = async (tx: Tx, tenantId: string, loja: string) => (await contaDa(tx, tenantId, loja))?.token ?? null;
  /** Configuração de Pix da loja (chave e modo por canal), ou null. */
  const pixConfigDa = async (tx: Tx, tenantId: string, loja: string) => {
    const r = await tx.selectFrom("pix_config").select(["chave", "chave_tipo", "nome_recebedor", "cidade", "canais_json"]).where("tenant_id", "=", tenantId).where("loja_id", "=", loja).where("apagado_em", "is", null).executeTakeFirst();
    if (!r) return null;
    const canais = (r.canais_json ? (typeof r.canais_json === "string" ? JSON.parse(r.canais_json) : r.canais_json) : {}) as Partial<Record<CanalPix, EscolhaCanal>>;
    return { chave: r.chave, chave_tipo: r.chave_tipo, nome: r.nome_recebedor, cidade: r.cidade, canais };
  };
  /** Token da conta da loja e se ela foi conectada pelo Caixaí (aí entra a comissão). Renova o OAuth perto de vencer. */
  const contaDa = async (tx: Tx, tenantId: string, loja: string): Promise<{ token: string; conectada: boolean; contaPagamentoId: string | null; publicKey: string | null } | null> => {
    const cf = await tx
      .selectFrom("config_pagamento")
      .select(["id", "token_cifrado", "ativo", "conexao", "refresh_cifrado", "expira_em", "conta_id", "conta_pagamento_id", "public_key"])
      .where("tenant_id", "=", tenantId)
      .where("loja_id", "=", loja)
      .where("apagado_em", "is", null)
      .executeTakeFirst();
    if (!o || !cf?.token_cifrado || cf.ativo !== 1) return null;
    let token = decifrar(o.chave, cf.token_cifrado).toString("utf8");
    // conectada pelo Caixaí e não é a própria conta dona do marketplace (o Mercado Pago recusa comissão para si mesma)
    const conectada = cf.conexao === "oauth" && !!o.marketplace && !(o.marketplace.donoId && cf.conta_id === o.marketplace.donoId);
    // o token do OAuth vale 6 meses: renova faltando 15 dias (se falhar, segue com o atual até vencer)
    if (conectada && cf.refresh_cifrado && (cf.expira_em ?? 0) - a.agora() < 15 * 86_400_000) {
      const nova = await trocarCodigo(o.marketplace!, { refresh: decifrar(o.chave, cf.refresh_cifrado).toString("utf8"), ...(f ? { fetch: f } : {}) }).catch(() => null);
      if (nova) {
        token = nova.access_token;
        const novo = { token_cifrado: cifrar(o.chave, nova.access_token), refresh_cifrado: cifrar(o.chave, nova.refresh_token), expira_em: a.agora() + nova.expires_in * 1000, atualizado_em: a.agora() };
        await tx.updateTable("config_pagamento").set(novo).where("id", "=", cf.id).execute();
        if (cf.conta_pagamento_id) await tx.updateTable("conta_pagamento").set(novo).where("id", "=", cf.conta_pagamento_id).execute();
      }
    }
    return { token, conectada, contaPagamentoId: cf.conta_pagamento_id, publicKey: cf.public_key ?? null };
  };
  /** Comissão da Rangel Tech nesta cobrança (só na conta conectada pelo Caixaí). */
  const taxaDe = (conta: { conectada: boolean } | null, valor: number) => (conta?.conectada && o?.marketplace ? comissao(o.marketplace, valor) : 0);
  const f = o?.fetch;
  const erroMp = (err: unknown): never => {
    if (err instanceof ErroMercadoPago) throw new ErroApi(422, "mercadopago", err.message);
    throw new ErroApi(503, "mercadopago_fora", "O Mercado Pago não respondeu. Tente de novo ou receba de outro jeito.");
  };

  /** Cobrança paga: marca e, se era de parcelas do crediário, já dá baixa nelas. Só age se ainda estava pendente. */
  const marcarPago = async (
    tx: Tx,
    tenantId: string,
    id: string,
    extra: {
      provedorId?: string;
      forma: "pix" | "cartao_credito" | "cartao_debito" | "outro";
      valor?: number;
    },
  ) => {
    const n = await tx
      .updateTable("cobranca")
      .set({
        status: "pago",
        pago_em: a.agora(),
        atualizado_em: a.agora(),
        ...(extra.provedorId ? { provedor_id: extra.provedorId } : {}),
      })
      .where("tenant_id", "=", tenantId)
      .where("id", "=", id)
      .where("status", "=", "pendente")
      .executeTakeFirst();
    if (!Number(n.numUpdatedRows)) return;
    const cb = await tx.selectFrom("cobranca").select(["origem_tipo", "origem_id", "cliente_id", "valor", "usuario_id", "loja_id", "descricao"]).where("id", "=", id).executeTakeFirstOrThrow();
    // delivery "pagar agora": só agora o pedido entra no quadro do delivery e na cozinha
    if (cb.origem_tipo === "pedido" && cb.origem_id)
      await tx.updateTable("entrega").set({ status: "aguardando", atualizado_em: a.agora() }).where("tenant_id", "=", tenantId).where("pedido_id", "=", cb.origem_id).where("status", "=", "pagamento").execute();
    // pedido da loja online: quem avisa o cliente (pedido confirmado, com o acompanhamento) é a loja online
    const online =
      cb.origem_tipo === "pedido" && cb.origem_id
        ? (await tx.selectFrom("pedido").select("via").where("tenant_id", "=", tenantId).where("id", "=", cb.origem_id).executeTakeFirst())?.via === "online"
        : false;
    if (online) {
      const pedidoId = cb.origem_id!;
      // depois de gravar (a transação fecha antes do aviso ler o pedido)
      setTimeout(() => ganchos.pedidoPago(tenantId, pedidoId), 200);
    }
    // comprovante por e-mail (só quem tem e-mail no cadastro)
    const av = online ? null : await paraAviso(tx, tenantId, cb.cliente_id, cb.loja_id);
    if (av)
      enviarEmSegundoPlano(correio, {
        para: av.email,
        loja: av.loja,
        assunto: `Pagamento recebido - ${av.loja}`,
        titulo: "Recebemos o seu pagamento",
        linhas: [`Olá, ${av.nome.split(" ")[0]}!`, `Confirmamos o pagamento de ${reais(extra.valor ?? cb.valor)}${cb.descricao ? ` (${cb.descricao})` : ""}.`, "Obrigado pela preferência."],
      });
    if (!online) whats(tenantId, cb.cliente_id, `Recebemos o seu pagamento de ${reais(extra.valor ?? cb.valor)}${cb.descricao ? ` (${cb.descricao})` : ""}. Obrigado!`);
    let baixa = null;
    if (cb.origem_tipo === "titulo" && cb.cliente_id)
      baixa = await receberPorCobranca(a, tx, {
        tenantId,
        usuarioId: cb.usuario_id,
        clienteId: cb.cliente_id,
        valor: extra.valor ?? cb.valor,
        forma: extra.forma,
      });
    await auditar(a, tx, {
      tenantId,
      usuarioId: null,
      acao: "cobranca_paga",
      entidade: "cobranca",
      entidadeId: id,
      depois: {
        pagamento: extra.provedorId ?? null,
        valor: extra.valor ?? cb.valor,
        forma: extra.forma,
        baixa,
      },
    });
  };

  // ---------------- contas de recebimento (várias) e a escolhida da loja ----------------
  type DadosConta = { provedor: string; conexao: string; conta: string | null; conta_id: string | null; token_cifrado: string; refresh_cifrado: string | null; expira_em: number | null; public_key?: string | null };
  /** Guarda (ou atualiza, se a mesma conta já estava conectada) no catálogo da empresa. */
  async function guardarConta(tx: Tx, tenantId: string, d: DadosConta): Promise<string> {
    const todas = await tx.selectFrom("conta_pagamento").select(["id", "conta_id", "conta", "conexao"]).where("tenant_id", "=", tenantId).where("apagado_em", "is", null).execute();
    const ja = todas.find((x) => (d.conta_id && x.conta_id === d.conta_id) || (!d.conta_id && x.conexao === d.conexao && x.conta === d.conta));
    const ctl = a.controle();
    if (ja) {
      await tx.updateTable("conta_pagamento").set({ ...d, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", ja.id).execute();
      return ja.id;
    }
    const id = uuidv7();
    await tx.insertInto("conta_pagamento").values({ id, tenant_id: tenantId, ...d, ...ctl }).execute();
    return id;
  }
  /** Loja passa a usar a conta (ou nenhuma: null = só registra a forma de pagamento). */
  async function escolherConta(tx: Tx, tenantId: string, loja: string, contaId: string | null) {
    const ct = contaId ? await tx.selectFrom("conta_pagamento").selectAll().where("tenant_id", "=", tenantId).where("id", "=", contaId).where("apagado_em", "is", null).executeTakeFirst() : null;
    if (contaId && !ct) throw naoEncontrado("Conta");
    const dados = ct
      ? { provedor: ct.provedor, token_cifrado: ct.token_cifrado, refresh_cifrado: ct.refresh_cifrado, expira_em: ct.expira_em, conexao: ct.conexao === "oauth" ? "oauth" : null, conta: ct.conta, conta_id: ct.conta_id, conta_pagamento_id: ct.id, public_key: ct.public_key, ativo: 1 }
      : { provedor: "mercadopago", token_cifrado: null, refresh_cifrado: null, expira_em: null, conexao: null, conta: null, conta_id: null, conta_pagamento_id: null, public_key: null, ativo: 1 };
    const ja = await tx.selectFrom("config_pagamento").select(["id", "conta_pagamento_id"]).where("tenant_id", "=", tenantId).where("loja_id", "=", loja).executeTakeFirst();
    const ctl = a.controle();
    // a maquininha é da conta: trocou de conta, escolhe de novo
    const point = ja && ja.conta_pagamento_id === (ct?.id ?? null) ? {} : { point_terminal: null };
    if (ja) await tx.updateTable("config_pagamento").set({ ...dados, ...point, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc, apagado_em: null }).where("id", "=", ja.id).execute();
    else await tx.insertInto("config_pagamento").values({ id: uuidv7(), tenant_id: tenantId, loja_id: loja, ...dados, point_terminal: null, ...ctl }).execute();
  }
  /** Contas ligadas antes do catálogo existir entram nele uma vez (sem o dono refazer nada). */
  async function migrarLegado(tx: Tx, tenantId: string, loja: string) {
    const cf = await tx.selectFrom("config_pagamento").selectAll().where("tenant_id", "=", tenantId).where("loja_id", "=", loja).where("apagado_em", "is", null).executeTakeFirst();
    if (!cf?.token_cifrado || cf.conta_pagamento_id) return;
    const id = await guardarConta(tx, tenantId, { provedor: cf.provedor, conexao: cf.conexao === "oauth" ? "oauth" : "token", conta: cf.conta, conta_id: cf.conta_id, token_cifrado: cf.token_cifrado, refresh_cifrado: cf.refresh_cifrado, expira_em: cf.expira_em });
    await tx.updateTable("config_pagamento").set({ conta_pagamento_id: id }).where("id", "=", cf.id).execute();
  }

  rota("GET", "/v1/pagamentos/contas", { tela: "config_pagamentos" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaPara(s, c.req.query("loja"));
    exigirTela(s.acesso, "config_pagamentos", loja);
    const r = await a.emTenant(s.tenantId, async (tx) => {
      await migrarLegado(tx, s.tenantId, loja);
      const contas = await tx.selectFrom("conta_pagamento").select(["id", "provedor", "conexao", "conta", "criado_em"]).where("tenant_id", "=", s.tenantId).where("apagado_em", "is", null).orderBy("criado_em").execute();
      const cf = await tx.selectFrom("config_pagamento").select(["conta_pagamento_id", "token_cifrado"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("apagado_em", "is", null).executeTakeFirst();
      return { contas, escolhida: cf?.token_cifrado ? (cf.conta_pagamento_id ?? null) : null };
    });
    return c.json({ ...r, pode_conectar: !!o?.marketplace, pode_ligar: !!o });
  });

  /** O dono escolhe a conta que a loja usa no sistema todo (ou nenhuma). */
  rota("PUT", "/v1/pagamentos/escolha", { tela: "config_pagamentos" }, async (c) => {
    const s = c.get("sessao");
    if (!s.acesso.dono) throw new ErroApi(403, "so_dono", "Só o dono escolhe a conta que recebe os pagamentos.");
    const e = await corpo(c, z.object({ loja: z.uuid().optional(), conta_id: z.uuid().nullable() }));
    const loja = lojaPara(s, e.loja);
    exigirTela(s.acesso, "config_pagamentos", loja);
    await a.emTenant(s.tenantId, async (tx) => {
      await migrarLegado(tx, s.tenantId, loja);
      await escolherConta(tx, s.tenantId, loja, e.conta_id);
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "config_pagamentos", acao: "escolher_conta", entidade: "config_pagamento", entidadeId: loja, depois: { conta_id: e.conta_id } });
    });
    return c.json({ escolhida: e.conta_id });
  });

  /** Remove a conta do catálogo (a loja que usava passa a só registrar). */
  rota("DELETE", "/v1/pagamentos/contas/:id", { tela: "config_pagamentos" }, async (c) => {
    const s = c.get("sessao");
    if (!s.acesso.dono) throw new ErroApi(403, "so_dono", "Só o dono remove contas de pagamento.");
    const id = idDaRota(c);
    await a.emTenant(s.tenantId, async (tx) => {
      const ct = await tx.selectFrom("conta_pagamento").select("id").where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
      if (!ct) throw naoEncontrado("Conta");
      const lojas = await tx.selectFrom("config_pagamento").select("loja_id").where("tenant_id", "=", s.tenantId).where("conta_pagamento_id", "=", id).execute();
      for (const l of lojas) await escolherConta(tx, s.tenantId, l.loja_id, null);
      await tx.updateTable("conta_pagamento").set({ apagado_em: a.agora(), token_cifrado: "", refresh_cifrado: null, atualizado_em: a.agora() }).where("id", "=", id).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "config_pagamentos", acao: "remover_conta", entidade: "conta_pagamento", entidadeId: id });
    });
    return c.body(null, 204);
  });

  rota("GET", "/v1/pagamentos/config", { tela: "config_pagamentos" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaPara(s, c.req.query("loja"));
    exigirTela(s.acesso, "config_pagamentos", loja);
    const cf = await a.emTenant(s.tenantId, (tx) =>
      tx.selectFrom("config_pagamento").select(["conta", "token_cifrado", "ativo", "conexao"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("apagado_em", "is", null).executeTakeFirst(),
    );
    return c.json({
      modo: cf?.token_cifrado && cf.ativo === 1 && o ? "mercadopago" : "simulado",
      conta: cf?.conta ?? null,
      pode_ligar: !!o,
      // conectar com um clique (login do Mercado Pago) quando o servidor tem a aplicação marketplace
      pode_conectar: !!o?.marketplace,
      conectada: cf?.conexao === "oauth",
      comissao: o?.marketplace ? { centavos: o.marketplace.comissaoCentavos, bp: o.marketplace.comissaoBp } : null,
    });
  });

  /** Liga (ou desliga com token null) a conta Mercado Pago da loja. Só o dono: é a conta que recebe o dinheiro. */
  rota("PUT", "/v1/pagamentos/config", { tela: "config_pagamentos" }, async (c) => {
    const s = c.get("sessao");
    if (!s.acesso.dono) throw new ErroApi(403, "so_dono", "Só o dono liga a conta que recebe os pagamentos.");
    if (!o) throw new ErroApi(503, "sem_cofre", "Este servidor ainda não guarda credenciais de pagamento.");
    const e = await corpo(
      c,
      z.object({
        loja: z.uuid().optional(),
        token: z
          .string()
          .trim()
          .regex(/^(APP_USR|TEST)-[A-Za-z0-9-]{20,}$/, "Cole o Access Token do Mercado Pago (começa com APP_USR- ou TEST-).")
          .nullable(),
      }),
    );
    const loja = lojaPara(s, e.loja);
    exigirTela(s.acesso, "config_pagamentos", loja);
    let conta: string | null = null;
    if (e.token)
      conta = await contaMercadoPago({
        token: e.token,
        ...(f ? { fetch: f } : {}),
      }).catch(erroMp);
    await a.emTenant(s.tenantId, async (tx) => {
      await migrarLegado(tx, s.tenantId, loja);
      const contaId = e.token ? await guardarConta(tx, s.tenantId, { provedor: "mercadopago", conexao: "token", conta, conta_id: null, token_cifrado: cifrar(o.chave, e.token), refresh_cifrado: null, expira_em: null }) : null;
      await escolherConta(tx, s.tenantId, loja, contaId);
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "config_pagamentos", acao: e.token ? "ligar_mercadopago" : "desligar_mercadopago", entidade: "config_pagamento", entidadeId: loja, depois: { conta } });
    });
    return c.json({ modo: e.token ? "mercadopago" : "simulado", conta });
  });

  /** Maquininhas Point da conta ligada (para escolher sem digitar). */
  rota("GET", "/v1/pagamentos/terminais", { tela: "config_pagamentos" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaPara(s, c.req.query("loja"));
    const { token, terminal } = await a.emTenant(s.tenantId, async (tx) => ({ token: await tokenDa(tx, s.tenantId, loja), terminal: await terminalDa(tx, s.tenantId, loja) }));
    if (!token) return c.json({ terminais: [], escolhido: null, caixas: [] });
    const ts = await listarTerminais({ token, ...(f ? { fetch: f } : {}) }).catch(erroMp);
    const { nomes, caixas } = await a.emTenant(s.tenantId, async (tx) => ({
      nomes: await tx.selectFrom("maquininha").select(["point_id", "nome", "terminal_id"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("apagado_em", "is", null).execute(),
      caixas: await tx.selectFrom("terminal").select(["id", "nome"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("ativo", "=", 1).where("apagado_em", "is", null).orderBy("nome").execute(),
    }));
    return c.json({ terminais: ts.map((t) => ({ ...t, nome: nomes.find((n) => n.point_id === t.id)?.nome ?? null, terminal_id: nomes.find((n) => n.point_id === t.id)?.terminal_id ?? null })), escolhido: terminal, caixas });
  });

  /** Dá nome à maquininha e, se quiser, prende a um caixa instalado (cada caixa cobra na sua). */
  rota("PUT", "/v1/pagamentos/maquininhas/:point", { tela: "config_pagamentos" }, async (c) => {
    const s = c.get("sessao");
    if (!s.acesso.dono) throw new ErroApi(403, "so_dono", "Só o dono organiza as maquininhas.");
    const point = c.req.param("point") ?? "";
    if (!/^[A-Za-z0-9_-]{4,80}$/.test(point)) throw new ErroApi(422, "point_invalida", "Maquininha inválida.");
    const e = await corpo(c, z.object({ loja: z.uuid().optional(), nome: z.string().trim().min(1).max(40), terminal_id: z.uuid().nullable().default(null) }));
    const loja = lojaPara(s, e.loja);
    exigirTela(s.acesso, "config_pagamentos", loja);
    await a.emTenant(s.tenantId, async (tx) => {
      if (e.terminal_id) {
        const t = await tx.selectFrom("terminal").select("id").where("tenant_id", "=", s.tenantId).where("id", "=", e.terminal_id).where("loja_id", "=", loja).executeTakeFirst();
        if (!t) throw new ErroApi(422, "caixa_inexistente", "Caixa não encontrado nesta loja.");
        // um caixa usa uma maquininha só
        await tx.updateTable("maquininha").set({ terminal_id: null, atualizado_em: a.agora() }).where("tenant_id", "=", s.tenantId).where("terminal_id", "=", e.terminal_id).where("point_id", "<>", point).execute();
      }
      const ja = await tx.selectFrom("maquininha").select("id").where("tenant_id", "=", s.tenantId).where("point_id", "=", point).executeTakeFirst();
      if (ja) await tx.updateTable("maquininha").set({ nome: e.nome, terminal_id: e.terminal_id, loja_id: loja, apagado_em: null, atualizado_em: a.agora() }).where("id", "=", ja.id).execute();
      else await tx.insertInto("maquininha").values({ id: uuidv7(), tenant_id: s.tenantId, loja_id: loja, point_id: point, nome: e.nome, terminal_id: e.terminal_id, ...a.controle() }).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "config_pagamentos", acao: "maquininha", entidade: "loja", entidadeId: loja, depois: { point, nome: e.nome, terminal_id: e.terminal_id } });
    });
    return c.json({ point_id: point });
  });

  /** Para o aparelho escolher "esta tela usa a maquininha X" (totem, tablet, caixa no navegador). */
  rota("GET", "/v1/pagamentos/maquininhas", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaPara(s, c.req.query("loja"));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const padrao = await terminalDa(tx, s.tenantId, loja);
      const lista = await tx.selectFrom("maquininha").select(["point_id", "nome", "terminal_id"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("apagado_em", "is", null).orderBy("nome").execute();
      const desteCaixa = s.terminalId ? (lista.find((m) => m.terminal_id === s.terminalId)?.point_id ?? null) : null;
      const todas = [...lista.map((m) => ({ point_id: m.point_id, nome: m.nome })), ...(padrao && !lista.some((m) => m.point_id === padrao) ? [{ point_id: padrao, nome: "Maquininha da loja" }] : [])];
      return { maquininhas: todas, padrao, deste_caixa: desteCaixa };
    });
    return c.json(r);
  });

  rota("PUT", "/v1/pagamentos/point", { tela: "config_pagamentos" }, async (c) => {
    const s = c.get("sessao");
    if (!s.acesso.dono) throw new ErroApi(403, "so_dono", "Só o dono escolhe a maquininha.");
    const e = await corpo(c, z.object({ loja: z.uuid().optional(), terminal_id: z.string().trim().regex(/^[A-Za-z0-9_-]{4,80}$/).nullable() }));
    const loja = lojaPara(s, e.loja);
    exigirTela(s.acesso, "config_pagamentos", loja);
    await a.emTenant(s.tenantId, async (tx) => {
      const n = await tx.updateTable("config_pagamento").set({ point_terminal: e.terminal_id, atualizado_em: a.agora() }).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("token_cifrado", "is not", null).executeTakeFirst();
      if (!Number(n.numUpdatedRows)) throw new ErroApi(409, "sem_conta", "Ligue a conta Mercado Pago antes de escolher a maquininha.");
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "config_pagamentos", acao: "point", entidade: "config_pagamento", entidadeId: loja, depois: { terminal: e.terminal_id } });
    });
    return c.json({ terminal_id: e.terminal_id });
  });

  /** Quem cobra (caixa, contas a receber, pedidos, OS) pergunta se o Pix está ligado. */
  rota("GET", "/v1/pagamentos/status", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaPara(s, c.req.query("loja"));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const ct = await contaDa(tx, s.tenantId, loja);
      return { token: ct?.token ?? null, publicKey: ct?.publicKey ?? null, terminal: await terminalDa(tx, s.tenantId, loja) };
    });
    // sem conta ligada o sistema só REGISTRA a forma de pagamento (a loja cobra na maquininha dela); com a conta, Pix/link/Point de verdade
    return c.json({ modo: r.token ? "mercadopago" : "simulado", point: r.token ? !!r.terminal : false, cartao: r.token && r.publicKey ? { public_key: r.publicKey } : null });
  });

  /** Cria a cobrança (Mercado Pago da loja, ou simulada) e o índice do aviso. Usada pela tela e pelo atendente dos canais. */
  async function criarCobranca(
    tenantId: string,
    loja: string,
    usuarioId: string,
    e: { tipo: "pix" | "link" | "point"; valor: number; descricao: string; origem_tipo: string; origem_id?: string | undefined; cliente_id?: string | undefined; semAviso?: boolean; point_id?: string | undefined; terminal_sessao?: string | null; expiraEm?: number; canal?: CanalPix | undefined },
  ) {
    const id = uuidv7();
    const tokenCob = randomBytes(18).toString("base64url");
    const conta = await a.emTenant(tenantId, (tx) => contaDa(tx, tenantId, loja));
    const token = conta?.token ?? null;
    const taxa = taxaDe(conta, e.valor);
    const canal: CanalPix = e.canal ?? canalDaOrigem(e.origem_tipo);
    // Pix: o modo vem da configuração do canal; a chave NUNCA em canal sem operador (spec 72 §5)
    let modoPix: ModoPix | null = null;
    let pixCfg: Awaited<ReturnType<typeof pixConfigDa>> = null;
    if (e.tipo === "pix") {
      pixCfg = await a.emTenant(tenantId, (tx) => pixConfigDa(tx, tenantId, loja));
      modoPix = escolherModoPix(canal, pixCfg?.canais?.[canal], { banco: false, mercadopago: !!token, chave: !!pixCfg?.chave });
    }
    let r;
    if (modoPix === "chave" && pixCfg?.chave) {
      // Pix pela chave do lojista: QR gerado aqui, sem banco; o operador confirma à mão
      r = { id: `chave-${id}`, qr_code: brCodePix({ chave: pixCfg.chave, nome: pixCfg.nome ?? "", cidade: pixCfg.cidade ?? "", valor: e.valor, txid: `CX${id.replace(/-/g, "").slice(-20)}` }), qr_base64: null, link: null };
    } else if (e.tipo === "point") {
      if (!token) r = { id: `sim-${id}`, qr_code: null, qr_base64: null, link: null };
      else {
        const terminal = await a.emTenant(tenantId, (tx) => pointPara(tx, tenantId, loja, e.point_id ?? null, e.terminal_sessao ?? null));
        if (!terminal) throw new ErroApi(409, "sem_point", "Nenhuma maquininha Point ligada a esta loja. Escolha em Configurações > Pagamentos online.");
        r = await cobrarNaPoint({ token, terminal, valor: e.valor, referencia: id, ...(f ? { fetch: f } : {}) }).catch(erroMp);
      }
    } else if (!token) r = pixSimulado(e.valor, id);
    else {
      const aviso = `${o!.urlPublica.replace(/\/$/, "")}/v1/webhooks/mercadopago?c=${tokenCob}`;
      const email = e.cliente_id
        ? (await a.emTenant(tenantId, (tx) => tx.selectFrom("cliente").select("email").where("tenant_id", "=", tenantId).where("id", "=", e.cliente_id!).executeTakeFirst()))?.email
        : null;
      r = await (
        e.tipo === "pix"
          ? criarPix({
              token,
              valor: e.valor,
              descricao: e.descricao,
              referencia: id,
              aviso,
              email: email ?? null,
              ...(e.expiraEm ? { expiraEm: e.expiraEm } : {}),
              ...(taxa ? { taxa } : {}),
              ...(f ? { fetch: f } : {}),
            })
          : criarLink({
              token,
              valor: e.valor,
              descricao: e.descricao,
              referencia: id,
              aviso,
              ...(taxa ? { taxa } : {}),
              ...(f ? { fetch: f } : {}),
            })
      ).catch(erroMp);
    }
    const modo = modoPix === "chave" ? "chave" : token ? "mercadopago" : "simulado";
    await a.emTenant(tenantId, (tx) =>
      tx
        .insertInto("cobranca")
        .values({
          id,
          tenant_id: tenantId,
          loja_id: loja,
          tipo: e.tipo,
          modo,
          valor: e.valor,
          descricao: e.descricao,
          origem_tipo: e.origem_tipo,
          origem_id: e.origem_id ?? null,
          cliente_id: e.cliente_id ?? null,
          status: "pendente",
          provedor_id: r.id,
          qr_code: r.qr_code,
          qr_base64: r.qr_base64,
          link: r.link,
          token: tokenCob,
          pago_em: null,
          usuario_id: usuarioId,
          momento: a.agora(),
          conta_pagamento_id: modo === "chave" ? null : (conta?.contaPagamentoId ?? null),
          canal,
          confirmado_por: null,
          ...a.controle(),
        })
        .execute(),
    );
    await a.semTenant((tx) =>
      tx
        .insertInto("cobranca_indice")
        .values({
          id: uuidv7(),
          token: tokenCob,
          tenant_id: tenantId,
          cobranca_id: id,
          criado_em: a.agora(),
        })
        .execute(),
    );
    // link de pagamento: vai também por e-mail e WhatsApp para o cliente (quando há e-mail / WhatsApp conectado)
    if (e.tipo === "link" && modo === "mercadopago" && r.link && e.cliente_id && !e.semAviso) whats(tenantId, e.cliente_id, `Segue o link para pagar ${reais(e.valor)} (${e.descricao}): ${r.link}\nPix, cartão ou boleto.`);
    if (e.tipo === "link" && modo === "mercadopago" && r.link && e.cliente_id && !e.semAviso) {
      const av = await a.emTenant(tenantId, (tx) => paraAviso(tx, tenantId, e.cliente_id ?? null, loja));
      if (av)
        enviarEmSegundoPlano(correio, {
          para: av.email,
          loja: av.loja,
          assunto: `Link de pagamento de ${reais(e.valor)} - ${av.loja}`,
          titulo: "Seu link de pagamento",
          linhas: [`Olá, ${av.nome.split(" ")[0]}!`, `${av.loja} enviou um link para você pagar ${reais(e.valor)}: ${e.descricao}.`, "Dá para pagar com Pix, cartão ou boleto."],
          botao: { texto: "Pagar agora", url: r.link },
        });
    }
    return { id, modo, r };
  }

  /**
   * Cartão digitado (no caixa ou nas contas a receber): o formulário do Mercado Pago gera o token do cartão no navegador;
   * aqui só cobramos com esse token na conta escolhida da loja. Aprovado: a cobrança fica paga (e baixa as parcelas).
   */
  const EntradaCartao = z.object({
    loja: z.uuid().optional(),
    valor: centavos,
    descricao: z.string().trim().min(2).max(200),
    origem_tipo: z.enum(["venda", "titulo", "comanda", "os", "pedido", "avulsa"]).default("avulsa"),
    origem_id: z.uuid().optional(),
    cliente_id: z.uuid().optional(),
    cartao: z.object({
      token: z.string().min(10).max(200),
      payment_method_id: z.string().min(2).max(40),
      issuer_id: z.union([z.string(), z.number()]).transform(String).nullable().optional(),
      installments: z.number().int().min(1).max(24),
      email: z.email(),
      documento: z.object({ tipo: z.string().max(10), numero: z.string().max(20) }).nullable().optional(),
    }),
  });
  rota("POST", "/v1/cobrancas/cartao", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, EntradaCartao);
    const loja = lojaPara(s, e.loja);
    const r = await cobrarComCartao(s.tenantId, loja, s.usuarioId, e);
    return c.json(r, r.status === "pago" ? 201 : 200);
  });

  /** Cobra o cartão digitado (token do formulário do Mercado Pago) e grava a cobrança; aprovado já marca pago. */
  async function cobrarComCartao(tenantId: string, loja: string, usuarioId: string, e: Omit<z.infer<typeof EntradaCartao>, "loja">) {
    const s = { tenantId, usuarioId };
    const conta = await a.emTenant(s.tenantId, (tx) => contaDa(tx, s.tenantId, loja));
    if (!conta?.publicKey) throw new ErroApi(409, "sem_cartao", "Para digitar cartão, conecte uma conta Mercado Pago em Pagamentos online.");
    const id = uuidv7();
    const tokenCob = randomBytes(18).toString("base64url");
    const aviso = `${o!.urlPublica.replace(/\/$/, "")}/v1/webhooks/mercadopago?c=${tokenCob}`;
    const taxa = taxaDe(conta, e.valor);
    const r = await cobrarCartao({ token: conta.token, valor: e.valor, descricao: e.descricao, referencia: id, aviso, cartao: e.cartao, ...(taxa ? { taxa } : {}), ...(f ? { fetch: f } : {}) }).catch(erroMp);
    const aprovado = r.status === "approved";
    await a.emTenant(s.tenantId, async (tx) => {
      await tx
        .insertInto("cobranca")
        .values({ id, tenant_id: s.tenantId, loja_id: loja, tipo: "cartao", modo: "mercadopago", valor: e.valor, descricao: e.descricao, origem_tipo: e.origem_tipo, origem_id: e.origem_id ?? null, cliente_id: e.cliente_id ?? null, status: "pendente", provedor_id: r.id, qr_code: null, qr_base64: null, link: null, token: tokenCob, pago_em: null, usuario_id: s.usuarioId, momento: a.agora(), conta_pagamento_id: conta.contaPagamentoId, ...a.controle() })
        .execute();
      if (aprovado) await marcarPago(tx, s.tenantId, id, { provedorId: r.id, forma: r.forma, valor: e.valor });
      else if (r.status === "rejected") await tx.updateTable("cobranca").set({ status: "cancelado", atualizado_em: a.agora() }).where("id", "=", id).execute();
    });
    await a.semTenant((tx) => tx.insertInto("cobranca_indice").values({ id: uuidv7(), token: tokenCob, tenant_id: s.tenantId, cobranca_id: id, criado_em: a.agora() }).execute());
    // em análise (in_process): fica pendente e o aviso do Mercado Pago fecha depois
    return { id, status: (aprovado ? "pago" : r.status === "rejected" ? "recusado" : "em_analise") as "pago" | "recusado" | "em_analise", forma: r.forma, motivo: aprovado ? null : r.status === "rejected" ? motivoRecusa(r.detalhe) : "Pagamento em análise pelo Mercado Pago. A tela avisa quando aprovar." };
  }

  // ---------------- delivery: o cliente paga pelo celular, na página de acompanhamento (sem login) ----------------
  async function pedidoDaEntrega(token: string) {
    if (!/^[A-Za-z0-9_-]{16,40}$/.test(token)) throw naoEncontrado("Entrega");
    const ix = await a.semTenant((tx) => tx.selectFrom("entrega_indice").select(["tenant_id", "entrega_id"]).where("token", "=", token).executeTakeFirst());
    if (!ix) throw naoEncontrado("Entrega");
    return a.emTenant(ix.tenant_id, async (tx) => {
      const e = await tx.selectFrom("entrega as e").innerJoin("pedido as p", "p.id", "e.pedido_id").select(["e.status as etapa", "e.momento as pedido_em", "p.id", "p.numero", "p.total", "p.taxa_entrega", "p.loja_id", "p.cliente_id", "p.status"]).where("e.id", "=", ix.entrega_id).executeTakeFirstOrThrow();
      const dono = await tx.selectFrom("usuario").select("id").where("tenant_id", "=", ix.tenant_id).where("dono", "=", 1).where("apagado_em", "is", null).executeTakeFirstOrThrow();
      const pago = await tx.selectFrom("cobranca").select(["id", "tipo"]).where("tenant_id", "=", ix.tenant_id).where("origem_tipo", "=", "pedido").where("origem_id", "=", e.id).where("status", "=", "pago").executeTakeFirst();
      return { tenantId: ix.tenant_id, dono: dono.id, pedido: e, pago: !!pago };
    });
  }
  const podePagarOnline = (x: Awaited<ReturnType<typeof pedidoDaEntrega>>) => {
    if (x.pago) throw new ErroApi(409, "ja_pago", "Este pedido já está pago.");
    if (x.pedido.status === "cancelado" || x.pedido.etapa === "entregue" || x.pedido.etapa === "cancelada" || x.pedido.etapa === "expirada") throw new ErroApi(409, "encerrado", "Este pedido não aceita mais pagamento online.");
  };

  /** O que a página do cliente mostra: se dá para pagar agora (loja com Mercado Pago) e se já pagou. */
  rota("GET", "/v1/publico/entregas/:token/pagamento", { publica: true }, async (c) => {
    const x = await pedidoDaEntrega(c.req.param("token") ?? "");
    const conta = await a.emTenant(x.tenantId, (tx) => contaDa(tx, x.tenantId, x.pedido.loja_id));
    return c.json({ pago: x.pago, valor: x.pedido.total + x.pedido.taxa_entrega, online: !!conta?.conectada || !!conta?.token, public_key: conta?.publicKey ?? null });
  });

  rota("POST", "/v1/publico/entregas/:token/pix", { publica: true }, async (c) => {
    const x = await pedidoDaEntrega(c.req.param("token") ?? "");
    podePagarOnline(x);
    // um Pix pendente por pedido: recarregar a página não gera outro
    const pend = await a.emTenant(x.tenantId, (tx) =>
      tx.selectFrom("cobranca").select(["id", "qr_code", "qr_base64", "modo"]).where("tenant_id", "=", x.tenantId).where("origem_tipo", "=", "pedido").where("origem_id", "=", x.pedido.id).where("tipo", "=", "pix").where("status", "=", "pendente").executeTakeFirst(),
    );
    if (pend) return c.json({ id: pend.id, qr_code: pend.qr_code, qr_base64: pend.qr_base64, modo: pend.modo });
    const valor = x.pedido.total + x.pedido.taxa_entrega;
    // pedido "pagar agora": o Pix vence junto com o pedido (30 min depois de feito)
    const expiraEm = x.pedido.etapa === "pagamento" ? x.pedido.pedido_em + 30 * 60_000 : undefined;
    if (expiraEm && expiraEm <= a.agora()) throw new ErroApi(409, "prazo_pagamento", "O prazo para pagar este pedido acabou. Faça o pedido de novo.");
    const { id, modo, r } = await criarCobranca(x.tenantId, x.pedido.loja_id, x.dono, { tipo: "pix", valor, descricao: `Pedido ${x.pedido.numero}`, origem_tipo: "pedido", origem_id: x.pedido.id, ...(x.pedido.cliente_id ? { cliente_id: x.pedido.cliente_id } : {}), semAviso: true, canal: "delivery_online", ...(expiraEm ? { expiraEm } : {}) });
    return c.json({ id, qr_code: r.qr_code, qr_base64: r.qr_base64, modo }, 201);
  });

  rota("POST", "/v1/publico/entregas/:token/cartao", { publica: true }, async (c) => {
    const x = await pedidoDaEntrega(c.req.param("token") ?? "");
    podePagarOnline(x);
    const e = await corpo(c, EntradaCartao.pick({ cartao: true }));
    // o valor vem do pedido (nunca do navegador do cliente)
    const r = await cobrarComCartao(x.tenantId, x.pedido.loja_id, x.dono, { cartao: e.cartao, valor: x.pedido.total + x.pedido.taxa_entrega, descricao: `Pedido ${x.pedido.numero}`, origem_tipo: "pedido", origem_id: x.pedido.id, ...(x.pedido.cliente_id ? { cliente_id: x.pedido.cliente_id } : {}) });
    return c.json(r, r.status === "pago" ? 201 : 200);
  });

  rota("POST", "/v1/cobrancas", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(
      c,
      z.object({
        loja: z.uuid().optional(),
        tipo: z.enum(["pix", "link", "point"]),
        valor: centavos,
        descricao: z.string().trim().min(2).max(200),
        origem_tipo: z.enum(["venda", "titulo", "comanda", "os", "pedido", "avulsa"]).default("avulsa"),
        origem_id: z.uuid().optional(),
        cliente_id: z.uuid().optional(),
        point_id: z.string().trim().regex(/^[A-Za-z0-9_-]{4,80}$/).optional(),
        /** Canal de onde a cobrança sai (o totem manda "totem": lá nunca sai Pix pela chave). */
        canal: z.enum(CANAIS_PIX.map((x) => x.id) as [CanalPix, ...CanalPix[]]).optional(),
      }),
    );
    const loja = lojaPara(s, e.loja);
    // quem pode cobrar: caixa, contas a receber, mesas, OS ou pedidos
    if (!(["pdv", "contas_receber", "mesas_comandas", "ordens_servico", "pedidos"] as const).some((t) => podeAcessar(s.acesso, t, loja)))
      throw new ErroApi(403, "sem_tela", "Você não tem acesso a cobranças.");
    const { id, modo, r } = await criarCobranca(s.tenantId, loja, s.usuarioId, { ...e, terminal_sessao: s.terminalId });
    return c.json(
      {
        id,
        modo,
        tipo: e.tipo,
        valor: e.valor,
        status: "pendente",
        qr_code: r.qr_code,
        qr_base64: r.qr_base64,
        link: r.link,
      },
      201,
    );
  });

  /** Situação da cobrança (a tela pergunta a cada poucos segundos; sem aviso do Mercado Pago, consulta direto). */
  rota("GET", "/v1/cobrancas/:id", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const cb = await tx.selectFrom("cobranca").selectAll().where("tenant_id", "=", s.tenantId).where("id", "=", id).executeTakeFirst();
      if (!cb) throw naoEncontrado("Cobrança");
      if (cb.status === "pendente" && cb.modo === "mercadopago" && cb.tipo === "point" && cb.provedor_id) {
        const token = await tokenDa(tx, s.tenantId, cb.loja_id);
        const o2 = token ? await consultarOrdem({ token, id: cb.provedor_id, ...(f ? { fetch: f } : {}) }).catch(() => null) : null;
        if (o2?.status === "processed" && o2.referencia === cb.id && o2.valor >= cb.valor) {
          await marcarPago(tx, s.tenantId, id, { forma: o2.forma, valor: o2.valor });
          return { ...cb, status: "pago" };
        }
        if (o2 && ["canceled", "failed", "expired"].includes(o2.status)) {
          const st = o2.status === "expired" ? "expirado" : "cancelado";
          await tx.updateTable("cobranca").set({ status: st, atualizado_em: a.agora() }).where("id", "=", id).where("status", "=", "pendente").execute();
          return { ...cb, status: st };
        }
      }
      if (cb.status === "pendente" && cb.modo === "mercadopago" && cb.tipo === "pix" && cb.provedor_id) {
        const token = await tokenDa(tx, s.tenantId, cb.loja_id);
        if (token) {
          const p = await consultarPagamento({
            token,
            id: cb.provedor_id,
            ...(f ? { fetch: f } : {}),
          }).catch(() => null);
          if (p?.status === "approved" && p.referencia === cb.id && p.valor >= cb.valor) {
            await marcarPago(tx, s.tenantId, id, {
              forma: p.forma,
              valor: p.valor,
            });
            return { ...cb, status: "pago" };
          }
        }
      }
      return cb;
    });
    return c.json({
      id: r.id,
      tipo: r.tipo,
      modo: r.modo,
      valor: r.valor,
      descricao: r.descricao,
      status: r.status,
      qr_code: r.qr_code,
      qr_base64: r.qr_base64,
      link: r.link,
      pago_em: r.status === "pago" ? (r.pago_em ?? a.agora()) : null,
      origem_tipo: r.origem_tipo,
      origem_id: r.origem_id,
      cliente_id: r.cliente_id,
    });
  });

  rota("GET", "/v1/cobrancas", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaPara(s, c.req.query("loja"));
    const cliente = c.req.query("cliente_id");
    const r = await a.emTenant(s.tenantId, (tx) => {
      let q = tx
        .selectFrom("cobranca")
        .select(["id", "tipo", "modo", "valor", "descricao", "status", "link", "cliente_id", "origem_tipo", "origem_id", "momento", "pago_em"])
        .where("tenant_id", "=", s.tenantId)
        .where("loja_id", "=", loja);
      if (cliente) q = q.where("cliente_id", "=", cliente);
      return q.orderBy("momento", "desc").limit(100).execute();
    });
    return c.json(r);
  });

  rota("POST", "/v1/cobrancas/:id/cancelar", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    await a.emTenant(s.tenantId, async (tx) => {
      const n = await tx
        .updateTable("cobranca")
        .set({ status: "cancelado", atualizado_em: a.agora() })
        .where("tenant_id", "=", s.tenantId)
        .where("id", "=", id)
        .where("status", "=", "pendente")
        .executeTakeFirst();
      if (!Number(n.numUpdatedRows)) throw new ErroApi(409, "nao_pendente", "Esta cobrança não está mais pendente.");
      // na maquininha, cancela também a ordem (se ainda não foi paga lá)
      const cb = await tx.selectFrom("cobranca").select(["tipo", "modo", "provedor_id", "loja_id"]).where("id", "=", id).executeTakeFirstOrThrow();
      if (cb.tipo === "point" && cb.modo === "mercadopago" && cb.provedor_id) {
        const token = await tokenDa(tx, s.tenantId, cb.loja_id);
        if (token) await cancelarOrdem({ token, id: cb.provedor_id, ...(f ? { fetch: f } : {}) }).catch(() => undefined);
      }
    });
    return c.body(null, 204);
  });

  /**
   * Pix pela chave: o operador conferiu no app do banco e confirma. Só em canal com operador (o totem e os canais do
   * cliente nunca chegam aqui com chave, e mesmo assim a trava se repete aqui) e só para quem pode cobrar.
   */
  rota("POST", "/v1/cobrancas/:id/confirmar-chave", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    await a.emTenant(s.tenantId, async (tx) => {
      const cb = await tx.selectFrom("cobranca").select(["modo", "status", "canal", "loja_id"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).executeTakeFirst();
      if (!cb) throw naoEncontrado("Cobrança");
      if (cb.modo !== "chave") throw new ErroApi(409, "nao_chave", "Esta cobrança não é Pix pela chave: quem confirma é o banco.");
      if (!temOperador((cb.canal ?? "caixa") as CanalPix)) throw new ErroApi(403, "autoatendimento", "Pix pela chave não pode ser confirmado no autoatendimento.");
      if (!(["pdv", "contas_receber", "mesas_comandas", "ordens_servico", "pedidos", "delivery"] as const).some((t) => podeAcessar(s.acesso, t, cb.loja_id))) throw new ErroApi(403, "sem_tela", "Você não tem acesso a cobranças.");
      if (cb.status !== "pendente") throw new ErroApi(409, "nao_pendente", "Esta cobrança não está mais pendente.");
      await tx.updateTable("cobranca").set({ confirmado_por: s.usuarioId }).where("id", "=", id).execute();
      await marcarPago(tx, s.tenantId, id, { forma: "pix" });
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: cb.loja_id, tela: "pagamentos", acao: "pix_chave_recebido", entidade: "cobranca", entidadeId: id, depois: { canal: cb.canal } });
    });
    return c.body(null, 204);
  });

  /** Como a loja recebe Pix: a chave e o modo de cada canal (spec 72 §9.1). */
  rota("GET", "/v1/pix/config", { tela: "config_pagamentos" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaPara(s, c.req.query("loja"));
    const r = await a.emTenant(s.tenantId, async (tx) => ({ cfg: await pixConfigDa(tx, s.tenantId, loja), mp: !!(await tokenDa(tx, s.tenantId, loja)) }));
    const disponivel = { banco: false, mercadopago: r.mp, chave: !!r.cfg?.chave };
    return c.json({
      chave: r.cfg?.chave ?? null,
      chave_tipo: r.cfg?.chave_tipo ?? null,
      nome_recebedor: r.cfg?.nome ?? null,
      cidade: r.cfg?.cidade ?? null,
      disponivel,
      canais: CANAIS_PIX.map((k) => ({ ...k, permitidos: modosPermitidos(k.id), escolha: r.cfg?.canais?.[k.id] ?? null, em_uso: escolherModoPix(k.id, r.cfg?.canais?.[k.id], disponivel) })),
    });
  });

  const ModoPixZ = z.enum(["banco", "mercadopago", "chave"]).nullable().optional();
  rota("PUT", "/v1/pix/config", { tela: "config_pagamentos" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(
      c,
      z.object({
        loja: z.uuid().optional(),
        chave: z.string().trim().max(77).nullable().optional(),
        nome_recebedor: z.string().trim().max(60).nullable().optional(),
        cidade: z.string().trim().max(40).nullable().optional(),
        canais: z.record(z.string(), z.object({ principal: ModoPixZ, reserva: ModoPixZ })).optional(),
      }),
    );
    const loja = lojaPara(s, e.loja);
    let chave: { tipo: string; chave: string } | null | undefined;
    if (e.chave !== undefined) {
      chave = e.chave ? normalizarChavePix(e.chave) : null;
      if (e.chave && !chave) throw new ErroApi(422, "chave_invalida", "Essa chave Pix não parece válida. Use CNPJ, CPF, e-mail, celular com DDD ou a chave aleatória.");
    }
    if (e.canais) {
      for (const [canal, esc] of Object.entries(e.canais)) {
        const k = CANAIS_PIX.find((x) => x.id === canal);
        if (!k) throw new ErroApi(422, "canal_invalido", `Canal desconhecido: ${canal}.`);
        for (const m of [esc.principal, esc.reserva]) if (m && !modosPermitidos(k.id).includes(m)) throw new ErroApi(422, "modo_proibido", `${k.nome} é autoatendimento: não pode usar Pix pela chave (não há quem confira).`);
      }
    }
    await a.emTenant(s.tenantId, async (tx) => {
      const atual = await tx.selectFrom("pix_config").select(["id", "canais_json"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).executeTakeFirst();
      const ctl = a.controle();
      const dados = {
        ...(chave !== undefined ? { chave: chave?.chave ?? null, chave_tipo: chave?.tipo ?? null } : {}),
        ...(e.nome_recebedor !== undefined ? { nome_recebedor: e.nome_recebedor || null } : {}),
        ...(e.cidade !== undefined ? { cidade: e.cidade || null } : {}),
        ...(e.canais ? { canais_json: JSON.stringify({ ...(atual?.canais_json ? (typeof atual.canais_json === "string" ? JSON.parse(atual.canais_json) : atual.canais_json) : {}), ...e.canais }) } : {}),
      };
      if (atual) await tx.updateTable("pix_config").set({ ...dados, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", atual.id).execute();
      else await tx.insertInto("pix_config").values({ id: uuidv7(), tenant_id: s.tenantId, loja_id: loja, chave: null, chave_tipo: null, nome_recebedor: null, cidade: null, canais_json: null, ...dados, ...ctl }).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: loja, tela: "config_pagamentos", acao: "pix_config", entidade: "pix_config", entidadeId: loja, depois: { chave_tipo: chave?.tipo, canais: e.canais ?? null } });
    });
    return c.body(null, 204);
  });

  /** Só no modo simulado: confirma o pagamento à mão (treino e testes). */
  rota("POST", "/v1/cobrancas/:id/simular-pago", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    await a.emTenant(s.tenantId, async (tx) => {
      const cb = await tx.selectFrom("cobranca").select(["modo", "status"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).executeTakeFirst();
      if (!cb) throw naoEncontrado("Cobrança");
      if (cb.modo !== "simulado") throw new ErroApi(409, "nao_simulado", "Esta cobrança é real: quem confirma é o Mercado Pago.");
      if (cb.status !== "pendente") throw new ErroApi(409, "nao_pendente", "Esta cobrança não está mais pendente.");
      await marcarPago(tx, s.tenantId, id, { forma: "pix" });
    });
    return c.body(null, 204);
  });

  /** Aviso do Mercado Pago. O corpo só diz o id do pagamento: a situação vem de uma consulta com o token da loja. */
  // ---------------- conectar a conta do cliente com um clique (OAuth do marketplace) ----------------
  /** state assinado (tenant, loja, quem pediu, validade): o retorno é público e não pode ser forjado. */
  const assinarState = (d: { t: string; l: string; u: string; e: number }) => {
    const corpo = Buffer.from(JSON.stringify(d)).toString("base64url");
    return `${corpo}.${createHmac("sha256", o!.chave).update(corpo).digest("base64url")}`;
  };
  const lerState = (st: string) => {
    const [corpo, sig] = st.split(".");
    if (!corpo || !sig) return null;
    const esperado = createHmac("sha256", o!.chave).update(corpo).digest();
    const dado = Buffer.from(sig, "base64url");
    if (dado.length !== esperado.length || !timingSafeEqual(dado, esperado)) return null;
    const d = JSON.parse(Buffer.from(corpo, "base64url").toString()) as { t: string; l: string; u: string; e: number };
    return d.e > a.agora() ? d : null;
  };

  rota("POST", "/v1/pagamentos/mp/conectar", { tela: "config_pagamentos" }, async (c) => {
    const s = c.get("sessao");
    if (!s.acesso.dono) throw new ErroApi(403, "so_dono", "Só o dono conecta a conta que recebe os pagamentos.");
    if (!o?.marketplace) throw new ErroApi(503, "sem_marketplace", "Conectar pelo Mercado Pago ainda não está ligado neste servidor.");
    const e = await corpo(c, z.object({ loja: z.uuid().optional() }));
    const loja = lojaPara(s, e.loja);
    exigirTela(s.acesso, "config_pagamentos", loja);
    return c.json({ url: urlAutorizacao(o.marketplace, assinarState({ t: s.tenantId, l: loja, u: s.usuarioId, e: a.agora() + 15 * 60_000 })) });
  });

  /** O Mercado Pago volta aqui depois do login do cliente: troca o código pelo acesso e guarda cifrado. */
  rota("GET", "/v1/pagamentos/mp/retorno", { publica: true }, async (c) => {
    const tela = (r: string) => c.redirect(`${(o?.urlPublica ?? "").replace(/\/$/, "")}/#/pagamentos?mp=${r}`, 302);
    if (!o?.marketplace) return tela("desligado");
    const st = lerState(c.req.query("state") ?? "");
    const code = c.req.query("code") ?? "";
    if (!st || !/^[A-Za-z0-9_-]{8,200}$/.test(code)) return tela("invalido");
    let cred;
    try {
      cred = await trocarCodigo(o.marketplace, { code, ...(f ? { fetch: f } : {}) });
    } catch {
      return tela("recusado");
    }
    const conta = await contaMercadoPago({ token: cred.access_token, ...(f ? { fetch: f } : {}) }).catch(() => String(cred.user_id));
    await a.emTenant(st.t, async (tx) => {
      await migrarLegado(tx, st.t, st.l);
      const contaId = await guardarConta(tx, st.t, { provedor: "mercadopago", conexao: "oauth", conta, conta_id: String(cred.user_id), token_cifrado: cifrar(o.chave, cred.access_token), refresh_cifrado: cifrar(o.chave, cred.refresh_token), expira_em: a.agora() + cred.expires_in * 1000, public_key: cred.public_key ?? null });
      // acabou de conectar: a loja passa a usar esta conta (o dono troca na lista quando quiser)
      await escolherConta(tx, st.t, st.l, contaId);
      await auditar(a, tx, { tenantId: st.t, usuarioId: st.u, tela: "config_pagamentos", acao: "conectar_mercadopago", entidade: "config_pagamento", entidadeId: st.l, depois: { conta } });
    });
    return tela("conectado");
  });

  rota("POST", "/v1/webhooks/mercadopago", { publica: true }, async (c) => {
    const tokenCob = c.req.query("c") ?? "";
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(tokenCob)) return c.body(null, 200);
    const corpoAviso = (await c.req.json().catch(() => ({}))) as {
      type?: string;
      data?: { id?: string | number };
    };
    const pagamento = corpoAviso.data?.id !== undefined ? String(corpoAviso.data.id) : (c.req.query("data.id") ?? c.req.query("id") ?? "");
    const ix = await a.semTenant((tx) => tx.selectFrom("cobranca_indice").select(["tenant_id", "cobranca_id"]).where("token", "=", tokenCob).executeTakeFirst());
    if (!ix || !pagamento || !/^\d{1,30}$/.test(pagamento)) return c.body(null, 200);
    await a.emTenant(ix.tenant_id, async (tx) => {
      const cb = await tx.selectFrom("cobranca").select(["id", "loja_id", "status", "valor", "conta_pagamento_id"]).where("id", "=", ix.cobranca_id).executeTakeFirst();
      if (!cb || cb.status !== "pendente") return;
      const daConta = cb.conta_pagamento_id && o ? await tx.selectFrom("conta_pagamento").select("token_cifrado").where("id", "=", cb.conta_pagamento_id).executeTakeFirst() : undefined;
      const token = daConta?.token_cifrado ? decifrar(o!.chave, daConta.token_cifrado).toString("utf8") : await tokenDa(tx, ix.tenant_id, cb.loja_id);
      if (!token) return;
      const p = await consultarPagamento({
        token,
        id: pagamento,
        ...(f ? { fetch: f } : {}),
      }).catch(() => null);
      // só conta se o pagamento é desta cobrança, aprovado e do valor certo
      if (p?.status === "approved" && p.referencia === cb.id && p.valor >= cb.valor) {
        await marcarPago(tx, ix.tenant_id, cb.id, {
          provedorId: pagamento,
          forma: p.forma,
          valor: p.valor,
        });
      }
    });
    return c.body(null, 200);
  });

  // ---------------- loja online: pagar o pedido pela página pública (sem login de equipe) ----------------
  async function pedidoParaPagar(tenantId: string, pedidoId: string) {
    return a.emTenant(tenantId, async (tx) => {
      const p = await tx.selectFrom("pedido").select(["id", "numero", "total", "taxa_entrega", "loja_id", "cliente_id", "status", "vendedor_id"]).where("tenant_id", "=", tenantId).where("id", "=", pedidoId).where("apagado_em", "is", null).executeTakeFirst();
      if (!p) throw naoEncontrado("Pedido");
      const pago = await tx.selectFrom("cobranca").select("id").where("tenant_id", "=", tenantId).where("origem_tipo", "=", "pedido").where("origem_id", "=", pedidoId).where("status", "=", "pago").executeTakeFirst();
      return { ...p, valor: p.total + p.taxa_entrega, pago: !!pago };
    });
  }
  const conferirPagavel = (p: Awaited<ReturnType<typeof pedidoParaPagar>>) => {
    if (p.pago) throw new ErroApi(409, "ja_pago", "Este pedido já está pago.");
    if (p.status !== "aberto") throw new ErroApi(409, "encerrado", "Este pedido não aceita mais pagamento online.");
  };

  return {
    /** Loja online: dá para pagar pelo site? (conta Mercado Pago escolhida; public_key = cartão) */
    async pagamentoDaLoja(tenantId: string, loja: string) {
      const conta = await a.emTenant(tenantId, (tx) => contaDa(tx, tenantId, loja));
      return { online: !!conta?.token, cartao: !!conta?.publicKey, public_key: conta?.publicKey ?? null };
    },
    /** Pix do pedido online (um pendente por pedido: recarregar a página não gera outro). Valor sempre do pedido. */
    async pixDoPedido(tenantId: string, pedidoId: string, expiraEm?: number) {
      const p = await pedidoParaPagar(tenantId, pedidoId);
      conferirPagavel(p);
      const pend = await a.emTenant(tenantId, (tx) =>
        tx.selectFrom("cobranca").select(["id", "qr_code", "qr_base64", "modo", "momento"]).where("tenant_id", "=", tenantId).where("origem_tipo", "=", "pedido").where("origem_id", "=", pedidoId).where("tipo", "=", "pix").where("status", "=", "pendente").executeTakeFirst(),
      );
      if (pend) return { id: pend.id, qr_code: pend.qr_code, qr_base64: pend.qr_base64, modo: pend.modo, criado_em: pend.momento };
      const { id, modo, r } = await criarCobranca(tenantId, p.loja_id, p.vendedor_id, { tipo: "pix", valor: p.valor, descricao: `Pedido ${p.numero}`, origem_tipo: "pedido", origem_id: p.id, ...(p.cliente_id ? { cliente_id: p.cliente_id } : {}), semAviso: true, canal: "loja_online", ...(expiraEm ? { expiraEm } : {}) });
      return { id, qr_code: r.qr_code, qr_base64: r.qr_base64, modo, criado_em: a.agora() };
    },
    /** Cartão do pedido online (token do formulário do Mercado Pago). */
    async cartaoDoPedido(tenantId: string, pedidoId: string, cartao: z.infer<typeof EntradaCartao>["cartao"]) {
      const p = await pedidoParaPagar(tenantId, pedidoId);
      conferirPagavel(p);
      return cobrarComCartao(tenantId, p.loja_id, p.vendedor_id, { cartao, valor: p.valor, descricao: `Pedido ${p.numero}`, origem_tipo: "pedido", origem_id: p.id, ...(p.cliente_id ? { cliente_id: p.cliente_id } : {}) });
    },
    /** Só no modo simulado (loja sem conta, testes): confirma o Pix do pedido como se o banco tivesse avisado. */
    async simularPagoPedido(tenantId: string, pedidoId: string) {
      await a.emTenant(tenantId, async (tx) => {
        const cb = await tx.selectFrom("cobranca").select(["id", "modo"]).where("tenant_id", "=", tenantId).where("origem_tipo", "=", "pedido").where("origem_id", "=", pedidoId).where("status", "=", "pendente").executeTakeFirst();
        if (!cb) throw naoEncontrado("Cobrança");
        if (cb.modo !== "simulado") throw new ErroApi(409, "nao_simulado", "Esta cobrança é real: quem confirma é o Mercado Pago.");
        await marcarPago(tx, tenantId, cb.id, { forma: "pix" });
      });
    },
    /** Pedido online não pago no prazo: cancela o Pix pendente (o estoque reservado volta quando o pedido cai). */
    async cancelarCobrancasDoPedido(tx: Tx, tenantId: string, pedidoId: string) {
      await tx.updateTable("cobranca").set({ status: "expirado", atualizado_em: a.agora() }).where("tenant_id", "=", tenantId).where("origem_tipo", "=", "pedido").where("origem_id", "=", pedidoId).where("status", "=", "pendente").execute();
    },
    /** Link de pagamento para o atendente (null no modo teste: lá não sai link de verdade). */
    async linkPagamento(tenantId: string, loja: string, usuarioId: string, valor: number, descricao: string, origem: { tipo: string; id: string }, clienteId: string | null, semAviso = false) {
      // sem conta escolhida não gera cobrança de teste (a loja só registra): devolve null
      const ok = await a.emTenant(tenantId, (tx) => tokenDa(tx, tenantId, loja));
      if (!ok) return null;
      const { modo, r } = await criarCobranca(tenantId, loja, usuarioId, { canal: "links", tipo: "link", valor, descricao, origem_tipo: origem.tipo, origem_id: origem.id, ...(clienteId ? { cliente_id: clienteId } : {}), semAviso });
      return modo === "mercadopago" ? r.link : null;
    },
  };
}
