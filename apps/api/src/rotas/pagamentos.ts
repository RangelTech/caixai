/**
 * Pagamentos online (spec 67 §21.5): Pix na tela e link de pagamento pela conta Mercado Pago do próprio cliente.
 * Sem conta ligada, o modo é SIMULADO (para treinar e testar): o QR é marcado como teste e o pagamento é confirmado à mão.
 */
import { exigirTela, podeAcessar, uuidv7 } from "@caixai/core";
import type { Tx } from "@caixai/db";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { Contexto, Sessao } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { cifrar, decifrar } from "../servicos/cofre.js";
import { auditar } from "../servicos/empresa.js";
import { receberPorCobranca } from "./receber.js";
import { cancelarOrdem, cobrarNaPoint, consultarOrdem, consultarPagamento, contaMercadoPago, criarLink, criarPix, ErroMercadoPago, listarTerminais, pixSimulado } from "../servicos/mercadopago.js";

export interface OpcoesPagamentos {
  /** Chave (32 bytes) que cifra o token do Mercado Pago no banco. */
  chave: Uint8Array;
  /** Endereço público da API (para o aviso do Mercado Pago), ex.: https://api.caixai.app */
  urlPublica: string;
  fetch?: typeof fetch;
}

const centavos = z.number().int().min(1).max(100_000_000);

