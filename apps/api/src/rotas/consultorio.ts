/**
 * Consultório (spec 82 A): o atendimento clínico. Fila do dia do profissional, evolução estruturada (SOAP + CID-10),
 * receita, atestado e pedido de exames (registros imutáveis da ficha, impressos com o conselho do profissional), IA de
 * apoio que lê o histórico e os exames do paciente, e o fim do atendimento (a recepção cobra, ou convênio/retorno).
 * Conteúdo clínico só para quem tem "consultorio" ou "ficha_clientes"; toda leitura e pergunta à IA ficam auditadas.
 */
import { diaBrDe, horaBrDe, inicioDoDiaBr, podeAcessar, telasDoUsuario, textoBusca, uuidv7 } from "@caixai/core";
import type { Tx } from "@caixai/db";
import { z } from "zod";
import type { Contexto, Sessao } from "../contexto.js";
import { CID10 } from "../dados/cid10.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { auditar, logoDaEmpresa } from "../servicos/empresa.js";
import { chamarSenhaDoHorario, senhaDoCheckin } from "../servicos/senhasFood.js";
import { extrairTexto } from "../servicos/extrair.js";
import type { ModeloIa } from "../servicos/ia.js";

const sem = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const CID_IDX = CID10.map(([c, d]) => [c, d, sem(`${c} ${c.length > 3 ? `${c.slice(0, 3)}.${c.slice(3)}` : c} ${d}`)] as const);
export const cidPonto = (c: string) => (c.length > 3 ? `${c.slice(0, 3)}.${c.slice(3)}` : c);

export function buscarCid(q: string, n = 20): { codigo: string; descricao: string }[] {
  const ps = sem(q).replace(/\./g, "").split(/\s+/).filter(Boolean);
  if (!ps.length) return [];
  const cod = ps.length === 1 && /^[a-z]\d{0,3}$/.test(ps[0]!) ? ps[0]!.toUpperCase() : null;
  const r: { codigo: string; descricao: string }[] = [];
  for (const [c, d, t] of CID_IDX) {
    if (cod ? c.startsWith(cod) : ps.every((p) => t.includes(p))) r.push({ codigo: cidPonto(c), descricao: d });
    if (r.length >= n) break;
  }
  return r;
}
const cidExiste = (c: string) => CID10.some(([x]) => x === c.replace(".", "").toUpperCase());

const Evolucao = z.object({
  queixa: z.string().trim().max(2000).default(""),
  historia: z.string().trim().max(8000).default(""),
  exame_fisico: z.string().trim().max(8000).default(""),
  hipotese: z.string().trim().max(2000).default(""),
  cid: z.array(z.string().trim().max(8)).max(6).default([]),
  conduta: z.string().trim().max(8000).default(""),
});
const Receita = z.object({
  tipo: z.enum(["simples", "controle_especial"]).default("simples"),
  itens: z.array(z.object({ medicamento: z.string().trim().min(2).max(200), posologia: z.string().trim().min(2).max(500), quantidade: z.string().trim().max(60).default("") })).min(1).max(15),
});
const Atestado = z.object({ dias: z.number().int().min(0).max(365), cid: z.string().trim().max(8).optional(), cid_autorizado: z.boolean().default(false), texto: z.string().trim().max(1000).optional() });
const Exames = z.object({ itens: z.array(z.string().trim().min(2).max(200)).min(1).max(30), indicacao: z.string().trim().max(500).optional() });

const textoEvolucao = (e: z.infer<typeof Evolucao>) =>
  [
    e.queixa && `Queixa principal: ${e.queixa}`,
    e.historia && `História: ${e.historia}`,
    e.exame_fisico && `Exame físico: ${e.exame_fisico}`,
    (e.hipotese || e.cid.length) && `Hipótese diagnóstica: ${e.hipotese}${e.cid.length ? ` (CID ${e.cid.join(", ")})` : ""}`,
    e.conduta && `Conduta: ${e.conduta}`,
  ]
    .filter(Boolean)
    .join("\n");
