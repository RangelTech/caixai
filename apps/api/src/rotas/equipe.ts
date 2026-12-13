/**
 * Equipe (spec 75 §3): funcionários (ligados no usuário e no entregador), ponto pelo celular (link pessoal, GPS e selfie)
 * e pelo totem da loja (PIN e foto), espelho, ajustes e folha do mês (estimada, para o contador conferir).
 * Rotas públicas do ponto usam token "pt1.<tenant>.<segredo>" (link pessoal) e "tt1.<tenant>.<segredo>" (totem):
 * o tenant vem no token e o segredo é conferido pelo hash, dentro do RLS.
 */
import { calcularFolha, vencimentoFolha, distanciaMetros, exigirTela, feriadoNacional, minutosPrevistos, minutosTrabalhados, mesReferencia, proximaMarcacao, saldoDia, uuidv7, VINCULOS, BASES_PAGAMENTO, type JornadaPonto, type TipoMarcacao } from "@caixai/core";
import type { Tx } from "@caixai/db";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { Contexto, Sessao } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { conferirSenha, hashSenha, hashToken } from "../seguranca.js";
import { auditar } from "../servicos/empresa.js";
import { comFoto } from "./fotos.js";
import { ehImagemDeVerdade, NAO_E_FOTO } from "../servicos/imagemReal.js";

const JORNADA_PADRAO: JornadaPonto = { entrada: "08:00", saida: "17:00", intervalo_min: 60, dias: [1, 2, 3, 4, 5] };
const OFFSET = 3 * 3_600_000;
const diaBr = (ms: number) => new Date(ms - OFFSET).toISOString().slice(0, 10);
const inicioDia = (d: string) => Date.parse(`${d}T03:00:00Z`);
const inicioMes = (mes: string) => Date.parse(`${mes}-01T03:00:00Z`);
const fimMes = (mes: string) => {
  const [a, m] = mes.split("-").map(Number);
  return Date.UTC(a!, m!, 1, 3) - 1;
};
const diasDoMes = (mes: string) => {
  const [a, m] = mes.split("-").map(Number);
  const n = new Date(Date.UTC(a!, m!, 0)).getUTCDate();
  return Array.from({ length: n }, (_, i) => `${mes}-${String(i + 1).padStart(2, "0")}`);
};
const novoToken = (prefixo: string, tenantId: string) => `${prefixo}.${tenantId}.${randomBytes(24).toString("base64url")}`;
const tenantDe = (prefixo: string, token: string) => new RegExp(`^${prefixo}\\.([0-9a-f-]{36})\\.[A-Za-z0-9_-]{32}$`).exec(token)?.[1] ?? null;
const jornadaDe = (j: string | null): JornadaPonto => {
  try {
    return { ...JORNADA_PADRAO, ...(j ? (JSON.parse(j) as Partial<JornadaPonto>) : {}) };
  } catch {
    return JORNADA_PADRAO;
  }
};
/** Foto do ponto: JPEG/PNG em data URL, até ~200 KB. */
const Foto = z.string().regex(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/, "Foto inválida.").max(280_000).refine(ehImagemDeVerdade, NAO_E_FOTO);

/** Categoria das contas de salário que a folha gera (spec 81 item 30). */
export const CATEGORIA_FOLHA = "Folha de pagamento";

function lojaDa(s: Sessao, pedida: string | undefined, tela: "equipe" | "ponto" | "folha"): string {
  const loja = pedida ?? (s.acesso.lojas.length === 1 ? s.acesso.lojas[0] : undefined);
  if (!loja) throw new ErroApi(422, "escolher_loja", "Escolha a loja.");
  exigirTela(s.acesso, tela, loja);
  return loja;
}

/** Marcações válidas (não anuladas) de um funcionário num intervalo. */
async function marcacoes(tx: Tx, tenantId: string, funcionarioId: string, de: number, ate: number) {
  return tx.selectFrom("ponto_marcacao").select(["id", "momento", "tipo", "meio", "situacao", "distancia_m", "motivo"]).where("tenant_id", "=", tenantId).where("funcionario_id", "=", funcionarioId).where("anulada", "=", 0).where("apagado_em", "is", null).where("momento", ">=", de).where("momento", "<=", ate).orderBy("momento").execute();
}

/** Espelho do mês: por dia, marcações, trabalhado, previsto, extra e falta. */
export async function espelho(tx: Tx, tenantId: string, f: { id: string; jornada_json: string | null; admissao: string | null; desligamento: string | null }, mes: string, hoje: string) {
  const j = jornadaDe(f.jornada_json);
  const ms = await marcacoes(tx, tenantId, f.id, inicioMes(mes), fimMes(mes));
  const dias = diasDoMes(mes).map((d) => {
    const doDia = ms.filter((m) => diaBr(m.momento) === d);
    const dentro = (!f.admissao || d >= f.admissao) && (!f.desligamento || d <= f.desligamento) && d <= hoje;
    const feriado = feriadoNacional(d);
    const previstos = dentro && !feriado ? minutosPrevistos(j, new Date(`${d}T12:00:00Z`).getUTCDay()) : 0;
    const t = minutosTrabalhados(doDia.map((m) => m.momento));
    // o dia de hoje ainda não acabou: não gera falta nem extra
    const s = d === hoje ? { extra: 0, falta: 0 } : saldoDia(t.minutos, previstos);
    return { dia: d, feriado, marcacoes: doDia, trabalhados: t.minutos, aberto: t.aberto, previstos, ...s };
  });
  const soma = (k: "trabalhados" | "previstos" | "extra" | "falta") => dias.reduce((x, d) => x + d[k], 0);
  return { dias, trabalhados: soma("trabalhados"), previstos: soma("previstos"), extra: soma("extra"), falta: soma("falta"), dias_trabalhados: dias.filter((d) => d.trabalhados > 0).length, dias_previstos: dias.filter((d) => d.previstos > 0).length, fora_do_raio: ms.filter((m) => m.situacao === "fora_do_raio").length };
}

