/**
 * Pagamentos online (spec 67 §21.5): Pix na tela e link de pagamento pela conta Mercado Pago do próprio cliente.
 * Sem conta ligada, o modo é SIMULADO (para treinar e testar): o QR é marcado como teste e o pagamento é confirmado à mão.
 */
import { BANCOS, BANCOS_DIRETOS, bancoDe, bancoDireto as bancoDiretoDe, cartaGerente, faltaParaDireto, TIPO_CHAVE_NEXT, type BancoId } from "@caixai/core";
import { pemDe, type OpcoesDireto, type ProvedorDireto } from "../servicos/bancoDireto/index.js";
import { assinaturaAviso, cifrarCred, contaDireta, PROVEDOR_DIRETO, provedorDoLojista, type MetaDireta } from "../servicos/bancoDireto/contas.js";
import type { CobrancaSmartPos } from "../servicos/smartposCobranca.js";
import { brCodePix, CANAIS_PIX, canalDaOrigem, escolherModoPix, exigirTela, modosPermitidos, normalizarChavePix, podeAcessar, temOperador, uuidv7, type CanalPix, type EscolhaCanal, type ModoPix } from "@caixai/core";
import type { Tx } from "@caixai/db";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { Contexto, Sessao } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { cifrar, decifrar } from "../servicos/cofre.js";
import { auditar } from "../servicos/empresa.js";
import { cancelarPixBanco, configurarPix, consultarPixBanco, criarPixBanco, incluirCliente, type OpcoesNext } from "../servicos/next.js";
import { disponivel, exigirPorte, registrarUso } from "../servicos/uso.js";
import { receberPorCobranca } from "./receber.js";
import { cancelarOrdem, cobrarCartao, cobrarNaPoint, comissao, motivoRecusa, consultarOrdem, consultarPagamento, contaMercadoPago, criarBoleto, criarLink, criarPix, faltaPagadorBoleto, ErroMercadoPago, listarTerminais, pixSimulado, trocarCodigo, urlAutorizacao, type Marketplace } from "../servicos/mercadopago.js";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { emailValido, enviarEmSegundoPlano } from "../servicos/email.js";
import { clienteConnectTef, ErroConnectTef, formaDoSmartPos, idSmartPos, smartPosDoId, type AutorizacaoSmartPos, type EventoConnectTef, type FormaSmartPos, type OpcoesConnectTef } from "../servicos/connecttef.js";

const reais = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

const NOME_CAMPO_BANCO: Record<string, string> = { client_id: "Client ID", client_secret: "Client Secret", dev_app_key: "Developer Application Key", cert_key: "arquivo .key do certificado", cert_cer: "arquivo .crt/.cer do certificado", cert_pfx: "certificado .pfx", senha_pfx: "senha do .pfx" , cert_root: "Certificado raiz", api_key: "Chave de API" };

export interface OpcoesPagamentos {
  /** Chave (32 bytes) que cifra o token do Mercado Pago no banco. */
  chave: Uint8Array;
  /** Endereço público da API (para o aviso do Mercado Pago), ex.: https://api.caixai.app */
  urlPublica: string;
  fetch?: typeof fetch;
  /** Aplicação Marketplace do Gesthor: o cliente conecta a conta dele com um clique e a comissão sai de cada pagamento. */
  marketplace?: Marketplace | null;
}

const centavos = z.number().int().min(1).max(100_000_000);

/** Banco do lojista via API NeXT (spec 72): cliente NeXT + chave que cifra o token NeXT de cada lojista. */
export interface OpcoesBanco {
  next: OpcoesNext;
  chave: Uint8Array;
}

