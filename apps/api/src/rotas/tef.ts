/**
 * TEF com pinpad (spec 88 §2): a sessão de cada transação. O PDV inicia, lê o estado a cada instante (mensagem, pergunta,
 * QR Code), responde as perguntas e, aprovada, confirma depois de gravar a venda e a nota (ou desfaz). Tudo é gravado
 * em tef_transacao a cada passo; aprovada sem confirmação trava a próxima venda até resolver (nunca cobrar de novo no
 * escuro). O motor de cada TEF vem de uma fábrica: a nuvem tem o simulador e o ControlPay; o app instalado injeta os de
 * DLL e de troca de arquivos.
 */
import { STATUS_FINAL_TEF, uuidv7, type MotivoDesfazer, type PedidoTef, type PerguntaTef, type ResultadoTef, type StatusTef } from "@caixai/core";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { Contexto, Sessao } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { cifrar, decifrar } from "../servicos/cofre.js";
import { auditar } from "../servicos/empresa.js";
import { motorSimulado, type FabricaMotorTef, type MotorTef } from "../servicos/tef.js";

export const PROVEDORES_CONFIG = ["simulador", "paygo_api", "paygo_dll", "sitef_dll", "tef_dial"] as const;

interface Estado {
  status: StatusTef;
  mensagem: string;
  pergunta: PerguntaTef | null;
  qrcode: string | null;
  responder: ((r: string | null) => void) | null;
  cancelar: boolean;
  log: string[];
  resultado: ResultadoTef | null;
}

export interface OpcoesTef {
  /** Motores por provedor (o app instalado acrescenta paygo_dll, sitef_dll e tef_dial). */
  fabricas?: Partial<Record<(typeof PROVEDORES_CONFIG)[number], FabricaMotorTef>>;
  /** Chave para cifrar os segredos (chave ControlPay, senha técnica). */
  chave?: Uint8Array | null;
  /** Tempo de cada passo do simulador (testes usam 0). */
  passoSimuladorMs?: number;
  /** Sem resposta do operador por este tempo: a pergunta é cancelada. */
  tempoPerguntaMs?: number;
}