export function registrarEquipe({ a, rota, corpo }: Contexto) {
  const Funcionario = z.object({
    loja_id: z.uuid().optional(),
    nome: z.string().trim().min(2).max(120),
    cpf: z.string().transform((x) => x.replace(/\D/g, "")).refine((x) => x === "" || x.length === 11, "CPF com 11 números.").nullable().optional(),
    cargo: z.string().trim().max(60).nullable().optional(),
    telefone: z.string().trim().max(20).nullable().optional(),
    usuario_id: z.uuid().nullable().optional(),
    entregador_id: z.uuid().nullable().optional(),
    admissao: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    desligamento: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    vinculo: z.enum(VINCULOS).default("clt"),
    base_pagamento: z.enum(BASES_PAGAMENTO).default("mensal"),
    valor: z.number().int().min(0).default(0),
    dependentes: z.number().int().min(0).max(20).nullable().optional(),
    jornada: z.object({ entrada: z.string().regex(/^\d{2}:\d{2}$/), saida: z.string().regex(/^\d{2}:\d{2}$/), intervalo_min: z.number().int().min(0).max(240), dias: z.array(z.number().int().min(0).max(6)).max(7) }).nullable().optional(),
    pix: z.string().trim().max(120).nullable().optional(),
    pin: z.string().regex(/^\d{4,8}$/, "PIN de 4 a 8 números.").optional(),
    ponto_celular: z.boolean().optional(),
    ativo: z.boolean().optional(),
    observacao: z.string().trim().max(300).nullable().optional(),
  });
  const FuncionarioParcial = Funcionario.partial();
  const valores = async (e: z.infer<typeof FuncionarioParcial>) => ({
    ...(e.nome !== undefined ? { nome: e.nome } : {}),
    ...(e.cpf !== undefined ? { cpf: e.cpf || null } : {}),
    ...(e.cargo !== undefined ? { cargo: e.cargo } : {}),
    ...(e.telefone !== undefined ? { telefone: e.telefone } : {}),
    ...(e.usuario_id !== undefined ? { usuario_id: e.usuario_id } : {}),
    ...(e.entregador_id !== undefined ? { entregador_id: e.entregador_id } : {}),
    ...(e.admissao !== undefined ? { admissao: e.admissao } : {}),
    ...(e.desligamento !== undefined ? { desligamento: e.desligamento } : {}),
    ...(e.vinculo !== undefined ? { vinculo: e.vinculo } : {}),
    ...(e.base_pagamento !== undefined ? { base_pagamento: e.base_pagamento } : {}),
    ...(e.valor !== undefined ? { valor: e.valor } : {}),
    ...(e.dependentes !== undefined ? { dependentes: e.dependentes } : {}),
    ...(e.jornada !== undefined ? { jornada_json: e.jornada ? JSON.stringify(e.jornada) : null } : {}),
    ...(e.pix !== undefined ? { pix: e.pix } : {}),
    ...(e.pin ? { pin_hash: await hashSenha(e.pin) } : {}),
    ...(e.ponto_celular !== undefined ? { ponto_celular: e.ponto_celular ? 1 : 0 } : {}),
    ...(e.ativo !== undefined ? { ativo: e.ativo ? 1 : 0 } : {}),
    ...(e.observacao !== undefined ? { observacao: e.observacao } : {}),
  });
  const publico = (f: { id: string; nome: string; cpf: string | null; cargo: string | null; telefone: string | null; usuario_id: string | null; entregador_id: string | null; admissao: string | null; desligamento: string | null; vinculo: string; base_pagamento: string; valor: number; dependentes: number | null; jornada_json: string | null; pix: string | null; pin_hash: string | null; ponto_celular: number; token_ponto: string | null; ativo: number; observacao: string | null; loja_id: string }) => ({
    id: f.id, loja_id: f.loja_id, nome: f.nome, cpf: f.cpf, cargo: f.cargo, telefone: f.telefone, usuario_id: f.usuario_id, entregador_id: f.entregador_id, admissao: f.admissao, desligamento: f.desligamento,
    vinculo: f.vinculo, base_pagamento: f.base_pagamento, valor: f.valor, dependentes: f.dependentes, jornada: jornadaDe(f.jornada_json), pix: f.pix, tem_pin: !!f.pin_hash, ponto_celular: f.ponto_celular === 1, tem_link: !!f.token_ponto, ativo: f.ativo === 1, observacao: f.observacao,
  });

  rota("GET", "/v1/equipe/funcionarios", { telas: ["equipe", "ponto", "folha"] }, async (c) => {
    const s = c.get("sessao");
    const loja = c.req.query("loja");
    const r = await a.emTenant(s.tenantId, async (tx) => {
      let q = tx.selectFrom("funcionario").selectAll().where("tenant_id", "=", s.tenantId).where("apagado_em", "is", null);
      if (loja) q = q.where("loja_id", "=", loja);
      const fs = await q.orderBy("nome").execute();
      const us = await tx.selectFrom("usuario").select(["id", "nome", "email"]).where("tenant_id", "=", s.tenantId).execute();
      const es = await tx.selectFrom("entregador").select(["id", "nome"]).where("tenant_id", "=", s.tenantId).execute();
      const fotos = await comFoto(tx, s.tenantId, "funcionario");
      return fs.filter((f) => s.acesso.lojas.includes(f.loja_id) || s.acesso.dono).map((f) => ({ ...publico(f), tem_foto: fotos.has(f.id), usuario: us.find((u) => u.id === f.usuario_id)?.nome ?? null, entregador: es.find((x) => x.id === f.entregador_id)?.nome ?? null }));
    });
    return c.json(r);
  });

  rota("POST", "/v1/equipe/funcionarios", { tela: "equipe" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, Funcionario);
    const loja = lojaDa(s, e.loja_id, "equipe");
    const id = uuidv7();
    await a.emTenant(s.tenantId, async (tx) => {
      if (e.usuario_id && (await tx.selectFrom("funcionario").select("id").where("tenant_id", "=", s.tenantId).where("usuario_id", "=", e.usuario_id).where("apagado_em", "is", null).executeTakeFirst())) throw new ErroApi(409, "usuario_ja_ligado", "Esse usuário já está ligado a outro funcionário.");
      const v = await valores(e);
      await tx.insertInto("funcionario").values({ id, tenant_id: s.tenantId, loja_id: loja, nome: e.nome, cpf: null, cargo: null, telefone: null, usuario_id: null, entregador_id: null, admissao: null, desligamento: null, vinculo: e.vinculo, base_pagamento: e.base_pagamento, valor: e.valor, dependentes: null, jornada_json: null, pix: null, pin_hash: null, ponto_celular: 0, token_ponto: null, foto: null, ativo: 1, observacao: null, ...v, ...a.controle() }).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: loja, tela: "equipe", acao: "criar", entidade: "funcionario", entidadeId: id, depois: { nome: e.nome, vinculo: e.vinculo, base: e.base_pagamento, valor: e.valor } });
    });
    return c.json({ id }, 201);
  });

  rota("PATCH", "/v1/equipe/funcionarios/:id", { tela: "equipe" }, async (c) => {
    const s = c.get("sessao");
    const id = z.uuid().parse(c.req.param("id"));
    const e = await corpo(c, FuncionarioParcial);
    await a.emTenant(s.tenantId, async (tx) => {
      const f = await tx.selectFrom("funcionario").select(["loja_id"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
      if (!f) throw naoEncontrado("Funcionário");
      exigirTela(s.acesso, "equipe", f.loja_id);
      const ctl = a.controle();
      await tx.updateTable("funcionario").set({ ...(await valores(e)), ...(e.loja_id ? { loja_id: lojaDa(s, e.loja_id, "equipe") } : {}), atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", id).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "equipe", acao: "editar", entidade: "funcionario", entidadeId: id, depois: { ...e, pin: e.pin ? "trocado" : undefined } });
    });
    return c.json({ ok: true });
  });

  /** Traz para a equipe quem já usa o sistema (usuários e entregadores ainda sem funcionário). */
  rota("POST", "/v1/equipe/importar", { tela: "equipe" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ loja_id: z.uuid().optional() }));
    const loja = lojaDa(s, e.loja_id, "equipe");
    const n = await a.emTenant(s.tenantId, async (tx) => {
      const ja = await tx.selectFrom("funcionario").select(["usuario_id", "entregador_id"]).where("tenant_id", "=", s.tenantId).where("apagado_em", "is", null).execute();
      const us = await tx.selectFrom("usuario as u").innerJoin("usuario_loja as ul", "ul.usuario_id", "u.id").select(["u.id", "u.nome", "u.dono", "u.pin_hash"]).where("u.tenant_id", "=", s.tenantId).where("ul.loja_id", "=", loja).where("u.ativo", "=", 1).where("u.apagado_em", "is", null).execute();
      const es = await tx.selectFrom("entregador").select(["id", "nome"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("ativo", "=", 1).where("apagado_em", "is", null).execute();
      let n = 0;
      const base = { tenant_id: s.tenantId, loja_id: loja, cpf: null, telefone: null, admissao: diaBr(a.agora()), desligamento: null, vinculo: "clt", base_pagamento: "mensal", valor: 0, dependentes: null, jornada_json: null, pix: null, ponto_celular: 0, token_ponto: null, foto: null, ativo: 1, observacao: "Trazido do cadastro de usuários." };
      for (const u of us.filter((u) => u.dono !== 1 && !ja.some((x) => x.usuario_id === u.id))) {
        await tx.insertInto("funcionario").values({ id: uuidv7(), ...base, nome: u.nome, cargo: null, usuario_id: u.id, entregador_id: null, pin_hash: u.pin_hash, ...a.controle() }).execute();
        n++;
      }
      for (const x of es.filter((x) => !ja.some((y) => y.entregador_id === x.id))) {
        await tx.insertInto("funcionario").values({ id: uuidv7(), ...base, vinculo: "autonomo", base_pagamento: "diaria", nome: x.nome, cargo: "Entregador", usuario_id: null, entregador_id: x.id, pin_hash: null, ...a.controle() }).execute();
        n++;
      }
      return n;
    });
    return c.json({ trazidos: n });
  });

  /** Link pessoal do ponto (QR): bate pelo celular com GPS e selfie. Gerar de novo invalida o anterior. */
  rota("POST", "/v1/equipe/funcionarios/:id/link", { tela: "equipe" }, async (c) => {
    const s = c.get("sessao");
    const id = z.uuid().parse(c.req.param("id"));
    const token = novoToken("pt1", s.tenantId);
    await a.emTenant(s.tenantId, async (tx) => {
      const f = await tx.selectFrom("funcionario").select(["loja_id"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
      if (!f) throw naoEncontrado("Funcionário");
      exigirTela(s.acesso, "equipe", f.loja_id);
      const ctl = a.controle();
      await tx.updateTable("funcionario").set({ token_ponto: hashToken(token), ponto_celular: 1, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", id).execute();
    });
    return c.json({ token, caminho: `/#/ponto/${token}` });
  });

  /** Onde fica a loja e o raio aceito para o ponto pelo celular. */
  rota("PUT", "/v1/equipe/local", { tela: "equipe" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ loja_id: z.uuid().optional(), lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), raio_m: z.number().int().min(20).max(5000).default(150) }));
    const loja = lojaDa(s, e.loja_id, "equipe");
    await a.emTenant(s.tenantId, async (tx) => {
      const ctl = a.controle();
      await tx.updateTable("loja").set({ geo_lat: Math.round(e.lat * 1e6), geo_lng: Math.round(e.lng * 1e6), ponto_raio_m: e.raio_m, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("tenant_id", "=", s.tenantId).where("id", "=", loja).execute();
    });
    return c.json({ ok: true });
  });

  rota("GET", "/v1/equipe/local", { telas: ["equipe", "ponto"] }, async (c) => {
    const s = c.get("sessao");
    const loja = c.req.query("loja") ?? s.acesso.lojas[0];
    const l = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("loja").select(["geo_lat", "geo_lng", "ponto_raio_m"]).where("tenant_id", "=", s.tenantId).where("id", "=", loja!).executeTakeFirst());
    return c.json(l?.geo_lat != null ? { lat: l.geo_lat / 1e6, lng: l.geo_lng! / 1e6, raio_m: l.ponto_raio_m ?? 150 } : null);
  });

  /** Foto ao bater o ponto: o patrão decide (spec 76 §6). Padrão: exige. */
  rota("GET", "/v1/equipe/ponto-foto", { telas: ["equipe", "ponto"] }, async (c) => {
    const s = c.get("sessao");
    const loja = c.req.query("loja") ?? s.acesso.lojas[0];
    const l = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("loja").select("ponto_foto").where("tenant_id", "=", s.tenantId).where("id", "=", loja!).executeTakeFirst());
    return c.json({ exigir: l?.ponto_foto !== 0 });
  });
  rota("PUT", "/v1/equipe/ponto-foto", { tela: "equipe" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ loja_id: z.uuid().optional(), exigir: z.boolean() }));
    const loja = lojaDa(s, e.loja_id, "equipe");
    await a.emTenant(s.tenantId, async (tx) => {
      const ctl = a.controle();
      await tx.updateTable("loja").set({ ponto_foto: e.exigir ? 1 : 0, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("tenant_id", "=", s.tenantId).where("id", "=", loja).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: loja, tela: "equipe", acao: "ponto_foto", entidade: "loja", entidadeId: loja, depois: { exigir: e.exigir } });
    });
    return c.json({ ok: true });
  });

  // ---------- bater o ponto (público por token) ----------
  async function registrar(tenantId: string, f: { id: string; loja_id: string; jornada_json: string | null }, origem: "celular" | "totem", extra: { lat?: number | undefined; lng?: number | undefined; precisao?: number | undefined; foto?: string | undefined; aparelho?: string | undefined }) {
    return a.emTenant(tenantId, async (tx) => {
      const agora = a.agora();
      const hoje = diaBr(agora);
      const doDia = await marcacoes(tx, tenantId, f.id, inicioDia(hoje), agora);
      const ultima = doDia.at(-1);
      if (ultima && agora - ultima.momento < 60_000) throw new ErroApi(409, "ponto_repetido", "Ponto já registrado agora há pouco.");
      const j = jornadaDe(f.jornada_json);
      const tipo: TipoMarcacao = proximaMarcacao(doDia.length, j.intervalo_min > 0);
      let distancia: number | null = null;
      let situacao = "ok";
      if (origem === "celular") {
        const l = await tx.selectFrom("loja").select(["geo_lat", "geo_lng", "ponto_raio_m"]).where("id", "=", f.loja_id).executeTakeFirst();
        if (extra.lat == null || extra.lng == null) throw new ErroApi(422, "sem_localizacao", "Ligue a localização do celular para bater o ponto.");
        if (l?.geo_lat != null && l.geo_lng != null) {
          distancia = distanciaMetros({ lat: l.geo_lat / 1e6, lng: l.geo_lng / 1e6 }, { lat: extra.lat, lng: extra.lng });
          if (distancia > (l.ponto_raio_m ?? 150) + Math.min(extra.precisao ?? 0, 100)) situacao = "fora_do_raio";
        }
      }
      const id = uuidv7();
      await tx
        .insertInto("ponto_marcacao")
        .values({ id, tenant_id: tenantId, loja_id: f.loja_id, funcionario_id: f.id, momento: agora, tipo, meio: origem, lat: extra.lat != null ? Math.round(extra.lat * 1e6) : null, lng: extra.lng != null ? Math.round(extra.lng * 1e6) : null, precisao_m: extra.precisao != null ? Math.round(extra.precisao) : null, distancia_m: distancia, foto: extra.foto ?? null, situacao, motivo: null, ajustado_por: null, substitui_id: null, aparelho: extra.aparelho?.slice(0, 120) ?? null, anulada: 0, ...a.controle() })
        .execute();
      return { id, tipo, momento: agora, situacao, distancia_m: distancia };
    });
  }

  async function doLink(token: string) {
    const tenantId = tenantDe("pt1", token);
    if (!tenantId) throw new ErroApi(404, "link_invalido", "Link de ponto inválido.");
    const r = await a.emTenant(tenantId, async (tx) => {
      const f = await tx.selectFrom("funcionario as f").innerJoin("loja as l", "l.id", "f.loja_id").innerJoin("tenant as t", "t.id", "f.tenant_id").select(["f.id", "f.nome", "f.loja_id", "f.jornada_json", "f.ativo", "f.desligamento", "l.nome as loja", "t.nome as empresa", "l.geo_lat", "l.ponto_foto"]).where("f.tenant_id", "=", tenantId).where("f.token_ponto", "=", hashToken(token)).where("f.apagado_em", "is", null).executeTakeFirst();
      return f ?? null;
    });
    if (!r || r.ativo !== 1 || (r.desligamento && r.desligamento < diaBr(a.agora()))) throw new ErroApi(404, "link_invalido", "Link de ponto inválido ou desativado. Peça um novo ao gestor.");
    return { tenantId, f: r };
  }

  rota("GET", "/v1/ponto/link/:token", { publica: true }, async (c) => {
    const { tenantId, f } = await doLink(c.req.param("token")!);
    const hoje = diaBr(a.agora());
    const ms = await a.emTenant(tenantId, (tx) => marcacoes(tx, tenantId, f.id, inicioDia(hoje), a.agora()));
    const j = jornadaDe(f.jornada_json);
    return c.json({ nome: f.nome, empresa: f.empresa, loja: f.loja, proxima: proximaMarcacao(ms.length, j.intervalo_min > 0), hoje: ms.map((m, i) => ({ momento: m.momento, tipo: proximaMarcacao(i, j.intervalo_min > 0), situacao: m.situacao })), exige_local: f.geo_lat != null, exige_foto: f.ponto_foto !== 0 });
  });

  rota("POST", "/v1/ponto/link/:token/bater", { publica: true }, async (c) => {
    const { tenantId, f } = await doLink(c.req.param("token")!);
    const e = await corpo(c, z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), precisao: z.number().min(0).max(100_000).optional(), foto: Foto.optional(), aparelho: z.string().max(200).optional() }));
    if (f.ponto_foto !== 0 && !e.foto) throw new ErroApi(422, "foto_obrigatoria", "Tire a foto para bater o ponto.");
    return c.json(await registrar(tenantId, f, "celular", e), 201);
  });

  // ---------- totem da loja ----------
  rota("POST", "/v1/ponto/totens", { tela: "ponto" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ loja_id: z.uuid().optional(), nome: z.string().trim().min(2).max(60) }));
    const loja = lojaDa(s, e.loja_id, "ponto");
    const token = novoToken("tt1", s.tenantId);
    const id = uuidv7();
    await a.emTenant(s.tenantId, (tx) => tx.insertInto("ponto_totem").values({ id, tenant_id: s.tenantId, loja_id: loja, nome: e.nome, token_hash: hashToken(token), ativo: 1, visto_em: null, ...a.controle() }).execute());
    return c.json({ id, token, caminho: `/#/ponto-totem/${token}` }, 201);
  });

  rota("GET", "/v1/ponto/totens", { tela: "ponto" }, async (c) => {
    const s = c.get("sessao");
    const r = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("ponto_totem").select(["id", "loja_id", "nome", "ativo", "visto_em"]).where("tenant_id", "=", s.tenantId).where("apagado_em", "is", null).execute());
    return c.json(r.filter((t) => s.acesso.dono || s.acesso.lojas.includes(t.loja_id)));
  });

  rota("DELETE", "/v1/ponto/totens/:id", { tela: "ponto" }, async (c) => {
    const s = c.get("sessao");
    const id = z.uuid().parse(c.req.param("id"));
    const ctl = a.controle();
    await a.emTenant(s.tenantId, (tx) => tx.updateTable("ponto_totem").set({ ativo: 0, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("tenant_id", "=", s.tenantId).where("id", "=", id).execute());
    return c.json({ ok: true });
  });

  async function doTotem(token: string | undefined) {
    const tenantId = token ? tenantDe("tt1", token) : null;
    if (!tenantId) throw new ErroApi(401, "totem_invalido", "Totem não pareado. Peça ao gestor para parear em Ponto > Totens.");
    const t = await a.emTenant(tenantId, (tx) => tx.selectFrom("ponto_totem as p").innerJoin("loja as l", "l.id", "p.loja_id").innerJoin("tenant as t", "t.id", "p.tenant_id").select(["p.id", "p.loja_id", "p.nome", "p.ativo", "l.nome as loja", "t.nome as empresa", "l.ponto_foto"]).where("p.tenant_id", "=", tenantId).where("p.token_hash", "=", hashToken(token!)).executeTakeFirst());
    if (!t || t.ativo !== 1) throw new ErroApi(401, "totem_invalido", "Totem desativado. Peça ao gestor para parear de novo.");
    return { tenantId, t };
  }

  rota("GET", "/v1/ponto/totem", { publica: true }, async (c) => {
    const { tenantId, t } = await doTotem(c.req.header("x-totem"));
    await a.emTenant(tenantId, (tx) => tx.updateTable("ponto_totem").set({ visto_em: a.agora() }).where("id", "=", t.id).execute());
    return c.json({ empresa: t.empresa, loja: t.loja, totem: t.nome, exige_foto: t.ponto_foto !== 0 });
  });

  rota("POST", "/v1/ponto/totem/bater", { publica: true }, async (c) => {
    const { tenantId, t } = await doTotem(c.req.header("x-totem"));
    const e = await corpo(c, z.object({ pin: z.string().regex(/^\d{4,8}$/), foto: Foto.optional() }));
    if (t.ponto_foto !== 0 && !e.foto) throw new ErroApi(422, "foto_obrigatoria", "Olhe para a câmera: a foto é obrigatória.");
    const fs = await a.emTenant(tenantId, (tx) => tx.selectFrom("funcionario").select(["id", "nome", "loja_id", "jornada_json", "pin_hash", "desligamento"]).where("tenant_id", "=", tenantId).where("loja_id", "=", t.loja_id).where("ativo", "=", 1).where("pin_hash", "is not", null).where("apagado_em", "is", null).execute());
    let quem: (typeof fs)[number] | null = null;
    for (const f of fs) if (await conferirSenha(e.pin, f.pin_hash)) quem = f;
    if (!quem) throw new ErroApi(401, "pin_invalido", "PIN não confere. Tente de novo.");
    const r = await registrar(tenantId, quem, "totem", { foto: e.foto, aparelho: t.nome });
    return c.json({ ...r, nome: quem.nome }, 201);
  });

  // ---------- gestão do ponto ----------
  rota("GET", "/v1/ponto/hoje", { tela: "ponto" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDa(s, c.req.query("loja"), "ponto");
    const hoje = diaBr(a.agora());
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const fs = await tx.selectFrom("funcionario").select(["id", "nome", "cargo", "jornada_json"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("ativo", "=", 1).where("apagado_em", "is", null).orderBy("nome").execute();
      const ms = await tx.selectFrom("ponto_marcacao").select(["id", "funcionario_id", "momento", "tipo", "meio", "situacao", "distancia_m"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("anulada", "=", 0).where("momento", ">=", inicioDia(hoje)).orderBy("momento").execute();
      return fs.map((f) => {
        const m = ms.filter((x) => x.funcionario_id === f.id);
        const t = minutosTrabalhados(m.map((x) => x.momento));
        return { id: f.id, nome: f.nome, cargo: f.cargo, marcacoes: m, na_loja: t.aberto, trabalhados: t.minutos + (t.aberto ? Math.round((a.agora() - m.at(-1)!.momento) / 60_000) : 0) };
      });
    });
    return c.json(r);
  });

  rota("GET", "/v1/ponto/espelho", { tela: "ponto" }, async (c) => {
    const s = c.get("sessao");
    const id = z.uuid().parse(c.req.query("funcionario_id"));
    const mes = z.string().regex(/^\d{4}-\d{2}$/).parse(c.req.query("mes") ?? mesReferencia(a.agora()));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const f = await tx.selectFrom("funcionario").select(["id", "nome", "loja_id", "jornada_json", "admissao", "desligamento", "cpf", "cargo"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).executeTakeFirst();
      if (!f) throw naoEncontrado("Funcionário");
      exigirTela(s.acesso, "ponto", f.loja_id);
      return { funcionario: { id: f.id, nome: f.nome, cpf: f.cpf, cargo: f.cargo, jornada: jornadaDe(f.jornada_json) }, mes, ...(await espelho(tx, s.tenantId, f, mes, diaBr(a.agora()))) };
    });
    return c.json(r);
  });

  rota("GET", "/v1/ponto/marcacoes/:id/foto", { tela: "ponto" }, async (c) => {
    const s = c.get("sessao");
    const id = z.uuid().parse(c.req.param("id"));
    const m = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("ponto_marcacao").select(["foto", "loja_id"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).executeTakeFirst());
    if (!m?.foto) throw naoEncontrado("Foto");
    exigirTela(s.acesso, "ponto", m.loja_id);
    return c.json({ foto: m.foto });
  });

  /** Importa marcações do relógio de ponto antigo (quem migra traz o histórico). Por CPF ou id; repetidas são ignoradas. */
  rota("POST", "/v1/ponto/importar", { tela: "ponto" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ loja_id: z.uuid().optional(), marcacoes: z.array(z.object({ funcionario_id: z.uuid().optional(), cpf: z.string().optional(), momento: z.number().int().positive() })).min(1).max(20_000) }));
    const loja = lojaDa(s, e.loja_id, "ponto");
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const fs = await tx.selectFrom("funcionario").select(["id", "cpf"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("apagado_em", "is", null).execute();
      let importadas = 0;
      let ignoradas = 0;
      for (const m of e.marcacoes) {
        const f = m.funcionario_id ? fs.find((x) => x.id === m.funcionario_id) : fs.find((x) => x.cpf && x.cpf === (m.cpf ?? "").replace(/\D/g, ""));
        if (!f || m.momento > a.agora()) {
          ignoradas++;
          continue;
        }
        const ja = await tx.selectFrom("ponto_marcacao").select("id").where("tenant_id", "=", s.tenantId).where("funcionario_id", "=", f.id).where("momento", ">=", m.momento - 60_000).where("momento", "<=", m.momento + 60_000).where("anulada", "=", 0).executeTakeFirst();
        if (ja) {
          ignoradas++;
          continue;
        }
        await tx.insertInto("ponto_marcacao").values({ id: uuidv7(), tenant_id: s.tenantId, loja_id: loja, funcionario_id: f.id, momento: m.momento, tipo: "importada", meio: "relogio", lat: null, lng: null, precisao_m: null, distancia_m: null, foto: null, situacao: "ok", motivo: "Importada do relógio de ponto anterior", ajustado_por: s.usuarioId, substitui_id: null, aparelho: null, anulada: 0, ...a.controle() }).execute();
        importadas++;
      }
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: loja, tela: "ponto", acao: "importar", entidade: "ponto_marcacao", entidadeId: loja, depois: { importadas, ignoradas } });
      return { importadas, ignoradas };
    });
    return c.json(r, 201);
  });

  /** Ajuste: inclui uma marcação esquecida ou corrige uma (a original fica, anulada). Sempre com motivo. */
  rota("POST", "/v1/ponto/ajuste", { tela: "ponto" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ funcionario_id: z.uuid(), momento: z.number().int().positive(), motivo: z.string().trim().min(5, "Diga o motivo do ajuste.").max(200), substitui_id: z.uuid().optional(), remover: z.boolean().optional() }));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const f = await tx.selectFrom("funcionario").select(["id", "loja_id"]).where("tenant_id", "=", s.tenantId).where("id", "=", e.funcionario_id).executeTakeFirst();
      if (!f) throw naoEncontrado("Funcionário");
      exigirTela(s.acesso, "ponto", f.loja_id);
      const ctl = a.controle();
      if (e.substitui_id) {
        const o = await tx.selectFrom("ponto_marcacao").select(["id"]).where("tenant_id", "=", s.tenantId).where("id", "=", e.substitui_id).where("funcionario_id", "=", f.id).executeTakeFirst();
        if (!o) throw naoEncontrado("Marcação");
        await tx.updateTable("ponto_marcacao").set({ anulada: 1, motivo: e.motivo, ajustado_por: s.usuarioId, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", o.id).execute();
      }
      let id: string | null = null;
      if (!e.remover) {
        id = uuidv7();
        await tx
          .insertInto("ponto_marcacao")
          .values({ id, tenant_id: s.tenantId, loja_id: f.loja_id, funcionario_id: f.id, momento: e.momento, tipo: "ajuste", meio: "gestor", lat: null, lng: null, precisao_m: null, distancia_m: null, foto: null, situacao: e.substitui_id ? "ajustada" : "incluida", motivo: e.motivo, ajustado_por: s.usuarioId, substitui_id: e.substitui_id ?? null, aparelho: null, anulada: 0, ...a.controle() })
          .execute();
      }
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: f.loja_id, tela: "ponto", acao: "ajuste", entidade: "funcionario", entidadeId: f.id, depois: { momento: e.momento, motivo: e.motivo, substitui: e.substitui_id ?? null, remover: !!e.remover } });
      return { id };
    });
    return c.json(r, 201);
  });

  // ---------- folha ----------
  async function folhaDe(tx: Tx, tenantId: string, loja: string, mes: string) {
    const fs = await tx.selectFrom("funcionario").selectAll().where("tenant_id", "=", tenantId).where("loja_id", "=", loja).where("apagado_em", "is", null).orderBy("nome").execute();
    const fechadas = await tx.selectFrom("folha").selectAll().where("tenant_id", "=", tenantId).where("mes", "=", mes).where("apagado_em", "is", null).execute();
    const lancs = await tx.selectFrom("funcionario_lancamento").selectAll().where("tenant_id", "=", tenantId).where("mes", "=", mes).where("apagado_em", "is", null).execute();
    const hoje = diaBr(a.agora());
    const out = [];
    for (const f of fs) {
      const ja = fechadas.find((x) => x.funcionario_id === f.id);
      if (ja) {
        out.push({ funcionario_id: f.id, nome: f.nome, cargo: f.cargo, vinculo: f.vinculo, status: ja.status, folha_id: ja.id, ...(JSON.parse(ja.calculo_json) as object) });
        continue;
      }
      if (f.ativo !== 1 && !f.desligamento) continue;
      if (f.admissao && f.admissao > `${mes}-31`) continue;
      if (f.desligamento && f.desligamento < `${mes}-01`) continue;
      const esp = await espelho(tx, tenantId, f, mes, hoje);
      // comissão de vendas: vendas concluídas do usuário no mês x % da meta do vendedor
      let comissao = 0;
      if (f.usuario_id) {
        const meta = await tx.selectFrom("meta_vendedor").select("comissao_bp").where("tenant_id", "=", tenantId).where("usuario_id", "=", f.usuario_id).where("mes", "=", mes).executeTakeFirst();
        if (meta?.comissao_bp) {
          const v = await tx.selectFrom("venda").select((x) => x.fn.sum<number>("total").as("t")).where("tenant_id", "=", tenantId).where("operador_id", "=", f.usuario_id).where("status", "=", "concluida").where("momento", ">=", inicioMes(mes)).where("momento", "<=", fimMes(mes)).executeTakeFirst();
          comissao = Math.round((Number(v?.t ?? 0) * meta.comissao_bp) / 10_000);
        }
      }
      const meus = lancs.filter((l) => l.funcionario_id === f.id);
      const calc = calcularFolha({
        vinculo: f.vinculo as (typeof VINCULOS)[number],
        base: f.base_pagamento as (typeof BASES_PAGAMENTO)[number],
        valor: f.valor,
        dias_trabalhados: esp.dias_trabalhados,
        minutos_trabalhados: esp.trabalhados,
        minutos_extra: esp.extra,
        minutos_falta: esp.falta,
        dias_previstos: esp.dias_previstos,
        minutos_previstos_mes: esp.previstos,
        comissao,
        lancamentos: meus.map((l) => ({ tipo: l.tipo as "vale", valor: l.valor })),
        dependentes: f.dependentes ?? 0,
      });
      out.push({ funcionario_id: f.id, nome: f.nome, cargo: f.cargo, vinculo: f.vinculo, status: "aberta", folha_id: null, horas: { trabalhados: esp.trabalhados, previstos: esp.previstos, extra: esp.extra, falta: esp.falta, dias: esp.dias_trabalhados }, lancamentos: meus.map((l) => ({ id: l.id, tipo: l.tipo, valor: l.valor, descricao: l.descricao, data: l.data })), ...calc });
    }
    return out;
  }

  rota("GET", "/v1/folha", { tela: "folha" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDa(s, c.req.query("loja"), "folha");
    const mes = z.string().regex(/^\d{4}-\d{2}$/).parse(c.req.query("mes") ?? mesReferencia(a.agora()));
    const linhas = await a.emTenant(s.tenantId, (tx) => folhaDe(tx, s.tenantId, loja, mes));
    const soma = (k: string) => linhas.reduce((t, l) => t + Number((l as Record<string, unknown>)[k] ?? 0), 0);
    return c.json({ mes, linhas, totais: { bruto: soma("bruto"), liquido: soma("liquido"), inss: soma("inss"), irrf: soma("irrf"), fgts: soma("fgts"), provisoes: soma("provisoes"), custo_empresa: soma("custo_empresa"), comissao: soma("comissao") } });
  });

  rota("POST", "/v1/folha/lancamentos", { tela: "folha" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ funcionario_id: z.uuid(), mes: z.string().regex(/^\d{4}-\d{2}$/), tipo: z.enum(["vale", "adiantamento", "bonus", "desconto", "comissao", "extra"]), valor: z.number().int().positive(), descricao: z.string().trim().max(120).optional(), data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }));
    const id = uuidv7();
    await a.emTenant(s.tenantId, async (tx) => {
      const f = await tx.selectFrom("funcionario").select(["loja_id"]).where("tenant_id", "=", s.tenantId).where("id", "=", e.funcionario_id).executeTakeFirst();
      if (!f) throw naoEncontrado("Funcionário");
      exigirTela(s.acesso, "folha", f.loja_id);
      if (await tx.selectFrom("folha").select("id").where("tenant_id", "=", s.tenantId).where("funcionario_id", "=", e.funcionario_id).where("mes", "=", e.mes).where("apagado_em", "is", null).executeTakeFirst()) throw new ErroApi(409, "folha_fechada", "A folha desse mês já foi fechada.");
      await tx.insertInto("funcionario_lancamento").values({ id, tenant_id: s.tenantId, funcionario_id: e.funcionario_id, mes: e.mes, tipo: e.tipo, valor: e.valor, descricao: e.descricao ?? null, data: e.data ?? diaBr(a.agora()), usuario_id: s.usuarioId, ...a.controle() }).execute();
    });
    return c.json({ id }, 201);
  });

  rota("DELETE", "/v1/folha/lancamentos/:id", { tela: "folha" }, async (c) => {
    const s = c.get("sessao");
    const id = z.uuid().parse(c.req.param("id"));
    await a.emTenant(s.tenantId, async (tx) => {
      const l = await tx.selectFrom("funcionario_lancamento").select(["funcionario_id", "mes"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).executeTakeFirst();
      if (!l) throw naoEncontrado("Lançamento");
      if (await tx.selectFrom("folha").select("id").where("tenant_id", "=", s.tenantId).where("funcionario_id", "=", l.funcionario_id).where("mes", "=", l.mes).where("apagado_em", "is", null).executeTakeFirst()) throw new ErroApi(409, "folha_fechada", "A folha desse mês já foi fechada.");
      const ctl = a.controle();
      await tx.updateTable("funcionario_lancamento").set({ apagado_em: a.agora(), atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", id).execute();
    });
    return c.json({ ok: true });
  });

  /** Fecha o mês: congela o cálculo e lança o líquido em Contas a pagar (vence no 5º dia do mês seguinte). */
  rota("POST", "/v1/folha/fechar", { tela: "folha" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ loja_id: z.uuid().optional(), mes: z.string().regex(/^\d{4}-\d{2}$/), funcionarios: z.array(z.uuid()).optional() }));
    const loja = lojaDa(s, e.loja_id, "folha");
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const linhas = (await folhaDe(tx, s.tenantId, loja, e.mes)).filter((l) => l.status === "aberta" && (!e.funcionarios || e.funcionarios.includes(l.funcionario_id)));
      // vencimento: dia de pagamento da loja (padrão 5) no mês seguinte, recuando para dia útil (spec 81 item 32)
      const dia = (await tx.selectFrom("loja").select("folha_dia").where("tenant_id", "=", s.tenantId).where("id", "=", loja).executeTakeFirst())?.folha_dia ?? null;
      const venc = vencimentoFolha(e.mes, dia);
      // categoria "Folha de pagamento" (spec 81 item 30): criada na primeira vez, para aparecer nos relatórios e no fluxo
      let categoria = (await tx.selectFrom("categoria_financeira").select("id").where("tenant_id", "=", s.tenantId).where("nome", "=", CATEGORIA_FOLHA).where("apagado_em", "is", null).executeTakeFirst())?.id ?? null;
      if (!categoria && linhas.some((l) => (l as unknown as { liquido: number }).liquido > 0)) {
        categoria = uuidv7();
        await tx.insertInto("categoria_financeira").values({ id: categoria, tenant_id: s.tenantId, nome: CATEGORIA_FOLHA, tipo: "despesa", ...a.controle() }).execute();
      }
      let n = 0;
      for (const l of linhas) {
        const calc = l as unknown as { liquido: number; custo_empresa: number };
        let tituloId: string | null = null;
        if (calc.liquido > 0) {
          tituloId = uuidv7();
          await tx
            .insertInto("titulo_pagar")
            .values({ id: tituloId, tenant_id: s.tenantId, loja_id: loja, fornecedor_id: null, categoria_id: categoria, descricao: `Salário ${l.nome} ${e.mes.split("-").reverse().join("/")}`, documento: `Folha ${e.mes}`, vencimento: venc, valor: calc.liquido, status: "aberto", grupo_id: null, parcela: 1, parcelas: 1, origem_tipo: "folha", origem_id: l.funcionario_id, momento: a.agora(), ...a.controle() })
            .execute();
        }
        const { status: _s, folha_id: _f, funcionario_id: _id, nome: _n, cargo: _c, vinculo: _v, ...guardar } = l as Record<string, unknown>;
        await tx.insertInto("folha").values({ id: uuidv7(), tenant_id: s.tenantId, loja_id: loja, funcionario_id: l.funcionario_id, mes: e.mes, status: "fechada", calculo_json: JSON.stringify(guardar), liquido: calc.liquido, custo: calc.custo_empresa, titulo_pagar_id: tituloId, fechada_em: a.agora(), fechada_por: s.usuarioId, ...a.controle() }).execute();
        n++;
      }
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: loja, tela: "folha", acao: "fechar", entidade: "folha", entidadeId: loja, depois: { mes: e.mes, pessoas: n } });
      return { fechadas: n, vencimento: venc };
    });
    return c.json(r);
  });
}