export function registrarPagamentos({ a, rota, corpo, idDaRota, correio, whatsapp, ganchos }: Contexto, o: OpcoesPagamentos | null, bancoOp: OpcoesBanco | null = null, ctefOp: OpcoesConnectTef | null = null, cobSmart: CobrancaSmartPos | null = null, bancoDireto: OpcoesDireto | null = null) {
  /** Smart POS em uso na empresa toda (cada uma é uma assinatura de R$ 45/mês). */
  const smartposEmUso = async (tenantId: string) => (await a.emTenant(tenantId, (tx) => tx.selectFrom("maquininha").select("id").where("tenant_id", "=", tenantId).where("point_id", "like", "ctef_%").where("apagado_em", "is", null).execute())).length;
  const emailDono = async (tenantId: string) => (await a.emTenant(tenantId, (tx) => tx.selectFrom("usuario").select("email").where("tenant_id", "=", tenantId).where("dono", "=", 1).where("apagado_em", "is", null).executeTakeFirst()))?.email ?? null;
  /** Smart POS (ConnectTEF): a loja é o "cliente" pelo CNPJ dela; o resultado chega pelo webhook. */
  const ctef = ctefOp ? clienteConnectTef(ctefOp) : null;
  /** Empresas de demonstração usam a chave de homologação (maquininhas simuladas); as demais, a de produção. */
  const ctefTeste = ctefOp?.teste ? clienteConnectTef({ ...ctefOp, apiKey: ctefOp.teste.apiKey, documentoFixo: ctefOp.teste.documentoFixo, tenants: null }) : null;
  const emTeste = (tenantId: string) => !!ctefTeste && !!ctefOp?.teste?.tenants.includes(tenantId);
  /** Liberada para a empresa? (CAIXAI_CONNECTTEF_TENANTS restringe a chave principal, se preciso.) */
  const ctefDe = (tenantId: string) => (emTeste(tenantId) ? ctefTeste : ctef && (!ctefOp?.tenants?.length || ctefOp.tenants.includes(tenantId)) ? ctef : null);
  /** Documento fixo do cliente de teste, quando a empresa está na homologação. */
  const docFixo = (tenantId: string) => (emTeste(tenantId) ? ctefOp?.teste?.documentoFixo : ctefOp?.documentoFixo) || null;
  const docDa = async (tx: Tx, tenantId: string) => (await tx.selectFrom("tenant").select("documento").where("id", "=", tenantId).executeTakeFirst())?.documento ?? "";
  const erroCtef = (err: unknown): never => {
    if (err instanceof ErroConnectTef) throw new ErroApi(err.status === 404 ? 409 : 422, "smartpos", err.message);
    throw new ErroApi(503, "smartpos_fora", "A maquininha não respondeu. Tente de novo ou receba de outro jeito.");
  };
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
  /** Conta do banco (NeXT) escolhida para o Pix "Meu banco" da loja, já com o token NeXT do lojista. */
  const contaBancoDa = async (tx: Tx, tenantId: string, loja: string) => {
    if (!bancoOp && !bancoDireto) return null;
    const cfg = await tx.selectFrom("pix_config").select("conta_banco_id").where("tenant_id", "=", tenantId).where("loja_id", "=", loja).where("apagado_em", "is", null).executeTakeFirst();
    if (!cfg?.conta_banco_id) return null;
    // conectada DIRETO no banco (spec 95): o Pix sai pelo adaptador do banco, sem a NeXT
    const dir = await contaDireta(a, bancoDireto, tx, tenantId, cfg.conta_banco_id);
    if (dir?.prov.pix) return { id: dir.id, nome: dir.nome, psp: 0, chave: dir.meta.chave ?? "", banco: dir.meta.banco, cliente: { cnpj: dir.empresa.documento, token: "" }, direto: dir.prov };
    if (!bancoOp) return null;
    const ct = await tx.selectFrom("conta_pagamento").select(["id", "token_cifrado", "banco_json", "conta"]).where("tenant_id", "=", tenantId).where("id", "=", cfg.conta_banco_id).where("provedor", "=", "next").where("apagado_em", "is", null).executeTakeFirst();
    if (!ct) return null;
    const meta = (typeof ct.banco_json === "string" ? JSON.parse(ct.banco_json) : (ct.banco_json ?? {})) as { banco: string; psp: number; chave: string };
    const doc = (await tx.selectFrom("tenant").select("documento").where("id", "=", tenantId).executeTakeFirst())?.documento ?? "";
    return { id: ct.id, nome: ct.conta, psp: meta.psp, chave: meta.chave, banco: meta.banco, cliente: { cnpj: doc, token: decifrar(bancoOp.chave, ct.token_cifrado).toString("utf8") }, direto: null as ProvedorDireto | null };
  };
  /** Configuração de Pix da loja (chave e modo por canal), ou null. */
  const pixConfigDa = async (tx: Tx, tenantId: string, loja: string) => {
    const r = await tx.selectFrom("pix_config").select(["chave", "chave_tipo", "nome_recebedor", "cidade", "canais_json"]).where("tenant_id", "=", tenantId).where("loja_id", "=", loja).where("apagado_em", "is", null).executeTakeFirst();
    if (!r) return null;
    const canais = (r.canais_json ? (typeof r.canais_json === "string" ? JSON.parse(r.canais_json) : r.canais_json) : {}) as Partial<Record<CanalPix, EscolhaCanal>>;
    return { chave: r.chave, chave_tipo: r.chave_tipo, nome: r.nome_recebedor, cidade: r.cidade, canais };
  };
  /** Token da conta da loja e se ela foi conectada pelo Gesthor (aí entra a comissão). Renova o OAuth perto de vencer. */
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
    // conectada pelo Gesthor e não é a própria conta dona do marketplace (o Mercado Pago recusa comissão para si mesma)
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
  /** Comissão da Rangel Tech nesta cobrança (só na conta conectada pelo Gesthor). */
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
        // o boleto/link de uma parcela paga essa parcela primeiro (não a mais antiga do cliente)
        ...(cb.origem_id ? { tituloId: cb.origem_id } : {}),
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
      // Pix do caixa: banco, Mercado Pago ou chave, conforme a tela do Pix (spec 72 §5); null = o caixa só registra
      const cfg = await pixConfigDa(tx, s.tenantId, loja);
      const banco = await contaBancoDa(tx, s.tenantId, loja);
      const pixCaixa = escolherModoPix("caixa", cfg?.canais?.caixa, { banco: !!banco, mercadopago: !!ct?.token, chave: !!cfg?.chave });
      const smartpos = ctefDe(s.tenantId) ? (await tx.selectFrom("maquininha").select("id").where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("point_id", "like", "ctef_%").where("apagado_em", "is", null).execute()).length : 0;
      return { token: ct?.token ?? null, publicKey: ct?.publicKey ?? null, terminal: await terminalDa(tx, s.tenantId, loja), pixCaixa, smartpos };
    });
    // sem conta ligada o sistema só REGISTRA a forma de pagamento (a loja cobra na maquininha dela); com a conta, Pix/link/Point de verdade
    return c.json({ modo: r.token ? "mercadopago" : "simulado", point: (r.token ? !!r.terminal : false) || r.smartpos > 0, smartpos: r.smartpos, cartao: r.token && r.publicKey ? { public_key: r.publicKey } : null, pix_caixa: r.pixCaixa });
  });

  /** Cria a cobrança (Mercado Pago da loja, ou simulada) e o índice do aviso. Usada pela tela e pelo atendente dos canais. */
  async function criarCobranca(
    tenantId: string,
    loja: string,
    usuarioId: string,
    e: { tipo: "pix" | "link" | "point"; valor: number; descricao: string; origem_tipo: string; origem_id?: string | undefined; cliente_id?: string | undefined; semAviso?: boolean; point_id?: string | undefined; terminal_sessao?: string | null; expiraEm?: number; canal?: CanalPix | undefined; forcarBanco?: boolean; forma_cartao?: FormaSmartPos | undefined; parcelas?: number | undefined },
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
    let contaBanco: Awaited<ReturnType<typeof contaBancoDa>> = null;
    let r: { id: string; qr_code: string | null; qr_base64: string | null; link: string | null } | undefined;
    let smartpos: string | null = null;
    let enviarSmartPos: (() => Promise<unknown>) | null = null;
    const ctefT = ctefDe(tenantId);
    if (e.tipo === "point" && ctefT) {
      // Smart POS da ConnectTEF: a escolhida, a deste caixa, ou a única da loja (sem Point do Mercado Pago)
      const alvo = await a.emTenant(tenantId, async (tx) => {
        const p = await pointPara(tx, tenantId, loja, e.point_id ?? null, e.terminal_sessao ?? null);
        if (smartPosDoId(p)) return { pos: smartPosDoId(p)!, doc: await docDa(tx, tenantId) };
        if (p && token) return null;
        const ms = await tx.selectFrom("maquininha").select("point_id").where("tenant_id", "=", tenantId).where("loja_id", "=", loja).where("point_id", "like", "ctef_%").where("apagado_em", "is", null).execute();
        return ms.length === 1 ? { pos: smartPosDoId(ms[0]!.point_id)!, doc: await docDa(tx, tenantId) } : null;
      });
      if (alvo) {
        // referência aleatória por tentativa: algumas adquirentes só olham os 10 primeiros caracteres (o UUIDv7 começa pelo horário)
        // o pedido à maquininha sai só depois de gravar a cobrança: o aviso pode chegar antes da resposta
        const ref = randomUUID();
        enviarSmartPos = () => ctefT.pagar({ referencia: ref, documento: alvo.doc, smartposId: alvo.pos, valorCentavos: e.valor, forma: e.forma_cartao ?? null, parcelas: e.parcelas ?? null });
        r = { id: ref, qr_code: null, qr_base64: null, link: null };
        smartpos = alvo.pos;
      }
    }
    if (e.tipo === "pix") {
      const lido = await a.emTenant(tenantId, async (tx) => ({ cfg: await pixConfigDa(tx, tenantId, loja), banco: await contaBancoDa(tx, tenantId, loja), cota: await disponivel(a, tx, tenantId, "pix_banco") }));
      pixCfg = lido.cfg;
      contaBanco = lido.banco;
      // "Meu banco" só com conta conectada e cota do plano (ou pacote); sem cota, cai no reserva até o dia 1
      const disp = { banco: !!contaBanco && lido.cota >= 1, mercadopago: !!token, chave: !!pixCfg?.chave };
      if (e.forcarBanco) {
        if (!contaBanco) throw new ErroApi(409, "sem_banco", "Nenhum banco conectado nesta loja.");
        modoPix = "banco";
      } else modoPix = escolherModoPix(canal, pixCfg?.canais?.[canal], disp);
      if (modoPix === "banco" && contaBanco && (bancoOp || contaBanco.direto)) {
        const txid = id.replace(/-/g, "");
        try {
          const pedido = { psp: contaBanco.psp, chave: contaBanco.chave, txid, valor: e.valor, descricao: e.descricao, expiracaoSeg: e.expiraEm ? (e.expiraEm - a.agora()) / 1000 : 3600 };
          // direto no banco (spec 95) ou pela NeXT: o id guardado é o txid (Asaas devolve o id da cobrança dele)
          const pb = contaBanco.direto?.pix ? await contaBanco.direto.pix.criar(pedido) : await criarPixBanco(bancoOp!.next, contaBanco.cliente, pedido);
          r = { id: "txid" in pb ? pb.txid : txid, qr_code: pb.copiaECola, qr_base64: pb.qrBase64, link: null };
          await a.emTenant(tenantId, (tx) => registrarUso(a, tx, tenantId, "pix_banco"));
        } catch (err) {
          if (e.forcarBanco) throw new ErroApi(422, "banco_recusou", `O banco não gerou o Pix: ${err instanceof Error ? err.message : "erro"}`);
          console.error("pix banco:", err instanceof Error ? err.message : err);
          // o banco falhou: usa o reserva do canal (nunca trava a venda)
          modoPix = escolherModoPix(canal, { principal: pixCfg?.canais?.[canal]?.reserva ?? null }, { ...disp, banco: false });
        }
      }
    }
    if (r) {
      // já gerado pelo banco
    } else if (modoPix === "chave" && pixCfg?.chave) {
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
    const modo = smartpos ? "connecttef" : r && modoPix === "banco" ? "banco" : modoPix === "chave" ? "chave" : token ? "mercadopago" : "simulado";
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
          conta_pagamento_id: modo === "chave" ? null : modo === "banco" ? (contaBanco?.id ?? null) : (conta?.contaPagamentoId ?? null),
          canal,
          confirmado_por: null,
          ...(smartpos ? { autorizacao_json: JSON.stringify({ smartposId: smartpos }) } : {}),
          ...a.controle(),
        })
        .execute(),
    );
    await a.semTenant((tx) =>
      tx
        .insertInto("cobranca_indice")
        .values([
          { id: uuidv7(), token: tokenCob, tenant_id: tenantId, cobranca_id: id, criado_em: a.agora() },
          // o aviso da ConnectTEF chega com a referência da tentativa
          ...(smartpos ? [{ id: uuidv7(), token: `ctefp_${r.id}`, tenant_id: tenantId, cobranca_id: id, criado_em: a.agora() }] : []),
        ])
        .execute(),
    );
    if (enviarSmartPos) {
      const env = enviarSmartPos;
      await env().catch(async (err: unknown) => {
        // a maquininha não aceitou: a cobrança não fica pendurada
        const motivo = err instanceof ErroConnectTef ? err.message : "A maquininha não respondeu.";
        await a.emTenant(tenantId, (tx) => tx.updateTable("cobranca").set({ status: "cancelado", motivo, atualizado_em: a.agora() }).where("id", "=", id).where("status", "=", "pendente").execute());
        return erroCtef(err);
      });
    }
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
        /** Smart POS: já manda a forma (e as parcelas) para a maquininha não perguntar de novo. */
        forma_cartao: z.enum(["credito", "debito", "pix", "voucher"]).optional(),
        parcelas: z.number().int().min(1).max(24).optional(),
        /** Canal de onde a cobrança sai (o totem manda "totem": lá nunca sai Pix pela chave). */
        canal: z.enum(CANAIS_PIX.map((x) => x.id) as [CanalPix, ...CanalPix[]]).optional(),
      }),
    );
    const loja = lojaPara(s, e.loja);
    // quem pode cobrar: caixa, contas a receber, mesas, OS ou pedidos
    if (!(["pdv", "contas_receber", "mesas_comandas", "ordens_servico", "pedidos", "campo"] as const).some((t) => podeAcessar(s.acesso, t, loja)))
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
      if (cb.status === "pendente" && cb.modo === "banco" && cb.provedor_id) {
        const st = await conferirPixBanco(tx, s.tenantId, cb);
        if (st !== "pendente") return { ...cb, status: st };
      }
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
      motivo: r.motivo ?? null,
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
      // Smart POS: tira da fila da maquininha (se já foi paga lá, o aviso chega e fica registrado para estornar)
      const ctefT = ctefDe(s.tenantId);
      if (cb.modo === "connecttef" && ctefT && cb.provedor_id) await ctefT.removerDaFila({ referencia: randomUUID(), documento: await docDa(tx, s.tenantId), referenciaOperacao: cb.provedor_id }).catch(() => undefined);
      if (cb.modo === "banco" && cb.provedor_id) {
        const cbn = await contaBancoDa(tx, s.tenantId, cb.loja_id);
        if (cbn?.direto?.pix) await cbn.direto.pix.cancelar(cb.provedor_id).catch(() => undefined);
        else if (cbn && bancoOp) await cancelarPixBanco(bancoOp.next, cbn.cliente, { psp: cbn.psp, txid: cb.provedor_id }).catch(() => undefined);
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
    const r = await a.emTenant(s.tenantId, async (tx) => ({ cfg: await pixConfigDa(tx, s.tenantId, loja), mp: !!(await tokenDa(tx, s.tenantId, loja)), banco: await contaBancoDa(tx, s.tenantId, loja) }));
    const disponivel = { banco: !!r.banco, mercadopago: r.mp, chave: !!r.cfg?.chave };
    return c.json({
      chave: r.cfg?.chave ?? null,
      chave_tipo: r.cfg?.chave_tipo ?? null,
      nome_recebedor: r.cfg?.nome ?? null,
      cidade: r.cfg?.cidade ?? null,
      banco: r.banco ? { id: r.banco.id, nome: r.banco.nome, banco: r.banco.banco } : null,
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

  /** Consulta a cobrança no banco: paga -> baixa (com o valor pago); removida -> cancela. Devolve a situação. */
  async function conferirPixBanco(tx: Tx, tenantId: string, cb: { id: string; loja_id: string; provedor_id: string | null; valor: number }): Promise<"pendente" | "pago" | "cancelado"> {
    if ((!bancoOp && !bancoDireto) || !cb.provedor_id) return "pendente";
    const ct = await contaBancoDa(tx, tenantId, cb.loja_id);
    if (!ct) return "pendente";
    const q = ct.direto?.pix ? await ct.direto.pix.consultar(cb.provedor_id).catch(() => null) : bancoOp ? await consultarPixBanco(bancoOp.next, ct.cliente, { psp: ct.psp, txid: cb.provedor_id }).catch(() => null) : null;
    if (!q) return "pendente";
    if (q.status === 2) {
      await marcarPago(tx, tenantId, cb.id, { forma: "pix", valor: q.valorPago ?? cb.valor, provedorId: q.e2e ?? cb.provedor_id });
      return "pago";
    }
    if (q.status === 3 || q.status === 4) {
      await tx.updateTable("cobranca").set({ status: "cancelado", atualizado_em: a.agora() }).where("id", "=", cb.id).where("status", "=", "pendente").execute();
      return "cancelado";
    }
    return "pendente";
  }

  // ---------------- Meu banco (spec 72 §8-§9): conectar o banco do lojista pela API NeXT ----------------
  const soDonoBanco = (s: Sessao) => {
    if (!s.acesso.dono) throw new ErroApi(403, "so_dono", "Só o dono da empresa conecta ou desconecta o banco.");
  };
  rota("GET", "/v1/bancos", { tela: "config_pagamentos" }, async (c) => {
    const s = c.get("sessao");
    const contas = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("conta_pagamento").select(["id", "conta", "banco_json", "criado_em", "provedor"]).where("tenant_id", "=", s.tenantId).where("provedor", "in", ["next", PROVEDOR_DIRETO]).where("apagado_em", "is", null).orderBy("criado_em").execute());
    const empresa = await a.semTenant((tx) => tx.selectFrom("tenant").select(["nome", "documento"]).where("id", "=", s.tenantId).executeTakeFirst());
    // saúde da conexão (spec 81 item 68): o banco recusou alguma chamada nas últimas 24 h?
    const docSaude = (empresa?.documento ?? "").replace(/\D/g, "");
    const falhas = docSaude ? await a.semTenant((tx) => tx.selectFrom("banco_chamada").select(["metodo", "mensagem", "momento"]).where("cnpj", "=", docSaude).where("ok", "=", 0).where("momento", ">=", a.agora() - 86_400_000).orderBy("momento", "desc").limit(20).execute()) : [];
    return c.json({
      ligado: !!bancoOp,
      // segunda opção (spec 95): conectar direto na API do banco, sem a NeXT
      direto_ligado: !!bancoDireto,
      catalogo_direto: BANCOS_DIRETOS,
      falhas_24h: { quantidade: falhas.length, ultima: falhas[0] ? { metodo: falhas[0].metodo, mensagem: falhas[0].mensagem, momento: falhas[0].momento } : null },
      catalogo: BANCOS.map((b) => ({ ...b, carta: b.gerente ? cartaGerente(b, { nome: empresa?.nome ?? "", documento: empresa?.documento ?? null }) : null })),
      contas: contas.map((x) => ({ id: x.id, nome: x.conta, via: x.provedor === PROVEDOR_DIRETO ? "direto" : "next", ...((typeof x.banco_json === "string" ? JSON.parse(x.banco_json) : x.banco_json) ?? {}) })),
    });
  });

  const b64 = z.string().max(400_000).regex(/^[A-Za-z0-9+/=\s]*$/, "Arquivo inválido.").optional();
  rota("POST", "/v1/bancos/conectar", { tela: "config_pagamentos" }, async (c) => {
    const s = c.get("sessao");
    soDonoBanco(s);
    if (!bancoOp) throw new ErroApi(503, "sem_next", "A conexão com bancos ainda não está ligada neste servidor.");
    const e = await corpo(
      c,
      z.object({
        loja: z.uuid().optional(),
        banco: z.enum(BANCOS.map((b) => b.id) as [BancoId, ...BancoId[]]),
        /** obrigatória só para banco com Pix pela NeXT */
        chave_pix: z.string().trim().min(3).max(77).optional(),
        client_id: z.string().trim().max(300).optional(),
        client_secret: z.string().trim().max(500).optional(),
        dev_app_key: z.string().trim().max(300).optional(),
        cert_key: b64,
        cert_cer: b64,
        cert_pfx: b64,
        senha_pfx: z.string().max(200).optional(),
        cert_root: b64,
        api_key: z.string().trim().max(500).optional(),
      }),
    );
    const loja = lojaPara(s, e.loja);
    const banco = bancoDe(e.banco)!;
    // banco sem Pix pela NeXT (Caixa, Banrisul, Safra...): conecta só para boleto/extrato (spec 81 §N)
    const temPix = banco.psp !== null && !!banco.metodo;
    const chave = e.chave_pix ? normalizarChavePix(e.chave_pix) : null;
    if (temPix && !chave) throw new ErroApi(422, "chave_invalida", e.chave_pix ? "Essa chave Pix não parece válida." : "Informe a chave Pix da conta.");
    for (const campo of banco.campos) {
      const v = (e as Record<string, unknown>)[campo];
      if (!v) throw new ErroApi(422, "campo_faltando", `Falta preencher: ${NOME_CAMPO_BANCO[campo]}.`);
    }
    const dados = await a.emTenant(s.tenantId, async (tx) => {
      await exigirPorte(tx, s.tenantId, "contas_banco");
      const t = await tx.selectFrom("tenant").select(["nome", "documento"]).where("id", "=", s.tenantId).executeTakeFirstOrThrow();
      const l = await tx.selectFrom("loja").select(["nome", "endereco_json"]).where("id", "=", loja).executeTakeFirstOrThrow();
      return { t, l, end: (l.endereco_json ? (typeof l.endereco_json === "string" ? JSON.parse(l.endereco_json) : l.endereco_json) : {}) as { municipio?: string; uf?: string; cep?: string } };
    });
    if (!dados.t.documento) throw new ErroApi(422, "sem_documento", "Cadastre o CNPJ/CPF da empresa antes de conectar o banco.");
    const o2 = bancoOp;
    let tokenNext: string;
    try {
      tokenNext = await incluirCliente(o2.next, dados.t.documento, dados.t.nome);
      if (temPix && chave) await configurarPix(
        o2.next,
        { cnpj: dados.t.documento, token: tokenNext },
        { psp: banco.psp!, metodo: banco.metodo! },
        { tipoChave: TIPO_CHAVE_NEXT[chave.tipo] ?? 0, nome: dados.l.nome || dados.t.nome, cidade: dados.end.municipio ?? "", uf: dados.end.uf ?? "", cep: dados.end.cep ?? "" },
        { chavePix: chave.chave, clientId: e.client_id, clientSecret: e.client_secret, devAppKey: e.dev_app_key, certKey: e.cert_key?.replace(/\s/g, ""), certCer: e.cert_cer?.replace(/\s/g, ""), certPfx: e.cert_pfx?.replace(/\s/g, ""), senhaPfx: e.senha_pfx, certRoot: e.cert_root?.replace(/\s/g, ""), apiKey: e.api_key },
      );
    } catch (err) {
      throw new ErroApi(422, "banco_recusou", `O banco não aceitou os dados: ${err instanceof Error ? err.message : "erro"}. Confira as credenciais e o certificado.`);
    }
    const id = uuidv7();
    await a.emTenant(s.tenantId, async (tx) => {
      await tx
        .insertInto("conta_pagamento")
        .values({ id, tenant_id: s.tenantId, provedor: "next", conexao: "api", conta: banco.nome, conta_id: banco.codigo, token_cifrado: cifrar(o2.chave, tokenNext), refresh_cifrado: null, expira_em: null, public_key: null, banco_json: JSON.stringify({ banco: banco.id, psp: temPix ? banco.psp : null, chave: chave?.chave ?? null, chave_tipo: chave?.tipo ?? null, situacao: "nao_testado", testado_em: null }), ...a.controle() })
        .execute();
      // a loja passa a usar esta conta no "Meu banco": Pix (se o banco tem) e boleto (se o banco não tem Pix, o boleto
      // fica nesta conta; com Pix, o boleto segue a conta do Pix até alguém escolher outra)
      const cfg = await tx.selectFrom("pix_config").select(["id", "conta_banco_id", "conta_boleto_id"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).executeTakeFirst();
      const ctl = a.controle();
      // direto primeiro (spec 95 §12): a NeXT cobra mensalidade, então só assume o Pix ou o boleto que nenhuma conta direta faz
      const direta = async (contaId: string | null | undefined) => {
        if (!contaId) return null;
        const k = await tx.selectFrom("conta_pagamento").select(["banco_json"]).where("tenant_id", "=", s.tenantId).where("id", "=", contaId).where("provedor", "=", PROVEDOR_DIRETO).where("apagado_em", "is", null).executeTakeFirst();
        return k ? ((typeof k.banco_json === "string" ? JSON.parse(k.banco_json) : k.banco_json) as MetaDireta) : null;
      };
      const pixDireto = !!(await direta(cfg?.conta_banco_id));
      const boletoDireto = !!(await direta(cfg?.conta_boleto_id ?? cfg?.conta_banco_id))?.boleto;
      const pegaPix = temPix && !pixDireto;
      const pegaBoleto = banco.tipoCobranca !== null && !boletoDireto && (!temPix || pixDireto);
      const muda = { ...(pegaPix ? { conta_banco_id: id } : {}), ...(pegaBoleto ? { conta_boleto_id: id } : {}) };
      if (cfg) await tx.updateTable("pix_config").set({ ...muda, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", cfg.id).execute();
      else await tx.insertInto("pix_config").values({ id: uuidv7(), tenant_id: s.tenantId, loja_id: loja, chave: null, chave_tipo: null, nome_recebedor: null, cidade: null, canais_json: null, conta_banco_id: pegaPix ? id : null, conta_boleto_id: pegaBoleto ? id : null, ...ctl }).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: loja, tela: "config_pagamentos", acao: "conectar_banco", entidade: "conta_pagamento", entidadeId: id, depois: { banco: banco.id } });
    });
    return c.json({ id, banco: banco.id, nome: banco.nome }, 201);
  });

  /**
   * Conectar DIRETO na API do banco (spec 95): segunda opção, sem a NeXT. Testa as credenciais na hora (token + uma
   * leitura) e só grava se o banco respondeu. A conta passa a ser a do Pix (se o banco tem Pix) e a do boleto (se tem).
   */
  rota("POST", "/v1/bancos/direto/conectar", { tela: "config_pagamentos" }, async (c) => {
    const s = c.get("sessao");
    soDonoBanco(s);
    if (!bancoDireto) throw new ErroApi(503, "sem_cofre", "A conexão direta com bancos ainda não está ligada neste servidor.");
    const e = await corpo(
      c,
      z.object({
        loja: z.uuid().optional(),
        banco: z.enum(BANCOS_DIRETOS.map((b) => b.id) as [BancoId, ...BancoId[]]),
        ambiente: z.enum(["sandbox", "producao"]).default("producao"),
        chave_pix: z.string().trim().min(3).max(77).optional(),
        client_id: z.string().trim().max(300).optional(),
        client_secret: z.string().trim().max(500).optional(),
        dev_app_key: z.string().trim().max(300).optional(),
        api_key: z.string().trim().max(500).optional(),
        conta_corrente: z.string().trim().max(20).optional(),
        agencia: z.string().trim().regex(/^\d{1,6}$/, "Agência só com números, sem o dígito.").optional(),
        numero_cliente: z.string().trim().regex(/^\d{1,12}$/, "Número do cliente só com números.").optional(),
        convenio: z.string().trim().regex(/^\d{1,7}$/, "Convênio só com números (até 7).").optional(),
        carteira: z.string().trim().regex(/^\d{1,4}$/, "Carteira só com números.").optional(),
        variacao: z.string().trim().regex(/^\d{1,4}$/, "Variação só com números.").optional(),
        token_estatico: z.string().trim().max(2000).optional(),
        cert_cer: b64,
        cert_key: b64,
        cert_pfx: b64,
        senha_pfx: z.string().max(200).optional(),
        usar_pix: z.boolean().default(true),
        usar_boleto: z.boolean().default(true),
      }),
    );
    const banco = bancoDiretoDe(e.banco)!;
    const falta = faltaParaDireto(banco, e, e.ambiente);
    if (falta.length) throw new ErroApi(422, "campo_faltando", `Falta preencher: ${falta.join(", ")}.`);
    const temPix = banco.capacidades.includes("pix") && e.usar_pix;
    // Pix BCB precisa da chave da conta; o Asaas gera a cobrança sem chave
    const chave = e.chave_pix ? normalizarChavePix(e.chave_pix) : null;
    if (temPix && banco.id !== "asaas" && !chave) throw new ErroApi(422, "chave_invalida", e.chave_pix ? "Essa chave Pix não parece válida." : "Informe a chave Pix da conta.");
    const loja = lojaPara(s, e.loja);
    const empresa = await a.emTenant(s.tenantId, async (tx) => {
      await exigirPorte(tx, s.tenantId, "contas_banco");
      return tx.selectFrom("tenant").select(["nome", "documento"]).where("id", "=", s.tenantId).executeTakeFirstOrThrow();
    });
    if (!empresa.documento) throw new ErroApi(422, "sem_documento", "Cadastre o CNPJ/CPF da empresa antes de conectar o banco.");
    const cred = {
      client_id: e.client_id, client_secret: e.client_secret, dev_app_key: e.dev_app_key, api_key: e.api_key, conta_corrente: e.conta_corrente, agencia: e.agencia, numero_cliente: e.numero_cliente, convenio: e.convenio, carteira: e.carteira, variacao: e.variacao, ...(e.ambiente === "sandbox" ? { token_estatico: e.token_estatico } : {}),
      cert_pem: pemDe(e.cert_cer, "CERTIFICATE"), key_pem: pemDe(e.cert_key, "PRIVATE KEY"), pfx_b64: e.cert_pfx?.replace(/\s/g, ""), senha_pfx: e.senha_pfx,
    };
    const prov = provedorDoLojista(a, bancoDireto, banco.id, e.ambiente, cred, { nome: empresa.nome, documento: empresa.documento });
    let teste: string;
    try {
      teste = await prov.testar();
    } catch (err) {
      throw new ErroApi(422, "banco_recusou", `O banco não aceitou os dados: ${(err instanceof Error ? err.message : "erro").replace(/[.\s]+$/, "")}. Confira as credenciais${banco.certificado ? " e o certificado" : ""}.`);
    }
    const id = uuidv7();
    const usaBoleto = prov.capacidades.has("boleto") && e.usar_boleto;
    const meta: MetaDireta = {
      via: "direto", banco: banco.id, ambiente: e.ambiente, chave: chave?.chave ?? null, chave_tipo: chave?.tipo ?? null, situacao: "ok", testado_em: a.agora(), teste,
      ...(prov.capacidades.has("extrato") ? { extrato: { ativo: true, ultimo: null, erro: null } } : {}),
      ...(usaBoleto ? { boleto: { multa_pct: 2, juros_mes_pct: 1, envio_auto: true, configurado_em: a.agora() } } : {}),
      ...(prov.capacidades.has("pagar") || prov.capacidades.has("pagar_pix") ? { pagar: { ativo: true, limite_pagamento: null, limite_dia: null } } : {}),
    };
    await a.emTenant(s.tenantId, async (tx) => {
      await tx.insertInto("conta_pagamento").values({ id, tenant_id: s.tenantId, provedor: PROVEDOR_DIRETO, conexao: "api", conta: banco.nome, conta_id: banco.codigo, token_cifrado: cifrarCred(bancoDireto, cred), refresh_cifrado: null, expira_em: null, public_key: null, banco_json: JSON.stringify(meta), ...a.controle() }).execute();
      const cfg = await tx.selectFrom("pix_config").select(["id"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).executeTakeFirst();
      const ctl = a.controle();
      const muda = { ...(temPix ? { conta_banco_id: id } : {}), ...(usaBoleto ? { conta_boleto_id: id } : {}) };
      if (cfg) await tx.updateTable("pix_config").set({ ...muda, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", cfg.id).execute();
      else await tx.insertInto("pix_config").values({ id: uuidv7(), tenant_id: s.tenantId, loja_id: loja, chave: null, chave_tipo: null, nome_recebedor: null, cidade: null, canais_json: null, conta_banco_id: temPix ? id : null, conta_boleto_id: usaBoleto ? id : null, ...ctl }).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: loja, tela: "config_pagamentos", acao: "conectar_banco_direto", entidade: "conta_pagamento", entidadeId: id, depois: { banco: banco.id, ambiente: e.ambiente, capacidades: [...prov.capacidades] } });
    });
    // aviso na hora: o banco chama o Gesthor quando o Pix ou o boleto é pago (a consulta periódica continua de reserva)
    let aviso: MetaDireta["aviso"] | undefined;
    if (prov.avisos && o?.urlPublica) {
      const url = `${o.urlPublica.replace(/\/$/, "")}/v1/webhooks/banco/${id}/${assinaturaAviso(bancoDireto.chave, id)}`;
      try {
        aviso = { ligado: await prov.avisos.registrar(url, chave?.chave ?? null), erro: null, em: a.agora() };
      } catch (err) {
        aviso = { ligado: [], erro: (err instanceof Error ? err.message : "erro").slice(0, 200), em: a.agora() };
      }
      await a.emTenant(s.tenantId, async (tx) => {
        const linha = await tx.selectFrom("conta_pagamento").select("banco_json").where("tenant_id", "=", s.tenantId).where("id", "=", id).executeTakeFirst();
        const m = { ...(linha?.banco_json ? (JSON.parse(linha.banco_json) as MetaDireta) : meta), aviso };
        await tx.updateTable("conta_pagamento").set({ banco_json: JSON.stringify(m) }).where("tenant_id", "=", s.tenantId).where("id", "=", id).execute();
      });
    }
    return c.json({ id, banco: banco.id, nome: banco.nome, via: "direto", ambiente: e.ambiente, capacidades: [...prov.capacidades], teste, aviso: aviso ?? null }, 201);
  });

  /** Testa de novo a conexão direta (o dono confere depois de trocar o certificado no banco). */
  /** Saldo disponível da conta direta, lido no banco na hora (só o dono vê). Banco sem consulta de saldo: 409. */
  rota("GET", "/v1/bancos/:id/saldo", { tela: "config_pagamentos" }, async (c) => {
    const s = c.get("sessao");
    soDonoBanco(s);
    const ct = await a.emTenant(s.tenantId, (tx) => contaDireta(a, bancoDireto, tx, s.tenantId, idDaRota(c)));
    if (!ct) throw naoEncontrado("Conta direta do banco");
    if (!ct.prov.saldo) throw new ErroApi(409, "sem_saldo", "Este banco não informa o saldo pela conexão direta.");
    try {
      return c.json({ saldo: await ct.prov.saldo(), em: a.agora() });
    } catch (err) {
      throw new ErroApi(503, "banco_recusou", `O banco não informou o saldo: ${err instanceof Error ? err.message : "erro"}`);
    }
  });

  rota("POST", "/v1/bancos/:id/conferir", { tela: "config_pagamentos" }, async (c) => {
    const s = c.get("sessao");
    soDonoBanco(s);
    const id = idDaRota(c);
    const ct = await a.emTenant(s.tenantId, (tx) => contaDireta(a, bancoDireto, tx, s.tenantId, id));
    if (!ct) throw naoEncontrado("Conta direta do banco");
    let situacao: "ok" | "erro" = "ok";
    let teste: string;
    try {
      teste = await ct.prov.testar();
    } catch (err) {
      situacao = "erro";
      teste = err instanceof Error ? err.message : "erro";
    }
    await a.emTenant(s.tenantId, (tx) => tx.updateTable("conta_pagamento").set({ banco_json: JSON.stringify({ ...ct.meta, situacao, testado_em: a.agora(), teste }), atualizado_em: a.agora() }).where("id", "=", ct.id).execute());
    return c.json({ situacao, teste });
  });

  /** Pix de R$ 1,00 pelo banco para o dono pagar e ver funcionando (spec 72 §9.2 passo 4). */
  rota("POST", "/v1/bancos/:id/testar", { tela: "config_pagamentos" }, async (c) => {
    const s = c.get("sessao");
    soDonoBanco(s);
    const contaId = idDaRota(c);
    const loja = lojaPara(s, c.req.query("loja"));
    const usa = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("pix_config").select("conta_banco_id").where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).executeTakeFirst());
    if (usa?.conta_banco_id !== contaId) throw new ErroApi(409, "outra_conta", "Esta loja usa outra conta de banco.");
    const { id, modo, r } = await criarCobranca(s.tenantId, loja, s.usuarioId, { tipo: "pix", valor: 100, descricao: "Teste do Gesthor (Pix pelo banco)", origem_tipo: "avulsa", canal: "caixa", forcarBanco: true });
    return c.json({ id, modo, tipo: "pix", valor: 100, status: "pendente", qr_code: r.qr_code, qr_base64: r.qr_base64, link: null }, 201);
  });

  rota("DELETE", "/v1/bancos/:id", { tela: "config_pagamentos" }, async (c) => {
    const s = c.get("sessao");
    soDonoBanco(s);
    const id = idDaRota(c);
    await a.emTenant(s.tenantId, async (tx) => {
      const n = await tx.updateTable("conta_pagamento").set({ apagado_em: a.agora(), atualizado_em: a.agora() }).where("tenant_id", "=", s.tenantId).where("id", "=", id).where("provedor", "in", ["next", PROVEDOR_DIRETO]).where("apagado_em", "is", null).executeTakeFirst();
      if (!Number(n.numUpdatedRows)) throw naoEncontrado("Conta do banco");
      await tx.updateTable("pix_config").set({ conta_banco_id: null, atualizado_em: a.agora() }).where("tenant_id", "=", s.tenantId).where("conta_banco_id", "=", id).execute();
      await tx.updateTable("pix_config").set({ conta_boleto_id: null, atualizado_em: a.agora() }).where("tenant_id", "=", s.tenantId).where("conta_boleto_id", "=", id).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "config_pagamentos", acao: "desconectar_banco", entidade: "conta_pagamento", entidadeId: id, depois: null });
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

  // ---------------- Smart POS (ConnectTEF): várias adquirentes, a loja conecta pela tela ----------------
  /** Referência do pareamento por QR: diz de qual empresa e loja é a maquininha que leu o código. */
  const refPareamento = (tenantId: string, loja: string) => `cx${tenantId.replace(/-/g, "")}${loja.replace(/-/g, "")}`;
  const doPareamento = (ref: string) => {
    const m = /^cx([0-9a-f]{32})([0-9a-f]{32})$/.exec(ref);
    const uuid = (h: string) => `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
    return m ? { tenantId: uuid(m[1]!), loja: uuid(m[2]!) } : null;
  };
  const semSmartPos = (): never => {
    throw new ErroApi(409, "sem_smartpos", "Maquininhas Smart POS ainda não estão liberadas para a sua empresa. Fale com o suporte.");
  };
  /** Grava a maquininha na loja (nome padrão com a adquirente); não mexe no nome que o dono já deu. */
  const guardarSmartPos = async (tx: Tx, tenantId: string, loja: string, pos: string, adquirente: string | null) => {
    const point = idSmartPos(pos);
    const ja = await tx.selectFrom("maquininha").select(["id", "apagado_em"]).where("tenant_id", "=", tenantId).where("point_id", "=", point).executeTakeFirst();
    if (ja) {
      if (ja.apagado_em) await tx.updateTable("maquininha").set({ apagado_em: null, loja_id: loja, atualizado_em: a.agora() }).where("id", "=", ja.id).execute();
      return false;
    }
    const n = (await tx.selectFrom("maquininha").select("id").where("tenant_id", "=", tenantId).where("loja_id", "=", loja).where("point_id", "like", "ctef_%").execute()).length;
    await tx.insertInto("maquininha").values({ id: uuidv7(), tenant_id: tenantId, loja_id: loja, point_id: point, nome: `Smart POS ${n + 1}${adquirente ? ` (${adquirente})` : ""}`.slice(0, 40), terminal_id: null, ...a.controle() }).execute();
    return true;
  };

  /** Situação: se a loja está conectada e as maquininhas dela (as da ConnectTEF e as já cadastradas aqui). */
  rota("GET", "/v1/pagamentos/smartpos", { tela: "config_pagamentos" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaPara(s, c.req.query("loja"));
    const local = await a.emTenant(s.tenantId, async (tx) => ({
      doc: await docDa(tx, s.tenantId),
      lista: await tx.selectFrom("maquininha").select(["point_id", "nome", "terminal_id"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("point_id", "like", "ctef_%").where("apagado_em", "is", null).orderBy("nome").execute(),
      caixas: await tx.selectFrom("terminal").select(["id", "nome"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("ativo", "=", 1).where("apagado_em", "is", null).orderBy("nome").execute(),
    }));
    const ctefT = ctefDe(s.tenantId);
    if (!ctefT) return c.json({ disponivel: false, conectada: false, maquininhas: [], caixas: local.caixas, teste: false });
    let remotas: { smartposId: string; adquirente?: string }[] = [];
    let conectada = false;
    try {
      remotas = (await ctefT.listarSmartPos(local.doc)).smartpos ?? [];
      conectada = true;
    } catch (err) {
      // empresa ainda não cadastrada: a homologação responde 404; a produção, 400 DOCUMENTO_CLIENTE_INVALIDO
      const naoCadastrada = err instanceof ErroConnectTef && (err.status === 404 || /CLIENTE_NAO_ENCONTRADO|DOCUMENTO_CLIENTE_INVALIDO/.test(err.codigo));
      if (!naoCadastrada) erroCtef(err);
    }
    // as que a ConnectTEF já conhece entram sozinhas na lista da loja
    if (remotas.length) await a.emTenant(s.tenantId, async (tx) => { for (const p of remotas) await guardarSmartPos(tx, s.tenantId, loja, p.smartposId, p.adquirente ?? null); });
    const lista = remotas.length ? await a.emTenant(s.tenantId, (tx) => tx.selectFrom("maquininha").select(["point_id", "nome", "terminal_id"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("point_id", "like", "ctef_%").where("apagado_em", "is", null).orderBy("nome").execute()) : local.lista;
    const cobrancaSp = cobSmart?.ligada ? { ...(await cobSmart.situacao(s.tenantId, await emailDono(s.tenantId))), em_uso: await smartposEmUso(s.tenantId) } : null;
    return c.json({
      disponivel: true,
      conectada,
      cobranca: cobrancaSp,
      teste: !!docFixo(s.tenantId),
      maquininhas: lista.map((m) => ({ ...m, smartpos_id: smartPosDoId(m.point_id), adquirente: remotas.find((p) => idSmartPos(p.smartposId) === m.point_id)?.adquirente ?? null, ativa: remotas.some((p) => idSmartPos(p.smartposId) === m.point_id) })),
      caixas: local.caixas,
    });
  });

  /** Conectar: cadastra a empresa (CNPJ) como cliente na ConnectTEF. Só o dono; idempotente. */
  rota("POST", "/v1/pagamentos/smartpos/conectar", { tela: "config_pagamentos" }, async (c) => {
    const s = c.get("sessao");
    if (!s.acesso.dono) throw new ErroApi(403, "so_dono", "Só o dono conecta as maquininhas.");
    const ctefT = ctefDe(s.tenantId) ?? semSmartPos();
    const emp = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("tenant").select(["documento", "nome"]).where("id", "=", s.tenantId).executeTakeFirst());
    const doc = (emp?.documento ?? "").replace(/\D/g, "");
    if (!docFixo(s.tenantId) && doc.length !== 14 && doc.length !== 11) throw new ErroApi(422, "sem_documento", "Cadastre o CNPJ da empresa antes de conectar.");
    if (!docFixo(s.tenantId)) {
      await ctefT.cadastrarCliente(doc, emp?.nome ?? "Empresa").catch((err) => {
        // já cadastrada: segue
        if (err instanceof ErroConnectTef && (err.status === 409 || /JA_|EXIST/i.test(err.codigo))) return null;
        return erroCtef(err);
      });
    }
    await a.emTenant(s.tenantId, (tx) => auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "config_pagamentos", acao: "conectar_smartpos", entidade: "tenant", entidadeId: s.tenantId, depois: { documento: doc } }));
    return c.json({ conectada: true });
  });

  /** QR de pareamento: a maquininha lê e passa a aparecer na loja (aviso smartpos.identificado). */
  rota("POST", "/v1/pagamentos/smartpos/qrcode", { tela: "config_pagamentos" }, async (c) => {
    const s = c.get("sessao");
    if (!s.acesso.dono) throw new ErroApi(403, "so_dono", "Só o dono conecta as maquininhas.");
    const ctefT = ctefDe(s.tenantId) ?? semSmartPos();
    const e = await corpo(c, z.object({ loja: z.uuid().optional() }));
    const loja = lojaPara(s, e.loja);
    // cada Smart POS é uma assinatura de R$ 45/mês: paga antes de parear a próxima (spec 81 item 19)
    if (cobSmart?.ligada && !(await cobSmart.podeParear(s.tenantId, await smartposEmUso(s.tenantId)))) {
      const sit = await cobSmart.situacao(s.tenantId, await emailDono(s.tenantId));
      throw new ErroApi(409, "smartpos_sem_assinatura", "Cada maquininha Smart POS custa R$ 45 por mês. Pague a próxima para conectar.", { link: sit.link, pagas: sit.pagas });
    }
    const doc = await a.emTenant(s.tenantId, (tx) => docDa(tx, s.tenantId));
    const r = await ctefT.qrcode({ documento: doc, referencia: refPareamento(s.tenantId, loja) }).catch(erroCtef);
    return c.json({ qr_code: r.qrCode, expira_em: r.expiresAt ?? null });
  });

  /**
   * Pedido de liberação do aplicativo na maquininha: cada adquirente exige uma solicitação feita pela Rangel Tech no
   * portal da ConnectTEF. O pedido chega ao suporte por e-mail; quando a maquininha lê o QR, ela aparece sozinha.
   */
  rota("POST", "/v1/pagamentos/smartpos/liberacao", { tela: "config_pagamentos" }, async (c) => {
    const s = c.get("sessao");
    if (!s.acesso.dono) throw new ErroApi(403, "so_dono", "Só o dono pede a liberação das maquininhas.");
    const ctefT = ctefDe(s.tenantId) ?? semSmartPos();
    const e = await corpo(c, z.object({ loja: z.uuid().optional(), adquirente: z.string().trim().min(2).max(40), modelo: z.string().trim().max(40).default(""), quantidade: z.number().int().min(1).max(200).default(1), contato: z.string().trim().max(80).default("") }));
    const loja = lojaPara(s, e.loja);
    const emp = await a.emTenant(s.tenantId, async (tx) => {
      const t = await tx.selectFrom("tenant").select(["nome", "documento"]).where("id", "=", s.tenantId).executeTakeFirst();
      const l = await tx.selectFrom("loja").select("nome").where("tenant_id", "=", s.tenantId).where("id", "=", loja).executeTakeFirst();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "config_pagamentos", acao: "liberacao_smartpos", entidade: "loja", entidadeId: loja, depois: { adquirente: e.adquirente, modelo: e.modelo, quantidade: e.quantidade } });
      return { nome: t?.nome ?? "", documento: t?.documento ?? "", loja: l?.nome ?? "" };
    });
    if (correio)
      enviarEmSegundoPlano(correio, {
        para: process.env.CAIXAI_SUPORTE_EMAIL ?? "comercial@rangeltech.net",
        loja: "Gesthor",
        assunto: `Liberar Smart POS: ${emp.nome} (${e.adquirente})`,
        titulo: "Pedido de liberação de Smart POS",
        linhas: [`Empresa: ${emp.nome} · CNPJ ${emp.documento}`, `Loja: ${emp.loja}`, `Adquirente: ${e.adquirente}${e.modelo ? ` · modelo ${e.modelo}` : ""} · ${e.quantidade} maquininha(s)`, `Contato: ${e.contato || "-"}`, "Abrir o cliente no Portal ConnectTEF > Ativar SmartPOS e pedir a liberação do aplicativo."],
      });
    return c.json({ pedido: true });
  });

  /** Tira a maquininha da loja (ela continua na ConnectTEF; volta se for listada de novo). */
  rota("DELETE", "/v1/pagamentos/maquininhas/:point", { tela: "config_pagamentos" }, async (c) => {
    const s = c.get("sessao");
    if (!s.acesso.dono) throw new ErroApi(403, "so_dono", "Só o dono organiza as maquininhas.");
    const point = c.req.param("point") ?? "";
    await a.emTenant(s.tenantId, async (tx) => {
      const m = await tx.selectFrom("maquininha").select(["id", "loja_id"]).where("tenant_id", "=", s.tenantId).where("point_id", "=", point).where("apagado_em", "is", null).executeTakeFirst();
      if (!m) throw naoEncontrado("Maquininha");
      exigirTela(s.acesso, "config_pagamentos", m.loja_id);
      await tx.updateTable("maquininha").set({ apagado_em: a.agora(), terminal_id: null, atualizado_em: a.agora() }).where("id", "=", m.id).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "config_pagamentos", acao: "remover_maquininha", entidade: "maquininha", entidadeId: m.id, antes: { point } });
    });
    // tirou uma Smart POS: cancela uma assinatura que sobrou (vale até o fim do mês pago) (spec 81 item 21)
    if (point.startsWith("ctef_") && cobSmart?.ligada) await cobSmart.aoRemover(s.tenantId, await smartposEmUso(s.tenantId));
    return c.body(null, 204);
  });

  /** Estorno no Smart POS de uma cobrança paga lá (a maquininha conclui e o aviso fecha). */
  rota("POST", "/v1/cobrancas/:id/estornar", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const ctefT = ctefDe(s.tenantId) ?? semSmartPos();
    if (!(["pdv", "contas_receber", "pedidos"] as const).some((t) => podeAcessar(s.acesso, t))) throw new ErroApi(403, "sem_tela", "Você não tem acesso a cobranças.");
    const ref = randomUUID();
    await a.emTenant(s.tenantId, async (tx) => {
      const cb = await tx.selectFrom("cobranca").selectAll().where("tenant_id", "=", s.tenantId).where("id", "=", id).executeTakeFirst();
      if (!cb) throw naoEncontrado("Cobrança");
      if (cb.modo !== "connecttef" || !cb.autorizacao_json || (cb.status !== "pago" && cb.status !== "estorno_falhou")) throw new ErroApi(409, "sem_estorno", "Só dá para estornar na maquininha um pagamento aprovado nela.");
      const au = (typeof cb.autorizacao_json === "string" ? JSON.parse(cb.autorizacao_json) : cb.autorizacao_json) as AutorizacaoSmartPos & { smartposId: string; valor: number };
      await ctefT.estornar({ referencia: ref, documento: await docDa(tx, s.tenantId), smartposId: au.smartposId, valorCentavos: au.valor ?? cb.valor, autorizacao: au }).catch(erroCtef);
      await tx.updateTable("cobranca").set({ status: "estornando", motivo: null, atualizado_em: a.agora() }).where("id", "=", id).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "pdv", acao: "estorno_smartpos", entidade: "cobranca", entidadeId: id, depois: { valor: cb.valor } });
    });
    // o aviso do estorno chega com a referência do estorno: o índice aponta para a cobrança
    await a.semTenant((tx) => tx.insertInto("cobranca_indice").values({ id: uuidv7(), token: `ctefe_${ref}`, tenant_id: s.tenantId, cobranca_id: id, criado_em: a.agora() }).execute());
    return c.json({ status: "estornando" });
  });

  /** Aviso da ConnectTEF: responde na hora e processa depois (a ConnectTEF espera 2xx em 1 a 2 s). */
  const tokenOk = (recebido: string | undefined) => {
    const esperado = ctefOp?.webhookToken;
    if (!esperado || !recebido) return false;
    const x = Buffer.from(recebido.replace(/^Bearer\s+/i, "")), y = Buffer.from(esperado);
    return x.length === y.length && timingSafeEqual(x, y);
  };
  async function processarEventoCtef(ev: EventoConnectTef) {
    const d = ev.dados ?? ({} as EventoConnectTef["dados"]);
    if (ev.tipo === "smartpos.identificado") {
      const alvo = doPareamento(String(d.referencia ?? ""));
      if (!alvo || !d.smartposId) return;
      const loja = await a.emTenant(alvo.tenantId, (tx) => tx.selectFrom("loja").select("id").where("tenant_id", "=", alvo.tenantId).where("id", "=", alvo.loja).executeTakeFirst());
      if (loja) await a.emTenant(alvo.tenantId, (tx) => guardarSmartPos(tx, alvo.tenantId, alvo.loja, d.smartposId!, (d as { adquirente?: string }).adquirente ?? null));
      return;
    }
    const ref = String(d.referencia ?? "").toLowerCase();
    if (!/^[0-9a-f-]{36}$/.test(ref)) return;
    const estorno = ev.tipo.startsWith("estorno.");
    const ix = await a.semTenant((tx) => tx.selectFrom("cobranca_indice").select(["tenant_id", "cobranca_id"]).where("token", "=", `${estorno ? "ctefe" : "ctefp"}_${ref}`).executeTakeFirst());
    if (!ix) {
      console.warn(`connecttef: ${ev.tipo} sem cobrança para a referência`);
      return;
    }
    await a.emTenant(ix.tenant_id, async (tx) => {
      const cb = await tx.selectFrom("cobranca").select(["id", "status", "valor", "modo", "autorizacao_json"]).where("tenant_id", "=", ix.tenant_id).where("id", "=", ix.cobranca_id).executeTakeFirst();
      if (!cb || cb.modo !== "connecttef") return;
      const antes = (typeof cb.autorizacao_json === "string" ? JSON.parse(cb.autorizacao_json) : (cb.autorizacao_json ?? {})) as { smartposId?: string };
      const operador = d.resultadoSmartPOS?.mensagemOperador ?? null;
      if (ev.tipo === "pagamento.aprovado") {
        const au = { ...d.autorizacao, smartposId: d.smartposId ?? antes.smartposId ?? null, valor: d.valorCentavos ?? cb.valor, bandeira: d.bandeiraCartao ?? null, forma: d.formaPagamento ?? null, parcelas: d.parcelas ?? null };
        await tx.updateTable("cobranca").set({ autorizacao_json: JSON.stringify(au), atualizado_em: a.agora() }).where("id", "=", cb.id).execute();
        if (cb.status === "pendente" && (d.valorCentavos ?? cb.valor) >= cb.valor) await marcarPago(tx, ix.tenant_id, cb.id, { forma: formaDoSmartPos(d), valor: d.valorCentavos ?? cb.valor });
        // aprovado depois de cancelado aqui: fica marcado para o operador estornar na maquininha
        else if (cb.status === "cancelado") await tx.updateTable("cobranca").set({ status: "pago", pago_em: a.agora(), motivo: "Aprovado na maquininha depois de cancelado no sistema: estorne se a venda não seguiu.", atualizado_em: a.agora() }).where("id", "=", cb.id).execute();
      } else if (ev.tipo === "pagamento.recusado") {
        await tx.updateTable("cobranca").set({ status: "cancelado", motivo: operador ?? "Pagamento recusado na maquininha.", atualizado_em: a.agora() }).where("id", "=", cb.id).where("status", "=", "pendente").execute();
      } else if (ev.tipo === "estorno.aprovado") {
        await tx.updateTable("cobranca").set({ status: "estornado", motivo: null, atualizado_em: a.agora() }).where("id", "=", cb.id).execute();
      } else if (ev.tipo === "estorno.falhou") {
        await tx.updateTable("cobranca").set({ status: "estorno_falhou", motivo: operador ?? "O estorno não foi concluído na maquininha.", atualizado_em: a.agora() }).where("id", "=", cb.id).execute();
      }
    });
  }
  /** Eventos já processados (a ConnectTEF reenvia; o X-ConnectTEF-Event-Id identifica). */
  const eventosVistos = new Map<string, number>();
  rota("POST", "/v1/webhooks/connecttef", { publica: true }, async (c) => {
    if (!ctef || !tokenOk(c.req.header("authorization"))) return c.json({ erro: "nao_autorizado" }, 401);
    const ev = (await c.req.json().catch(() => null)) as EventoConnectTef | null;
    if (!ev?.tipo) return c.body(null, 200);
    const idEv = c.req.header("x-connecttef-event-id") ?? ev.id ?? "";
    if (idEv && eventosVistos.has(idEv)) return c.body(null, 200);
    if (idEv) {
      eventosVistos.set(idEv, a.agora());
      if (eventosVistos.size > 5000) for (const k of [...eventosVistos.keys()].slice(0, 1000)) eventosVistos.delete(k);
    }
    // a ConnectTEF quer resposta rápida: processa logo depois (cada passo é idempotente pelo status da cobrança)
    const p = processarEventoCtef(ev).catch((err) => {
      if (idEv) eventosVistos.delete(idEv);
      console.error("connecttef webhook:", err instanceof Error ? err.message : err);
    });
    if (c.req.header("x-caixai-sincrono") === "1") await p;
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
    /**
     * Boleto pelo Mercado Pago de um título a receber (spec 73 §9.2), para a loja sem banco integrado. Devolve null se a
     * loja não tem conta Mercado Pago (aí a emissão segue o caminho do banco). A baixa vem pelo aviso do MP.
     */
    async boletoMercadoPago(tenantId: string, usuarioId: string, tituloId: string) {
      const prep = await a.emTenant(tenantId, async (tx) => {
        const t = await tx.selectFrom("titulo_receber").selectAll().where("tenant_id", "=", tenantId).where("id", "=", tituloId).executeTakeFirst();
        if (!t) throw naoEncontrado("Título");
        const conta = await contaDa(tx, tenantId, t.loja_id);
        if (!conta) return null;
        if (t.status === "pago") throw new ErroApi(409, "ja_pago", "Este título já está pago.");
        if (t.boleto_status === "emitido") throw new ErroApi(409, "ja_emitido", "O boleto deste título já foi emitido.");
        const cl = await tx.selectFrom("cliente").select(["nome", "documento", "email", "endereco_json"]).where("tenant_id", "=", tenantId).where("id", "=", t.cliente_id).executeTakeFirst();
        const e = (cl?.endereco_json ? (typeof cl.endereco_json === "string" ? JSON.parse(cl.endereco_json) : cl.endereco_json) : {}) as Record<string, string | undefined>;
        const pagador = { nome: cl?.nome ?? "", documento: cl?.documento ?? "", email: cl?.email ?? null, cep: e.cep ?? "", logradouro: e.logradouro ?? "", numero: e.numero ?? "", bairro: e.bairro ?? "", cidade: e.municipio ?? "", uf: e.uf ?? "" };
        const falta = faltaPagadorBoleto(pagador);
        if (falta.length) throw new ErroApi(422, "cliente_incompleto", `Para registrar o boleto, complete no cadastro do cliente: ${falta.join(", ")}.`, { falta, cliente_id: t.cliente_id });
        const pagas = await tx.selectFrom("baixa").select("valor").where("tenant_id", "=", tenantId).where("titulo_id", "=", tituloId).execute();
        const saldo = t.valor - pagas.reduce((s2, b) => s2 + b.valor, 0);
        if (saldo <= 0) throw new ErroApi(409, "ja_pago", "Este título já está pago.");
        return { t, conta, pagador, saldo };
      });
      if (!prep) return null;
      if (!o?.urlPublica) throw new ErroApi(503, "sem_aviso", "O endereço público do servidor não está configurado.");
      const id = uuidv7();
      const tokenCob = randomBytes(18).toString("base64url");
      const aviso = `${o.urlPublica.replace(/\/$/, "")}/v1/webhooks/mercadopago?c=${tokenCob}`;
      const descricao = `Parcela ${prep.t.parcela}/${prep.t.parcelas}`;
      const taxa = taxaDe(prep.conta, prep.saldo);
      // vencido não registra boleto: vence em 3 dias
      const hojeBr = new Date(a.agora() - 3 * 3_600_000).toISOString().slice(0, 10);
      const vencimento = prep.t.vencimento >= hojeBr ? prep.t.vencimento : new Date(a.agora() - 3 * 3_600_000 + 3 * 86_400_000).toISOString().slice(0, 10);
      const r = await criarBoleto({ token: prep.conta.token, valor: prep.saldo, descricao, referencia: id, aviso, vencimento, pagador: prep.pagador, ...(taxa ? { taxa } : {}), ...(f ? { fetch: f } : {}) }).catch(erroMp);
      await a.emTenant(tenantId, async (tx) => {
        await tx
          .insertInto("cobranca")
          .values({ id, tenant_id: tenantId, loja_id: prep.t.loja_id, tipo: "boleto", modo: "mercadopago", valor: prep.saldo, descricao, origem_tipo: "titulo", origem_id: tituloId, cliente_id: prep.t.cliente_id, status: "pendente", provedor_id: r.id, qr_code: null, qr_base64: null, link: r.link, token: tokenCob, pago_em: null, usuario_id: usuarioId, momento: a.agora(), conta_pagamento_id: prep.conta.contaPagamentoId, ...a.controle() })
          .execute();
        const ctl = a.controle();
        await tx
          .updateTable("titulo_receber")
          .set({ forma: "boleto", boleto_status: "emitido", boleto_ref: `mp:${r.id}`, boleto_linha: r.linha, boleto_codbarras: r.codigo_barras, boleto_url: r.link, boleto_emitido_em: a.agora(), atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc })
          .where("id", "=", tituloId)
          .execute();
        await auditar(a, tx, { tenantId, usuarioId, lojaId: prep.t.loja_id, tela: "contas_receber", acao: "emitir_boleto_mp", entidade: "titulo_receber", entidadeId: tituloId, depois: { pagamento: r.id } });
      });
      await a.semTenant((tx) => tx.insertInto("cobranca_indice").values({ id: uuidv7(), token: tokenCob, tenant_id: tenantId, cobranca_id: id, criado_em: a.agora() }).execute());
      return { titulo_id: tituloId, nosso_numero: `mp:${r.id}`, linha_digitavel: r.linha, url: r.link, pdf: false, provedor: "mercadopago" as const };
    },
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
    /**
     * Roda a cada minuto: confere no banco os Pix "Meu banco" pendentes das últimas 3 horas (o caixa consulta sozinho,
     * mas o delivery, a loja online e as cobranças sem ninguém olhando dependem disto). spec 72 §4.
     */
    async conferirPixBancoPendentes() {
      if (!bancoOp && !bancoDireto) return 0;
      const desde = a.agora() - 3 * 3_600_000;
      const ts = await a.semTenant((tx) => tx.selectFrom("cobranca_indice").select("tenant_id").where("criado_em", ">=", desde).groupBy("tenant_id").execute());
      let n = 0;
      for (const t of ts) {
        n += await a
          .emTenant(t.tenant_id, async (tx) => {
            const pend = await tx.selectFrom("cobranca").select(["id", "loja_id", "provedor_id", "valor"]).where("tenant_id", "=", t.tenant_id).where("modo", "=", "banco").where("status", "=", "pendente").where("momento", ">=", desde).limit(200).execute();
            let k = 0;
            for (const cb of pend) if ((await conferirPixBanco(tx, t.tenant_id, cb)) === "pago") k++;
            return k;
          })
          .catch(() => 0);
      }
      return n;
    },
    /** Pedido online não pago no prazo: cancela o Pix pendente (o estoque reservado volta quando o pedido cai). */
    async cancelarCobrancasDoPedido(tx: Tx, tenantId: string, pedidoId: string) {
      await tx.updateTable("cobranca").set({ status: "expirado", atualizado_em: a.agora() }).where("tenant_id", "=", tenantId).where("origem_tipo", "=", "pedido").where("origem_id", "=", pedidoId).where("status", "=", "pendente").execute();
    },
    /** Link de pagamento para o atendente (null no modo teste: lá não sai link de verdade). */
    /** Pix com QR para mandar na conversa do atendimento (spec 88 §5.2). null quando a loja não tem Pix que sirva aqui. */
    async pixDaConversa(tenantId: string, loja: string, usuarioId: string, valor: number, descricao: string, origem: { tipo: string; id: string }, clienteId: string | null) {
      try {
        const { r } = await criarCobranca(tenantId, loja, usuarioId, { canal: "links", tipo: "pix", valor, descricao, origem_tipo: origem.tipo, origem_id: origem.id, ...(clienteId ? { cliente_id: clienteId } : {}), semAviso: true });
        return r.qr_code ? { copia_e_cola: r.qr_code, qr_base64: r.qr_base64 } : null;
      } catch {
        return null;
      }
    },
    async linkPagamento(tenantId: string, loja: string, usuarioId: string, valor: number, descricao: string, origem: { tipo: string; id: string }, clienteId: string | null, semAviso = false) {
      // sem conta escolhida não gera cobrança de teste (a loja só registra): devolve null
      const ok = await a.emTenant(tenantId, (tx) => tokenDa(tx, tenantId, loja));
      if (!ok) return null;
      const { modo, r } = await criarCobranca(tenantId, loja, usuarioId, { canal: "links", tipo: "link", valor, descricao, origem_tipo: origem.tipo, origem_id: origem.id, ...(clienteId ? { cliente_id: clienteId } : {}), semAviso });
      return modo === "mercadopago" ? r.link : null;
    },
  };
}