export function registrarPagamentos({ a, rota, corpo, idDaRota }: Contexto, o: OpcoesPagamentos | null) {
  const lojaPara = (s: Sessao, pedida: string | undefined) => {
    const l = pedida ?? (s.acesso.lojas.length === 1 ? s.acesso.lojas[0] : undefined);
    if (!l) throw new ErroApi(422, "escolher_loja", "Escolha a loja.");
    return l;
  };
  /** Token da conta da loja (null = modo simulado). */
  /** Maquininha Point ligada à loja (só vale com a conta ligada). */
  const terminalDa = async (tx: Tx, tenantId: string, loja: string) =>
    (await tx.selectFrom("config_pagamento").select("point_terminal").where("tenant_id", "=", tenantId).where("loja_id", "=", loja).where("apagado_em", "is", null).executeTakeFirst())?.point_terminal ?? null;
  const tokenDa = async (tx: Tx, tenantId: string, loja: string) => {
    const cf = await tx
      .selectFrom("config_pagamento")
      .select(["token_cifrado", "ativo"])
      .where("tenant_id", "=", tenantId)
      .where("loja_id", "=", loja)
      .where("apagado_em", "is", null)
      .executeTakeFirst();
    if (!o || !cf?.token_cifrado || cf.ativo !== 1) return null;
    return decifrar(o.chave, cf.token_cifrado).toString("utf8");
  };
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
    const cb = await tx.selectFrom("cobranca").select(["origem_tipo", "cliente_id", "valor", "usuario_id"]).where("id", "=", id).executeTakeFirstOrThrow();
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

  rota("GET", "/v1/pagamentos/config", { tela: "config_pagamentos" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaPara(s, c.req.query("loja"));
    exigirTela(s.acesso, "config_pagamentos", loja);
    const cf = await a.emTenant(s.tenantId, (tx) =>
      tx.selectFrom("config_pagamento").select(["conta", "token_cifrado", "ativo"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("apagado_em", "is", null).executeTakeFirst(),
    );
    return c.json({
      modo: cf?.token_cifrado && cf.ativo === 1 && o ? "mercadopago" : "simulado",
      conta: cf?.conta ?? null,
      pode_ligar: !!o,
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
      const ja = await tx.selectFrom("config_pagamento").select("id").where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).executeTakeFirst();
      const dados = {
        provedor: "mercadopago",
        token_cifrado: e.token ? cifrar(o.chave, e.token) : null,
        conta,
        ativo: 1,
      };
      const ctl = a.controle();
      if (ja)
        await tx
          .updateTable("config_pagamento")
          .set({
            ...dados,
            atualizado_em: ctl.atualizado_em,
            versao: ctl.versao,
            origem: ctl.origem,
            sinc: ctl.sinc,
            apagado_em: null,
          })
          .where("id", "=", ja.id)
          .execute();
      else
        await tx
          .insertInto("config_pagamento")
          .values({
            id: uuidv7(),
            tenant_id: s.tenantId,
            loja_id: loja,
            ...dados,
            ...ctl,
          })
          .execute();
      await auditar(a, tx, {
        tenantId: s.tenantId,
        usuarioId: s.usuarioId,
        tela: "config_pagamentos",
        acao: e.token ? "ligar_mercadopago" : "desligar_mercadopago",
        entidade: "config_pagamento",
        entidadeId: loja,
        depois: { conta },
      });
    });
    return c.json({ modo: e.token ? "mercadopago" : "simulado", conta });
  });

  /** Maquininhas Point da conta ligada (para escolher sem digitar). */
  rota("GET", "/v1/pagamentos/terminais", { tela: "config_pagamentos" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaPara(s, c.req.query("loja"));
    const { token, terminal } = await a.emTenant(s.tenantId, async (tx) => ({ token: await tokenDa(tx, s.tenantId, loja), terminal: await terminalDa(tx, s.tenantId, loja) }));
    if (!token) return c.json({ terminais: [], escolhido: null });
    const ts = await listarTerminais({ token, ...(f ? { fetch: f } : {}) }).catch(erroMp);
    return c.json({ terminais: ts, escolhido: terminal });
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
    const r = await a.emTenant(s.tenantId, async (tx) => ({ token: await tokenDa(tx, s.tenantId, loja), terminal: await terminalDa(tx, s.tenantId, loja) }));
    // no modo teste a maquininha é simulada; com a conta ligada, só aparece se houver uma escolhida
    return c.json({ modo: r.token ? "mercadopago" : "simulado", point: r.token ? !!r.terminal : true });
  });

  /** Cria a cobrança (Mercado Pago da loja, ou simulada) e o índice do aviso. Usada pela tela e pelo atendente dos canais. */
  async function criarCobranca(
    tenantId: string,
    loja: string,
    usuarioId: string,
    e: { tipo: "pix" | "link" | "point"; valor: number; descricao: string; origem_tipo: string; origem_id?: string | undefined; cliente_id?: string | undefined },
  ) {
    const id = uuidv7();
    const tokenCob = randomBytes(18).toString("base64url");
    const token = await a.emTenant(tenantId, (tx) => tokenDa(tx, tenantId, loja));
    let r;
    if (e.tipo === "point") {
      if (!token) r = { id: `sim-${id}`, qr_code: null, qr_base64: null, link: null };
      else {
        const terminal = await a.emTenant(tenantId, (tx) => terminalDa(tx, tenantId, loja));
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
              ...(f ? { fetch: f } : {}),
            })
          : criarLink({
              token,
              valor: e.valor,
              descricao: e.descricao,
              referencia: id,
              aviso,
              ...(f ? { fetch: f } : {}),
            })
      ).catch(erroMp);
    }
    const modo = token ? "mercadopago" : "simulado";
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
    return { id, modo, r };
  }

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
      }),
    );
    const loja = lojaPara(s, e.loja);
    // quem pode cobrar: caixa, contas a receber, mesas, OS ou pedidos
    if (!(["pdv", "contas_receber", "mesas_comandas", "ordens_servico", "pedidos"] as const).some((t) => podeAcessar(s.acesso, t, loja)))
      throw new ErroApi(403, "sem_tela", "Você não tem acesso a cobranças.");
    const { id, modo, r } = await criarCobranca(s.tenantId, loja, s.usuarioId, e);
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
      const cb = await tx.selectFrom("cobranca").select(["id", "loja_id", "status", "valor"]).where("id", "=", ix.cobranca_id).executeTakeFirst();
      if (!cb || cb.status !== "pendente") return;
      const token = await tokenDa(tx, ix.tenant_id, cb.loja_id);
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

  return {
    /** Link de pagamento para o atendente (null no modo teste: lá não sai link de verdade). */
    async linkPagamento(tenantId: string, loja: string, usuarioId: string, valor: number, descricao: string, origem: { tipo: string; id: string }, clienteId: string | null) {
      const { modo, r } = await criarCobranca(tenantId, loja, usuarioId, { tipo: "link", valor, descricao, origem_tipo: origem.tipo, origem_id: origem.id, ...(clienteId ? { cliente_id: clienteId } : {}) });
      return modo === "mercadopago" ? r.link : null;
    },
  };
}
