/**
 * Técnico em campo (spec 81 itens 85 a 96): a OS que acontece na rua (provedor de fibra, manutenção, instalação).
 * O suporte abre o chamado e agenda (data, janela, técnico); o despacho distribui; o técnico, no celular, vai passo a
 * passo: aceitar, a caminho (o cliente recebe o aviso com o link de acompanhamento), cheguei (GPS), diagnóstico,
 * execução, evidências, cobrança e assinatura. A OS não conclui sem as evidências obrigatórias do tipo de serviço.
 * Quem decide se cobra é a OS (garantia, contrato e cortesia não cobram); pago vira venda como no balcão.
 */
import { FORMAS, exigirTela, hojeEm, podeAcessar, uuidv7, type ItemEntrada } from "@caixai/core";
import type { Tx } from "@caixai/db";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { Contexto, Sessao } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { palavrasDe } from "../servicos/busca.js";
import { auditar } from "../servicos/empresa.js";
import { gravarVenda } from "../servicos/vendas.js";
import { ehImagemDeVerdade, NAO_E_FOTO } from "../servicos/imagemReal.js";

export const ETAPAS_CAMPO = ["agendada", "aceita", "a_caminho", "no_local", "concluida", "nao_atendida"] as const;
export type EtapaCampo = (typeof ETAPAS_CAMPO)[number];
export const MOTIVOS_NAO_ATENDIDA = ["cliente_ausente", "endereco_errado", "falta_material", "chuva", "acesso_negado", "outro"] as const;
export const TIPOS_FOTO_CAMPO = ["antes", "depois", "equipamento", "medicao", "nao_atendida", "outra"] as const;

export interface Exigencias {
  fotos_antes: boolean;
  fotos_depois: boolean;
  serial: boolean;
  medicoes: string[];
  checklist: string[];
  assinatura: boolean;
}
export const EXIGENCIAS_PADRAO: Exigencias = { fotos_antes: false, fotos_depois: true, serial: false, medicoes: [], checklist: [], assinatura: true };

const EsquemaExigencias = z.object({
  fotos_antes: z.boolean().default(false),
  fotos_depois: z.boolean().default(true),
  serial: z.boolean().default(false),
  medicoes: z.array(z.string().trim().min(1).max(60)).max(10).default([]),
  checklist: z.array(z.string().trim().min(1).max(80)).max(15).default([]),
  assinatura: z.boolean().default(true),
});
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Horário no formato 14:00.");
const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Endereco = z.object({
  logradouro: z.string().trim().min(2).max(120),
  numero: z.string().trim().max(20).default("s/n"),
  complemento: z.string().trim().max(80).optional(),
  bairro: z.string().trim().max(80).optional(),
  cidade: z.string().trim().max(80).optional(),
  uf: z.string().trim().length(2).optional(),
  cep: z.string().trim().max(9).optional(),
  referencia: z.string().trim().max(160).optional(),
});
const coord = { lat: z.number().min(-90).max(90).optional(), lng: z.number().min(-180).max(180).optional() };
const micro = (v: number | undefined) => (v === undefined ? null : Math.round(v * 1e6));
const graus = (v: number | null) => (v === null ? null : v / 1e6);
const sobrepoe = (a1: string, a2: string, b1: string, b2: string) => a1 < b2 && b1 < a2;

/** Minutos entre dois instantes (ms), para os relatórios. */
const minutos = (de: number | null, ate: number | null) => (de && ate && ate > de ? Math.round((ate - de) / 60_000) : null);

