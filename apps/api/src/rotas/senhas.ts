/**
 * Senha e chamada (spec 85): um motor para clínica, hospital, balcão de vendas, food e atendimento ao público.
 *  - Configurar (tela senhas_config): modelo pronto, filas, pontos (guichê, consultório, balcão), totem e TV por link.
 *  - Atender (tela senhas): emitir na recepção, chamar a próxima, chamar de novo, não veio, encerrar, mandar para outra fila.
 *  - Públicas: totem de senha e TV ("ts1.<tenant>.<segredo>", conferido pelo hash, como o totem do ponto) e o acompanhamento
 *    da senha pelo celular (token da senha). A TV nunca mostra nome de paciente, só senha e lugar (o food pode mostrar o nome).
 * Tabelas novas (fila, fila_ponto, fila_config, fila_aparelho, fila_senha): nenhuma tela que já existe muda.
 */
import { codigoSenha, escolherProxima, estimativaEspera, exigirTela, hojeEm, modeloSenha, MODELOS_SENHA, textoChamada, uuidv7, type Prioridade } from "@caixai/core";
import type { Tx } from "@caixai/db";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { Contexto, Sessao } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { hashToken } from "../seguranca.js";

const novoToken = (tenantId: string) => `ts1.${tenantId}.${randomBytes(24).toString("base64url")}`;
const tenantDoToken = (token: string) => /^ts1\.([0-9a-f-]{36})\.[A-Za-z0-9_-]{32}$/.exec(token)?.[1] ?? null;
const tokenSenha = () => randomBytes(12).toString("base64url");
const Prior = z.enum(["normal", "preferencial", "urgente"]);
const ATIVAS = ["aguardando", "chamada", "atendimento"] as const;

function lojaDa(s: Sessao, pedida: string | undefined, tela: "senhas" | "senhas_config"): string {
  const loja = pedida ?? (s.acesso.lojas.length === 1 ? s.acesso.lojas[0] : undefined);
  if (!loja) throw new ErroApi(422, "escolher_loja", "Escolha a loja.");
  exigirTela(s.acesso, tela, loja);
  return loja;
}

