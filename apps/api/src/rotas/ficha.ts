/**
 * Ficha do cliente (spec 78): prontuário do paciente na clínica, ficha da cliente no salão. Histórico de visitas
 * (da agenda), registro de cada atendimento (imutável: correção é outro registro), anexos (exame, laudo, foto de antes
 * e depois), alertas e preferências. O conteúdo exige a tela "Fichas de clientes" e toda leitura fica auditada;
 * a recepção sem ela vê as visitas e os pagamentos, não o registro.
 */
import { telasDoUsuario, uuidv7 } from "@caixai/core";
import type { Tx } from "@caixai/db";
import { z } from "zod";
import type { Contexto, Sessao } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { auditar } from "../servicos/empresa.js";

const ANEXO = z.string().regex(/^data:(image\/(jpeg|png|webp)|application\/pdf);base64,[A-Za-z0-9+/=]+$/, "Envie uma imagem (JPEG, PNG, WebP) ou um PDF.").max(4_200_000, "Arquivo grande demais (até 3 MB).");

export function registrarFicha({ a, rota, corpo, idDaRota }: Contexto) {
  const leConteudo = (s: Sessao) => !!s.acesso.dono || telasDoUsuario(s.acesso).has("ficha_clientes");
  const exigirConteudo = (s: Sessao) => {
    if (!leConteudo(s)) throw new ErroApi(403, "sem_tela", "Seu perfil não abre o registro da ficha. Peça ao responsável.");
  };
  const clienteDe = async (tx: Tx, tenantId: string, id: string) => {
    const cl = await tx.selectFrom("cliente").select(["id", "nome", "documento", "telefone", "email", "ativo"]).where("tenant_id", "=", tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
    if (!cl) throw naoEncontrado("Cliente");
    return cl;
  };
  const lojaPadrao = (s: Sessao) => s.acesso.lojas[0]!;

  /** Lista para a tela Fichas: clientes com a última e a próxima visita da agenda. */
  rota("GET", "/v1/fichas", { telas: ["ficha_clientes", "agenda"] }, async (c) => {
    const s = c.get("sessao");
    const q = (c.req.query("q") ?? "").trim().toLowerCase();
    const r = await a.emTenant(s.tenantId, async (tx) => {
      let cq = tx.selectFrom("cliente").select(["id", "nome", "telefone"]).where("tenant_id", "=", s.tenantId).where("apagado_em", "is", null);
      if (q) cq = cq.where("busca", "like", `%${q.replace(/[%_]/g, "")}%`);
      const cls = await cq.orderBy("nome").limit(300).execute();
      if (!cls.length) return [];
      const ags = await tx.selectFrom("agendamento").select(["cliente_id", "inicio", "status"]).where("tenant_id", "=", s.tenantId).where("tipo", "=", "atendimento").where("apagado_em", "is", null).where("cliente_id", "in", cls.map((x) => x.id)).execute();
      const agora = a.agora();
      const alertas = new Map((await tx.selectFrom("ficha_cliente").select(["cliente_id", "alertas"]).where("tenant_id", "=", s.tenantId).where("cliente_id", "in", cls.map((x) => x.id)).execute()).map((f) => [f.cliente_id, f.alertas]));
      return cls
        .map((cl) => {
          const meus = ags.filter((g) => g.cliente_id === cl.id && g.status !== "cancelado");
          // visita = já aconteceu (horário passou ou o atendimento começou/terminou); próxima = marcada no futuro
          const passadas = meus.filter((g) => g.inicio <= agora || ["em_atendimento", "concluido"].includes(g.status)).map((g) => g.inicio);
          const futuras = meus.filter((g) => g.inicio > agora && ["marcado", "confirmado"].includes(g.status)).map((g) => g.inicio);
          return { ...cl, visitas: passadas.length, ultima: passadas.length ? Math.max(...passadas) : null, proxima: futuras.length ? Math.min(...futuras) : null, tem_alerta: !!alertas.get(cl.id)?.trim() };
        })
        .filter((x) => q || x.visitas || x.proxima)
        .sort((x, y) => (y.ultima ?? 0) - (x.ultima ?? 0));
    });
    return c.json(r);
  });

  /** A ficha inteira. Sem a tela da ficha: só cliente, visitas e pagamentos. */
  rota("GET", "/v1/fichas/:id", { telas: ["ficha_clientes", "agenda"] }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const conteudo = leConteudo(s);
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const cl = await clienteDe(tx, s.tenantId, id);
      const visitas = await tx
        .selectFrom("agendamento as g")
        .leftJoin("agenda_profissional as p", "p.id", "g.profissional_id")
        .leftJoin("venda as v", "v.id", "g.venda_id")
        .select(["g.id", "g.inicio", "g.fim", "g.status", "g.titulo", "g.via", "p.nome as profissional", "v.total as valor_pago"])
        .where("g.tenant_id", "=", s.tenantId).where("g.cliente_id", "=", id).where("g.tipo", "=", "atendimento").where("g.apagado_em", "is", null)
        .orderBy("g.inicio", "desc").limit(200).execute();
      const base = { cliente: cl, visitas, pode_ler: conteudo };
      if (!conteudo) return { ...base, ficha: null, registros: null, anexos: null };
      const ficha = await tx.selectFrom("ficha_cliente").select(["alertas", "preferencias", "campos_json", "atualizado_em"]).where("tenant_id", "=", s.tenantId).where("cliente_id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
      const registros = await tx.selectFrom("ficha_registro").select(["id", "agendamento_id", "profissional", "autor", "tipo", "titulo", "texto", "momento", "substitui_id"]).where("tenant_id", "=", s.tenantId).where("cliente_id", "=", id).where("apagado_em", "is", null).orderBy("momento", "desc").execute();
      const anexos = await tx.selectFrom("ficha_anexo").select(["id", "registro_id", "nome", "mime", "legenda", "momento"]).where("tenant_id", "=", s.tenantId).where("cliente_id", "=", id).where("apagado_em", "is", null).orderBy("momento", "desc").execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "ficha_clientes", acao: "ver_ficha", entidade: "cliente", entidadeId: id });
      return { ...base, ficha: { alertas: ficha?.alertas ?? "", preferencias: ficha?.preferencias ?? "", campos: ficha?.campos_json ? (JSON.parse(ficha.campos_json) as Record<string, string>) : {}, atualizado_em: ficha?.atualizado_em ?? null }, registros, anexos };
    });
    return c.json(r);
  });

  /** Alertas, preferências e a ficha fixa do ramo (anamnese, ficha de coloração). */
  rota("PUT", "/v1/fichas/:id", { tela: "ficha_clientes" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ alertas: z.string().max(2000).optional(), preferencias: z.string().max(2000).optional(), campos: z.record(z.string(), z.string().max(1000)).optional() }));
    await a.emTenant(s.tenantId, async (tx) => {
      await clienteDe(tx, s.tenantId, id);
      const atual = await tx.selectFrom("ficha_cliente").selectAll().where("tenant_id", "=", s.tenantId).where("cliente_id", "=", id).executeTakeFirst();
      const ctl = a.controle();
      const dados = { ...(e.alertas !== undefined ? { alertas: e.alertas.trim() || null } : {}), ...(e.preferencias !== undefined ? { preferencias: e.preferencias.trim() || null } : {}), ...(e.campos ? { campos_json: JSON.stringify(e.campos) } : {}), atualizado_por: s.usuarioId };
      if (atual) await tx.updateTable("ficha_cliente").set({ ...dados, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", atual.id).execute();
      else await tx.insertInto("ficha_cliente").values({ id: uuidv7(), tenant_id: s.tenantId, cliente_id: id, alertas: null, preferencias: null, campos_json: null, ...dados, ...ctl }).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "ficha_clientes", acao: "editar_ficha", entidade: "cliente", entidadeId: id, antes: atual ? { alertas: atual.alertas, preferencias: atual.preferencias } : null, depois: e });
    });
    return c.json({ ok: true });
  });

  /** Registro do atendimento: não se edita nem se apaga. Correção = novo registro apontando o anterior. */
  rota("POST", "/v1/fichas/:id/registros", { tela: "ficha_clientes" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ texto: z.string().trim().min(3, "Escreva o registro.").max(20000), titulo: z.string().trim().max(120).optional(), agendamento_id: z.uuid().optional(), substitui_id: z.uuid().optional() }));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      await clienteDe(tx, s.tenantId, id);
      let profissional: string | null = null;
      let loja = lojaPadrao(s);
      if (e.agendamento_id) {
        const g = await tx.selectFrom("agendamento as g").leftJoin("agenda_profissional as p", "p.id", "g.profissional_id").select(["g.loja_id", "g.cliente_id", "p.nome"]).where("g.tenant_id", "=", s.tenantId).where("g.id", "=", e.agendamento_id).executeTakeFirst();
        if (!g || g.cliente_id !== id) throw new ErroApi(422, "agendamento_outro", "Esse horário não é deste cliente.");
        profissional = g.nome; loja = g.loja_id;
      }
      if (e.substitui_id) {
        const ant = await tx.selectFrom("ficha_registro").select("cliente_id").where("tenant_id", "=", s.tenantId).where("id", "=", e.substitui_id).executeTakeFirst();
        if (!ant || ant.cliente_id !== id) throw new ErroApi(422, "registro_outro", "O registro corrigido não é deste cliente.");
      }
      const u = await tx.selectFrom("usuario").select("nome").where("tenant_id", "=", s.tenantId).where("id", "=", s.usuarioId).executeTakeFirst();
      const rid = uuidv7();
      await tx.insertInto("ficha_registro").values({ id: rid, tenant_id: s.tenantId, loja_id: loja, cliente_id: id, agendamento_id: e.agendamento_id ?? null, profissional, usuario_id: s.usuarioId, autor: u?.nome ?? "Usuário", tipo: e.substitui_id ? "correcao" : e.agendamento_id ? "atendimento" : "anotacao", titulo: e.titulo ?? null, texto: e.texto, momento: a.agora(), substitui_id: e.substitui_id ?? null, ...a.controle() , dados_json: null }).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "ficha_clientes", acao: "registrar_ficha", entidade: "cliente", entidadeId: id, depois: { registro: rid, substitui: e.substitui_id ?? null } });
      return { id: rid };
    });
    return c.json(r, 201);
  });

  rota("POST", "/v1/fichas/:id/anexos", { tela: "ficha_clientes" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ nome: z.string().trim().min(1).max(120), conteudo: ANEXO, legenda: z.string().trim().max(300).optional(), registro_id: z.uuid().optional() }));
    const mime = e.conteudo.slice(5, e.conteudo.indexOf(";"));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      await clienteDe(tx, s.tenantId, id);
      const aid = uuidv7();
      await tx.insertInto("ficha_anexo").values({ id: aid, tenant_id: s.tenantId, cliente_id: id, registro_id: e.registro_id ?? null, nome: e.nome, mime, conteudo: e.conteudo, legenda: e.legenda ?? null, usuario_id: s.usuarioId, momento: a.agora(), ...a.controle() }).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "ficha_clientes", acao: "anexar_ficha", entidade: "cliente", entidadeId: id, depois: { anexo: aid, nome: e.nome } });
      return { id: aid };
    });
    return c.json(r, 201);
  });

  rota("GET", "/v1/fichas/anexos/:id", { tela: "ficha_clientes" }, async (c) => {
    const s = c.get("sessao");
    exigirConteudo(s);
    const id = idDaRota(c);
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const x = await tx.selectFrom("ficha_anexo").select(["cliente_id", "nome", "mime", "conteudo"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
      if (!x) throw naoEncontrado("Anexo");
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "ficha_clientes", acao: "ver_anexo", entidade: "cliente", entidadeId: x.cliente_id, depois: { anexo: id } });
      return { nome: x.nome, mime: x.mime, conteudo: x.conteudo };
    });
    return c.json(r);
  });
}
