/**
 * Agenda (spec 67 §25): profissionais com jornada, horários livres, marcação por dentro (tela, força de vendas),
 * pelo link público e pela IA do WhatsApp; status, encaixe, bloqueio e "iniciar atendimento" (vira OS).
 */
import {
  FORMAS,
  JORNADA_COMERCIAL,
  OCUPA_HORARIO,
  conferirJornada,
  dentroDaJornada,
  diaBrDe,
  exigirTela,
  horaBrDe,
  horariosLivres,
  inicioDoDiaBr,
  sobrepoe,
  telasDoUsuario,
  textoBusca,
  transicaoAgendaValida,
  uuidv7,
  type ItemEntrada,
  type Jornada,
} from "@caixai/core";
import type { Tx } from "@caixai/db";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { Contexto, Sessao } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { sessaoAberta } from "../servicos/caixa.js";
import { auditar } from "../servicos/empresa.js";
import { gravarVenda } from "../servicos/vendas.js";
import { travarSequencia } from "../servicos/trava.js";

const MIN = 60_000;
const DIA = /^\d{4}-\d{2}-\d{2}$/;
const HORA = /^\d{2}:\d{2}$/;
const TIPOS = ["atendimento", "visita", "bloqueio"] as const;
const LOCAIS = ["empresa", "cliente", "online"] as const;
const soDigitos = (t: string | null | undefined) => (t ?? "").replace(/\D/g, "");

export interface Config {
  rotulo: string;
  intervalo_min: number;
  antecedencia_min: number;
  janela_dias: number;
  avisar_whatsapp: boolean;
  /** Spec 78: null = atendimento abre OS; "saude" | "beleza" = abre a ficha do cliente. */
  ficha_modelo: "saude" | "beleza" | null;
}
const PADRAO: Config = { rotulo: "Profissional", intervalo_min: 15, antecedencia_min: 120, janela_dias: 30, avisar_whatsapp: false, ficha_modelo: null };

type Prof = { id: string; loja_id: string; nome: string; usuario_id: string | null; cor: string | null; ativo: number; online: number; jornada_json: string; servicos_json: string | null; conselho?: string | null; especialidade?: string | null };
const visaoProf = (p: Prof) => ({ id: p.id, nome: p.nome, usuario_id: p.usuario_id, cor: p.cor, ativo: p.ativo === 1, online: p.online === 1, jornada: JSON.parse(p.jornada_json) as Jornada, servicos: p.servicos_json ? (JSON.parse(p.servicos_json) as string[]) : [], conselho: p.conselho ?? null, especialidade: p.especialidade ?? null });