const textoReceita = (r: z.infer<typeof Receita>) => `${r.tipo === "controle_especial" ? "Receita de controle especial" : "Receita"}\n${r.itens.map((i, n) => `${n + 1}. ${i.medicamento}${i.quantidade ? ` (${i.quantidade})` : ""}\n   ${i.posologia}`).join("\n")}`;
const textoAtestado = (x: z.infer<typeof Atestado>, nome: string, dia: string) =>
  `Atesto, para os devidos fins, que ${nome} esteve sob meus cuidados em ${dia}${x.dias ? ` e necessita de ${x.dias} dia(s) de afastamento a partir desta data` : ""}.${x.cid && x.cid_autorizado ? ` CID ${x.cid}.` : ""}${x.texto ? ` ${x.texto}` : ""}`;
const textoExames = (x: z.infer<typeof Exames>) => `Solicito:\n${x.itens.map((i) => `- ${i}`).join("\n")}${x.indicacao ? `\nIndicação clínica: ${x.indicacao}` : ""}`;

export function registrarConsultorio({ a, rota, corpo, idDaRota }: Contexto, o: { modeloDa: (tenantId: string) => Promise<ModeloIa | null> }) {
  const leClinico = (s: Sessao) => !!s.acesso.dono || ["consultorio", "ficha_clientes"].some((t) => telasDoUsuario(s.acesso).has(t as never));
  const exigirClinico = (s: Sessao) => {
    if (!leClinico(s)) throw new ErroApi(403, "sem_tela", "Seu perfil não abre o prontuário.");
  };
  const veTodos = (s: Sessao, loja: string) => !!s.acesso.dono || podeAcessar(s.acesso, "agenda_equipe", loja);

  /** O horário com o profissional; quem não vê a agenda de todos só mexe nos próprios. */
  async function doHorario(tx: Tx, s: Sessao, id: string) {
    const g = await tx
      .selectFrom("agendamento as g")
      .innerJoin("agenda_profissional as p", "p.id", "g.profissional_id")
      .select(["g.id", "g.loja_id", "g.status", "g.tipo", "g.inicio", "g.fim", "g.cliente_id", "g.cliente_nome", "g.telefone", "g.titulo", "g.profissional_id", "p.nome as profissional", "p.usuario_id", "p.conselho", "p.especialidade"])
      .where("g.tenant_id", "=", s.tenantId)
      .where("g.id", "=", id)
      .where("g.apagado_em", "is", null)
      .executeTakeFirst();
    if (!g || g.tipo !== "atendimento") throw naoEncontrado("Atendimento");
    if (!s.acesso.dono && !s.acesso.lojas.includes(g.loja_id)) throw new ErroApi(403, "sem_loja", "Você não tem acesso a esta loja.");
    if (g.usuario_id !== s.usuarioId && !veTodos(s, g.loja_id) && !podeAcessar(s.acesso, "agenda", g.loja_id)) throw new ErroApi(403, "nao_e_seu", "Esse atendimento é de outro profissional.");
    return g;
  }
  const consultaDe = (tx: Tx, tenantId: string, agId: string) => tx.selectFrom("consulta").selectAll().where("tenant_id", "=", tenantId).where("agendamento_id", "=", agId).where("apagado_em", "is", null).executeTakeFirst();
  async function garantirConsulta(tx: Tx, s: Sessao, g: { id: string; cliente_id: string | null }, clienteId: string, set: Record<string, unknown>) {
    const c = await consultaDe(tx, s.tenantId, g.id);
    const ctl = a.controle();
    if (c) await tx.updateTable("consulta").set({ ...set, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", c.id).execute();
    else await tx.insertInto("consulta").values({ id: uuidv7(), tenant_id: s.tenantId, agendamento_id: g.id, cliente_id: clienteId, usuario_id: null, chegada_em: null, inicio_em: null, fim_em: null, rascunho_json: null, cobranca: null, convenio: null, ...set, ...ctl }).execute();
  }
  /** Paciente marcado só pelo nome vira cadastro na hora (a ficha precisa de um cliente). */
  async function garantirPaciente(tx: Tx, s: Sessao, g: { id: string; cliente_id: string | null; cliente_nome: string | null; telefone: string | null }) {
    if (g.cliente_id) return g.cliente_id;
    const nome = (g.cliente_nome ?? "").trim();
    if (nome.length < 2) throw new ErroApi(422, "sem_paciente", "Esse horário não tem paciente.");
    const fone = (g.telefone ?? "").replace(/\D/g, "");
    const ja = fone ? await tx.selectFrom("cliente").select("id").where("tenant_id", "=", s.tenantId).where("apagado_em", "is", null).where("telefone", "=", fone).executeTakeFirst() : undefined;
    const id = ja?.id ?? uuidv7();
    if (!ja) await tx.insertInto("cliente").values({ id, tenant_id: s.tenantId, nome, documento: null, telefone: fone || null, email: null, endereco_json: null, limite_credito: 0, bloqueado: 0, observacao: "Cadastrado ao atender pela agenda.", ativo: 1, busca: textoBusca(nome, fone), ...a.controle() }).execute();
    await tx.updateTable("agendamento").set({ cliente_id: id }).where("tenant_id", "=", s.tenantId).where("id", "=", g.id).execute();
    return id;
  }

  rota("GET", "/v1/consultorio/cid", { telas: ["consultorio", "ficha_clientes"] }, async (c) => c.json(buscarCid(c.req.query("q") ?? "")));

  /** Fila do dia: os horários do profissional logado (ou de todos, para quem vê a agenda da equipe). */
  rota("GET", "/v1/consultorio/fila", { telas: ["consultorio", "agenda"] }, async (c) => {
    const s = c.get("sessao");
    const dia = /^\d{4}-\d{2}-\d{2}$/.test(c.req.query("data") ?? "") ? c.req.query("data")! : diaBrDe(a.agora());
    const r = await a.emTenant(s.tenantId, async (tx) => {
      let q = tx
        .selectFrom("agendamento as g")
        .innerJoin("agenda_profissional as p", "p.id", "g.profissional_id")
        .leftJoin("consulta as k", (j) => j.onRef("k.agendamento_id", "=", "g.id").on("k.apagado_em", "is", null))
        .select(["g.id", "g.inicio", "g.fim", "g.status", "g.cliente_id", "g.cliente_nome", "g.titulo", "g.loja_id", "p.nome as profissional", "p.usuario_id", "k.chegada_em", "k.inicio_em", "k.fim_em", "k.cobranca"])
        .where("g.tenant_id", "=", s.tenantId)
        .where("g.tipo", "=", "atendimento")
        .where("g.apagado_em", "is", null)
        .where("g.status", "!=", "cancelado")
        .where("g.inicio", ">=", inicioDoDiaBr(dia))
        .where("g.inicio", "<", inicioDoDiaBr(dia) + 86_400_000);
      if (!s.acesso.dono) q = q.where("g.loja_id", "in", s.acesso.lojas);
      let lista = await q.orderBy("g.inicio").execute();
      const meus = lista.filter((x) => x.usuario_id === s.usuarioId);
      const prof = c.req.query("profissional");
      if (prof) lista = lista.filter((x) => x.profissional === prof || x.usuario_id === prof);
      else if (meus.length || !lista.some((x) => veTodos(s, x.loja_id))) lista = meus.length ? meus : lista.filter((x) => veTodos(s, x.loja_id));
      const ids = lista.map((x) => x.cliente_id).filter((x): x is string => !!x);
      const alertas = ids.length && leClinico(s) ? new Map((await tx.selectFrom("ficha_cliente").select(["cliente_id", "alertas"]).where("tenant_id", "=", s.tenantId).where("cliente_id", "in", ids).execute()).map((f) => [f.cliente_id, f.alertas])) : new Map<string, string | null>();
      return lista.map((x) => ({
        id: x.id, hora: horaBrDe(x.inicio), inicio: x.inicio, paciente: x.cliente_nome, cliente_id: x.cliente_id, titulo: x.titulo, profissional: x.profissional,
        situacao: x.status === "faltou" ? "faltou" : x.status === "concluido" ? "concluido" : x.fim_em ? "atendido" : x.inicio_em || x.status === "em_atendimento" ? "em_atendimento" : x.chegada_em ? "aguardando" : "marcado",
        chegada_em: x.chegada_em, cobranca: x.cobranca, alertas: (x.cliente_id && alertas.get(x.cliente_id)) || null,
      }));
    });
    return c.json({ data: dia, fila: r });
  });

  /** Recepção: o paciente chegou (entra em "aguardando"). */
  rota("POST", "/v1/consultorio/:id/chegou", { telas: ["consultorio", "agenda"] }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const senha = await a.emTenant(s.tenantId, async (tx) => {
      const g = await doHorario(tx, s, id);
      if (!["marcado", "confirmado"].includes(g.status)) throw new ErroApi(409, "passo_invalido", "Esse horário não está aguardando.");
      const cli = await garantirPaciente(tx, s, g);
      await garantirConsulta(tx, s, g, cli, { chegada_em: a.agora() });
      const ctl = a.controle();
      await tx.updateTable("agendamento").set({ status: "confirmado", atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", id).execute();
      // check-in gera a senha da recepção quando a loja ligou Senhas (spec 85 §9.1); a TV da clínica nunca mostra o nome
      return senhaDoCheckin(tx, a, { tenantId: s.tenantId, loja: g.loja_id, agendamentoId: id, nome: g.cliente_nome, telefone: g.telefone, clienteId: cli });
    });
    return c.json({ ok: true, senha });
  });

  /** "Chamar no painel": a TV chama a senha do paciente no consultório (ponto) escolhido. */
  rota("POST", "/v1/consultorio/:id/chamar-painel", { tela: "consultorio" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ ponto_id: z.uuid().nullable().optional() }));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      await doHorario(tx, s, id);
      return chamarSenhaDoHorario(tx, a, { tenantId: s.tenantId, agendamentoId: id, pontoId: e.ponto_id ?? null, atendenteId: s.usuarioId });
    });
    if (!r) throw new ErroApi(409, "sem_senha", "Esse paciente não tem senha hoje (marque a chegada com Senhas ligado) ou não há consultório cadastrado em Senhas.");
    return c.json(r);
  });

  /** O profissional chama o paciente: horário em atendimento, consulta aberta. */
  rota("POST", "/v1/consultorio/:id/iniciar", { tela: "consultorio" }, async (c) => {
    const s = c.get("sessao");
    exigirClinico(s);
    const id = idDaRota(c);
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const g = await doHorario(tx, s, id);
      if (!["marcado", "confirmado", "em_atendimento"].includes(g.status)) throw new ErroApi(409, "passo_invalido", "Esse horário não pode ser atendido.");
      const cli = await garantirPaciente(tx, s, g);
      const k = await consultaDe(tx, s.tenantId, id);
      await garantirConsulta(tx, s, g, cli, { usuario_id: s.usuarioId, ...(k?.inicio_em ? {} : { inicio_em: a.agora() }) });
      const ctl = a.controle();
      await tx.updateTable("agendamento").set({ status: "em_atendimento", atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", id).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: g.loja_id, tela: "consultorio", acao: "iniciar_consulta", entidade: "agendamento", entidadeId: id });
      return { cliente_id: cli };
    });
    return c.json(r);
  });

  /** A consulta aberta: horário, paciente, profissional (com conselho) e o rascunho salvo. */
  rota("GET", "/v1/consultorio/:id", { tela: "consultorio" }, async (c) => {
    const s = c.get("sessao");
    exigirClinico(s);
    const id = idDaRota(c);
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const g = await doHorario(tx, s, id);
      const k = await consultaDe(tx, s.tenantId, id);
      return {
        id, inicio: g.inicio, status: g.status, titulo: g.titulo, cliente_id: g.cliente_id, paciente: g.cliente_nome, profissional: { nome: g.profissional, conselho: g.conselho, especialidade: g.especialidade },
        consulta: k ? { chegada_em: k.chegada_em, inicio_em: k.inicio_em, fim_em: k.fim_em, cobranca: k.cobranca, rascunho: k.rascunho_json ? JSON.parse(k.rascunho_json) : null } : null,
      };
    });
    return c.json(r);
  });

  rota("PUT", "/v1/consultorio/:id/rascunho", { tela: "consultorio" }, async (c) => {
    const s = c.get("sessao");
    exigirClinico(s);
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ dados: z.record(z.string(), z.unknown()) }));
    const txt = JSON.stringify(e.dados);
    if (txt.length > 60_000) throw new ErroApi(422, "grande", "Rascunho grande demais.");
    await a.emTenant(s.tenantId, async (tx) => {
      const g = await doHorario(tx, s, id);
      const k = await consultaDe(tx, s.tenantId, id);
      if (k?.fim_em) throw new ErroApi(409, "finalizada", "Consulta já finalizada: corrija com um novo registro na ficha.");
      await garantirConsulta(tx, s, g, k?.cliente_id ?? (await garantirPaciente(tx, s, g)), { rascunho_json: txt });
    });
    return c.json({ ok: true, salvo_em: a.agora() });
  });

  /** Finalizar: evolução e documentos viram registros imutáveis; a recepção cobra (ou convênio/retorno encerra). */
  rota("POST", "/v1/consultorio/:id/finalizar", { tela: "consultorio" }, async (c) => {
    const s = c.get("sessao");
    exigirClinico(s);
    const id = idDaRota(c);
    const e = await corpo(
      c,
      z.object({
        evolucao: Evolucao,
        receita: Receita.optional(),
        atestado: Atestado.optional(),
        exames: Exames.optional(),
        cobranca: z.enum(["recepcao", "convenio", "retorno"]).default("recepcao"),
        convenio: z.string().trim().max(80).optional(),
      }),
    );
    if (!e.evolucao.queixa && !e.evolucao.conduta && !e.evolucao.hipotese) throw new ErroApi(422, "evolucao_vazia", "Escreva pelo menos a queixa, a hipótese ou a conduta.");
    const cids = [...e.evolucao.cid, ...(e.atestado?.cid ? [e.atestado.cid] : [])];
    const ruim = cids.find((x) => !cidExiste(x));
    if (ruim) throw new ErroApi(422, "cid_invalido", `CID ${ruim} não existe na tabela CID-10.`);
    if (e.cobranca === "convenio" && !e.convenio) throw new ErroApi(422, "convenio", "Informe o convênio.");
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const g = await doHorario(tx, s, id);
      const k = await consultaDe(tx, s.tenantId, id);
      if (k?.fim_em) throw new ErroApi(409, "finalizada", "Consulta já finalizada.");
      if (!["em_atendimento", "confirmado", "marcado"].includes(g.status)) throw new ErroApi(409, "passo_invalido", "Esse horário não está em atendimento.");
      const cli = await garantirPaciente(tx, s, g);
      const u = await tx.selectFrom("usuario").select("nome").where("tenant_id", "=", s.tenantId).where("id", "=", s.usuarioId).executeTakeFirstOrThrow();
      const paciente = (await tx.selectFrom("cliente").select("nome").where("tenant_id", "=", s.tenantId).where("id", "=", cli).executeTakeFirstOrThrow()).nome;
      const prof = `${g.profissional}${g.conselho ? ` (${g.conselho})` : ""}`;
      const dia = diaBrDe(a.agora()).split("-").reverse().join("/");
      const ids: Record<string, string> = {};
      const registrar = async (tipo: string, titulo: string, texto: string, dados: unknown) => {
        const rid = uuidv7();
        await tx.insertInto("ficha_registro").values({ id: rid, tenant_id: s.tenantId, loja_id: g.loja_id, cliente_id: cli, agendamento_id: id, profissional: prof, usuario_id: s.usuarioId, autor: u.nome, tipo, titulo, texto, momento: a.agora(), substitui_id: null, dados_json: JSON.stringify(dados), ...a.controle() }).execute();
        ids[tipo] = rid;
      };
      await registrar("evolucao", `Consulta ${dia}`, textoEvolucao(e.evolucao), e.evolucao);
      if (e.receita) await registrar("receita", e.receita.tipo === "controle_especial" ? "Receita de controle especial" : "Receita", textoReceita(e.receita), e.receita);
      if (e.atestado) await registrar("atestado", "Atestado", textoAtestado(e.atestado, paciente, dia), e.atestado);
      if (e.exames) await registrar("exames", "Pedido de exames", textoExames(e.exames), e.exames);
      const agora = a.agora();
      await garantirConsulta(tx, s, g, cli, { fim_em: agora, cobranca: e.cobranca, convenio: e.convenio ?? null, rascunho_json: null, usuario_id: s.usuarioId });
      // convênio e retorno não passam pelo caixa: o horário já fica concluído
      if (e.cobranca !== "recepcao") {
        const ctl = a.controle();
        await tx.updateTable("agendamento").set({ status: "concluido", atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", id).execute();
      }
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: g.loja_id, tela: "consultorio", acao: "finalizar_consulta", entidade: "cliente", entidadeId: cli, depois: { agendamento: id, registros: Object.keys(ids), cobranca: e.cobranca } });
      return { cliente_id: cli, registros: ids, cobranca: e.cobranca };
    });
    return c.json(r, 201);
  });

  /** Dados para imprimir receita, atestado, pedido de exames ou a evolução (cabeçalho da clínica e do profissional). */
  rota("GET", "/v1/consultorio/documento/:id", { telas: ["consultorio", "ficha_clientes"] }, async (c) => {
    const s = c.get("sessao");
    exigirClinico(s);
    const id = idDaRota(c);
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const x = await tx.selectFrom("ficha_registro").select(["cliente_id", "loja_id", "tipo", "titulo", "texto", "dados_json", "profissional", "autor", "momento"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
      if (!x) throw naoEncontrado("Documento");
      const cl = await tx.selectFrom("cliente").select(["nome", "documento"]).where("tenant_id", "=", s.tenantId).where("id", "=", x.cliente_id).executeTakeFirstOrThrow();
      const l = await tx.selectFrom("loja").select(["nome", "telefone", "endereco_json", "cnpj"]).where("tenant_id", "=", s.tenantId).where("id", "=", x.loja_id).executeTakeFirstOrThrow();
      const emp = await tx.selectFrom("tenant").select("nome").where("id", "=", s.tenantId).executeTakeFirstOrThrow();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "consultorio", acao: "imprimir_documento", entidade: "cliente", entidadeId: x.cliente_id, depois: { registro: id, tipo: x.tipo } });
      const e = l.endereco_json ? (JSON.parse(l.endereco_json) as Record<string, string>) : {};
      return {
        clinica: { nome: emp.nome, logo: await logoDaEmpresa(tx, s.tenantId), unidade: l.nome, telefone: l.telefone, endereco: [e.logradouro && `${e.logradouro}, ${e.numero ?? "s/n"}`, e.bairro, e.municipio && `${e.municipio}/${e.uf ?? ""}`].filter(Boolean).join(" - ") },
        paciente: { nome: cl.nome, documento: cl.documento }, profissional: x.profissional ?? x.autor, tipo: x.tipo, titulo: x.titulo, texto: x.texto, dados: x.dados_json ? JSON.parse(x.dados_json) : null, data: x.momento,
      };
    });
    return c.json(r);
  });

  /**
   * IA de apoio: resume o histórico, analisa um exame (PDF lido como texto) ou responde uma pergunta sobre os documentos
   * do paciente. Não grava nada no prontuário: o profissional decide e copia.
   */
  rota("POST", "/v1/consultorio/paciente/:id/ia", { tela: "consultorio" }, async (c) => {
    const s = c.get("sessao");
    exigirClinico(s);
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ acao: z.enum(["resumir", "analisar", "perguntar"]), pergunta: z.string().trim().max(2000).optional(), anexo_id: z.uuid().optional() }));
    if (e.acao === "perguntar" && !e.pergunta) throw new ErroApi(422, "pergunta", "Escreva a pergunta.");
    if (e.acao === "analisar" && !e.anexo_id) throw new ErroApi(422, "anexo", "Escolha o exame.");
    const modelo = await o.modeloDa(s.tenantId);
    if (!modelo) throw new ErroApi(503, "sem_ia", "A IA ainda não está ligada neste servidor.");
    const ctx = await a.emTenant(s.tenantId, async (tx) => {
      const cl = await tx.selectFrom("cliente").select(["nome", "documento"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
      if (!cl) throw naoEncontrado("Paciente");
      const f = await tx.selectFrom("ficha_cliente").select(["alertas", "preferencias"]).where("tenant_id", "=", s.tenantId).where("cliente_id", "=", id).executeTakeFirst();
      const regs = await tx.selectFrom("ficha_registro").select(["tipo", "titulo", "texto", "momento", "profissional"]).where("tenant_id", "=", s.tenantId).where("cliente_id", "=", id).where("apagado_em", "is", null).orderBy("momento", "desc").limit(25).execute();
      const anexos = await tx.selectFrom("ficha_anexo").select(["id", "nome", "mime", "legenda", "momento"]).where("tenant_id", "=", s.tenantId).where("cliente_id", "=", id).where("apagado_em", "is", null).orderBy("momento", "desc").limit(30).execute();
      let exame: { nome: string; texto: string; imagem: string | null } | null = null;
      if (e.anexo_id) {
        const x = await tx.selectFrom("ficha_anexo").select(["nome", "mime", "conteudo", "legenda"]).where("tenant_id", "=", s.tenantId).where("id", "=", e.anexo_id).where("cliente_id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
        if (!x) throw naoEncontrado("Exame");
        const buf = Buffer.from(x.conteudo.slice(x.conteudo.indexOf(",") + 1), "base64");
        const t = x.mime === "application/pdf" ? extrairTexto(x.nome, x.mime, buf).texto.trim() : "";
        // foto ou imagem do exame vai como imagem para o modelo ler (visão); PDF escaneado sem texto ainda não (OCR depois)
        const imagem = /^image\/(jpeg|png|webp)$/.test(x.mime) && x.conteudo.startsWith("data:") ? x.conteudo : null;
        exame = { nome: x.nome, texto: t ? t.slice(0, 24_000) : imagem ? `(exame em imagem, anexado a esta mensagem${x.legenda ? `; legenda: ${x.legenda}` : ""})` : `(arquivo sem texto legível pela IA${x.legenda ? `; legenda: ${x.legenda}` : ""})`, imagem };
      }
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "consultorio", acao: "ia_prontuario", entidade: "cliente", entidadeId: id, depois: { acao: e.acao, anexo: e.anexo_id ?? null } });
      return { cl, f, regs, anexos, exame };
    });
    const data = (ms: number) => diaBrDe(ms).split("-").reverse().join("/");
    // proteção do paciente (spec 89 §8.2): o modelo não precisa da identidade; nome e documento saem do que vai para ele
    const anonimo = (txt: string) => {
      let r = txt;
      const partes = [ctx.cl.nome, ...ctx.cl.nome.split(/\s+/).filter((p) => p.length >= 4), ctx.cl.documento ?? "", (ctx.cl.documento ?? "").replace(/\D/g, "")];
      for (const x of partes.filter((v) => v.length >= 3)) r = r.split(x).join("o paciente");
      return r;
    };
    const historico = [
      "Paciente: (identidade omitida).",
      ctx.f?.alertas ? `Alergias e alertas: ${ctx.f.alertas}` : "Sem alergias registradas.",
      ctx.regs.length ? `Registros (mais recente primeiro):\n${ctx.regs.map((r) => `[${data(r.momento)} · ${r.titulo ?? r.tipo}${r.profissional ? ` · ${r.profissional}` : ""}]\n${r.texto}`).join("\n\n")}` : "Sem registros anteriores.",
      ctx.anexos.length ? `Exames e anexos: ${ctx.anexos.map((x) => `${x.nome} (${data(x.momento)})`).join("; ")}` : "",
      ctx.exame ? `Conteúdo do exame "${ctx.exame.nome}":\n${ctx.exame.texto}` : "",
    ]
      .filter(Boolean)
      .map(anonimo)
      .join("\n\n")
      .slice(0, 60_000);
    const pedido =
      e.acao === "resumir"
        ? "Resuma o histórico deste paciente para o profissional antes da consulta: problemas ativos, medicações e condutas recentes, alergias, exames pendentes ou alterados, e o que vale perguntar hoje."
        : e.acao === "analisar"
          ? `Leia o exame "${ctx.exame?.nome}" e aponte, em tópicos: valores fora da referência (com o valor e a referência), o que mudou em relação ao histórico, e pontos a confirmar. Se o conteúdo não for legível, diga isso.`
          : e.pergunta!;
    let texto = "";
    for await (const p of modelo.responder([
      {
        role: "system",
        content:
          "Você é um assistente de apoio a um profissional de saúde dentro do prontuário. Responda em português do Brasil, em tópicos curtos. " +
          "Use só os dados fornecidos; quando algo não estiver nos dados, diga que não está. Não dê diagnóstico definitivo nem prescreva: aponte possibilidades e o que conferir. " +
          "Termine com a linha: 'Apoio à decisão; a conduta é do profissional.' Sem emojis.",
      },
      ctx.exame?.imagem
        ? { role: "user" as const, content: [{ type: "text" as const, text: `${historico}\n\nPedido: ${anonimo(pedido)}` }, { type: "image_url" as const, image_url: { url: ctx.exame.imagem } }] }
        : { role: "user" as const, content: `${historico}\n\nPedido: ${anonimo(pedido)}` },
    ]))
      if (typeof p === "string") texto += p;
    return c.json({ texto: texto.trim() });
  });
}