export function registrarCampo({ a, rota, corpo, idDaRota, whatsapp }: Contexto, o: { urlPublica: string; abrirOs: (s: Sessao, loja: string, e: { cliente_id?: string; cliente_nome?: string; telefone?: string; equipamento: string; defeito: string; observacoes?: string }) => Promise<string> }) {
  const link = (token: string) => (o.urlPublica ? `${o.urlPublica}/#/c/${token}` : `/#/c/${token}`);
  const despacha = (s: Sessao, loja?: string) => podeAcessar(s.acesso, "campo_despacho", loja);

  function lojaDe(s: Sessao, pedida: string | undefined, tela: "campo" | "campo_despacho"): string {
    const l = pedida ?? (s.acesso.lojas.length === 1 ? s.acesso.lojas[0] : undefined);
    if (!l) throw new ErroApi(422, "escolher_loja", "Escolha a loja.");
    exigirTela(s.acesso, tela, l);
    return l;
  }

  /** A OS de campo com a permissão: o técnico só mexe nas dele; o despacho, em todas. */
  async function carregar(tx: Tx, s: Sessao, osId: string) {
    const os = await tx.selectFrom("ordem_servico").selectAll().where("tenant_id", "=", s.tenantId).where("id", "=", osId).where("apagado_em", "is", null).executeTakeFirst();
    const cp = await tx.selectFrom("os_campo").selectAll().where("tenant_id", "=", s.tenantId).where("os_id", "=", osId).where("apagado_em", "is", null).executeTakeFirst();
    if (!os || !cp) throw naoEncontrado("Atendimento");
    if (!despacha(s, os.loja_id)) {
      exigirTela(s.acesso, "campo", os.loja_id);
      if (cp.tecnico_id !== s.usuarioId) throw new ErroApi(403, "nao_e_seu", "Esse atendimento é de outro técnico.");
    }
    return { os, cp, etapa: cp.etapa as EtapaCampo };
  }

  const exigenciasDe = async (tx: Tx, tenantId: string, tipoId: string | null): Promise<Exigencias & { tipo: string | null }> => {
    if (!tipoId) return { ...EXIGENCIAS_PADRAO, tipo: null };
    const t = await tx.selectFrom("campo_tipo").select(["nome", "exigencias_json"]).where("tenant_id", "=", tenantId).where("id", "=", tipoId).executeTakeFirst();
    return t ? { ...EXIGENCIAS_PADRAO, ...(JSON.parse(t.exigencias_json) as Partial<Exigencias>), tipo: t.nome } : { ...EXIGENCIAS_PADRAO, tipo: null };
  };

  const atualizarCampo = async (tx: Tx, tenantId: string, osId: string, set: Record<string, unknown>) => {
    const ctl = a.controle();
    await tx.updateTable("os_campo").set({ ...set, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("tenant_id", "=", tenantId).where("os_id", "=", osId).execute();
  };
  const evento = (tx: Tx, s: Sessao, osId: string, etapa: string, lat?: number, lng?: number, obs?: string | null) =>
    tx.insertInto("campo_evento").values({ id: uuidv7(), tenant_id: s.tenantId, os_id: osId, usuario_id: s.usuarioId, etapa, momento: a.agora(), lat: micro(lat), lng: micro(lng), obs: obs ?? null, ...a.controle() }).execute();

  /** Aviso ao cliente final (WhatsApp) e o texto na linha do tempo da OS, para o despacho saber o que o cliente recebeu. */
  async function avisarCliente(s: Sessao, osId: string, clienteId: string | null, fone: string | null, texto: string) {
    const ok = await whatsapp.avisar(s.tenantId, clienteId, fone, texto).catch(() => false);
    await a.emTenant(s.tenantId, (tx) => evento(tx, s, osId, ok ? "aviso_cliente" : "aviso_cliente_falhou", undefined, undefined, texto.slice(0, 500)));
  }

  /** Técnico com OS no mesmo dia e janela sobreposta (o despacho decide se força). */
  async function conflito(tx: Tx, tenantId: string, tecnicoId: string, data: string, ini: string, fim: string, menos?: string) {
    const outras = await tx
      .selectFrom("os_campo")
      .innerJoin("ordem_servico", "ordem_servico.id", "os_campo.os_id")
      .select(["os_campo.os_id", "os_campo.janela_ini", "os_campo.janela_fim", "ordem_servico.numero", "ordem_servico.cliente_nome"])
      .where("os_campo.tenant_id", "=", tenantId)
      .where("os_campo.tecnico_id", "=", tecnicoId)
      .where("os_campo.data", "=", data)
      .where("os_campo.etapa", "not in", ["concluida", "nao_atendida"])
      .where("os_campo.apagado_em", "is", null)
      .execute();
    return outras.find((x) => x.os_id !== menos && x.janela_ini && x.janela_fim && sobrepoe(ini, fim, x.janela_ini, x.janela_fim)) ?? null;
  }

  /** Técnicos da loja (quem tem a tela "campo" por perfil), com a carga do dia e o último ponto. */
  async function tecnicos(tx: Tx, tenantId: string, loja: string, data: string) {
    const us = await tx
      .selectFrom("usuario")
      .innerJoin("usuario_perfil", "usuario_perfil.usuario_id", "usuario.id")
      .innerJoin("perfil_tela", "perfil_tela.perfil_id", "usuario_perfil.perfil_id")
      .innerJoin("usuario_loja", "usuario_loja.usuario_id", "usuario.id")
      .select(["usuario.id", "usuario.nome"])
      .distinct()
      .where("usuario.tenant_id", "=", tenantId)
      .where("usuario.ativo", "=", 1)
      .where("usuario.apagado_em", "is", null)
      .where("usuario_perfil.apagado_em", "is", null)
      .where("perfil_tela.apagado_em", "is", null)
      .where("usuario_loja.apagado_em", "is", null)
      .where("usuario_loja.loja_id", "=", loja)
      .where("perfil_tela.tela", "in", ["campo", "campo_despacho"])
      .select("perfil_tela.tela")
      .orderBy("usuario.nome")
      .execute()
      // técnico = tem a tela do campo e não despacha (dono, gerente e suporte ficam de fora da escala)
      .then((xs) => {
        const despacham = new Set(xs.filter((x) => x.tela === "campo_despacho").map((x) => x.id));
        const vistos = new Set<string>();
        return xs.filter((x) => x.tela === "campo" && !despacham.has(x.id) && !vistos.has(x.id) && vistos.add(x.id)).map((x) => ({ id: x.id, nome: x.nome }));
      });
    const carga = await tx.selectFrom("os_campo").select(["tecnico_id", (eb) => eb.fn.countAll<number>().as("n")]).where("tenant_id", "=", tenantId).where("data", "=", data).where("apagado_em", "is", null).groupBy("tecnico_id").execute();
    const pontos = us.length
      ? await tx.selectFrom("campo_evento").select(["usuario_id", "lat", "lng", "momento"]).where("tenant_id", "=", tenantId).where("usuario_id", "in", us.map((u) => u.id)).where("lat", "is not", null).orderBy("momento", "desc").limit(500).execute()
      : [];
    return us.map((u) => {
      const p = pontos.find((x) => x.usuario_id === u.id);
      return { id: u.id, nome: u.nome, os_no_dia: Number(carga.find((x) => x.tecnico_id === u.id)?.n ?? 0), ultimo_ponto: p ? { lat: graus(p.lat), lng: graus(p.lng), momento: p.momento } : null };
    });
  }

  /** Lista de OS de campo com o que o cartão do despacho e a agenda do técnico mostram. */
  async function listar(tx: Tx, tenantId: string, loja: string, filtro: { data?: string; tecnico?: string; fila?: boolean }) {
    let q = tx
      .selectFrom("os_campo")
      .innerJoin("ordem_servico", "ordem_servico.id", "os_campo.os_id")
      .select([
        "os_campo.os_id as id", "ordem_servico.numero", "ordem_servico.cliente_nome", "ordem_servico.telefone", "ordem_servico.defeito as problema", "ordem_servico.status",
        "os_campo.endereco_json", "os_campo.data", "os_campo.janela_ini", "os_campo.janela_fim", "os_campo.prioridade", "os_campo.etapa", "os_campo.tecnico_id", "os_campo.contrato",
        "os_campo.contato_nome", "os_campo.contato_tel", "os_campo.cobranca", "os_campo.lat", "os_campo.lng", "os_campo.nao_atendida_motivo", "os_campo.tipo_id", "os_campo.visitas",
      ])
      .where("os_campo.tenant_id", "=", tenantId)
      .where("ordem_servico.loja_id", "=", loja)
      .where("os_campo.apagado_em", "is", null)
      .where("ordem_servico.apagado_em", "is", null);
    if (filtro.fila) q = q.where((eb) => eb.or([eb("os_campo.tecnico_id", "is", null), eb("os_campo.etapa", "=", "nao_atendida"), eb("os_campo.data", "is", null)])).where("ordem_servico.status", "not in", ["entregue", "cancelada"]);
    else {
      if (filtro.data) q = q.where("os_campo.data", "=", filtro.data);
      if (filtro.tecnico) q = q.where("os_campo.tecnico_id", "=", filtro.tecnico);
    }
    const r = await q.orderBy("os_campo.janela_ini").limit(500).execute();
    const agora = a.agora();
    const hoje = hojeEm("America/Sao_Paulo", agora);
    const horaAgora = new Date(agora - 3 * 3_600_000).toISOString().slice(11, 16);
    return r.map((x) => ({
      ...x,
      endereco: JSON.parse(x.endereco_json) as z.infer<typeof Endereco>,
      endereco_json: undefined,
      lat: graus(x.lat),
      lng: graus(x.lng),
      // atrasada: a janela já fechou e o técnico ainda não chegou
      atrasada: !!x.data && !!x.janela_fim && ["agendada", "aceita", "a_caminho"].includes(x.etapa) && (x.data < hoje || (x.data === hoje && x.janela_fim < horaAgora)),
    }));
  }

  // ================= tipos de serviço e evidências =================
  rota("GET", "/v1/campo/tipos", { tela: "campo" }, async (c) => {
    const s = c.get("sessao");
    const r = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("campo_tipo").select(["id", "nome", "exigencias_json", "ativo"]).where("tenant_id", "=", s.tenantId).where("apagado_em", "is", null).orderBy("nome").execute());
    return c.json(r.map((t) => ({ id: t.id, nome: t.nome, ativo: t.ativo === 1, exigencias: { ...EXIGENCIAS_PADRAO, ...JSON.parse(t.exigencias_json) } })));
  });
  const EntradaTipo = z.object({ nome: z.string().trim().min(2).max(60), exigencias: EsquemaExigencias, ativo: z.boolean().default(true) });
  rota("POST", "/v1/campo/tipos", { tela: "campo_despacho" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, EntradaTipo);
    const id = uuidv7();
    await a.emTenant(s.tenantId, (tx) => tx.insertInto("campo_tipo").values({ id, tenant_id: s.tenantId, nome: e.nome, exigencias_json: JSON.stringify(e.exigencias), ativo: e.ativo ? 1 : 0, ...a.controle() }).execute());
    return c.json({ id }, 201);
  });
  rota("PUT", "/v1/campo/tipos/:id", { tela: "campo_despacho" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, EntradaTipo);
    await a.emTenant(s.tenantId, async (tx) => {
      const ctl = a.controle();
      const r = await tx.updateTable("campo_tipo").set({ nome: e.nome, exigencias_json: JSON.stringify(e.exigencias), ativo: e.ativo ? 1 : 0, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("tenant_id", "=", s.tenantId).where("id", "=", id).executeTakeFirst();
      if (!Number(r.numUpdatedRows)) throw naoEncontrado("Tipo de serviço");
    });
    return c.json({ ok: true });
  });

  // ================= despacho (suporte / gestor) =================
  rota("GET", "/v1/campo/tecnicos", { tela: "campo_despacho" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDe(s, c.req.query("loja"), "campo_despacho");
    const data = c.req.query("data") ?? hojeEm("America/Sao_Paulo", a.agora());
    return c.json(await a.emTenant(s.tenantId, (tx) => tecnicos(tx, s.tenantId, loja, data)));
  });

  /** Técnico livre na janela, do menos carregado para o mais (o mais perto entra quando o endereço tiver o ponto no mapa). */
  rota("GET", "/v1/campo/sugestao", { tela: "campo_despacho" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDe(s, c.req.query("loja"), "campo_despacho");
    const q = z.object({ data: dia, janela_ini: hhmm, janela_fim: hhmm }).safeParse(c.req.query());
    if (!q.success) throw new ErroApi(422, "janela", "Informe a data e a janela.");
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const ts = await tecnicos(tx, s.tenantId, loja, q.data.data);
      const livres = [];
      for (const t of ts) if (!(await conflito(tx, s.tenantId, t.id, q.data.data, q.data.janela_ini, q.data.janela_fim))) livres.push(t);
      return livres.sort((x, y) => x.os_no_dia - y.os_no_dia);
    });
    return c.json(r);
  });

  /** Abrir chamado (spec 81 item 91): cliente, endereço, problema; agenda e manda para o técnico já na abertura. */
  const EntradaChamado = z.object({
    loja: z.uuid().optional(),
    cliente_id: z.uuid().optional(),
    cliente_nome: z.string().trim().max(120).optional(),
    telefone: z.string().trim().max(30).optional(),
    contrato: z.string().trim().max(40).optional(),
    endereco: Endereco,
    ...coord,
    problema: z.string().trim().min(3, "Conte o problema.").max(1000),
    tipo_id: z.uuid().optional(),
    equipamento: z.string().trim().max(120).optional(),
    data: dia.optional(),
    janela_ini: hhmm.optional(),
    janela_fim: hhmm.optional(),
    prioridade: z.enum(["normal", "urgente"]).default("normal"),
    contato_nome: z.string().trim().max(120).optional(),
    contato_tel: z.string().trim().max(30).optional(),
    tecnico_id: z.uuid().optional(),
    cobranca: z.enum(["nao_cobrar", "na_hora", "depois"]).default("na_hora"),
    cobranca_motivo: z.string().trim().max(200).optional(),
    itens: z.array(z.object({ produto_id: z.uuid(), quantidade: z.number().int().min(1).max(999_000).default(1000) })).max(30).default([]),
    forcar: z.boolean().default(false),
  });

  type Chamado = z.infer<typeof EntradaChamado>;
  async function criarChamado(s: Sessao, loja: string, e: Chamado) {
  if ((e.janela_ini && !e.janela_fim) || (!e.janela_ini && e.janela_fim) || (e.janela_ini && e.janela_fim && e.janela_ini >= e.janela_fim)) throw new ErroApi(422, "janela", "A janela precisa de início e fim (ex.: 14:00 às 16:00).");
  if (e.cobranca === "nao_cobrar" && !e.cobranca_motivo) throw new ErroApi(422, "motivo_nao_cobrar", "Diga por que não cobra (garantia, contrato, cortesia).");
  // conflito de horário do técnico avisa antes de gravar
  if (e.tecnico_id && e.data && e.janela_ini && e.janela_fim && !e.forcar) {
    const ch = await a.emTenant(s.tenantId, (tx) => conflito(tx, s.tenantId, e.tecnico_id!, e.data!, e.janela_ini!, e.janela_fim!));
    if (ch) throw new ErroApi(409, "conflito_horario", `O técnico já tem a OS ${ch.numero} (${ch.cliente_nome}) das ${ch.janela_ini} às ${ch.janela_fim}.`);
  }
  const osId = await o.abrirOs(s, loja, { ...(e.cliente_id ? { cliente_id: e.cliente_id } : {}), ...(e.cliente_nome ? { cliente_nome: e.cliente_nome } : {}), ...(e.telefone ? { telefone: e.telefone } : {}), equipamento: e.equipamento ?? "Atendimento em campo", defeito: e.problema });
  const token = randomBytes(18).toString("base64url");
  const r = await a.emTenant(s.tenantId, async (tx) => {
    if (e.tecnico_id) {
      const t = await tx.selectFrom("usuario").select("id").where("tenant_id", "=", s.tenantId).where("id", "=", e.tecnico_id).where("ativo", "=", 1).executeTakeFirst();
      if (!t) throw naoEncontrado("Técnico");
      await tx.updateTable("ordem_servico").set({ tecnico_id: e.tecnico_id }).where("tenant_id", "=", s.tenantId).where("id", "=", osId).execute();
    }
    if (e.tipo_id && !(await tx.selectFrom("campo_tipo").select("id").where("tenant_id", "=", s.tenantId).where("id", "=", e.tipo_id).executeTakeFirst())) throw naoEncontrado("Tipo de serviço");
    await tx
      .insertInto("os_campo")
      .values({
        id: uuidv7(), tenant_id: s.tenantId, os_id: osId, tipo_id: e.tipo_id ?? null, endereco_json: JSON.stringify(e.endereco), lat: micro(e.lat), lng: micro(e.lng),
        data: e.data ?? null, janela_ini: e.janela_ini ?? null, janela_fim: e.janela_fim ?? null, prioridade: e.prioridade, contato_nome: e.contato_nome ?? null, contato_tel: e.contato_tel ?? null,
        contrato: e.contrato ?? null, tecnico_id: e.tecnico_id ?? null, etapa: "agendada", aceita_em: null, a_caminho_em: null, chegada_em: null, concluida_em: null,
        diagnostico: null, medicoes_json: null, checklist_json: null, cobranca: e.cobranca, cobranca_motivo: e.cobranca_motivo ?? null, dinheiro_com_tecnico: null,
        nao_atendida_motivo: null, visitas: 0, assinatura_nome: null, assinatura_doc: null, token, avaliacao: null, avaliacao_comentario: null, ...a.controle(),
      })
      .execute();
    for (const it of e.itens) {
      const p = await tx.selectFrom("produto").select(["descricao", "unidade", "preco", "tipo"]).where("tenant_id", "=", s.tenantId).where("id", "=", it.produto_id).where("apagado_em", "is", null).executeTakeFirst();
      if (!p) throw naoEncontrado("Produto");
      await tx.insertInto("os_item").values({ id: uuidv7(), tenant_id: s.tenantId, os_id: osId, produto_id: it.produto_id, tipo: p.tipo === "servico" ? "servico" : "peca", descricao: p.descricao, unidade: p.unidade, quantidade: it.quantidade, preco_unitario: p.preco, total: Math.round((it.quantidade * p.preco) / 1000), momento: a.agora(), ...a.controle() }).execute();
    }
    await evento(tx, s, osId, "aberta", undefined, undefined, e.problema.slice(0, 200));
    await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "campo_despacho", acao: "campo_chamado", entidade: "ordem_servico", entidadeId: osId, depois: { tecnico_id: e.tecnico_id ?? null, data: e.data ?? null } });
    return tx.selectFrom("ordem_servico").select(["numero", "cliente_id", "telefone", "cliente_nome"]).where("id", "=", osId).executeTakeFirstOrThrow();
  });
  await a.semTenant((tx) => tx.insertInto("campo_indice").values({ id: uuidv7(), token, tenant_id: s.tenantId, os_id: osId, criado_em: a.agora() }).execute());
  // o cliente recebe a marcação (spec 81 item 92)
  if (e.data && e.janela_ini) {
    const quando = `${e.data.split("-").reverse().join("/")}, das ${e.janela_ini} às ${e.janela_fim}`;
    await avisarCliente(s, osId, r.cliente_id, e.contato_tel ?? r.telefone, `Olá, ${r.cliente_nome.split(" ")[0]}! Seu atendimento nº ${r.numero} está marcado para ${quando}. Acompanhe: ${link(token)}`).catch(() => false);
  }
    return { id: osId, numero: r.numero, token, link: link(token) };
  }

  /** Abrir chamado (spec 81 item 91): cliente, endereço, problema; agenda e manda para o técnico já na abertura. */
  rota("POST", "/v1/campo/chamados", { tela: "campo_despacho" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, EntradaChamado);
    return c.json(await criarChamado(s, lojaDe(s, e.loja, "campo_despacho"), e), 201);
  });

  /**
   * Chamado aberto de fora (atendente IA no WhatsApp): vai para a fila do despacho, em nome do dono, sem data. O suporte
   * marca o dia e o técnico depois.
   */
  async function abrirDeFora(tenantId: string, loja: string, d: { cliente_nome: string; telefone: string; problema: string; endereco: string; contrato?: string }) {
    const dono = await a.emTenant(tenantId, (tx) => tx.selectFrom("usuario").select("id").where("tenant_id", "=", tenantId).where("dono", "=", 1).where("apagado_em", "is", null).executeTakeFirstOrThrow());
    const fone = d.telefone.replace(/\D/g, "");
    const cliente = fone.length >= 8 ? (await a.emTenant(tenantId, (tx) => tx.selectFrom("cliente").select(["id", "telefone"]).where("tenant_id", "=", tenantId).where("apagado_em", "is", null).execute())).find((x) => (x.telefone ?? "").replace(/\D/g, "").endsWith(fone.slice(-9))) : undefined;
    const s = { tenantId, usuarioId: dono.id } as Sessao;
    const e = EntradaChamado.parse({ ...(cliente ? { cliente_id: cliente.id } : { cliente_nome: d.cliente_nome }), telefone: d.telefone, ...(d.contrato ? { contrato: d.contrato } : {}), problema: d.problema, endereco: { logradouro: d.endereco.slice(0, 120), numero: "s/n" } });
    return criarChamado(s, loja, e);
  }

  rota("GET", "/v1/campo/despacho", { tela: "campo_despacho" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDe(s, c.req.query("loja"), "campo_despacho");
    const data = c.req.query("data") ?? hojeEm("America/Sao_Paulo", a.agora());
    const r = await a.emTenant(s.tenantId, async (tx) => ({ data, tecnicos: await tecnicos(tx, s.tenantId, loja, data), os: await listar(tx, s.tenantId, loja, { data }), fila: await listar(tx, s.tenantId, loja, { fila: true }) }));
    return c.json(r);
  });

  /** Arrastar no despacho: trocar técnico, dia, janela ou prioridade (e tirar da fila de "não atendida"). */
  rota("PATCH", "/v1/campo/os/:id", { tela: "campo_despacho" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ tecnico_id: z.uuid().nullable().optional(), data: dia.nullable().optional(), janela_ini: hhmm.optional(), janela_fim: hhmm.optional(), prioridade: z.enum(["normal", "urgente"]).optional(), cobranca: z.enum(["nao_cobrar", "na_hora", "depois"]).optional(), cobranca_motivo: z.string().trim().max(200).optional(), forcar: z.boolean().default(false) }));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const { cp } = await carregar(tx, s, id);
      if (["concluida"].includes(cp.etapa)) throw new ErroApi(409, "concluida", "Atendimento já concluído.");
      const tec = e.tecnico_id !== undefined ? e.tecnico_id : cp.tecnico_id;
      const data = e.data !== undefined ? e.data : cp.data;
      const ini = e.janela_ini ?? cp.janela_ini;
      const fim = e.janela_fim ?? cp.janela_fim;
      if (ini && fim && ini >= fim) throw new ErroApi(422, "janela", "O fim da janela precisa ser depois do início.");
      if (tec && data && ini && fim && !e.forcar) {
        const ch = await conflito(tx, s.tenantId, tec, data, ini, fim, id);
        if (ch) throw new ErroApi(409, "conflito_horario", `O técnico já tem a OS ${ch.numero} (${ch.cliente_nome}) das ${ch.janela_ini} às ${ch.janela_fim}.`);
      }
      const reagendou = tec !== cp.tecnico_id || data !== cp.data || ini !== cp.janela_ini;
      await atualizarCampo(tx, s.tenantId, id, {
        tecnico_id: tec, data, janela_ini: ini, janela_fim: fim, prioridade: e.prioridade ?? cp.prioridade,
        ...(e.cobranca ? { cobranca: e.cobranca, cobranca_motivo: e.cobranca_motivo ?? cp.cobranca_motivo } : {}),
        // reagendar volta o passo a passo para o começo (o técnico aceita de novo)
        ...(reagendou ? { etapa: "agendada", aceita_em: null, a_caminho_em: null, nao_atendida_motivo: null } : {}),
      });
      if (tec !== cp.tecnico_id) await tx.updateTable("ordem_servico").set({ tecnico_id: tec }).where("tenant_id", "=", s.tenantId).where("id", "=", id).execute();
      if (reagendou) await evento(tx, s, id, "reagendada", undefined, undefined, `${data ?? "sem data"} ${ini ?? ""}-${fim ?? ""}`);
      return (await listar(tx, s.tenantId, (await carregar(tx, s, id)).os.loja_id, (data ? { data } : {}))).find((x) => x.id === id) ?? { id };
    });
    return c.json(r);
  });

  // ================= técnico (celular) =================
  /** Minha agenda do dia (o despacho pode ver a de um técnico com ?tecnico=). */
  rota("GET", "/v1/campo/agenda", { tela: "campo" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDe(s, c.req.query("loja"), "campo");
    const data = c.req.query("data") ?? hojeEm("America/Sao_Paulo", a.agora());
    const tec = c.req.query("tecnico") && despacha(s, loja) ? c.req.query("tecnico")! : s.usuarioId;
    const r = await a.emTenant(s.tenantId, (tx) => listar(tx, s.tenantId, loja, { data, tecnico: tec }));
    return c.json({ data, os: r });
  });

  async function detalhe(tx: Tx, s: Sessao, id: string) {
    const { os, cp } = await carregar(tx, s, id);
    const ex = await exigenciasDe(tx, s.tenantId, cp.tipo_id);
    const itens = await tx.selectFrom("os_item").select(["id", "produto_id", "tipo", "descricao", "unidade", "quantidade", "preco_unitario", "total"]).where("tenant_id", "=", s.tenantId).where("os_id", "=", id).where("apagado_em", "is", null).orderBy("momento").execute();
    const fotos = await tx.selectFrom("os_foto").select(["id", "imagem", "legenda", "tipo", "momento", "lat", "lng"]).where("tenant_id", "=", s.tenantId).where("os_id", "=", id).where("apagado_em", "is", null).orderBy("momento").execute();
    const eventos = await tx.selectFrom("campo_evento").select(["etapa", "momento", "lat", "lng", "obs"]).where("tenant_id", "=", s.tenantId).where("os_id", "=", id).orderBy("momento").execute();
    const tecnico = cp.tecnico_id ? ((await tx.selectFrom("usuario").select("nome").where("tenant_id", "=", s.tenantId).where("id", "=", cp.tecnico_id).executeTakeFirst())?.nome ?? null) : null;
    const medicoes = cp.medicoes_json ? (JSON.parse(cp.medicoes_json) as Record<string, string>) : {};
    const checklist = cp.checklist_json ? (JSON.parse(cp.checklist_json) as Record<string, boolean>) : {};
    const total = itens.reduce((t, i) => t + i.total, 0);
    return {
      id, numero: os.numero, status: os.status, cliente_id: os.cliente_id, cliente_nome: os.cliente_nome, telefone: os.telefone, problema: os.defeito, laudo: os.laudo, equipamento: os.equipamento,
      endereco: JSON.parse(cp.endereco_json), lat: graus(cp.lat), lng: graus(cp.lng), data: cp.data, janela_ini: cp.janela_ini, janela_fim: cp.janela_fim, prioridade: cp.prioridade,
      contato_nome: cp.contato_nome, contato_tel: cp.contato_tel, contrato: cp.contrato, tecnico_id: cp.tecnico_id, tecnico, etapa: cp.etapa, diagnostico: cp.diagnostico, medicoes, checklist,
      cliente_tem_documento: os.cliente_id ? [11, 14].includes(((await tx.selectFrom("cliente").select("documento").where("tenant_id", "=", s.tenantId).where("id", "=", os.cliente_id).executeTakeFirst())?.documento ?? "").replace(/\D/g, "").length) : false,
      cobranca: cp.cobranca, cobranca_motivo: cp.cobranca_motivo, nao_atendida_motivo: cp.nao_atendida_motivo, visitas: cp.visitas, avaliacao: cp.avaliacao,
      tipo: ex.tipo, exigencias: { fotos_antes: ex.fotos_antes, fotos_depois: ex.fotos_depois, serial: ex.serial, medicoes: ex.medicoes, checklist: ex.checklist, assinatura: ex.assinatura },
      faltando: faltando(ex, fotos, medicoes, checklist), itens, total,
      fotos: fotos.map((f) => ({ ...f, lat: graus(f.lat), lng: graus(f.lng) })), eventos: eventos.map((x) => ({ ...x, lat: graus(x.lat), lng: graus(x.lng) })), token: cp.token, link: link(cp.token),
    };
  }

  /** O que ainda falta para concluir (a assinatura entra na hora de concluir). */
  function faltando(ex: Exigencias, fotos: { tipo: string | null }[], medicoes: Record<string, string>, checklist: Record<string, boolean>): string[] {
    const f: string[] = [];
    if (ex.fotos_antes && !fotos.some((x) => x.tipo === "antes")) f.push("foto de antes");
    if (ex.fotos_depois && !fotos.some((x) => x.tipo === "depois")) f.push("foto de depois");
    if (ex.serial && !fotos.some((x) => x.tipo === "equipamento")) f.push("foto do equipamento/serial");
    for (const m of ex.medicoes) if (!medicoes[m]?.trim()) f.push(`medição: ${m}`);
    for (const k of ex.checklist) if (!checklist[k]) f.push(`checklist: ${k}`);
    return f;
  }

  rota("GET", "/v1/campo/os/:id", { tela: "campo" }, async (c) => {
    const s = c.get("sessao");
    return c.json(await a.emTenant(s.tenantId, (tx) => detalhe(tx, s, idDaRota(c))));
  });

  /** Um botão por vez: aceitar, a caminho (avisa o cliente), cheguei (hora e GPS). */
  const PROXIMA: Record<string, { de: EtapaCampo[]; para: EtapaCampo; campo: "aceita_em" | "a_caminho_em" | "chegada_em" }> = {
    aceitar: { de: ["agendada"], para: "aceita", campo: "aceita_em" },
    a_caminho: { de: ["agendada", "aceita"], para: "a_caminho", campo: "a_caminho_em" },
    cheguei: { de: ["aceita", "a_caminho"], para: "no_local", campo: "chegada_em" },
  };
  rota("POST", "/v1/campo/os/:id/etapa", { tela: "campo" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ etapa: z.enum(["aceitar", "a_caminho", "cheguei"]), ...coord }));
    const passo = PROXIMA[e.etapa]!;
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const { os, cp, etapa } = await carregar(tx, s, id);
      if (!passo.de.includes(etapa)) throw new ErroApi(409, "passo_invalido", `O atendimento está "${etapa}" e não pode ir para "${passo.para}".`);
      if (!cp.tecnico_id) throw new ErroApi(409, "sem_tecnico", "Esse atendimento ainda não tem técnico.");
      const agora = a.agora();
      await atualizarCampo(tx, s.tenantId, id, { etapa: passo.para, [passo.campo]: agora, ...(e.etapa === "cheguei" ? { visitas: cp.visitas + 1 } : {}) });
      // chegou: a OS entra em execução (a OS do balcão segue igual)
      if (e.etapa === "cheguei" && ["aberta", "aprovada", "orcamento"].includes(os.status)) {
        const ctl = a.controle();
        await tx.updateTable("ordem_servico").set({ status: "execucao", atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("tenant_id", "=", s.tenantId).where("id", "=", id).execute();
      }
      await evento(tx, s, id, passo.para, e.lat, e.lng);
      const tec = (await tx.selectFrom("usuario").select("nome").where("tenant_id", "=", s.tenantId).where("id", "=", cp.tecnico_id).executeTakeFirst())?.nome ?? "o técnico";
      return { os, cp, tec };
    });
    if (e.etapa === "a_caminho") await avisarCliente(s, id, r.os.cliente_id, r.cp.contato_tel ?? r.os.telefone, `${r.tec.split(" ")[0]} está a caminho para o seu atendimento nº ${r.os.numero}. Acompanhe: ${link(r.cp.token)}`);
    return c.json(await a.emTenant(s.tenantId, (tx) => detalhe(tx, s, id)));
  });

  /** Diagnóstico, o que foi feito (laudo), medições e checklist; pode salvar várias vezes. */
  rota("PUT", "/v1/campo/os/:id/registro", { tela: "campo" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ diagnostico: z.string().trim().max(2000).optional(), laudo: z.string().trim().max(4000).optional(), medicoes: z.record(z.string().max(60), z.string().trim().max(60)).optional(), checklist: z.record(z.string().max(80), z.boolean()).optional() }));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const { cp, etapa } = await carregar(tx, s, id);
      if (etapa !== "no_local") throw new ErroApi(409, "nao_chegou", "Marque \"Cheguei\" antes de registrar o atendimento.");
      await atualizarCampo(tx, s.tenantId, id, {
        ...(e.diagnostico !== undefined ? { diagnostico: e.diagnostico } : {}),
        ...(e.medicoes ? { medicoes_json: JSON.stringify({ ...(cp.medicoes_json ? JSON.parse(cp.medicoes_json) : {}), ...e.medicoes }) } : {}),
        ...(e.checklist ? { checklist_json: JSON.stringify({ ...(cp.checklist_json ? JSON.parse(cp.checklist_json) : {}), ...e.checklist }) } : {}),
      });
      if (e.laudo !== undefined) await tx.updateTable("ordem_servico").set({ laudo: e.laudo, atualizado_em: a.agora() }).where("tenant_id", "=", s.tenantId).where("id", "=", id).execute();
      return detalhe(tx, s, id);
    });
    return c.json(r);
  });

  /** Foto de evidência com hora e GPS gravados (antes, depois, equipamento, medição, não atendida). */
  rota("POST", "/v1/campo/os/:id/fotos", { tela: "campo" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ tipo: z.enum(TIPOS_FOTO_CAMPO), imagem: z.string().regex(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/, "Envie uma foto JPEG, PNG ou WebP.").max(900_000, "Foto grande demais.").refine(ehImagemDeVerdade, NAO_E_FOTO), legenda: z.string().trim().max(120).optional(), ...coord }));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const { etapa } = await carregar(tx, s, id);
      if (etapa === "concluida") throw new ErroApi(409, "concluida", "Atendimento já concluído.");
      const n = await tx.selectFrom("os_foto").select((eb) => eb.fn.countAll().as("n")).where("tenant_id", "=", s.tenantId).where("os_id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
      if (Number(n?.n ?? 0) >= 20) throw new ErroApi(422, "muitas_fotos", "Até 20 fotos por atendimento.");
      await tx.insertInto("os_foto").values({ id: uuidv7(), tenant_id: s.tenantId, os_id: id, imagem: e.imagem, legenda: e.legenda ?? null, tipo: e.tipo, lat: micro(e.lat), lng: micro(e.lng), momento: a.agora(), ...a.controle() }).execute();
      return detalhe(tx, s, id);
    });
    return c.json(r, 201);
  });

  /** Busca no catálogo (serviços e materiais) para o técnico lançar o que usou. */
  rota("GET", "/v1/campo/catalogo", { tela: "campo" }, async (c) => {
    const s = c.get("sessao");
    const palavras = palavrasDe(c.req.query("q") ?? "");
    if (!palavras.length) return c.json([]);
    const r = await a.emTenant(s.tenantId, (tx) => {
      let q = tx.selectFrom("produto").select(["id", "descricao", "preco", "tipo"]).where("tenant_id", "=", s.tenantId).where("apagado_em", "is", null).where("ativo", "=", 1);
      for (const p of palavras) q = q.where("busca", "like", `%${p.replace(/[%_\\]/g, "")}%`);
      return q.orderBy("descricao").limit(8).execute();
    });
    return c.json(r);
  });

  /** Material usado ou serviço feito (do catálogo). */
  rota("POST", "/v1/campo/os/:id/itens", { tela: "campo" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ produto_id: z.uuid(), quantidade: z.number().int().min(1).max(999_000).default(1000) }));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const { etapa } = await carregar(tx, s, id);
      if (etapa !== "no_local") throw new ErroApi(409, "nao_chegou", "Marque \"Cheguei\" antes de lançar material.");
      const p = await tx.selectFrom("produto").select(["descricao", "unidade", "preco", "tipo"]).where("tenant_id", "=", s.tenantId).where("id", "=", e.produto_id).where("apagado_em", "is", null).executeTakeFirst();
      if (!p) throw naoEncontrado("Produto");
      await tx.insertInto("os_item").values({ id: uuidv7(), tenant_id: s.tenantId, os_id: id, produto_id: e.produto_id, tipo: p.tipo === "servico" ? "servico" : "peca", descricao: p.descricao, unidade: p.unidade, quantidade: e.quantidade, preco_unitario: p.preco, total: Math.round((e.quantidade * p.preco) / 1000), momento: a.agora(), ...a.controle() }).execute();
      return detalhe(tx, s, id);
    });
    return c.json(r, 201);
  });

  rota("DELETE", "/v1/campo/os/:id/itens/:item", { tela: "campo" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const item = c.req.param("item") ?? "";
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const { etapa } = await carregar(tx, s, id);
      if (etapa !== "no_local") throw new ErroApi(409, "nao_chegou", "Só dá para mexer nos itens no local.");
      const ctl = a.controle();
      await tx.updateTable("os_item").set({ apagado_em: a.agora(), atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("tenant_id", "=", s.tenantId).where("os_id", "=", id).where("id", "=", item).execute();
      return detalhe(tx, s, id);
    });
    return c.json(r);
  });

  /** "Não consegui atender": motivo e volta para a fila do despacho reagendar. */
  rota("POST", "/v1/campo/os/:id/nao-atendida", { tela: "campo" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ motivo: z.enum(MOTIVOS_NAO_ATENDIDA), obs: z.string().trim().max(500).optional(), ...coord }));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const { etapa } = await carregar(tx, s, id);
      if (["concluida", "nao_atendida"].includes(etapa)) throw new ErroApi(409, "passo_invalido", "Esse atendimento já foi encerrado.");
      await atualizarCampo(tx, s.tenantId, id, { etapa: "nao_atendida", nao_atendida_motivo: e.motivo });
      await evento(tx, s, id, "nao_atendida", e.lat, e.lng, `${e.motivo}${e.obs ? `: ${e.obs}` : ""}`);
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "campo", acao: "campo_nao_atendida", entidade: "ordem_servico", entidadeId: id, depois: { motivo: e.motivo } });
      return detalhe(tx, s, id);
    });
    return c.json(r);
  });

  /**
   * Concluir: confere as evidências, colhe a assinatura e cobra como a OS manda. Pago (na hora ou depois) vira venda:
   * Pix/cartão/link pela cobrança do Gesthor, dinheiro fica com o técnico (acerto), "depois" gera o boleto no receber.
   */
  rota("POST", "/v1/campo/os/:id/concluir", { tela: "campo" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(
      c,
      z.object({
        laudo: z.string().trim().max(4000).optional(),
        assinatura: z.string().regex(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/).max(400_000).refine(ehImagemDeVerdade, NAO_E_FOTO).optional(),
        assinatura_nome: z.string().trim().max(120).optional(),
        assinatura_doc: z.string().trim().max(20).optional(),
        pagamentos: z.array(z.object({ forma: z.enum(FORMAS), valor: z.number().int().min(1).max(100_000_000), detalhe: z.string().max(100).optional() })).max(5).default([]),
        vencimento_dias: z.number().int().min(1).max(90).default(7),
        ...coord,
      }),
    );
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const { os, cp, etapa } = await carregar(tx, s, id);
      if (etapa !== "no_local") throw new ErroApi(409, "nao_chegou", "Marque \"Cheguei\" antes de concluir.");
      const d = await detalhe(tx, s, id);
      if (d.faltando.length) throw new ErroApi(422, "faltam_evidencias", `Falta: ${d.faltando.join(", ")}.`);
      if (d.exigencias.assinatura && (!e.assinatura || !e.assinatura_nome || e.assinatura_nome.length < 2)) throw new ErroApi(422, "falta_assinatura", "Falta a assinatura do cliente com o nome.");
      let vendaId: string | null = null;
      let dinheiro = 0;
      if (cp.cobranca !== "nao_cobrar" && d.total > 0) {
        const pags = cp.cobranca === "depois" ? [{ forma: "boleto" as const, valor: d.total }] : e.pagamentos;
        if (!pags.length) throw new ErroApi(422, "sem_pagamento", "Informe como o cliente pagou.");
        if (pags.some((p) => p.forma === "crediario")) throw new ErroApi(422, "forma", "No campo, a cobrança para depois sai por boleto.");
        const prods = await tx.selectFrom("produto").select(["id", "codigo", "controla_estoque"]).where("tenant_id", "=", s.tenantId).where("id", "in", [...new Set(d.itens.map((i) => i.produto_id))]).execute();
        const itens: (ItemEntrada & { produto: { id: string; codigo: string; descricao: string; unidade: string; controla_estoque: number } })[] = d.itens.map((i) => {
          const p = prods.find((x) => x.id === i.produto_id);
          return { produto: { id: i.produto_id, codigo: p?.codigo ?? "", descricao: i.descricao, unidade: i.unidade, controla_estoque: p?.controla_estoque ?? 0 }, precoUnitario: i.preco_unitario, quantidade: i.quantidade, desconto: 0 };
        });
        vendaId = uuidv7();
        // dinheiro na rua não passa por caixa aberto: fica com o técnico e entra no acerto dele
        await gravarVenda(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, loja: os.loja_id, terminal: null, sessaoId: null, id: vendaId, itens, desconto: 0, pagamentos: pags, clienteId: os.cliente_id, cpfNota: null, boleto: { prazos: [e.vencimento_dias] } });
        dinheiro = pags.filter((p) => p.forma === "dinheiro").reduce((t, p) => t + p.valor, 0);
      }
      const agora = a.agora();
      const ctl = a.controle();
      await tx
        .updateTable("ordem_servico")
        .set({ status: "entregue", entregue_em: agora, recebido_por: e.assinatura_nome ?? null, assinatura: e.assinatura ?? null, venda_id: vendaId, ...(e.laudo !== undefined ? { laudo: e.laudo } : {}), tecnico_id: cp.tecnico_id ?? s.usuarioId, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc })
        .where("tenant_id", "=", s.tenantId)
        .where("id", "=", id)
        .execute();
      await atualizarCampo(tx, s.tenantId, id, { etapa: "concluida", concluida_em: agora, assinatura_nome: e.assinatura_nome ?? null, assinatura_doc: e.assinatura_doc ?? null, dinheiro_com_tecnico: dinheiro || null });
      await evento(tx, s, id, "concluida", e.lat, e.lng);
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "campo", acao: "campo_concluida", entidade: "ordem_servico", entidadeId: id, depois: { cobranca: cp.cobranca, total: d.total, venda_id: vendaId } });
      return { os, cp, total: d.total, vendaId };
    });
    // resumo para o cliente, com o link (fotos, recibo e a pesquisa de satisfação)
    const valor = r.cp.cobranca === "nao_cobrar" || !r.total ? "sem custo" : `R$ ${(r.total / 100).toFixed(2).replace(".", ",")}`;
    await avisarCliente(s, id, r.os.cliente_id, r.cp.contato_tel ?? r.os.telefone, `Atendimento nº ${r.os.numero} concluído (${valor}). Veja o resumo e avalie de 1 a 5: ${link(r.cp.token)}`);
    return c.json({ ...(await a.emTenant(s.tenantId, (tx) => detalhe(tx, s, id))), venda_id: r.vendaId }, 201);
  });

  // ================= relatórios do campo (spec 81 item 94) =================
  rota("GET", "/v1/campo/relatorio", { tela: "campo_despacho" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDe(s, c.req.query("loja"), "campo_despacho");
    const hoje = hojeEm("America/Sao_Paulo", a.agora());
    const de = c.req.query("de") ?? `${hoje.slice(0, 8)}01`;
    const ate = c.req.query("ate") ?? hoje;
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const lista = await tx
        .selectFrom("os_campo")
        .innerJoin("ordem_servico", "ordem_servico.id", "os_campo.os_id")
        .select(["os_campo.os_id", "os_campo.tecnico_id", "os_campo.etapa", "os_campo.visitas", "os_campo.chegada_em", "os_campo.concluida_em", "os_campo.nao_atendida_motivo", "os_campo.avaliacao", "os_campo.criado_em", "os_campo.cobranca", "ordem_servico.venda_id"])
        .where("os_campo.tenant_id", "=", s.tenantId)
        .where("ordem_servico.loja_id", "=", loja)
        .where("os_campo.data", ">=", de)
        .where("os_campo.data", "<=", ate)
        .where("os_campo.apagado_em", "is", null)
        .execute();
      const vendas = lista.filter((x) => x.venda_id).map((x) => x.venda_id!);
      const totais = vendas.length ? await tx.selectFrom("venda").select(["id", "total"]).where("tenant_id", "=", s.tenantId).where("id", "in", vendas).execute() : [];
      const naoAtendidas = await tx.selectFrom("campo_evento").select(["os_id", "usuario_id", "obs"]).where("tenant_id", "=", s.tenantId).where("etapa", "=", "nao_atendida").where("os_id", "in", lista.length ? lista.map((x) => x.os_id) : ["00000000-0000-0000-0000-000000000000"]).execute();
      const nomes = await tx.selectFrom("usuario").select(["id", "nome"]).where("tenant_id", "=", s.tenantId).execute();
      const media = (xs: number[]) => (xs.length ? Math.round(xs.reduce((t, x) => t + x, 0) / xs.length) : null);
      const porTec = new Map<string, typeof lista>();
      for (const x of lista) porTec.set(x.tecnico_id ?? "", [...(porTec.get(x.tecnico_id ?? "") ?? []), x]);
      const linhas = [...porTec.entries()].map(([tec, xs]) => {
        const concl = xs.filter((x) => x.etapa === "concluida");
        const notas = xs.filter((x) => x.avaliacao).map((x) => x.avaliacao!);
        return {
          tecnico_id: tec || null,
          tecnico: nomes.find((n) => n.id === tec)?.nome ?? "Sem técnico",
          os: xs.length,
          concluidas: concl.length,
          primeira_visita_pct: concl.length ? Math.round((concl.filter((x) => x.visitas <= 1).length * 100) / concl.length) : null,
          minutos_no_local: media(concl.map((x) => minutos(x.chegada_em, x.concluida_em)).filter((v): v is number => v !== null)),
          minutos_ate_chegar: media(xs.map((x) => minutos(x.criado_em, x.chegada_em)).filter((v): v is number => v !== null)),
          nao_atendidas: naoAtendidas.filter((n) => n.usuario_id === tec).length,
          valor_cobrado: totais.filter((t) => xs.some((x) => x.venda_id === t.id)).reduce((t, v) => t + v.total, 0),
          avaliacao_media: notas.length ? Math.round((notas.reduce((t, n) => t + n, 0) / notas.length) * 10) / 10 : null,
        };
      });
      const motivos: Record<string, number> = {};
      for (const n of naoAtendidas) {
        const m = (n.obs ?? "outro").split(":")[0]!;
        motivos[m] = (motivos[m] ?? 0) + 1;
      }
      return { de, ate, tecnicos: linhas.sort((x, y) => y.os - x.os), nao_atendidas_por_motivo: motivos };
    });
    return c.json(r);
  });

  // ================= cliente final acompanha (sem login) =================
  async function doToken(token: string) {
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) throw naoEncontrado("Atendimento");
    const ix = await a.semTenant((tx) => tx.selectFrom("campo_indice").select(["tenant_id", "os_id"]).where("token", "=", token).executeTakeFirst());
    if (!ix) throw naoEncontrado("Atendimento");
    return ix;
  }
  rota("GET", "/v1/publico/campo/:token", { publica: true }, async (c) => {
    const ix = await doToken(c.req.param("token") ?? "");
    const r = await a.emTenant(ix.tenant_id, async (tx) => {
      const os = await tx.selectFrom("ordem_servico").select(["numero", "cliente_nome", "defeito", "laudo", "status", "loja_id"]).where("tenant_id", "=", ix.tenant_id).where("id", "=", ix.os_id).executeTakeFirstOrThrow();
      const cp = await tx.selectFrom("os_campo").selectAll().where("tenant_id", "=", ix.tenant_id).where("os_id", "=", ix.os_id).executeTakeFirstOrThrow();
      const emp = await tx.selectFrom("loja").select(["nome", "telefone"]).where("tenant_id", "=", ix.tenant_id).where("id", "=", os.loja_id).executeTakeFirstOrThrow();
      const tec = cp.tecnico_id ? ((await tx.selectFrom("usuario").select("nome").where("tenant_id", "=", ix.tenant_id).where("id", "=", cp.tecnico_id).executeTakeFirst())?.nome ?? null) : null;
      const fotos = cp.etapa === "concluida" ? await tx.selectFrom("os_foto").select(["imagem", "tipo"]).where("tenant_id", "=", ix.tenant_id).where("os_id", "=", ix.os_id).where("tipo", "in", ["antes", "depois"]).where("apagado_em", "is", null).execute() : [];
      return {
        empresa: emp.nome, telefone: emp.telefone, numero: os.numero, cliente: os.cliente_nome.split(" ")[0], problema: os.defeito, feito: cp.etapa === "concluida" ? os.laudo : null,
        data: cp.data, janela_ini: cp.janela_ini, janela_fim: cp.janela_fim, etapa: cp.etapa, tecnico: tec?.split(" ")[0] ?? null, a_caminho_em: cp.a_caminho_em, chegada_em: cp.chegada_em, concluida_em: cp.concluida_em,
        fotos, avaliacao: cp.avaliacao,
      };
    });
    return c.json(r);
  });
  rota("POST", "/v1/publico/campo/:token/avaliacao", { publica: true }, async (c) => {
    const ix = await doToken(c.req.param("token") ?? "");
    const e = await corpo(c, z.object({ nota: z.number().int().min(1).max(5), comentario: z.string().trim().max(500).optional() }));
    await a.emTenant(ix.tenant_id, async (tx) => {
      const cp = await tx.selectFrom("os_campo").select(["etapa", "avaliacao"]).where("tenant_id", "=", ix.tenant_id).where("os_id", "=", ix.os_id).executeTakeFirstOrThrow();
      if (cp.etapa !== "concluida") throw new ErroApi(409, "nao_concluida", "A avaliação abre quando o atendimento termina.");
      if (cp.avaliacao) throw new ErroApi(409, "ja_avaliou", "Você já avaliou esse atendimento. Obrigado!");
      await tx.updateTable("os_campo").set({ avaliacao: e.nota, avaliacao_comentario: e.comentario ?? null, atualizado_em: a.agora() }).where("tenant_id", "=", ix.tenant_id).where("os_id", "=", ix.os_id).execute();
    });
    return c.json({ ok: true });
  });
  return { abrirDeFora };
}