export function registrarAgenda({ a, rota, corpo, idDaRota, whatsapp, terminalLocal }: Contexto, os: { abrirOs: (s: Sessao, loja: string, e: { cliente_id?: string; cliente_nome?: string; telefone?: string; equipamento: string; defeito: string; observacoes?: string }) => Promise<string> }) {
  const lojaDe = (s: Sessao, pedida: string | undefined, tela: "agenda" | "agenda_equipe" = "agenda") => {
    const l = pedida ?? (s.acesso.lojas.length === 1 ? s.acesso.lojas[0] : undefined);
    if (!l) throw new ErroApi(422, "escolher_loja", "Escolha a loja.");
    exigirTela(s.acesso, tela, l);
    return l;
  };
  /** Sem "Agenda da equipe": vê e mexe só na própria agenda (o vendedor, o técnico, o médico que usa o sistema). */
  const veTudo = (s: Sessao) => !!s.acesso.dono || telasDoUsuario(s.acesso).has("agenda_equipe");
  const conferirProf = (s: Sessao, p: { usuario_id: string | null }) => {
    if (!veTudo(s) && p.usuario_id !== s.usuarioId) throw naoEncontrado("Agenda");
  };

  async function configDe(tx: Tx, tenantId: string, loja: string): Promise<Config> {
    const r = await tx.selectFrom("agenda_config").selectAll().where("tenant_id", "=", tenantId).where("loja_id", "=", loja).where("apagado_em", "is", null).executeTakeFirst();
    return r ? { rotulo: r.rotulo, intervalo_min: r.intervalo_min, antecedencia_min: r.antecedencia_min, janela_dias: r.janela_dias, avisar_whatsapp: r.avisar_whatsapp === 1, ficha_modelo: r.ficha_modelo === "saude" || r.ficha_modelo === "beleza" ? r.ficha_modelo : null } : { ...PADRAO };
  }
  const profDe = async (tx: Tx, tenantId: string, id: string) => {
    const p = (await tx.selectFrom("agenda_profissional").selectAll().where("tenant_id", "=", tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst()) as Prof | undefined;
    if (!p) throw naoEncontrado("Profissional");
    return p;
  };
  /** Ocupado do profissional num intervalo (atendimentos ativos e bloqueios), tirando um agendamento (o que está sendo remarcado). */
  const ocupados = (tx: Tx, tenantId: string, prof: string, de: number, ate: number, tirar?: string) => {
    let q = tx.selectFrom("agendamento").select(["id", "inicio", "fim", "titulo", "tipo"]).where("tenant_id", "=", tenantId).where("profissional_id", "=", prof).where("apagado_em", "is", null).where("inicio", "<", ate).where("fim", ">", de).where("status", "in", [...OCUPA_HORARIO]);
    if (tirar) q = q.where("id", "!=", tirar);
    return q.execute();
  };
  const duracaoDe = async (tx: Tx, tenantId: string, servico: string | null | undefined, pedida: number | null | undefined, tipo: string) => {
    if (servico) {
      const p = await tx.selectFrom("produto").select(["id", "descricao", "duracao_min", "preco"]).where("tenant_id", "=", tenantId).where("id", "=", servico).where("apagado_em", "is", null).executeTakeFirst();
      if (!p) throw naoEncontrado("Serviço");
      return { duracao: pedida ?? p.duracao_min ?? 30, servico: p };
    }
    return { duracao: pedida ?? (tipo === "visita" ? 60 : 30), servico: null };
  };
  /** Cliente do cadastro pelo telefone (o mesmo número que já comprou). */
  const clientePeloFone = async (tx: Tx, tenantId: string, fone: string) => {
    const d = soDigitos(fone);
    if (d.length < 10) return null;
    const cs = await tx.selectFrom("cliente").select(["id", "nome", "telefone"]).where("tenant_id", "=", tenantId).where("apagado_em", "is", null).where("telefone", "is not", null).execute();
    return cs.find((c) => soDigitos(c.telefone).endsWith(d.slice(-9))) ?? null;
  };

  /** Grava um agendamento conferindo jornada e conflito (trava por profissional). Usado por dentro, pelo link e pela IA. */
  async function marcar(
    tx: Tx,
    o: { tenantId: string; loja: string; prof: Prof; inicio: number; duracao: number; tipo: string; servico: { id: string; descricao: string } | null; clienteId: string | null; clienteNome: string | null; telefone: string | null; localTipo: string; endereco: string | null; observacao: string | null; titulo: string | null; origem: string; usuarioId: string | null; encaixe: boolean },
  ) {
    const fim = o.inicio + o.duracao * MIN;
    await travarSequencia(tx, "agenda", o.tenantId, o.prof.id);
    if (!o.encaixe) {
      if (o.tipo !== "bloqueio" && !dentroDaJornada(JSON.parse(o.prof.jornada_json) as Jornada, o.inicio, fim))
        throw new ErroApi(409, "fora_da_jornada", `${o.prof.nome} não atende nesse horário (${horaBrDe(o.inicio)} a ${horaBrDe(fim)}).`);
      const bate = (await ocupados(tx, o.tenantId, o.prof.id, o.inicio, fim))[0];
      if (bate) throw new ErroApi(409, "horario_ocupado", `Esse horário bate com "${bate.titulo}" (${horaBrDe(bate.inicio)} a ${horaBrDe(bate.fim)}).`);
    }
    let clienteId = o.clienteId;
    let nome = o.clienteNome;
    let fone = o.telefone;
    if (clienteId) {
      const c = await tx.selectFrom("cliente").select(["nome", "telefone"]).where("tenant_id", "=", o.tenantId).where("id", "=", clienteId).where("apagado_em", "is", null).executeTakeFirst();
      if (!c) throw naoEncontrado("Cliente");
      nome = nome ?? c.nome;
      fone = fone ?? c.telefone;
    } else if (fone) clienteId = (await clientePeloFone(tx, o.tenantId, fone))?.id ?? null;
    if (o.tipo !== "bloqueio" && (!nome || nome.trim().length < 2)) throw new ErroApi(422, "sem_cliente", "Informe o nome do cliente.");
    const titulo = (o.titulo?.trim() || (o.tipo === "bloqueio" ? "Bloqueio" : o.tipo === "visita" ? `Visita: ${nome}` : (o.servico?.descricao ?? "Atendimento"))).slice(0, 120);
    const id = uuidv7();
    const token = randomBytes(18).toString("base64url");
    await tx
      .insertInto("agendamento")
      .values({
        id, tenant_id: o.tenantId, loja_id: o.loja, profissional_id: o.prof.id, tipo: o.tipo, status: "marcado", inicio: o.inicio, fim,
        cliente_id: clienteId, cliente_nome: o.tipo === "bloqueio" ? null : (nome?.trim() ?? null), telefone: fone ? soDigitos(fone) : null, servico_id: o.servico?.id ?? null, titulo,
        local_tipo: o.localTipo, endereco: o.endereco, via: o.origem, observacao: o.observacao, token, os_id: null, venda_id: null, pedido_id: null,
        usuario_id: o.usuarioId, momento: a.agora(), ...a.controle(),
      })
      .execute();
    return { id, token, fim, titulo, clienteId, nome, fone };
  }
  const indexar = (tenantId: string, id: string, token: string) => a.semTenant((tx) => tx.insertInto("agendamento_indice").values({ id: uuidv7(), token, tenant_id: tenantId, agendamento_id: id, criado_em: a.agora() }).execute());
  const quando = (ms: number) => `${diaBrDe(ms).split("-").reverse().join("/")} às ${horaBrDe(ms)}`;
  /** Aviso ao cliente pelo WhatsApp da loja, só se a empresa ligou a opção. */
  const avisar = async (tenantId: string, cfg: Config, r: { clienteId: string | null; fone: string | null; titulo: string }, inicio: number, prof: string, loja: string) => {
    if (!cfg.avisar_whatsapp || !r.fone) return;
    await whatsapp.avisar(tenantId, r.clienteId, r.fone, `${loja}: ${r.titulo} marcado para ${quando(inicio)} com ${prof}.`).catch(() => false);
  };

  // ---------- configuração ----------
  rota("GET", "/v1/agenda/config", { tela: "agenda" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDe(s, c.req.query("loja"));
    const r = await a.emTenant(s.tenantId, (tx) => configDe(tx, s.tenantId, loja));
    const link = await a.semTenant((tx) => tx.selectFrom("agenda_link").select("token").where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("ativo", "=", 1).executeTakeFirst());
    return c.json({ ...r, link: link?.token ?? null, pode_configurar: veTudo(s) });
  });
  rota("PUT", "/v1/agenda/config", { tela: "agenda_equipe" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ loja: z.uuid().optional(), rotulo: z.string().trim().min(3).max(30).optional(), intervalo_min: z.union([z.literal(5), z.literal(10), z.literal(15), z.literal(20), z.literal(30), z.literal(60)]).optional(), antecedencia_min: z.number().int().min(0).max(10080).optional(), janela_dias: z.number().int().min(1).max(365).optional(), avisar_whatsapp: z.boolean().optional(), ficha_modelo: z.enum(["saude", "beleza"]).nullable().optional() }));
    const loja = lojaDe(s, e.loja, "agenda_equipe");
    await a.emTenant(s.tenantId, async (tx) => {
      const atual = await configDe(tx, s.tenantId, loja);
      const novo = { rotulo: e.rotulo ?? atual.rotulo, intervalo_min: e.intervalo_min ?? atual.intervalo_min, antecedencia_min: e.antecedencia_min ?? atual.antecedencia_min, janela_dias: e.janela_dias ?? atual.janela_dias, avisar_whatsapp: (e.avisar_whatsapp ?? atual.avisar_whatsapp) ? 1 : 0, ficha_modelo: e.ficha_modelo !== undefined ? e.ficha_modelo : atual.ficha_modelo };
      const ja = await tx.selectFrom("agenda_config").select("id").where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).executeTakeFirst();
      const ctl = a.controle();
      if (ja) await tx.updateTable("agenda_config").set({ ...novo, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", ja.id).execute();
      else await tx.insertInto("agenda_config").values({ id: uuidv7(), tenant_id: s.tenantId, loja_id: loja, ...novo, ...ctl }).execute();
    });
    return c.json({ ok: true });
  });
  rota("POST", "/v1/agenda/link", { tela: "agenda_equipe" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ loja: z.uuid().optional(), ligado: z.boolean() }));
    const loja = lojaDe(s, e.loja, "agenda_equipe");
    // trocar o link desliga o antigo (QR que vazou para quem não devia)
    const token = e.ligado ? randomBytes(18).toString("base64url") : null;
    await a.semTenant(async (tx) => {
      await tx.updateTable("agenda_link").set({ ativo: 0 }).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).execute();
      if (token) await tx.insertInto("agenda_link").values({ id: uuidv7(), token, tenant_id: s.tenantId, loja_id: loja, ativo: 1, criado_em: a.agora() }).execute();
    });
    return c.json({ token });
  });

  // ---------- profissionais ----------
  const EntradaProf = z.object({
    nome: z.string().trim().min(2).max(80),
    usuario_id: z.uuid().nullable().optional(),
    cor: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable().optional(),
    online: z.boolean().optional(),
    ativo: z.boolean().optional(),
    jornada: z.record(z.string(), z.array(z.tuple([z.string(), z.string()])).max(6)).optional(),
    servicos: z.array(z.uuid()).max(200).optional(),
    /** clínica (spec 82): "CRM 12345/GO" e especialidade, saem na receita e no atestado */
    conselho: z.string().trim().max(40).nullable().optional(),
    especialidade: z.string().trim().max(60).nullable().optional(),
  });
  rota("GET", "/v1/agenda/profissionais", { tela: "agenda" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDe(s, c.req.query("loja"));
    const ps = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("agenda_profissional").selectAll().where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("apagado_em", "is", null).orderBy("nome").execute());
    return c.json((ps as Prof[]).filter((p) => veTudo(s) || p.usuario_id === s.usuarioId).map(visaoProf));
  });
  rota("POST", "/v1/agenda/profissionais", { tela: "agenda_equipe" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, EntradaProf.extend({ loja: z.uuid().optional() }));
    const loja = lojaDe(s, e.loja, "agenda_equipe");
    const jornada = (e.jornada ?? JORNADA_COMERCIAL) as Jornada;
    const erro = conferirJornada(jornada);
    if (erro) throw new ErroApi(422, "jornada_invalida", erro);
    const id = uuidv7();
    await a.emTenant(s.tenantId, async (tx) => {
      if (e.usuario_id) {
        const u = await tx.selectFrom("usuario").select("id").where("tenant_id", "=", s.tenantId).where("id", "=", e.usuario_id).executeTakeFirst();
        if (!u) throw naoEncontrado("Usuário");
        const ja = await tx.selectFrom("agenda_profissional").select("nome").where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("usuario_id", "=", e.usuario_id).where("apagado_em", "is", null).executeTakeFirst();
        if (ja) throw new ErroApi(409, "ja_tem_agenda", `Esse usuário já tem agenda (${ja.nome}).`);
      }
      await tx.insertInto("agenda_profissional").values({ id, tenant_id: s.tenantId, loja_id: loja, nome: e.nome, usuario_id: e.usuario_id ?? null, cor: e.cor ?? null, conselho: e.conselho ?? null, especialidade: e.especialidade ?? null, ativo: e.ativo === false ? 0 : 1, online: e.online === false ? 0 : 1, jornada_json: JSON.stringify(jornada), servicos_json: e.servicos?.length ? JSON.stringify(e.servicos) : null, ...a.controle() }).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: loja, tela: "agenda", acao: "profissional", entidade: "agenda_profissional", entidadeId: id, depois: { nome: e.nome } });
    });
    return c.json({ id }, 201);
  });
  rota("PATCH", "/v1/agenda/profissionais/:id", { tela: "agenda_equipe" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, EntradaProf.partial());
    if (e.jornada) {
      const erro = conferirJornada(e.jornada as Jornada);
      if (erro) throw new ErroApi(422, "jornada_invalida", erro);
    }
    await a.emTenant(s.tenantId, async (tx) => {
      const p = await profDe(tx, s.tenantId, id);
      exigirTela(s.acesso, "agenda_equipe", p.loja_id);
      const ctl = a.controle();
      await tx
        .updateTable("agenda_profissional")
        .set({
          ...(e.nome ? { nome: e.nome } : {}), ...(e.usuario_id !== undefined ? { usuario_id: e.usuario_id } : {}), ...(e.cor !== undefined ? { cor: e.cor } : {}),
          ...(e.online !== undefined ? { online: e.online ? 1 : 0 } : {}), ...(e.ativo !== undefined ? { ativo: e.ativo ? 1 : 0 } : {}),
          ...(e.conselho !== undefined ? { conselho: e.conselho } : {}), ...(e.especialidade !== undefined ? { especialidade: e.especialidade } : {}),
          ...(e.jornada ? { jornada_json: JSON.stringify(e.jornada) } : {}), ...(e.servicos ? { servicos_json: e.servicos.length ? JSON.stringify(e.servicos) : null } : {}),
          atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc,
        })
        .where("id", "=", id)
        .execute();
    });
    return c.json({ ok: true });
  });
  /** A agenda de quem está logado (vendedor, técnico): cria na primeira vez, com a jornada comercial. */
  rota("POST", "/v1/agenda/eu", { tela: "agenda" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDe(s, undefined);
    const p = await a.emTenant(s.tenantId, async (tx) => {
      const ja = (await tx.selectFrom("agenda_profissional").selectAll().where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("usuario_id", "=", s.usuarioId).where("apagado_em", "is", null).executeTakeFirst()) as Prof | undefined;
      if (ja) return ja;
      const u = await tx.selectFrom("usuario").select("nome").where("id", "=", s.usuarioId).executeTakeFirstOrThrow();
      const novo = { id: uuidv7(), tenant_id: s.tenantId, loja_id: loja, nome: u.nome, usuario_id: s.usuarioId, cor: null, ativo: 1, online: 0, jornada_json: JSON.stringify(JORNADA_COMERCIAL), servicos_json: null, conselho: null, especialidade: null };
      await tx.insertInto("agenda_profissional").values({ ...novo, ...a.controle() }).execute();
      return novo as Prof;
    });
    return c.json(visaoProf(p));
  });

  // ---------- agenda por dentro ----------
  rota("GET", "/v1/agenda", { tela: "agenda" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDe(s, c.req.query("loja"));
    const de = DIA.test(c.req.query("de") ?? "") ? c.req.query("de")! : diaBrDe(a.agora());
    const ate = DIA.test(c.req.query("ate") ?? "") ? c.req.query("ate")! : de;
    if (inicioDoDiaBr(ate) - inicioDoDiaBr(de) > 62 * 86_400_000) throw new ErroApi(422, "periodo_grande", "Escolha até 2 meses.");
    const prof = c.req.query("profissional");
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const profs = ((await tx.selectFrom("agenda_profissional").selectAll().where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("apagado_em", "is", null).orderBy("nome").execute()) as Prof[]).filter((p) => veTudo(s) || p.usuario_id === s.usuarioId);
      const ids = profs.filter((p) => !prof || p.id === prof).map((p) => p.id);
      const ags = ids.length
        ? await tx.selectFrom("agendamento as g").leftJoin("produto as p", "p.id", "g.servico_id").select(["g.id", "g.profissional_id", "g.tipo", "g.status", "g.inicio", "g.fim", "g.cliente_id", "g.cliente_nome", "g.telefone", "g.titulo", "g.local_tipo", "g.endereco", "g.via", "g.observacao", "g.os_id", "g.servico_id", "p.preco as servico_preco"]).where("g.tenant_id", "=", s.tenantId).where("g.profissional_id", "in", ids).where("g.apagado_em", "is", null).where("g.inicio", ">=", inicioDoDiaBr(de)).where("g.inicio", "<", inicioDoDiaBr(ate) + 86_400_000).orderBy("g.inicio").execute()
        : [];
      // dia e hora já em Brasília: a IA não converte timestamp (errava o fuso)
      const nomes = new Map(profs.map((p) => [p.id, p.nome]));
      return { profissionais: profs.map(visaoProf), agendamentos: ags.map((g) => ({ ...g, dia: diaBrDe(g.inicio), hora_inicio: horaBrDe(g.inicio), hora_fim: horaBrDe(g.fim), profissional: nomes.get(g.profissional_id) ?? "" })), config: await configDe(tx, s.tenantId, loja) };
    });
    return c.json(r);
  });

  rota("GET", "/v1/agenda/livres", { tela: "agenda" }, async (c) => {
    const s = c.get("sessao");
    const dia = c.req.query("dia") ?? "";
    if (!DIA.test(dia)) throw new ErroApi(422, "dia", "Escolha o dia.");
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const p = await profDe(tx, s.tenantId, c.req.query("profissional") ?? "");
      conferirProf(s, p);
      const cfg = await configDe(tx, s.tenantId, p.loja_id);
      const { duracao } = await duracaoDe(tx, s.tenantId, c.req.query("servico") || null, Number(c.req.query("duracao")) || null, "atendimento");
      const oc = await ocupados(tx, s.tenantId, p.id, inicioDoDiaBr(dia), inicioDoDiaBr(dia) + 86_400_000);
      return horariosLivres({ jornada: JSON.parse(p.jornada_json) as Jornada, dia, duracaoMin: duracao, intervaloMin: cfg.intervalo_min, ocupados: oc, agora: a.agora(), antecedenciaMin: 0 });
    });
    return c.json(r.map((t) => ({ inicio: t, hora: horaBrDe(t) })));
  });

  const EntradaAgendamento = z.object({
    profissional_id: z.uuid().optional(),
    tipo: z.enum(TIPOS).default("atendimento"),
    inicio: z.number().int().optional(),
    dia: z.string().regex(DIA).optional(),
    hora: z.string().regex(HORA).optional(),
    duracao_min: z.number().int().min(5).max(1440).optional(),
    servico_id: z.uuid().nullable().optional(),
    cliente_id: z.uuid().nullable().optional(),
    cliente_nome: z.string().trim().max(120).nullable().optional(),
    telefone: z.string().trim().max(20).nullable().optional(),
    local_tipo: z.enum(LOCAIS).optional(),
    endereco: z.string().trim().max(300).nullable().optional(),
    observacao: z.string().trim().max(1000).nullable().optional(),
    titulo: z.string().trim().max(120).nullable().optional(),
    /** O de dentro pode encaixar fora da jornada ou por cima de outro (ex.: urgência). */
    encaixe: z.boolean().default(false),
  });
  const inicioDe = (e: { inicio?: number | undefined; dia?: string | undefined; hora?: string | undefined }) => {
    if (e.inicio) return e.inicio;
    if (e.dia && e.hora) return inicioDoDiaBr(e.dia) + (Number(e.hora.slice(0, 2)) * 60 + Number(e.hora.slice(3))) * MIN;
    throw new ErroApi(422, "horario", "Escolha o dia e o horário.");
  };

  rota("POST", "/v1/agenda", { tela: "agenda" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, EntradaAgendamento);
    const inicio = inicioDe(e);
    const r = await a.emTenant(s.tenantId, async (tx) => {
      // sem profissional: a agenda de quem está marcando (vendedor marcando a própria visita)
      let prof: Prof;
      if (e.profissional_id) prof = await profDe(tx, s.tenantId, e.profissional_id);
      else {
        const meu = (await tx.selectFrom("agenda_profissional").selectAll().where("tenant_id", "=", s.tenantId).where("usuario_id", "=", s.usuarioId).where("apagado_em", "is", null).executeTakeFirst()) as Prof | undefined;
        if (!meu) throw new ErroApi(422, "sem_profissional", "Escolha de quem é a agenda.");
        prof = meu;
      }
      exigirTela(s.acesso, "agenda", prof.loja_id);
      conferirProf(s, prof);
      const { duracao, servico } = await duracaoDe(tx, s.tenantId, e.servico_id, e.duracao_min, e.tipo);
      const local = e.local_tipo ?? (e.tipo === "visita" ? "cliente" : "empresa");
      if (local === "cliente" && e.tipo !== "bloqueio" && !e.endereco && !e.cliente_id) throw new ErroApi(422, "endereco", "Atendimento no cliente: informe o endereço ou escolha o cliente do cadastro.");
      let endereco = e.endereco ?? null;
      if (local === "cliente" && !endereco && e.cliente_id) {
        const cl = await tx.selectFrom("cliente").select("endereco_json").where("tenant_id", "=", s.tenantId).where("id", "=", e.cliente_id).executeTakeFirst();
        const en = cl?.endereco_json ? (typeof cl.endereco_json === "string" ? JSON.parse(cl.endereco_json) : cl.endereco_json) : null;
        endereco = en ? [en.logradouro && `${en.logradouro}, ${en.numero ?? "s/n"}`, en.bairro, en.municipio].filter(Boolean).join(" - ") : null;
      }
      const g = await marcar(tx, {
        tenantId: s.tenantId, loja: prof.loja_id, prof, inicio, duracao, tipo: e.tipo, servico, clienteId: e.cliente_id ?? null, clienteNome: e.cliente_nome ?? null, telefone: e.telefone ?? null,
        localTipo: local, endereco, observacao: e.observacao ?? null, titulo: e.titulo ?? null, origem: telasDoUsuario(s.acesso).has("forca_vendas") && e.tipo === "visita" ? "forca_vendas" : "interno", usuarioId: s.usuarioId, encaixe: e.encaixe,
      });
      const lj = await tx.selectFrom("loja").select("nome").where("id", "=", prof.loja_id).executeTakeFirst();
      return { g, prof, cfg: await configDe(tx, s.tenantId, prof.loja_id), loja: lj?.nome ?? "" };
    });
    await indexar(s.tenantId, r.g.id, r.g.token);
    if (e.tipo !== "bloqueio") await avisar(s.tenantId, r.cfg, r.g, inicio, r.prof.nome, r.loja);
    return c.json({ id: r.g.id, token: r.g.token, inicio, fim: r.g.fim, titulo: r.g.titulo, cliente_id: r.g.clienteId }, 201);
  });

  const doAgendamento = async (tx: Tx, s: Sessao, id: string) => {
    const g = await tx.selectFrom("agendamento").selectAll().where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
    if (!g) throw naoEncontrado("Agendamento");
    const p = await profDe(tx, s.tenantId, g.profissional_id);
    exigirTela(s.acesso, "agenda", g.loja_id);
    conferirProf(s, p);
    return { g, p };
  };

  rota("GET", "/v1/agenda/:id", { tela: "agenda" }, async (c) => {
    const s = c.get("sessao");
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const { g, p } = await doAgendamento(tx, s, idDaRota(c));
      const sv = g.servico_id ? await tx.selectFrom("produto").select(["descricao", "preco", "duracao_min"]).where("id", "=", g.servico_id).executeTakeFirst() : null;
      const { versao: _v, sinc: _s, origem: _o, apagado_em: _a, ...limpo } = g;
      return { ...limpo, profissional: visaoProf(p), servico: sv ?? null };
    });
    return c.json(r);
  });

  /** Remarcar: outro horário e/ou outro profissional, com as mesmas conferências. */
  rota("PATCH", "/v1/agenda/:id", { tela: "agenda" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ profissional_id: z.uuid().optional(), inicio: z.number().int().optional(), dia: z.string().regex(DIA).optional(), hora: z.string().regex(HORA).optional(), duracao_min: z.number().int().min(5).max(1440).optional(), observacao: z.string().trim().max(1000).nullable().optional(), encaixe: z.boolean().default(false) }));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const { g, p } = await doAgendamento(tx, s, id);
      if (!["marcado", "confirmado"].includes(g.status)) throw new ErroApi(409, "nao_remarca", "Só dá para remarcar o que ainda não começou.");
      const prof = e.profissional_id && e.profissional_id !== p.id ? await profDe(tx, s.tenantId, e.profissional_id) : p;
      conferirProf(s, prof);
      const inicio = e.inicio || (e.dia && e.hora) ? inicioDe(e) : g.inicio;
      const dur = e.duracao_min ?? Math.round((g.fim - g.inicio) / MIN);
      const fim = inicio + dur * MIN;
      await travarSequencia(tx, "agenda", s.tenantId, prof.id);
      if (!e.encaixe) {
        if (g.tipo !== "bloqueio" && !dentroDaJornada(JSON.parse(prof.jornada_json) as Jornada, inicio, fim)) throw new ErroApi(409, "fora_da_jornada", `${prof.nome} não atende nesse horário (${horaBrDe(inicio)} a ${horaBrDe(fim)}).`);
        const bate = (await ocupados(tx, s.tenantId, prof.id, inicio, fim, id))[0];
        if (bate) throw new ErroApi(409, "horario_ocupado", `Esse horário bate com "${bate.titulo}" (${horaBrDe(bate.inicio)} a ${horaBrDe(bate.fim)}).`);
      }
      const ctl = a.controle();
      await tx.updateTable("agendamento").set({ profissional_id: prof.id, inicio, fim, ...(e.observacao !== undefined ? { observacao: e.observacao } : {}), status: "marcado", atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", id).execute();
      return { inicio, fim };
    });
    return c.json({ id, ...r });
  });

  rota("POST", "/v1/agenda/:id/status", { tela: "agenda" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ para: z.enum(["marcado", "confirmado", "em_atendimento", "concluido", "faltou", "cancelado"]), motivo: z.string().trim().max(300).optional() }));
    await a.emTenant(s.tenantId, async (tx) => {
      const { g } = await doAgendamento(tx, s, id);
      if (!transicaoAgendaValida(g.status, e.para)) throw new ErroApi(409, "transicao_invalida", `Um horário ${g.status.replace("_", " ")} não pode ir para ${e.para.replace("_", " ")}.`);
      if (e.para === "cancelado" && !e.motivo) throw new ErroApi(422, "motivo", "Diga o motivo do cancelamento.");
      const ctl = a.controle();
      await tx.updateTable("agendamento").set({ status: e.para, ...(e.motivo ? { observacao: [g.observacao, `Cancelado: ${e.motivo}`].filter(Boolean).join(" | ").slice(0, 1000) } : {}), atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", id).execute();
    });
    return c.json({ id, status: e.para });
  });

  /** Iniciar atendimento: abre a OS com cliente, serviço e profissional (clínica, oficina, assistência). */
  rota("POST", "/v1/agenda/:id/os", { tela: "agenda" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const { g, p } = await a.emTenant(s.tenantId, (tx) => doAgendamento(tx, s, id));
    exigirTela(s.acesso, "ordens_servico", g.loja_id);
    if (g.os_id) return c.json({ os_id: g.os_id });
    if (g.tipo !== "atendimento" || !["marcado", "confirmado", "em_atendimento"].includes(g.status)) throw new ErroApi(409, "nao_inicia", "Só dá para iniciar um atendimento marcado ou confirmado.");
    const osId = await os.abrirOs(s, g.loja_id, {
      ...(g.cliente_id ? { cliente_id: g.cliente_id } : { cliente_nome: g.cliente_nome ?? "Cliente" }),
      ...(g.telefone ? { telefone: g.telefone } : {}),
      equipamento: g.titulo,
      defeito: g.observacao?.trim() && g.observacao.trim().length >= 3 ? g.observacao.trim() : `Atendimento agendado com ${p.nome} (${quando(g.inicio)})`,
    });
    await a.emTenant(s.tenantId, async (tx) => {
      const ctl = a.controle();
      await tx.updateTable("agendamento").set({ os_id: osId, status: "em_atendimento", atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", id).execute();
      // o serviço agendado já entra na OS
      if (g.servico_id) {
        const sv = await tx.selectFrom("produto").select(["id", "descricao", "unidade", "preco"]).where("id", "=", g.servico_id).executeTakeFirst();
        if (sv) await tx.insertInto("os_item").values({ id: uuidv7(), tenant_id: s.tenantId, os_id: osId, produto_id: sv.id, tipo: "servico", descricao: sv.descricao, unidade: sv.unidade, quantidade: 1000, preco_unitario: sv.preco, total: sv.preco, momento: a.agora(), ...a.controle() }).execute();
      }
    });
    return c.json({ os_id: osId }, 201);
  });

  /**
   * Spec 78: com a ficha ligada (clínica, salão), iniciar o atendimento não abre OS. Garante o cliente cadastrado
   * (quem marcou pelo link vira cliente pelo nome e telefone) e marca em atendimento; a tela abre a ficha.
   */
  rota("POST", "/v1/agenda/:id/atender", { tela: "agenda" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const { g } = await doAgendamento(tx, s, id);
      const cfg = await configDe(tx, s.tenantId, g.loja_id);
      if (!cfg.ficha_modelo) throw new ErroApi(409, "sem_ficha", "Esta agenda abre ordem de serviço. Ligue a ficha do cliente em Agenda › Configurar.");
      if (g.tipo !== "atendimento" || !["marcado", "confirmado", "em_atendimento"].includes(g.status)) throw new ErroApi(409, "nao_inicia", "Só dá para iniciar um atendimento marcado ou confirmado.");
      const ctl = a.controle();
      let clienteId = g.cliente_id;
      if (!clienteId) {
        const fone = soDigitos(g.telefone);
        const ja = fone ? await tx.selectFrom("cliente").select("id").where("tenant_id", "=", s.tenantId).where("apagado_em", "is", null).where("telefone", "=", fone).executeTakeFirst() : undefined;
        clienteId = ja?.id ?? uuidv7();
        if (!ja) {
          const nome = g.cliente_nome?.trim() || "Cliente";
          await tx.insertInto("cliente").values({ id: clienteId, tenant_id: s.tenantId, nome, documento: null, telefone: fone || null, email: null, endereco_json: null, limite_credito: 0, bloqueado: 0, observacao: "Cadastrado ao iniciar o atendimento marcado pela agenda.", ativo: 1, busca: textoBusca(nome, fone), ...ctl }).execute();
        }
      }
      await tx.updateTable("agendamento").set({ cliente_id: clienteId, status: "em_atendimento", atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", id).execute();
      return { cliente_id: clienteId, agendamento_id: id, ficha_modelo: cfg.ficha_modelo };
    });
    return c.json(r);
  });

  /** Concluir e cobrar (spec 78): grava a venda do serviço (entra no caixa e na NFS-e em Vendas) e fecha o horário. */
  /** Comanda (spec 82 B): busca serviços e produtos para somar ao atendimento (escova extra, pomada vendida). */
  rota("GET", "/v1/comanda/catalogo", { tela: "agenda" }, async (c) => {
    const s = c.get("sessao");
    const ps = textoBusca(c.req.query("q") ?? "").split(/\s+/).filter((p) => p.length >= 2).slice(0, 5);
    if (!ps.length) return c.json([]);
    const r = await a.emTenant(s.tenantId, (tx) => {
      let q = tx.selectFrom("produto").select(["id", "descricao", "preco", "tipo"]).where("tenant_id", "=", s.tenantId).where("apagado_em", "is", null).where("ativo", "=", 1);
      for (const p of ps) q = q.where("busca", "like", `%${p.replace(/[%_]/g, "")}%`);
      return q.orderBy("descricao").limit(8).execute();
    });
    return c.json(r);
  });

  rota("POST", "/v1/agenda/:id/concluir", { tela: "agenda" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ pagamentos: z.array(z.object({ forma: z.enum(FORMAS), valor: z.number().int().min(1), detalhe: z.string().max(100).optional() })).max(10).default([]), cortesia: z.boolean().default(false), extras: z.array(z.object({ produto_id: z.uuid(), quantidade: z.number().int().min(1).max(999_000).default(1000) })).max(30).default([]) }));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const { g } = await doAgendamento(tx, s, id);
      if (g.status === "concluido") return { venda_id: g.venda_id };
      if (!["em_atendimento", "confirmado", "marcado"].includes(g.status)) throw new ErroApi(409, "nao_conclui", "Este horário não está em atendimento.");
      let vendaId: string | null = null;
      const sv = g.servico_id ? await tx.selectFrom("produto").select(["id", "codigo", "descricao", "unidade", "preco"]).where("tenant_id", "=", s.tenantId).where("id", "=", g.servico_id).executeTakeFirst() : undefined;
      // comanda (spec 82 B): o serviço marcado (salvo cortesia) + serviços extras e produtos usados ou vendidos
      type ItemComanda = ItemEntrada & { produto: { id: string; codigo: string; descricao: string; unidade: string; controla_estoque: number } };
      const comanda: ItemComanda[] = [];
      if (sv && sv.preco > 0 && !e.cortesia) comanda.push({ produto: { id: sv.id, codigo: sv.codigo, descricao: sv.descricao, unidade: sv.unidade, controla_estoque: 0 }, precoUnitario: sv.preco, quantidade: 1000, desconto: 0 });
      for (const x of e.extras) {
        const p = await tx.selectFrom("produto").select(["id", "codigo", "descricao", "unidade", "preco", "controla_estoque"]).where("tenant_id", "=", s.tenantId).where("id", "=", x.produto_id).where("apagado_em", "is", null).executeTakeFirst();
        if (!p) throw naoEncontrado("Produto");
        comanda.push({ produto: { id: p.id, codigo: p.codigo, descricao: p.descricao, unidade: p.unidade, controla_estoque: p.controla_estoque }, precoUnitario: p.preco, quantidade: x.quantidade, desconto: 0 });
      }
      const totalComanda = comanda.reduce((t, i) => t + Math.round((i.quantidade * i.precoUnitario) / 1000), 0);
      if (comanda.length && totalComanda > 0) {
        if (!e.pagamentos.length) throw new ErroApi(422, "sem_pagamento", "Informe como o cliente pagou.");
        if (e.pagamentos.reduce((t, x) => t + x.valor, 0) !== totalComanda) throw new ErroApi(422, "valor_diferente", "A soma dos pagamentos tem de ser o total da comanda.");
        const terminal = terminalLocal();
        const sessao = await sessaoAberta(tx, s.tenantId, s.usuarioId, g.loja_id, terminal);
        if (!sessao && e.pagamentos.some((x) => x.forma === "dinheiro")) throw new ErroApi(409, "caixa_fechado", "Para receber em dinheiro, abra o caixa.");
        vendaId = uuidv7();
        await gravarVenda(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, loja: g.loja_id, terminal, sessaoId: sessao?.id ?? null, id: vendaId, itens: comanda, desconto: 0, pagamentos: e.pagamentos, clienteId: g.cliente_id, cpfNota: null });
      }
      const ctl = a.controle();
      await tx.updateTable("agendamento").set({ status: "concluido", venda_id: vendaId, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", id).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: g.loja_id, tela: "agenda", acao: "concluir_atendimento", entidade: "agendamento", entidadeId: id, depois: { venda_id: vendaId, cortesia: e.cortesia, extras: e.extras.length } });
      return { venda_id: vendaId };
    });
    return c.json(r, 201);
  });

  // ---------- link público ----------
  const linkDo = async (token: string) => {
    if (!/^[A-Za-z0-9_-]{16,40}$/.test(token)) throw naoEncontrado("Agenda");
    const ix = await a.semTenant((tx) => tx.selectFrom("agenda_link").select(["tenant_id", "loja_id"]).where("token", "=", token).where("ativo", "=", 1).executeTakeFirst());
    if (!ix) throw naoEncontrado("Agenda");
    return ix;
  };
  const profsOnline = async (tx: Tx, tenantId: string, loja: string) => ((await tx.selectFrom("agenda_profissional").selectAll().where("tenant_id", "=", tenantId).where("loja_id", "=", loja).where("ativo", "=", 1).where("online", "=", 1).where("apagado_em", "is", null).orderBy("nome").execute()) as Prof[]);
  const fazServico = (p: Prof, servico: string) => !p.servicos_json || (JSON.parse(p.servicos_json) as string[]).includes(servico);
  const servicoOnline = async (tx: Tx, tenantId: string, id: string) => {
    const sv = await tx.selectFrom("produto").select(["id", "descricao", "preco", "duracao_min"]).where("tenant_id", "=", tenantId).where("id", "=", id).where("agenda_online", "=", 1).where("ativo", "=", 1).where("apagado_em", "is", null).executeTakeFirst();
    if (!sv) throw naoEncontrado("Serviço");
    return sv;
  };
  /** Horários livres do dia para o link e a IA: um profissional ou "qualquer" (o primeiro livre em cada horário). */
  async function livresPublico(tx: Tx, tenantId: string, loja: string, servico: string, prof: string | null, dia: string) {
    const cfg = await configDe(tx, tenantId, loja);
    const agora = a.agora();
    if (inicioDoDiaBr(dia) > agora + cfg.janela_dias * 86_400_000) return [];
    const sv = await servicoOnline(tx, tenantId, servico);
    const profs = (await profsOnline(tx, tenantId, loja)).filter((p) => (!prof || p.id === prof) && fazServico(p, servico));
    const porHora = new Map<number, { inicio: number; hora: string; profissional_id: string; profissional: string }>();
    for (const p of profs) {
      const oc = await ocupados(tx, tenantId, p.id, inicioDoDiaBr(dia), inicioDoDiaBr(dia) + 86_400_000);
      for (const t of horariosLivres({ jornada: JSON.parse(p.jornada_json) as Jornada, dia, duracaoMin: sv.duracao_min ?? 30, intervaloMin: cfg.intervalo_min, ocupados: oc, agora, antecedenciaMin: cfg.antecedencia_min }))
        if (!porHora.has(t)) porHora.set(t, { inicio: t, hora: horaBrDe(t), profissional_id: p.id, profissional: p.nome });
    }
    return [...porHora.values()].sort((x, y) => x.inicio - y.inicio);
  }

  rota("GET", "/v1/publico/agenda/:token", { publica: true }, async (c) => {
    const ix = await linkDo(c.req.param("token") ?? "");
    const r = await a.emTenant(ix.tenant_id, async (tx) => {
      const cfg = await configDe(tx, ix.tenant_id, ix.loja_id);
      const loja = await tx.selectFrom("loja").select(["nome", "telefone"]).where("id", "=", ix.loja_id).executeTakeFirst();
      const servicos = await tx.selectFrom("produto").select(["id", "descricao", "preco", "duracao_min"]).where("tenant_id", "=", ix.tenant_id).where("agenda_online", "=", 1).where("ativo", "=", 1).where("apagado_em", "is", null).orderBy("descricao").execute();
      const fotos = new Map(servicos.length ? (await tx.selectFrom("produto_foto").select(["id", "produto_id"]).where("tenant_id", "=", ix.tenant_id).where("produto_id", "in", servicos.map((x) => x.id)).where("apagado_em", "is", null).execute()).map((f) => [f.produto_id, `/v1/publico/fotos/${ix.tenant_id}/${f.id}.jpg`]) : []);
      const profs = await profsOnline(tx, ix.tenant_id, ix.loja_id);
      return {
        loja: loja?.nome ?? "", telefone: loja?.telefone ?? null, rotulo: cfg.rotulo, janela_dias: cfg.janela_dias, antecedencia_min: cfg.antecedencia_min,
        servicos: servicos.map((x) => ({ ...x, duracao_min: x.duracao_min ?? 30, foto: fotos.get(x.id) ?? null })),
        profissionais: profs.map((p) => ({ id: p.id, nome: p.nome, cor: p.cor, servicos: p.servicos_json ? (JSON.parse(p.servicos_json) as string[]) : null })),
      };
    });
    return c.json(r);
  });

  rota("GET", "/v1/publico/agenda/:token/livres", { publica: true }, async (c) => {
    const ix = await linkDo(c.req.param("token") ?? "");
    const dia = c.req.query("dia") ?? "";
    if (!DIA.test(dia)) throw new ErroApi(422, "dia", "Escolha o dia.");
    const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const servico = c.req.query("servico") ?? "";
    const prof = c.req.query("profissional") || null;
    if (!UUID.test(servico)) throw new ErroApi(422, "servico", "Escolha o serviço.");
    if (prof && !UUID.test(prof)) throw new ErroApi(422, "profissional", "Profissional inválido.");
    const r = await a.emTenant(ix.tenant_id, (tx) => livresPublico(tx, ix.tenant_id, ix.loja_id, servico, prof, dia));
    return c.json(r);
  });

  const EntradaPublica = z.object({
    servico_id: z.uuid(),
    profissional_id: z.uuid().nullable().optional(),
    inicio: z.number().int(),
    nome: z.string().trim().min(2, "Diga o seu nome.").max(120),
    telefone: z.string().trim().refine((t) => soDigitos(t).length >= 10 && soDigitos(t).length <= 13, "Telefone com DDD."),
    observacao: z.string().trim().max(500).optional(),
  });
  /** Marcação de fora (link público ou IA do WhatsApp): o horário tem que estar entre os livres. */
  async function marcarDeFora(tenantId: string, loja: string, e: z.infer<typeof EntradaPublica>, origem: "link" | "whatsapp") {
    const r = await a.emTenant(tenantId, async (tx) => {
      const livres = await livresPublico(tx, tenantId, loja, e.servico_id, e.profissional_id ?? null, diaBrDe(e.inicio));
      const vaga = livres.find((x) => x.inicio === e.inicio);
      if (!vaga) throw new ErroApi(409, "horario_indisponivel", "Esse horário acabou de ser ocupado. Escolha outro.");
      const sv = await servicoOnline(tx, tenantId, e.servico_id);
      const prof = await profDe(tx, tenantId, vaga.profissional_id);
      // corrida: a vaga estava livre na lista, mas outro cliente marcou antes da trava. Quem é de fora nunca vê o
      // título do agendamento que bateu (é o nome de outro cliente): só "escolha outro".
      const g = await marcar(tx, { tenantId, loja, prof, inicio: e.inicio, duracao: sv.duracao_min ?? 30, tipo: "atendimento", servico: sv, clienteId: null, clienteNome: e.nome, telefone: e.telefone, localTipo: "empresa", endereco: null, observacao: e.observacao ?? null, titulo: null, origem, usuarioId: null, encaixe: false }).catch((err: unknown) => {
        if (err instanceof ErroApi && (err.codigo === "horario_ocupado" || err.codigo === "fora_da_jornada")) throw new ErroApi(409, "horario_indisponivel", "Esse horário acabou de ser ocupado. Escolha outro.");
        throw err;
      });
      const lj = await tx.selectFrom("loja").select("nome").where("id", "=", loja).executeTakeFirst();
      return { g, prof, sv, cfg: await configDe(tx, tenantId, loja), loja: lj?.nome ?? "" };
    });
    await indexar(tenantId, r.g.id, r.g.token);
    await avisar(tenantId, r.cfg, r.g, e.inicio, r.prof.nome, r.loja);
    return { token: r.g.token, inicio: e.inicio, fim: r.g.fim, servico: r.sv.descricao, profissional: r.prof.nome, quando: quando(e.inicio) };
  }

  rota("POST", "/v1/publico/agenda/:token/marcar", { publica: true }, async (c) => {
    const ix = await linkDo(c.req.param("token") ?? "");
    const e = await corpo(c, EntradaPublica);
    return c.json(await marcarDeFora(ix.tenant_id, ix.loja_id, e, "link"), 201);
  });

  // ---------- página do agendamento (cliente confirma ou cancela) ----------
  const agDoToken = async (token: string) => {
    if (!/^[A-Za-z0-9_-]{16,40}$/.test(token)) throw naoEncontrado("Agendamento");
    const ix = await a.semTenant((tx) => tx.selectFrom("agendamento_indice").select(["tenant_id", "agendamento_id"]).where("token", "=", token).executeTakeFirst());
    if (!ix) throw naoEncontrado("Agendamento");
    return ix;
  };
  const visaoPublica = async (tx: Tx, tenantId: string, id: string) => {
    const g = await tx.selectFrom("agendamento").selectAll().where("tenant_id", "=", tenantId).where("id", "=", id).executeTakeFirstOrThrow();
    const p = await tx.selectFrom("agenda_profissional").select("nome").where("id", "=", g.profissional_id).executeTakeFirst();
    const lj = await tx.selectFrom("loja").select(["nome", "telefone"]).where("id", "=", g.loja_id).executeTakeFirst();
    const cfg = await configDe(tx, tenantId, g.loja_id);
    return { g, visao: { loja: lj?.nome ?? "", telefone: lj?.telefone ?? null, titulo: g.titulo, profissional: p?.nome ?? "", rotulo: cfg.rotulo, inicio: g.inicio, fim: g.fim, quando: quando(g.inicio), status: g.status, cliente: g.cliente_nome, pode_cancelar: ["marcado", "confirmado"].includes(g.status) && g.inicio - a.agora() >= cfg.antecedencia_min * MIN, pode_confirmar: g.status === "marcado" && g.inicio > a.agora() } };
  };
  rota("GET", "/v1/publico/agendamentos/:token", { publica: true }, async (c) => {
    const ix = await agDoToken(c.req.param("token") ?? "");
    return c.json((await a.emTenant(ix.tenant_id, (tx) => visaoPublica(tx, ix.tenant_id, ix.agendamento_id))).visao);
  });
  rota("POST", "/v1/publico/agendamentos/:token/:acao", { publica: true }, async (c) => {
    const ix = await agDoToken(c.req.param("token") ?? "");
    const acao = c.req.param("acao");
    if (acao !== "confirmar" && acao !== "cancelar") throw naoEncontrado("Ação");
    const r = await a.emTenant(ix.tenant_id, async (tx) => {
      const { g, visao } = await visaoPublica(tx, ix.tenant_id, ix.agendamento_id);
      if (acao === "confirmar" && !visao.pode_confirmar) throw new ErroApi(409, "nao_confirma", "Esse horário não pode mais ser confirmado.");
      if (acao === "cancelar" && !visao.pode_cancelar) throw new ErroApi(409, "nao_cancela", "Faltando pouco para o horário, cancele falando com a loja.");
      const ctl = a.controle();
      const status = acao === "confirmar" ? "confirmado" : "cancelado";
      await tx.updateTable("agendamento").set({ status, ...(acao === "cancelar" ? { observacao: [g.observacao, "Cancelado pelo cliente"].filter(Boolean).join(" | ") } : {}), atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", g.id).execute();
      return (await visaoPublica(tx, ix.tenant_id, ix.agendamento_id)).visao;
    });
    return c.json(r);
  });

  /** Para a IA do WhatsApp: serviços do link, horários livres e marcar (mesmas regras do link). */
  return {
    servicosOnline: (tenantId: string, loja: string) => a.emTenant(tenantId, (tx) => tx.selectFrom("produto").select(["id", "descricao", "preco", "duracao_min"]).where("tenant_id", "=", tenantId).where("agenda_online", "=", 1).where("ativo", "=", 1).where("apagado_em", "is", null).orderBy("descricao").execute()),
    livres: (tenantId: string, loja: string, servico: string, dia: string) => a.emTenant(tenantId, (tx) => livresPublico(tx, tenantId, loja, servico, null, dia)),
    marcarDeFora,
  };
}