export function registrarTef({ a, rota, corpo, idDaRota, terminalLocal }: Contexto, o: OpcoesTef = {}) {
  const fabricas: OpcoesTef["fabricas"] = { simulador: () => motorSimulado({ passoMs: o.passoSimuladorMs ?? 400 }), ...o.fabricas };
  const estados = new Map<string, Estado>();
  const motores = new Map<string, MotorTef>();
  const tempoPergunta = o.tempoPerguntaMs ?? 5 * 60_000;

  const lojaDe = (s: Sessao, pedida: string | undefined) => {
    const l = pedida ?? (s.acesso.lojas.length === 1 ? s.acesso.lojas[0] : undefined);
    if (!l) throw new ErroApi(422, "escolher_loja", "Escolha a loja.");
    if (!s.acesso.dono && !s.acesso.lojas.includes(l)) throw new ErroApi(403, "loja_sem_acesso", "Sem acesso a esta loja.");
    return l;
  };

  /** Config do caixa (se houver) ou da loja. */
  async function configDe(tenantId: string, loja: string, terminal: string | null) {
    return a.emTenant(tenantId, async (tx) => {
      const todas = await tx.selectFrom("tef_config").selectAll().where("tenant_id", "=", tenantId).where("loja_id", "=", loja).where("apagado_em", "is", null).execute();
      return todas.find((x) => terminal && x.terminal_id === terminal) ?? todas.find((x) => !x.terminal_id) ?? null;
    });
  }

  function motorDa(cfg: { id: string; provedor: string; ambiente: string; parametros_json: string | null; segredos_cifrados: string | null; atualizado_em?: number }) {
    const chaveCache = `${cfg.id}:${cfg.atualizado_em ?? 0}`;
    const ja = motores.get(chaveCache);
    if (ja) return ja;
    const fab = fabricas?.[cfg.provedor as (typeof PROVEDORES_CONFIG)[number]];
    if (!fab) throw new ErroApi(409, "tef_so_no_app", cfg.provedor === "paygo_api" ? "O TEF pela internet (ControlPay) ainda não está ligado neste servidor." : "Este TEF funciona só no app instalado do caixa (ele fala com o pinpad do computador).");
    const segredos = cfg.segredos_cifrados && o.chave ? (JSON.parse(decifrar(o.chave, cfg.segredos_cifrados).toString("utf8")) as Record<string, string>) : {};
    const m = fab({ provedor: cfg.provedor, ambiente: cfg.ambiente as "homologacao" | "producao", parametros: cfg.parametros_json ? JSON.parse(cfg.parametros_json) : {}, segredos });
    motores.set(chaveCache, m);
    return m;
  }

  // ---------------- configuração (Configurações > Pagamentos > Pinpad) ----------------
  rota("GET", "/v1/tef/config", { telas: ["pdv", "totem"] }, async (c) => {
    const s = c.get("sessao");
    const l = lojaDe(s, c.req.query("loja"));
    const cfg = await configDe(s.tenantId, l, terminalLocal() ?? c.req.query("terminal") ?? null);
    const disponiveis = PROVEDORES_CONFIG.filter((p) => fabricas?.[p]);
    return c.json({
      config: cfg ? { id: cfg.id, terminal_id: cfg.terminal_id, provedor: cfg.provedor, ambiente: cfg.ambiente, parametros: cfg.parametros_json ? JSON.parse(cfg.parametros_json) : {}, tem_segredos: !!cfg.segredos_cifrados, parcelas_max: cfg.parcelas_max, ativo: cfg.ativo === 1 } : null,
      disponiveis,
      instalado: !!terminalLocal(),
    });
  });

  rota("PUT", "/v1/tef/config", { tela: "config_pagamentos" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(
      c,
      z.object({
        loja_id: z.uuid().optional(),
        terminal_id: z.uuid().nullable().default(null),
        provedor: z.enum(PROVEDORES_CONFIG),
        ambiente: z.enum(["homologacao", "producao"]).default("homologacao"),
        parametros: z.record(z.string().max(40), z.string().max(300)).default({}),
        segredos: z.record(z.string().max(40), z.string().max(300)).optional(),
        parcelas_max: z.number().int().min(1).max(24).nullable().default(12),
        ativo: z.boolean().default(true),
      }),
    );
    const l = lojaDe(s, e.loja_id);
    if (e.provedor === "simulador" && e.ambiente !== "homologacao") throw new ErroApi(422, "simulador_producao", "O simulador só funciona em homologação (não cobra de verdade).");
    if (e.segredos && Object.keys(e.segredos).length && !o.chave) throw new ErroApi(503, "sem_cofre", "Este servidor não guarda segredos. Fale com o suporte.");
    await a.emTenant(s.tenantId, async (tx) => {
      const ja = await tx.selectFrom("tef_config").select(["id", "segredos_cifrados"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", l).where((w) => (e.terminal_id ? w("terminal_id", "=", e.terminal_id) : w("terminal_id", "is", null))).where("apagado_em", "is", null).executeTakeFirst();
      const segredos = e.segredos && Object.keys(e.segredos).length ? cifrar(o.chave!, JSON.stringify(e.segredos)) : (ja?.segredos_cifrados ?? null);
      const v = { provedor: e.provedor, ambiente: e.ambiente, parametros_json: JSON.stringify(e.parametros), segredos_cifrados: segredos, formas_json: null, parcelas_max: e.parcelas_max, ativo: e.ativo ? 1 : 0 };
      const ctl = a.controle();
      if (ja) await tx.updateTable("tef_config").set({ ...v, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", ja.id).execute();
      else await tx.insertInto("tef_config").values({ id: uuidv7(), tenant_id: s.tenantId, loja_id: l, terminal_id: e.terminal_id, ...v, ...ctl }).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "config_pagamentos", acao: "tef_config", entidade: "loja", entidadeId: l, depois: { provedor: e.provedor, ambiente: e.ambiente, terminal: e.terminal_id } });
    });
    return c.json({ ok: true });
  });

  // ---------------- transação ----------------
  const visao = (id: string, linha: { status: string; mensagem: string | null; valor: number | null; forma: string | null; nsu: string | null; autorizacao: string | null; bandeira: string | null; comprovante_cliente: string | null; comprovante_loja: string | null; comprovante_reduzido: string | null; operacao: string; provedor: string }) => {
    const e = estados.get(id);
    return {
      id,
      status: e?.status ?? linha.status,
      mensagem: e?.mensagem ?? linha.mensagem,
      pergunta: e?.pergunta ?? null,
      qrcode: e?.qrcode ?? null,
      operacao: linha.operacao,
      provedor: linha.provedor,
      valor: linha.valor,
      forma: e?.resultado?.forma ?? linha.forma,
      nsu: linha.nsu,
      autorizacao: linha.autorizacao,
      bandeira: linha.bandeira,
      comprovantes: { cliente: linha.comprovante_cliente, loja: linha.comprovante_loja, reduzido: linha.comprovante_reduzido },
    };
  };

  async function gravar(tenantId: string, id: string, v: Record<string, unknown>) {
    const ctl = a.controle();
    await a.emTenant(tenantId, (tx) => tx.updateTable("tef_transacao").set({ ...(v as object), atualizado_em: ctl.atualizado_em, versao: ctl.versao, sinc: ctl.sinc }).where("tenant_id", "=", tenantId).where("id", "=", id).execute());
  }

  rota("POST", "/v1/tef/transacoes", { telas: ["pdv", "totem"] }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(
      c,
      z.object({
        loja_id: z.uuid().optional(),
        operacao: z.enum(["venda", "cancelamento", "administrativa", "instalacao"]).default("venda"),
        valor: z.number().int().min(1).max(100_000_000).optional(),
        forma: z.enum(["credito", "debito", "voucher", "pix", "qualquer"]).default("qualquer"),
        parcelas: z.number().int().min(1).max(24).default(1),
        original: z.object({ nsu: z.string().max(40), data: z.string().max(14), valor: z.number().int(), autorizacao: z.string().max(40).nullable().optional(), rede: z.string().max(40).nullable().optional() }).optional(),
        roteiro_passo: z.string().max(20).optional(),
        /** estorno pela tela Vendas: a venda que está sendo estornada */
        venda_id: z.uuid().optional(),
      }),
    );
    const l = lojaDe(s, e.loja_id);
    if (e.operacao !== "administrativa" && e.operacao !== "instalacao" && !e.valor) throw new ErroApi(422, "valor", "Informe o valor.");
    const terminal = terminalLocal() ?? s.terminalId ?? null;
    const cfg = await configDe(s.tenantId, l, terminal);
    if (!cfg || cfg.ativo !== 1) throw new ErroApi(409, "tef_sem_config", "Este caixa ainda não tem pinpad (TEF) configurado.");
    if (e.parcelas > (cfg.parcelas_max ?? 12)) throw new ErroApi(422, "parcelas", `Esta loja parcela em até ${cfg.parcelas_max}x.`);
    // aprovada sem confirmar trava a próxima venda: resolver antes (confirmar ou desfazer)
    const pend = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("tef_transacao").select(["id", "valor"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", l).where("status", "=", "aprovada").where((w) => (terminal ? w("terminal_id", "=", terminal) : w("terminal_id", "is", null))).executeTakeFirst());
    if (pend && e.operacao !== "administrativa" && e.operacao !== "instalacao") throw new ErroApi(409, "tef_pendente", "Há um pagamento no cartão aprovado e ainda não confirmado neste caixa. Confirme ou desfaça antes de passar outro.", { id: pend.id });
    const motor = motorDa(cfg);
    const id = uuidv7();
    const agora = a.agora();
    await a.emTenant(s.tenantId, (tx) =>
      tx
        .insertInto("tef_transacao")
        .values({ id, tenant_id: s.tenantId, loja_id: l, terminal_id: terminal, usuario_id: s.usuarioId, provedor: cfg.provedor, ambiente: cfg.ambiente, operacao: e.operacao, valor: e.valor ?? null, forma: e.forma, parcelas: e.parcelas, status: "andamento", mensagem: "Iniciando", venda_id: e.venda_id ?? null, nota_id: null, nsu: null, nsu_host: null, autorizacao: null, bandeira: null, rede: null, comprovante_cliente: null, comprovante_loja: null, comprovante_reduzido: null, confirmacao_json: null, log_json: null, roteiro_passo: e.roteiro_passo ?? null, momento: agora, finalizada_em: null, ...a.controle() })
        .execute(),
    );
    const est: Estado = { status: "andamento", mensagem: "Iniciando", pergunta: null, qrcode: null, responder: null, cancelar: false, log: [], resultado: null };
    estados.set(id, est);
    const pedido: PedidoTef = { operacao: e.operacao, ...(e.valor ? { valor: e.valor } : {}), forma: e.forma, parcelas: e.parcelas, referencia: id, ...(e.original ? { original: { ...e.original, autorizacao: e.original.autorizacao ?? null, rede: e.original.rede ?? null } } : {}) };
    // roda fora da requisição: o PDV acompanha pelo GET
    void (async () => {
      try {
        const r = await motor.iniciar(pedido, {
          mostrar: (t) => ((est.mensagem = t), est.log.push(`msg: ${t}`)),
          qrcode: (t) => ((est.qrcode = t), est.log.push("qrcode")),
          cancelou: () => est.cancelar,
          log: (t) => est.log.push(t),
          perguntar: (p) =>
            new Promise<string | null>((ok) => {
              if (est.cancelar) return ok(null);
              est.pergunta = { ...p, id: randomBytes(6).toString("hex") };
              est.status = "pergunta";
              est.log.push(`pergunta: ${p.texto}`);
              const t = setTimeout(() => est.responder?.(null), tempoPergunta);
              est.responder = (resp) => {
                clearTimeout(t);
                est.pergunta = null;
                est.responder = null;
                est.status = "andamento";
                est.log.push(`resposta: ${p.oculto ? "***" : (resp ?? "voltar")}`);
                ok(resp);
              };
            }),
        });
        est.resultado = r;
        est.qrcode = null;
        const status: StatusTef = r.aprovada ? (r.precisaConfirmar ? "aprovada" : "confirmada") : est.cancelar ? "cancelada" : /CANCEL/i.test(r.mensagem) ? "cancelada" : "negada";
        est.status = status;
        est.mensagem = r.mensagem;
        await gravar(s.tenantId, id, {
          status,
          mensagem: r.mensagem,
          forma: r.forma ?? e.forma,
          parcelas: r.parcelas ?? e.parcelas,
          nsu: r.nsu ?? null,
          nsu_host: r.nsuHost ?? null,
          autorizacao: r.autorizacao ?? null,
          bandeira: r.bandeira ?? null,
          rede: r.rede ?? null,
          comprovante_cliente: r.comprovanteCliente ?? null,
          comprovante_loja: r.comprovanteLoja ?? null,
          comprovante_reduzido: r.comprovanteReduzido ?? null,
          confirmacao_json: r.confirmacao ? JSON.stringify(r.confirmacao) : null,
          log_json: JSON.stringify(est.log.slice(-200)),
          ...(STATUS_FINAL_TEF.includes(status) ? { finalizada_em: a.agora() } : {}),
        });
      } catch (err) {
        est.status = "erro";
        est.mensagem = String(err instanceof Error ? err.message : err).slice(0, 300);
        est.pergunta = null;
        await gravar(s.tenantId, id, { status: "erro", mensagem: est.mensagem, log_json: JSON.stringify(est.log.slice(-200)), finalizada_em: a.agora() }).catch(() => undefined);
      }
    })();
    return c.json({ id }, 201);
  });

  async function linhaDa(tenantId: string, id: string) {
    const t = await a.emTenant(tenantId, (tx) => tx.selectFrom("tef_transacao").selectAll().where("tenant_id", "=", tenantId).where("id", "=", id).executeTakeFirst());
    if (!t) throw naoEncontrado("Transação do TEF");
    return t;
  }

  rota("GET", "/v1/tef/transacoes/:id", { telas: ["pdv", "totem"] }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    return c.json(visao(id, await linhaDa(s.tenantId, id)));
  });

  rota("POST", "/v1/tef/transacoes/:id/responder", { telas: ["pdv", "totem"] }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ pergunta_id: z.string().max(20), resposta: z.string().max(300).nullable() }));
    await linhaDa(s.tenantId, id);
    const est = estados.get(id);
    if (!est?.pergunta || est.pergunta.id !== e.pergunta_id || !est.responder) throw new ErroApi(409, "pergunta_vencida", "Esta pergunta já passou.");
    est.responder(e.resposta);
    return c.json({ ok: true });
  });

  rota("POST", "/v1/tef/transacoes/:id/cancelar", { telas: ["pdv", "totem"] }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    await linhaDa(s.tenantId, id);
    const est = estados.get(id);
    if (est && !STATUS_FINAL_TEF.includes(est.status) && est.status !== "aprovada") {
      est.cancelar = true;
      est.responder?.(null);
    }
    return c.json({ ok: true });
  });

  /** Confirmar: depois de gravar a venda e emitir a nota. */
  rota("POST", "/v1/tef/transacoes/:id/confirmar", { telas: ["pdv", "totem"] }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ venda_id: z.uuid().optional(), nota_id: z.uuid().optional() }));
    const t = await linhaDa(s.tenantId, id);
    if (t.status === "confirmada") return c.json({ status: "confirmada" });
    if (t.status !== "aprovada") throw new ErroApi(409, "tef_nao_aprovada", "Só se confirma uma transação aprovada.");
    const cfg = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("tef_config").selectAll().where("tenant_id", "=", s.tenantId).where("loja_id", "=", t.loja_id).where((w) => (t.terminal_id ? w.or([w("terminal_id", "=", t.terminal_id), w("terminal_id", "is", null)]) : w("terminal_id", "is", null))).where("apagado_em", "is", null).executeTakeFirst());
    if (!cfg) throw new ErroApi(409, "tef_sem_config", "TEF não configurado.");
    await motorDa(cfg).finalizar(t.confirmacao_json ? JSON.parse(t.confirmacao_json) : null, true, "outro");
    await gravar(s.tenantId, id, { status: "confirmada", venda_id: e.venda_id ?? t.venda_id, nota_id: e.nota_id ?? t.nota_id, finalizada_em: a.agora() });
    const est = estados.get(id);
    if (est) est.status = "confirmada";
    return c.json({ status: "confirmada" });
  });

  /** Desfazer uma aprovada (nota rejeitada, impressão falhou, o operador desistiu). */
  rota("POST", "/v1/tef/transacoes/:id/desfazer", { telas: ["pdv", "totem"] }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ motivo: z.enum(["operador", "nota", "impressao", "comunicacao", "energia", "abortada", "outro"]).default("operador") }));
    const t = await linhaDa(s.tenantId, id);
    if (t.status === "desfeita") return c.json({ status: "desfeita" });
    if (t.status !== "aprovada") throw new ErroApi(409, "tef_nao_aprovada", "Só se desfaz uma transação aprovada e não confirmada.");
    const cfg = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("tef_config").selectAll().where("tenant_id", "=", s.tenantId).where("loja_id", "=", t.loja_id).where("apagado_em", "is", null).executeTakeFirst());
    if (!cfg) throw new ErroApi(409, "tef_sem_config", "TEF não configurado.");
    await motorDa(cfg).finalizar(t.confirmacao_json ? JSON.parse(t.confirmacao_json) : null, false, e.motivo as MotivoDesfazer);
    await gravar(s.tenantId, id, { status: "desfeita", mensagem: `Desfeita (${e.motivo})`, finalizada_em: a.agora() });
    const est = estados.get(id);
    if (est) est.status = "desfeita";
    await a.emTenant(s.tenantId, (tx) => auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "pdv", acao: "tef_desfazer", entidade: "tef_transacao", entidadeId: id, depois: { motivo: e.motivo, valor: t.valor } }));
    return c.json({ status: "desfeita" });
  });

  /** Aprovadas e não confirmadas deste caixa (a tela abre e resolve antes de vender). */
  rota("GET", "/v1/tef/pendentes", { telas: ["pdv", "totem"] }, async (c) => {
    const s = c.get("sessao");
    const l = lojaDe(s, c.req.query("loja"));
    const terminal = terminalLocal() ?? s.terminalId ?? null;
    const r = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("tef_transacao").select(["id", "valor", "forma", "nsu", "bandeira", "momento", "venda_id"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", l).where("status", "=", "aprovada").where((w) => (terminal ? w("terminal_id", "=", terminal) : w("terminal_id", "is", null))).orderBy("momento").execute());
    return c.json(r);
  });

  /** Callback do ControlPay: só avisa; a situação vem sempre do GetById (a doc manda consultar, não confiar no callback). */
  rota("POST", "/v1/tef/controlpay/callback", { publica: true }, async (c) => c.json({ ok: true }));

  /** Pagamentos no cartão (TEF) de uma venda e se já foram estornados (tela Vendas). */
  rota("GET", "/v1/tef/venda/:id", { tela: "pdv" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const r = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("tef_transacao").select(["id", "operacao", "status", "valor", "forma", "nsu", "bandeira", "provedor", "momento"]).where("tenant_id", "=", s.tenantId).where("venda_id", "=", id).orderBy("momento").execute());
    const estornados = new Set(r.filter((x) => x.operacao === "cancelamento" && x.status === "confirmada").map((x) => x.valor));
    return c.json(r.filter((x) => x.operacao === "venda" && x.status === "confirmada").map((x) => ({ ...x, estornado: estornados.has(x.valor) })));
  });

  /** Histórico (aba Testar, conciliação, suporte). */
  rota("GET", "/v1/tef/transacoes", { tela: "pdv" }, async (c) => {
    const s = c.get("sessao");
    const l = lojaDe(s, c.req.query("loja"));
    const r = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("tef_transacao").select(["id", "operacao", "provedor", "ambiente", "valor", "forma", "parcelas", "status", "mensagem", "nsu", "autorizacao", "bandeira", "roteiro_passo", "momento", "venda_id"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", l).orderBy("momento", "desc").limit(200).execute());
    return c.json(r);
  });

  return { estados };
}