export function registrarSenhas({ a, rota, corpo, idDaRota, whatsapp }: Contexto) {
  const hoje = () => hojeEm("America/Sao_Paulo", a.agora());
  const ctl = () => {
    const k = a.controle();
    return { atualizado_em: k.atualizado_em, versao: k.versao, origem: k.origem, sinc: k.sinc };
  };

  async function config(tx: Tx, tenantId: string, loja: string) {
    return tx.selectFrom("fila_config").selectAll().where("tenant_id", "=", tenantId).where("loja_id", "=", loja).where("apagado_em", "is", null).executeTakeFirst();
  }
  async function filasDa(tx: Tx, tenantId: string, loja: string, soAtivas = true) {
    let q = tx.selectFrom("fila").select(["id", "nome", "letra", "ordem", "pede_nome", "ativo", "cor", "descricao"]).where("tenant_id", "=", tenantId).where("loja_id", "=", loja).where("apagado_em", "is", null);
    if (soAtivas) q = q.where("ativo", "=", 1);
    return q.orderBy("ordem").execute();
  }
  async function pontosDa(tx: Tx, tenantId: string, loja: string, soAtivos = true) {
    let q = tx.selectFrom("fila_ponto").select(["id", "nome", "ordem", "ativo"]).where("tenant_id", "=", tenantId).where("loja_id", "=", loja).where("apagado_em", "is", null);
    if (soAtivos) q = q.where("ativo", "=", 1);
    return q.orderBy("ordem").execute();
  }

  /** Emite uma senha (recepção, totem, celular ou pedido). Número por fila e por dia; tenta de novo se dois emitirem juntos. */
  async function emitir(tenantId: string, loja: string, e: { fila_id: string; prioridade: Prioridade; nome?: string | undefined; telefone?: string | undefined; cliente_id?: string | undefined; origem: string; ref_tipo?: string; ref_id?: string }) {
    for (let tentativa = 0; tentativa < 5; tentativa++) {
      try {
        return await a.emTenant(tenantId, async (tx) => {
          const f = await tx.selectFrom("fila").select(["id", "nome", "letra", "pede_nome", "ativo"]).where("tenant_id", "=", tenantId).where("loja_id", "=", loja).where("id", "=", e.fila_id).where("apagado_em", "is", null).executeTakeFirst();
          if (!f || f.ativo !== 1) throw naoEncontrado("Fila");
          if (f.pede_nome === 1 && !e.nome?.trim() && !e.cliente_id) throw new ErroApi(422, "nome_obrigatorio", "Esta fila pede o nome de quem vai ser atendido.");
          const dia = hoje();
          const ult = await tx.selectFrom("fila_senha").select((eb) => eb.fn.max("numero").as("n")).where("tenant_id", "=", tenantId).where("fila_emissao_id", "=", f.id).where("dia", "=", dia).executeTakeFirst();
          const numero = Number(ult?.n ?? 0) + 1;
          const id = uuidv7();
          const agora = a.agora();
          const codigo = codigoSenha(f.letra, numero);
          const token = tokenSenha();
          await tx
            .insertInto("fila_senha")
            .values({ id, tenant_id: tenantId, loja_id: loja, fila_id: f.id, fila_emissao_id: f.id, dia, numero, codigo, prioridade: e.prioridade, status: "aguardando", nome: e.nome?.trim() || null, telefone: e.telefone?.replace(/\D/g, "") || null, cliente_id: e.cliente_id ?? null, meio: e.origem, emitida_em: agora, entrou_fila_em: agora, chamada_em: null, chamadas: 0, ponto_id: null, ponto_nome: null, atendente_id: null, atendimento_em: null, encerrada_em: null, token_publico: token, historico_json: JSON.stringify([{ etapa: f.nome, em: agora }]), ref_tipo: e.ref_tipo ?? null, ref_id: e.ref_id ?? null, ...a.controle() })
            .execute();
          const naFrente = await aFrente(tx, tenantId, loja, f.id, agora, id);
          return { id, codigo, fila: f.nome, prioridade: e.prioridade, token: `${tenantId}.${token}`, na_frente: naFrente, acompanhar: `/#/s/${tenantId}.${token}` };
        });
      } catch (err) {
        if (err instanceof ErroApi) throw err;
        if (tentativa === 4 || !/unique|UNIQUE|duplicate/.test(String((err as Error).message))) throw err;
      }
    }
    throw new ErroApi(409, "tente_de_novo", "Tente de novo.");
  }

  async function aFrente(tx: Tx, tenantId: string, loja: string, filaId: string, entrou: number, id: string) {
    const r = await tx.selectFrom("fila_senha").select((eb) => eb.fn.countAll<number>().as("n")).where("tenant_id", "=", tenantId).where("loja_id", "=", loja).where("fila_id", "=", filaId).where("dia", "=", hoje()).where("status", "=", "aguardando").where("entrou_fila_em", "<=", entrou).where("id", "!=", id).executeTakeFirst();
    return Number(r?.n ?? 0);
  }

  /** Tempo médio de atendimento (min) da fila hoje: da chamada ao encerramento. */
  async function mediaMin(tx: Tx, tenantId: string, filaId: string) {
    const r = await tx.selectFrom("fila_senha").select(["chamada_em", "encerrada_em"]).where("tenant_id", "=", tenantId).where("fila_id", "=", filaId).where("dia", "=", hoje()).where("status", "=", "encerrada").orderBy("encerrada_em", "desc").limit(20).execute();
    const ds = r.filter((x) => x.chamada_em && x.encerrada_em).map((x) => (x.encerrada_em! - x.chamada_em!) / 60_000).filter((d) => d > 0 && d < 240);
    return ds.length ? ds.reduce((s, d) => s + d, 0) / ds.length : null;
  }

  // ================= configuração =================
  rota("GET", "/v1/senhas/modelos", { telas: ["senhas", "senhas_config"] }, async (c) => c.json(MODELOS_SENHA));

  rota("GET", "/v1/senhas/config", { telas: ["senhas", "senhas_config"] }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDa(s, c.req.query("loja_id"), s.acesso.dono || s.acesso.perfis.some((p) => p.telas.includes("senhas_config")) ? "senhas_config" : "senhas");
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const cf = await config(tx, s.tenantId, loja);
      const aparelhos = await tx.selectFrom("fila_aparelho").select(["id", "tipo", "nome", "ativo", "visto_em"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("apagado_em", "is", null).where("ativo", "=", 1).execute();
      return { loja_id: loja, ligado: !!cf, config: cf ? { modelo: cf.modelo, voz: cf.voz === 1, proporcao_pref: cf.proporcao_pref, mensagem_painel: cf.mensagem_painel, mostrar_nome: cf.mostrar_nome === 1 } : null, filas: await filasDa(tx, s.tenantId, loja, false), pontos: await pontosDa(tx, s.tenantId, loja, false), aparelhos };
    });
    return c.json(r);
  });

  /** Liga o módulo com um modelo pronto (ou troca de modelo: as filas e pontos antigos são desligados, nada é apagado). */
  rota("POST", "/v1/senhas/modelo", { tela: "senhas_config" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ loja_id: z.uuid().optional(), modelo: z.string() }));
    const loja = lojaDa(s, e.loja_id, "senhas_config");
    const m = modeloSenha(e.modelo);
    if (!m) throw new ErroApi(422, "modelo_invalido", "Escolha um dos modelos.");
    await a.emTenant(s.tenantId, async (tx) => {
      await tx.updateTable("fila").set({ ativo: 0, ...ctl() }).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).execute();
      await tx.updateTable("fila_ponto").set({ ativo: 0, ...ctl() }).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).execute();
      for (const [i, f] of m.filas.entries()) await tx.insertInto("fila").values({ id: uuidv7(), tenant_id: s.tenantId, loja_id: loja, nome: f.nome, letra: f.letra, ordem: i, pede_nome: f.pede_nome ? 1 : 0, ativo: 1, cor: null, descricao: f.descricao ?? null, ...a.controle() }).execute();
      for (const [i, p] of m.pontos.entries()) await tx.insertInto("fila_ponto").values({ id: uuidv7(), tenant_id: s.tenantId, loja_id: loja, nome: p, ordem: i, ativo: 1, ...a.controle() }).execute();
      const cf = await config(tx, s.tenantId, loja);
      if (cf) await tx.updateTable("fila_config").set({ modelo: m.id, mostrar_nome: m.painelPedidos ? 1 : 0, ...ctl() }).where("id", "=", cf.id).execute();
      else await tx.insertInto("fila_config").values({ id: uuidv7(), tenant_id: s.tenantId, loja_id: loja, modelo: m.id, voz: 1, proporcao_pref: 1, mensagem_painel: null, mostrar_nome: m.painelPedidos ? 1 : 0, ...a.controle() }).execute();
    });
    return c.json({ ok: true }, 201);
  });

  rota("PATCH", "/v1/senhas/config", { tela: "senhas_config" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ loja_id: z.uuid().optional(), voz: z.boolean().optional(), proporcao_pref: z.number().int().min(1).max(5).optional(), mensagem_painel: z.string().trim().max(120).nullable().optional(), mostrar_nome: z.boolean().optional() }));
    const loja = lojaDa(s, e.loja_id, "senhas_config");
    await a.emTenant(s.tenantId, async (tx) => {
      const cf = await config(tx, s.tenantId, loja);
      if (!cf) throw new ErroApi(422, "senhas_desligadas", "Escolha primeiro um modelo.");
      await tx
        .updateTable("fila_config")
        .set({ ...(e.voz !== undefined ? { voz: e.voz ? 1 : 0 } : {}), ...(e.proporcao_pref !== undefined ? { proporcao_pref: e.proporcao_pref } : {}), ...(e.mensagem_painel !== undefined ? { mensagem_painel: e.mensagem_painel || null } : {}), ...(e.mostrar_nome !== undefined ? { mostrar_nome: e.mostrar_nome ? 1 : 0 } : {}), ...ctl() })
        .where("id", "=", cf.id)
        .execute();
    });
    return c.json({ ok: true });
  });

  const FilaCorpo = z.object({ nome: z.string().trim().min(2).max(40), letra: z.string().trim().regex(/^[A-Za-z]{1,2}$/, "Use 1 ou 2 letras."), pede_nome: z.boolean().optional(), ativo: z.boolean().optional(), descricao: z.string().trim().max(80).nullable().optional() });
  rota("POST", "/v1/senhas/filas", { tela: "senhas_config" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, FilaCorpo.extend({ loja_id: z.uuid().optional() }));
    const loja = lojaDa(s, e.loja_id, "senhas_config");
    const id = uuidv7();
    await a.emTenant(s.tenantId, async (tx) => {
      const n = (await filasDa(tx, s.tenantId, loja, false)).length;
      await tx.insertInto("fila").values({ id, tenant_id: s.tenantId, loja_id: loja, nome: e.nome, letra: e.letra.toUpperCase(), ordem: n, pede_nome: e.pede_nome ? 1 : 0, ativo: 1, cor: null, descricao: e.descricao ?? null, ...a.controle() }).execute();
    });
    return c.json({ id }, 201);
  });
  rota("PATCH", "/v1/senhas/filas/:id", { tela: "senhas_config" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, FilaCorpo.partial());
    await a.emTenant(s.tenantId, async (tx) => {
      const r = await tx
        .updateTable("fila")
        .set({ ...(e.nome ? { nome: e.nome } : {}), ...(e.letra ? { letra: e.letra.toUpperCase() } : {}), ...(e.pede_nome !== undefined ? { pede_nome: e.pede_nome ? 1 : 0 } : {}), ...(e.ativo !== undefined ? { ativo: e.ativo ? 1 : 0 } : {}), ...(e.descricao !== undefined ? { descricao: e.descricao } : {}), ...ctl() })
        .where("tenant_id", "=", s.tenantId)
        .where("id", "=", id)
        .executeTakeFirst();
      if (!r.numUpdatedRows) throw naoEncontrado("Fila");
    });
    return c.json({ ok: true });
  });
  rota("POST", "/v1/senhas/pontos", { tela: "senhas_config" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ loja_id: z.uuid().optional(), nome: z.string().trim().min(2).max(40) }));
    const loja = lojaDa(s, e.loja_id, "senhas_config");
    const id = uuidv7();
    await a.emTenant(s.tenantId, async (tx) => {
      const n = (await pontosDa(tx, s.tenantId, loja, false)).length;
      await tx.insertInto("fila_ponto").values({ id, tenant_id: s.tenantId, loja_id: loja, nome: e.nome, ordem: n, ativo: 1, ...a.controle() }).execute();
    });
    return c.json({ id }, 201);
  });
  rota("PATCH", "/v1/senhas/pontos/:id", { tela: "senhas_config" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ nome: z.string().trim().min(2).max(40).optional(), ativo: z.boolean().optional() }));
    await a.emTenant(s.tenantId, async (tx) => {
      const r = await tx.updateTable("fila_ponto").set({ ...(e.nome ? { nome: e.nome } : {}), ...(e.ativo !== undefined ? { ativo: e.ativo ? 1 : 0 } : {}), ...ctl() }).where("tenant_id", "=", s.tenantId).where("id", "=", id).executeTakeFirst();
      if (!r.numUpdatedRows) throw naoEncontrado("Ponto");
    });
    return c.json({ ok: true });
  });

  // ---- aparelhos: totem de senha e TV de chamada (link com chave, sem login) ----
  rota("POST", "/v1/senhas/aparelhos", { tela: "senhas_config" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ loja_id: z.uuid().optional(), tipo: z.enum(["totem", "painel"]), nome: z.string().trim().min(2).max(60) }));
    const loja = lojaDa(s, e.loja_id, "senhas_config");
    const token = novoToken(s.tenantId);
    const id = uuidv7();
    await a.emTenant(s.tenantId, (tx) => tx.insertInto("fila_aparelho").values({ id, tenant_id: s.tenantId, loja_id: loja, tipo: e.tipo, nome: e.nome, token_hash: hashToken(token), ativo: 1, visto_em: null, ...a.controle() }).execute());
    return c.json({ id, token, caminho: e.tipo === "totem" ? `/#/senha/${token}` : `/#/tv/${token}` }, 201);
  });
  rota("DELETE", "/v1/senhas/aparelhos/:id", { tela: "senhas_config" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    await a.emTenant(s.tenantId, (tx) => tx.updateTable("fila_aparelho").set({ ativo: 0, ...ctl() }).where("tenant_id", "=", s.tenantId).where("id", "=", id).execute());
    return c.json({ ok: true });
  });

  // ================= atendimento =================
  /** Visão da loja para quem atende: filas com quem espera, chamadas de agora e números do dia. */
  rota("GET", "/v1/senhas/atendimento", { tela: "senhas" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDa(s, c.req.query("loja_id"), "senhas");
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const cf = await config(tx, s.tenantId, loja);
      if (!cf) return { loja_id: loja, ligado: false };
      const filas = await filasDa(tx, s.tenantId, loja);
      const pontos = await pontosDa(tx, s.tenantId, loja);
      const dia = hoje();
      const senhas = await tx
        .selectFrom("fila_senha")
        .select(["id", "codigo", "fila_id", "prioridade", "status", "nome", "telefone", "emitida_em", "entrou_fila_em", "chamada_em", "chamadas", "ponto_id", "ponto_nome", "atendente_id", "atendimento_em", "meio"])
        .where("tenant_id", "=", s.tenantId)
        .where("loja_id", "=", loja)
        .where("dia", "=", dia)
        .orderBy("entrou_fila_em")
        .execute();
      const atendidas = senhas.filter((x) => x.status === "encerrada");
      const esperas = senhas.filter((x) => x.chamada_em).map((x) => (x.chamada_em! - x.entrou_fila_em) / 60_000);
      return {
        loja_id: loja,
        ligado: true,
        modelo: cf.modelo,
        painel_pedidos: modeloSenha(cf.modelo)?.painelPedidos ?? false,
        filas: filas.map((f) => ({ ...f, aguardando: senhas.filter((x) => x.fila_id === f.id && x.status === "aguardando") })),
        pontos,
        em_atendimento: senhas.filter((x) => x.status === "chamada" || x.status === "atendimento"),
        ultimas: senhas.filter((x) => x.chamada_em).sort((x, y) => y.chamada_em! - x.chamada_em!).slice(0, 8),
        numeros: { emitidas: senhas.length, atendidas: atendidas.length, nao_vieram: senhas.filter((x) => x.status === "nao_veio").length, espera_media_min: esperas.length ? Math.round(esperas.reduce((a2, b) => a2 + b, 0) / esperas.length) : null },
      };
    });
    return c.json(r);
  });

  rota("POST", "/v1/senhas", { tela: "senhas" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ loja_id: z.uuid().optional(), fila_id: z.uuid(), prioridade: Prior.default("normal"), nome: z.string().trim().max(80).optional(), telefone: z.string().trim().max(20).optional(), cliente_id: z.uuid().optional() }));
    const loja = lojaDa(s, e.loja_id, "senhas");
    return c.json(await emitir(s.tenantId, loja, { ...e, origem: "recepcao" }), 201);
  });

  async function chamar(s: Sessao, senhaId: string, pontoId: string, deNovo: boolean) {
    return a.emTenant(s.tenantId, async (tx) => {
      const x = await tx.selectFrom("fila_senha").select(["id", "loja_id", "status", "codigo", "chamadas", "telefone", "cliente_id", "token_publico"]).where("tenant_id", "=", s.tenantId).where("id", "=", senhaId).executeTakeFirst();
      if (!x) throw naoEncontrado("Senha");
      exigirTela(s.acesso, "senhas", x.loja_id);
      const p = await tx.selectFrom("fila_ponto").select(["id", "nome"]).where("tenant_id", "=", s.tenantId).where("id", "=", pontoId).where("loja_id", "=", x.loja_id).executeTakeFirst();
      if (!p) throw naoEncontrado("Guichê");
      if (deNovo ? x.status !== "chamada" && x.status !== "atendimento" : x.status !== "aguardando") throw new ErroApi(409, "senha_mudou", "Essa senha já mudou de situação. Atualize a tela.");
      if (deNovo && x.chamadas >= 3) throw new ErroApi(422, "limite_chamadas", "Já chamamos 3 vezes. Marque 'Não veio' ou siga para a próxima.");
      const agora = a.agora();
      await tx.updateTable("fila_senha").set({ status: "chamada", chamada_em: agora, chamadas: x.chamadas + 1, ponto_id: p.id, ponto_nome: p.nome, atendente_id: s.usuarioId, ...ctl() }).where("id", "=", x.id).execute();
      return { id: x.id, codigo: x.codigo, ponto: p.nome, chamadas: x.chamadas + 1, falar: textoChamada(x.codigo, p.nome), aviso: { telefone: x.telefone, cliente_id: x.cliente_id } };
    });
  }

  /** Chama a próxima das filas escolhidas para este ponto (urgente fura; preferencial intercala com a normal). */
  rota("POST", "/v1/senhas/chamar-proxima", { tela: "senhas" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ loja_id: z.uuid().optional(), ponto_id: z.uuid(), filas: z.array(z.uuid()).min(1).max(20) }));
    const loja = lojaDa(s, e.loja_id, "senhas");
    for (let tentativa = 0; tentativa < 3; tentativa++) {
      const alvo = await a.emTenant(s.tenantId, async (tx) => {
        const cf = await config(tx, s.tenantId, loja);
        const espera = await tx.selectFrom("fila_senha").select(["id", "prioridade", "entrou_fila_em"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("dia", "=", hoje()).where("status", "=", "aguardando").where("fila_id", "in", e.filas).execute();
        const ult = await tx.selectFrom("fila_senha").select(["prioridade"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("dia", "=", hoje()).where("fila_id", "in", e.filas).where("chamada_em", "is not", null).orderBy("chamada_em", "desc").limit(6).execute();
        return escolherProxima(espera.map((x) => ({ ...x, prioridade: x.prioridade as Prioridade })), ult.map((x) => x.prioridade as Prioridade), cf?.proporcao_pref ?? 1);
      });
      if (!alvo) return c.json({ vazia: true });
      try {
        const r = await chamar(s, alvo.id, e.ponto_id, false);
        void avisarVez(s.tenantId, r.aviso, r.codigo, r.ponto);
        return c.json({ ...r, aviso: undefined });
      } catch (err) {
        // outro guichê chamou a mesma senha no mesmo instante: pega a seguinte
        if (err instanceof ErroApi && err.codigo === "senha_mudou") continue;
        throw err;
      }
    }
    return c.json({ vazia: true });
  });

  async function avisarVez(tenantId: string, q: { telefone: string | null; cliente_id: string | null }, codigo: string, ponto: string) {
    if (!q.telefone && !q.cliente_id) return;
    try {
      await whatsapp.avisar(tenantId, q.cliente_id, q.telefone, `Sua vez! Senha ${codigo}: dirija-se a ${ponto}.`);
    } catch {
      /* aviso é extra: a TV já chamou */
    }
  }

  rota("POST", "/v1/senhas/:id/chamar", { tela: "senhas" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ ponto_id: z.uuid(), de_novo: z.boolean().optional() }));
    const r = await chamar(s, id, e.ponto_id, !!e.de_novo);
    return c.json({ ...r, aviso: undefined });
  });

  async function mudar(s: Sessao, id: string, de: readonly string[], para: Record<string, unknown>) {
    await a.emTenant(s.tenantId, async (tx) => {
      const x = await tx.selectFrom("fila_senha").select(["id", "loja_id", "status"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).executeTakeFirst();
      if (!x) throw naoEncontrado("Senha");
      exigirTela(s.acesso, "senhas", x.loja_id);
      if (!de.includes(x.status)) throw new ErroApi(409, "senha_mudou", "Essa senha já mudou de situação. Atualize a tela.");
      await tx.updateTable("fila_senha").set({ ...para, ...ctl() }).where("id", "=", x.id).execute();
    });
  }
  rota("POST", "/v1/senhas/:id/atender", { tela: "senhas" }, async (c) => {
    const s = c.get("sessao");
    await mudar(s, idDaRota(c), ["chamada"], { status: "atendimento", atendimento_em: a.agora(), atendente_id: s.usuarioId });
    return c.json({ ok: true });
  });
  rota("POST", "/v1/senhas/:id/encerrar", { tela: "senhas" }, async (c) => {
    const s = c.get("sessao");
    await mudar(s, idDaRota(c), ["chamada", "atendimento"], { status: "encerrada", encerrada_em: a.agora() });
    return c.json({ ok: true });
  });
  rota("POST", "/v1/senhas/:id/nao-veio", { tela: "senhas" }, async (c) => {
    const s = c.get("sessao");
    await mudar(s, idDaRota(c), ["chamada"], { status: "nao_veio", encerrada_em: a.agora() });
    return c.json({ ok: true });
  });
  /** A pessoa apareceu depois do "não veio": volta para a fila no fim, com o mesmo número. */
  rota("POST", "/v1/senhas/:id/voltar", { tela: "senhas" }, async (c) => {
    const s = c.get("sessao");
    await mudar(s, idDaRota(c), ["nao_veio"], { status: "aguardando", entrou_fila_em: a.agora(), encerrada_em: null, chamada_em: null, ponto_id: null, ponto_nome: null, chamadas: 0 });
    return c.json({ ok: true });
  });
  rota("POST", "/v1/senhas/:id/cancelar", { tela: "senhas" }, async (c) => {
    const s = c.get("sessao");
    await mudar(s, idDaRota(c), ["aguardando"], { status: "cancelada", encerrada_em: a.agora() });
    return c.json({ ok: true });
  });
  /** Etapas: manda para outra fila (Recepção → Triagem → Médico) com o mesmo número; o tempo de cada etapa fica no histórico. */
  rota("POST", "/v1/senhas/:id/transferir", { tela: "senhas" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ fila_id: z.uuid(), prioridade: Prior.optional() }));
    await a.emTenant(s.tenantId, async (tx) => {
      const x = await tx.selectFrom("fila_senha").select(["id", "loja_id", "status", "historico_json", "prioridade"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).executeTakeFirst();
      if (!x) throw naoEncontrado("Senha");
      exigirTela(s.acesso, "senhas", x.loja_id);
      if (!["chamada", "atendimento"].includes(x.status)) throw new ErroApi(409, "senha_mudou", "Essa senha já mudou de situação. Atualize a tela.");
      const f = await tx.selectFrom("fila").select(["id", "nome"]).where("tenant_id", "=", s.tenantId).where("id", "=", e.fila_id).where("loja_id", "=", x.loja_id).where("ativo", "=", 1).executeTakeFirst();
      if (!f) throw naoEncontrado("Fila");
      const agora = a.agora();
      let hist: unknown[] = [];
      try {
        hist = JSON.parse(x.historico_json ?? "[]") as unknown[];
      } catch {
        hist = [];
      }
      hist.push({ etapa: f.nome, em: agora });
      await tx.updateTable("fila_senha").set({ fila_id: f.id, status: "aguardando", entrou_fila_em: agora, chamada_em: null, chamadas: 0, ponto_id: null, ponto_nome: null, atendimento_em: null, prioridade: e.prioridade ?? x.prioridade, historico_json: JSON.stringify(hist), ...ctl() }).where("id", "=", x.id).execute();
    });
    return c.json({ ok: true });
  });

  // ================= públicas: totem, TV e acompanhamento =================
  async function doAparelho(token: string | undefined) {
    const tenantId = token ? tenantDoToken(token) : null;
    if (!tenantId) throw new ErroApi(401, "aparelho_invalido", "Aparelho não pareado. Peça ao gestor o link em Configurar senhas.");
    const ap = await a.emTenant(tenantId, (tx) => tx.selectFrom("fila_aparelho as p").innerJoin("loja as l", "l.id", "p.loja_id").innerJoin("tenant as t", "t.id", "p.tenant_id").select(["p.id", "p.loja_id", "p.tipo", "p.nome", "p.ativo", "l.nome as loja", "t.nome as empresa"]).where("p.tenant_id", "=", tenantId).where("p.token_hash", "=", hashToken(token!)).executeTakeFirst());
    if (!ap || ap.ativo !== 1) throw new ErroApi(401, "aparelho_invalido", "Aparelho desligado. Peça ao gestor um link novo.");
    return { tenantId, ap };
  }

  rota("GET", "/v1/senhas/aparelho", { publica: true }, async (c) => {
    const { tenantId, ap } = await doAparelho(c.req.header("x-aparelho"));
    const r = await a.emTenant(tenantId, async (tx) => {
      await tx.updateTable("fila_aparelho").set({ visto_em: a.agora() }).where("id", "=", ap.id).execute();
      const cf = await config(tx, tenantId, ap.loja_id);
      const filas = await filasDa(tx, tenantId, ap.loja_id);
      return { tipo: ap.tipo, nome: ap.nome, empresa: ap.empresa, loja: ap.loja, modelo: cf?.modelo ?? null, filas: filas.map((f) => ({ id: f.id, nome: f.nome, letra: f.letra, pede_nome: f.pede_nome === 1, descricao: f.descricao })) };
    });
    return c.json(r);
  });

  rota("POST", "/v1/senhas/aparelho/emitir", { publica: true }, async (c) => {
    const { tenantId, ap } = await doAparelho(c.req.header("x-aparelho"));
    if (ap.tipo !== "totem") throw new ErroApi(403, "so_totem", "Só o totem emite senha.");
    const e = await corpo(c, z.object({ fila_id: z.uuid(), prioridade: z.enum(["normal", "preferencial"]).default("normal"), nome: z.string().trim().max(80).optional(), telefone: z.string().trim().max(20).optional() }));
    return c.json(await emitir(tenantId, ap.loja_id, { ...e, origem: "totem" }), 201);
  });

  /** TV de chamada: a última chamada (para falar), as anteriores e, no food, quem está preparando e quem já pode retirar. */
  rota("GET", "/v1/senhas/aparelho/painel", { publica: true }, async (c) => {
    const { tenantId, ap } = await doAparelho(c.req.header("x-aparelho"));
    const r = await a.emTenant(tenantId, async (tx) => {
      const cf = await config(tx, tenantId, ap.loja_id);
      const mostrarNome = cf?.mostrar_nome === 1;
      const ativas = (await filasDa(tx, tenantId, ap.loja_id)).map((f) => f.id);
      const senhas = ativas.length ? await tx.selectFrom("fila_senha").select(["id", "codigo", "status", "nome", "chamada_em", "chamadas", "ponto_nome", "prioridade"]).where("tenant_id", "=", tenantId).where("loja_id", "=", ap.loja_id).where("dia", "=", hoje()).where("fila_id", "in", ativas).where("status", "in", [...ATIVAS, "encerrada"]).orderBy("emitida_em").execute() : [];
      const primeiro = (n: string | null) => (mostrarNome && n ? n.trim().split(/\s+/)[0]! : null);
      const chamadas = senhas.filter((x) => x.chamada_em && (x.status === "chamada" || x.status === "atendimento")).sort((x, y) => y.chamada_em! - x.chamada_em!);
      const anteriores = senhas.filter((x) => x.chamada_em).sort((x, y) => y.chamada_em! - x.chamada_em!).slice(0, 6);
      const atual = chamadas[0] ?? null;
      return {
        empresa: ap.empresa,
        loja: ap.loja,
        modelo: cf?.modelo ?? null,
        painel_pedidos: cf ? (modeloSenha(cf.modelo)?.painelPedidos ?? false) : false,
        voz: cf?.voz === 1,
        mensagem: cf?.mensagem_painel ?? null,
        atual: atual ? { id: atual.id, codigo: atual.codigo, ponto: atual.ponto_nome, nome: primeiro(atual.nome), chamadas: atual.chamadas, chamada_em: atual.chamada_em, falar: textoChamada(atual.codigo, atual.ponto_nome), prioridade: atual.prioridade } : null,
        anteriores: anteriores.filter((x) => x.id !== atual?.id).map((x) => ({ codigo: x.codigo, ponto: x.ponto_nome, nome: primeiro(x.nome) })),
        preparando: senhas.filter((x) => x.status === "aguardando").map((x) => ({ codigo: x.codigo, nome: primeiro(x.nome) })),
        prontos: chamadas.map((x) => ({ codigo: x.codigo, nome: primeiro(x.nome), ponto: x.ponto_nome })),
        aguardando: senhas.filter((x) => x.status === "aguardando").length,
      };
    });
    return c.json(r);
  });

  /** Acompanhar pelo celular (link da senha, sem login): quantos na frente, estimativa e se já foi chamada. */
  rota("GET", "/v1/senhas/acompanhar/:token", { publica: true }, async (c) => {
    // o link leva a empresa e o segredo da senha: "<tenant>.<16 caracteres>"
    const m = /^([0-9a-f-]{36})\.([A-Za-z0-9_-]{16})$/.exec(c.req.param("token") ?? "");
    if (!m) throw naoEncontrado("Senha");
    const ix = { tenant_id: m[1]! };
    const token = m[2]!;
    const r = await a.emTenant(ix.tenant_id, async (tx) => {
      const x = await tx.selectFrom("fila_senha as s").innerJoin("fila as f", "f.id", "s.fila_id").innerJoin("loja as l", "l.id", "s.loja_id").select(["s.id", "s.loja_id", "s.fila_id", "s.codigo", "s.status", "s.entrou_fila_em", "s.ponto_nome", "s.dia", "s.prioridade", "f.nome as fila", "l.nome as loja"]).where("s.tenant_id", "=", ix.tenant_id).where("s.token_publico", "=", token).executeTakeFirst();
      if (!x) return null;
      const naFrente = x.status === "aguardando" ? await aFrente(tx, ix.tenant_id, x.loja_id, x.fila_id, x.entrou_fila_em, x.id) : 0;
      const pontos = (await pontosDa(tx, ix.tenant_id, x.loja_id)).length;
      const media = await mediaMin(tx, ix.tenant_id, x.fila_id);
      return { codigo: x.codigo, fila: x.fila, loja: x.loja, status: x.dia === hoje() ? x.status : "encerrada", ponto: x.ponto_nome, na_frente: naFrente, estimativa_min: x.status === "aguardando" ? estimativaEspera(naFrente, media, Math.min(pontos, 3)) : null };
    });
    if (!r) throw naoEncontrado("Senha");
    return c.json(r);
  });
}
