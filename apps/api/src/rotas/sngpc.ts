/**
 * SNGPC (ANVISA) pela API nova (sngpc-api.anvisa.gov.br): a farmácia cadastra o farmacêutico responsável e o login do
 * SNGPC; o sistema monta o arquivo do período a partir do estoque (entradas pela NF de compra, vendas com receita,
 * perdas), mostra o que falta preencher, envia e acompanha a validação pelo hash.
 * Contrato (swagger oficial): POST /v1/Authentication/GetToken {username,password} -> token (texto);
 * POST /v1/FileXml/EnviarArquivoXmlSNGPC corpo = string JSON com o XML em base64; GET /v1/FileXml/ConsultaDadosArquivoXml/{email}/{cnpj}/{hash}.
 */
import { exigirTela, latin1, lerRespostaSngpc, MOTIVOS_PERDA, pendenciasVenda, uuidv7, xmlInventario, xmlMovimentacao, type EntradaSngpc, type PerdaSngpc, type VendaSngpc } from "@caixai/core";
import type { Tx } from "@caixai/db";
import { z } from "zod";
import type { Contexto, Sessao } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { cifrar, decifrar } from "../servicos/cofre.js";
import { auditar } from "../servicos/empresa.js";
import { saldosLotes } from "../servicos/farmaciaVenda.js";

export interface OpcoesSngpc {
  /** Endereço da API (padrão: produção da ANVISA). */
  base?: string;
  /** fetch injetável (testes). */
  fetch?: typeof fetch;
}

const BASE = "https://sngpc-api.anvisa.gov.br";
const data = (ms: number) => new Date(ms - 3 * 3_600_000).toISOString().slice(0, 10);
const inicioDoDia = (d: string) => Date.parse(`${d}T03:00:00Z`);
const fimDoDia = (d: string) => Date.parse(`${d}T03:00:00Z`) + 86_400_000 - 1;
const caixas = (milesimos: number) => Math.max(1, Math.round(Math.abs(milesimos) / 1000));

function lojaDa(s: Sessao, pedida: string | undefined): string {
  const loja = pedida ?? (s.acesso.lojas.length === 1 ? s.acesso.lojas[0] : undefined);
  if (!loja) throw new ErroApi(422, "escolher_loja", "Escolha a loja.");
  exigirTela(s.acesso, "estoque", loja);
  return loja;
}

/** Monta o período a partir do estoque: o que vai no arquivo e o que falta preencher. */
export async function montarPeriodo(tx: Tx, tenantId: string, loja: string, inicio: string, fim: string) {
  const l = await tx.selectFrom("loja").select(["cnpj"]).where("tenant_id", "=", tenantId).where("id", "=", loja).executeTakeFirst();
  const ctrl = await tx.selectFrom("produto_farmacia as f").innerJoin("produto as p", "p.id", "f.produto_id").select(["f.produto_id", "f.lista_344", "f.registro_ms", "f.unidade_sngpc", "p.descricao"]).where("f.tenant_id", "=", tenantId).where("f.apagado_em", "is", null).where("f.lista_344", "is not", null).execute();
  const info = new Map(ctrl.map((x) => [x.produto_id, x]));
  const pendencias: { quando: string; produto: string; falta: string[] }[] = [];
  const entradas: EntradaSngpc[] = [];
  const vendas: VendaSngpc[] = [];
  const perdas: PerdaSngpc[] = [];
  if (!ctrl.length) return { cnpj: l?.cnpj ?? null, entradas, vendas, perdas, pendencias, controlados: 0 };
  const movs = await tx
    .selectFrom("estoque_mov")
    .select(["id", "produto_id", "tipo", "quantidade", "origem_tipo", "origem_id", "lote_id", "momento", "motivo"])
    .where("tenant_id", "=", tenantId)
    .where("loja_id", "=", loja)
    .where("produto_id", "in", ctrl.map((x) => x.produto_id))
    .where("momento", ">=", inicioDoDia(inicio))
    .where("momento", "<=", fimDoDia(fim))
    .where("apagado_em", "is", null)
    .orderBy("momento")
    .execute();
  const loteIds = [...new Set(movs.map((m) => m.lote_id).filter((x): x is string => !!x))];
  const lotes = new Map(loteIds.length ? (await tx.selectFrom("estoque_lote").select(["id", "lote"]).where("id", "in", loteIds).execute()).map((x) => [x.id, x.lote]) : []);
  const item = (m: (typeof movs)[number]) => ({ registroMs: info.get(m.produto_id)!.registro_ms ?? "", lote: m.lote_id ? (lotes.get(m.lote_id) ?? "") : "", quantidade: caixas(m.quantidade), unidade: (info.get(m.produto_id)!.unidade_sngpc ?? "1") as "1" | "2" });
  const falta = (m: (typeof movs)[number], extra: string[] = []) => {
    const f = [...extra];
    const it = item(m);
    if (!/^1\d{12,13}$/.test(it.registroMs)) f.push("registro do medicamento na ANVISA");
    if (!it.lote) f.push("lote");
    if (f.length) pendencias.push({ quando: data(m.momento), produto: info.get(m.produto_id)!.descricao, falta: f });
    return f.length > 0;
  };

  // entradas: pela NF de compra lançada
  const notasIds = [...new Set(movs.filter((m) => m.tipo === "entrada" && m.origem_tipo === "entrada_nota" && m.origem_id).map((m) => m.origem_id!))];
  const notas = new Map(notasIds.length ? (await tx.selectFrom("entrada_nota as e").leftJoin("fornecedor as f", "f.id", "e.fornecedor_id").select(["e.id", "e.numero", "e.emissao", "e.momento", "f.documento"]).where("e.id", "in", notasIds).execute()).map((n) => [n.id, n]) : []);
  for (const m of movs.filter((x) => x.tipo === "entrada")) {
    const n = m.origem_id ? notas.get(m.origem_id) : undefined;
    if (!n) {
      pendencias.push({ quando: data(m.momento), produto: info.get(m.produto_id)!.descricao, falta: ["entrada sem nota fiscal de compra (lance pela nota do fornecedor)"] });
      continue;
    }
    if (falta(m, (n.documento ?? "").replace(/\D/g, "").length === 14 ? [] : ["CNPJ do fornecedor"])) continue;
    let e = entradas.find((x) => x.nota.numero === n.numero && x.nota.cnpjOrigem === (n.documento ?? "").replace(/\D/g, ""));
    if (!e) {
      e = { nota: { numero: n.numero, data: n.emissao.slice(0, 10), cnpjOrigem: (n.documento ?? "").replace(/\D/g, ""), cnpjDestino: l?.cnpj ?? "" }, itens: [], recebidoEm: data(m.momento) };
      entradas.push(e);
    }
    e.itens.push({ ...item(m), lista: info.get(m.produto_id)!.lista_344 });
  }

  // vendas com receita (venda cancelada não vai)
  const vendaIds = [...new Set(movs.filter((m) => m.tipo === "venda" && m.origem_id).map((m) => m.origem_id!))];
  const canceladas = new Set(vendaIds.length ? (await tx.selectFrom("venda").select("id").where("id", "in", vendaIds).where("status", "=", "cancelada").execute()).map((v) => v.id) : []);
  const receitas = vendaIds.length ? await tx.selectFrom("venda_receita").selectAll().where("tenant_id", "=", tenantId).where("venda_id", "in", vendaIds).execute() : [];
  for (const vid of vendaIds.filter((v) => !canceladas.has(v))) {
    for (const r of receitas.filter((x) => x.venda_id === vid)) {
      const ms = movs.filter((m) => m.origem_id === vid && m.produto_id === r.produto_id && m.tipo === "venda");
      if (!ms.length) continue;
      const lista = info.get(r.produto_id)?.lista_344 ?? null;
      const v: VendaSngpc = {
        lista,
        numeroNotificacao: r.numero_notificacao,
        dataReceita: r.data_receita,
        prescritor: { nome: r.prescritor, registro: r.numero_conselho, conselho: r.conselho, uf: r.uf_conselho },
        veterinario: r.veterinario === 1,
        paciente: r.paciente_idade != null && r.paciente_sexo ? { nome: r.paciente, idade: r.paciente_idade, unidadeIdade: (r.paciente_unidade_idade ?? 1) as 1 | 2, sexo: r.paciente_sexo as 1 | 2, cid: r.cid } : null,
        comprador: { nome: r.comprador || r.paciente, tipoDocumento: r.comprador_tipo_doc ?? "", documento: (r.comprador_documento ?? r.paciente_documento ?? "").replace(/[^\dA-Za-z]/g, ""), orgao: r.comprador_orgao ?? "", uf: r.comprador_uf ?? "" },
        itens: ms.map((m) => ({ ...item(m), usoProlongado: r.uso_prolongado == null ? null : r.uso_prolongado === 1 })),
        data: data(ms[0]!.momento),
      };
      const f = pendenciasVenda(v);
      if (f.length) {
        pendencias.push({ quando: v.data, produto: info.get(r.produto_id)!.descricao, falta: f });
        continue;
      }
      vendas.push(v);
    }
  }
  // venda de controlado sem receita registrada (ex.: produto marcado controlado depois)
  for (const m of movs.filter((x) => x.tipo === "venda" && x.origem_id && !canceladas.has(x.origem_id) && !receitas.some((r) => r.venda_id === x.origem_id && r.produto_id === x.produto_id))) pendencias.push({ quando: data(m.momento), produto: info.get(m.produto_id)!.descricao, falta: ["venda sem receita registrada"] });

  // perdas lançadas pelo SNGPC (motivo "SNGPC:<código>")
  for (const m of movs.filter((x) => x.tipo === "perda")) {
    if (falta(m)) continue;
    const motivo = /^SNGPC:(\d+)/.exec(m.motivo ?? "")?.[1] ?? "5";
    perdas.push({ motivo, itens: [item(m)], data: data(m.momento) });
  }
  return { cnpj: l?.cnpj ?? null, entradas, vendas, perdas, pendencias, controlados: ctrl.length };
}

export function registrarSngpc({ a, rota, corpo }: Contexto, fiscal: { chave: Uint8Array } | null, o: OpcoesSngpc | null) {
  const base = o?.base ?? BASE;
  const buscar = o?.fetch ?? fetch;
  const chave = () => {
    if (!fiscal) throw new ErroApi(503, "sem_cofre", "Cofre de segredos desligado neste servidor.");
    return fiscal.chave;
  };
  const config = (tx: Tx, tenantId: string, loja: string) => tx.selectFrom("sngpc_config").selectAll().where("tenant_id", "=", tenantId).where("loja_id", "=", loja).where("apagado_em", "is", null).executeTakeFirst();

  rota("GET", "/v1/farmacia/sngpc/config", { tela: "estoque" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDa(s, c.req.query("loja"));
    const r = await a.emTenant(s.tenantId, (tx) => config(tx, s.tenantId, loja));
    return c.json(r ? { cpf_rt: r.cpf_rt, nome_rt: r.nome_rt, email: r.email, usuario: r.usuario, tem_senha: !!r.senha_cifrada, inicio: r.inicio } : null);
  });

  rota("PUT", "/v1/farmacia/sngpc/config", { tela: "estoque" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(
      c,
      z.object({
        loja_id: z.uuid().optional(),
        cpf_rt: z.string().transform((x) => x.replace(/\D/g, "")).refine((x) => x.length === 11, "CPF do farmacêutico com 11 números."),
        nome_rt: z.string().trim().max(100).nullable().default(null),
        email: z.email().nullable().default(null),
        usuario: z.string().trim().max(100).nullable().default(null),
        senha: z.string().max(200).nullable().optional(),
        inicio: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null),
      }),
    );
    const loja = lojaDa(s, e.loja_id);
    await a.emTenant(s.tenantId, async (tx) => {
      const ja = await config(tx, s.tenantId, loja);
      const ctl = a.controle();
      const v = { cpf_rt: e.cpf_rt, nome_rt: e.nome_rt, email: e.email, usuario: e.usuario, inicio: e.inicio, ...(e.senha ? { senha_cifrada: cifrar(chave(), e.senha) } : {}) };
      if (ja) await tx.updateTable("sngpc_config").set({ ...v, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", ja.id).execute();
      else await tx.insertInto("sngpc_config").values({ id: uuidv7(), tenant_id: s.tenantId, loja_id: loja, senha_cifrada: null, ...v, ...ctl }).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "estoque", acao: "sngpc_config", entidade: "loja", entidadeId: loja, depois: { cpf_rt: e.cpf_rt, usuario: e.usuario, senha: e.senha ? "trocada" : "mantida" } });
    });
    return c.json({ ok: true });
  });

  /** Perda de controlado (vencido, avaria, furto...): sai do estoque pelo lote e vai ao SNGPC com o motivo da ANVISA. */
  rota("POST", "/v1/farmacia/perda", { tela: "estoque" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ loja_id: z.uuid().optional(), produto_id: z.uuid(), lote_id: z.uuid(), quantidade: z.number().int().positive(), motivo: z.enum(Object.keys(MOTIVOS_PERDA) as [string, ...string[]]), observacao: z.string().trim().max(150).optional() }));
    const loja = lojaDa(s, e.loja_id);
    await a.emTenant(s.tenantId, async (tx) => {
      const saldo = (await saldosLotes(tx, s.tenantId, loja, e.produto_id)).find((l) => l.lote_id === e.lote_id);
      if (!saldo) throw naoEncontrado("Lote");
      if (saldo.saldo < e.quantidade) throw new ErroApi(409, "saldo_lote", `O lote ${saldo.lote} tem ${saldo.saldo / 1000} em estoque.`);
      await tx
        .insertInto("estoque_mov")
        .values({ id: uuidv7(), tenant_id: s.tenantId, loja_id: loja, produto_id: e.produto_id, tipo: "perda", quantidade: -e.quantidade, custo_unitario: null, origem_tipo: "manual", origem_id: null, motivo: `SNGPC:${e.motivo} ${MOTIVOS_PERDA[e.motivo]}${e.observacao ? ` - ${e.observacao}` : ""}`, usuario_id: s.usuarioId, momento: a.agora(), lote_id: e.lote_id, ...a.controle() })
        .execute();
    });
    return c.json({ ok: true }, 201);
  });

  /** Prévia do arquivo: quantas linhas vão e o que falta preencher (não envia nada). */
  rota("GET", "/v1/farmacia/sngpc/previa", { tela: "estoque" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDa(s, c.req.query("loja"));
    const inicio = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).parse(c.req.query("inicio"));
    const fim = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).parse(c.req.query("fim"));
    const r = await a.emTenant(s.tenantId, (tx) => montarPeriodo(tx, s.tenantId, loja, inicio, fim));
    return c.json({ inicio, fim, entradas: r.entradas.reduce((n, e) => n + e.itens.length, 0), vendas: r.vendas.length, perdas: r.perdas.length, pendencias: r.pendencias, controlados: r.controlados });
  });

  /** O XML (para conferir ou mandar pelo site da ANVISA). tipo=inventario usa o saldo de cada lote no dia `inicio`. */
  async function gerar(tx: Tx, tenantId: string, loja: string, tipo: "movimentacao" | "inventario", inicio: string, fim: string) {
    const cfg = await config(tx, tenantId, loja);
    if (!cfg) throw new ErroApi(422, "sngpc_sem_config", "Cadastre o farmacêutico responsável (CPF) e o login do SNGPC.");
    if (tipo === "inventario") {
      const l = await tx.selectFrom("loja").select("cnpj").where("tenant_id", "=", tenantId).where("id", "=", loja).executeTakeFirst();
      const ctrl = await tx.selectFrom("produto_farmacia").select(["produto_id", "lista_344", "registro_ms", "unidade_sngpc"]).where("tenant_id", "=", tenantId).where("apagado_em", "is", null).where("lista_344", "is not", null).execute();
      const itens = [];
      for (const p of ctrl) for (const s of await saldosLotes(tx, tenantId, loja, p.produto_id)) if (s.saldo > 0) itens.push({ registroMs: p.registro_ms ?? "", lote: s.lote, quantidade: caixas(s.saldo), unidade: (p.unidade_sngpc ?? "1") as "1" | "2", lista: p.lista_344 });
      const faltam = itens.filter((i) => !/^1\d{12,13}$/.test(i.registroMs)).length;
      if (faltam) throw new ErroApi(422, "sngpc_pendente", `${faltam} lote(s) de medicamento sem o registro na ANVISA. Complete o cadastro antes do inventário.`);
      return { xml: xmlInventario({ cnpj: l?.cnpj ?? "", cpfTransmissor: cfg.cpf_rt, data: inicio, itens }), cfg, pendencias: [] };
    }
    const p = await montarPeriodo(tx, tenantId, loja, inicio, fim);
    return { xml: xmlMovimentacao({ cnpj: p.cnpj ?? "", cpfTransmissor: cfg.cpf_rt, inicio, fim, entradas: p.entradas, vendas: p.vendas, transferencias: [], perdas: p.perdas }), cfg, pendencias: p.pendencias };
  }

  rota("GET", "/v1/farmacia/sngpc/arquivo", { tela: "estoque" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDa(s, c.req.query("loja"));
    const tipo = z.enum(["movimentacao", "inventario"]).parse(c.req.query("tipo") ?? "movimentacao");
    const inicio = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).parse(c.req.query("inicio"));
    const fim = tipo === "inventario" ? inicio : z.string().regex(/^\d{4}-\d{2}-\d{2}$/).parse(c.req.query("fim"));
    const r = await a.emTenant(s.tenantId, (tx) => gerar(tx, s.tenantId, loja, tipo, inicio, fim));
    return new Response(Buffer.from(latin1(r.xml)), { headers: { "content-type": "application/xml; charset=ISO-8859-1", "content-disposition": `attachment; filename="sngpc_${tipo}_${inicio}_${fim}.xml"` } });
  });

  async function token(cfg: { usuario: string | null; senha_cifrada: string | null }) {
    if (!cfg.usuario || !cfg.senha_cifrada) throw new ErroApi(422, "sngpc_sem_login", "Cadastre o usuário e a senha do SNGPC do farmacêutico.");
    const r = await buscar(`${base}/v1/Authentication/GetToken`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: cfg.usuario, password: decifrar(chave(), cfg.senha_cifrada).toString("utf8") }) });
    const t = (await r.text()).trim().replace(/^"|"$/g, "");
    if (!r.ok || !t) throw new ErroApi(422, "sngpc_login", `A ANVISA recusou o login do SNGPC (${r.status}). Confira usuário e senha no portal do SNGPC.`);
    return t;
  }

  rota("POST", "/v1/farmacia/sngpc/enviar", { tela: "estoque" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ loja_id: z.uuid().optional(), tipo: z.enum(["movimentacao", "inventario"]).default("movimentacao"), inicio: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), fim: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), ignorar_pendencias: z.boolean().default(false) }));
    const loja = lojaDa(s, e.loja_id);
    const fim = e.tipo === "inventario" ? e.inicio : (e.fim ?? e.inicio);
    const g = await a.emTenant(s.tenantId, (tx) => gerar(tx, s.tenantId, loja, e.tipo, e.inicio, fim));
    if (g.pendencias.length && !e.ignorar_pendencias) throw new ErroApi(422, "sngpc_pendente", `${g.pendencias.length} movimento(s) com dado faltando. Complete antes de enviar (o SNGPC não aceita arquivo pela metade).`, { pendencias: g.pendencias });
    const tk = await token(g.cfg);
    const r = await buscar(`${base}/v1/FileXml/EnviarArquivoXmlSNGPC`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json", authorization: `Bearer ${tk}` }, body: JSON.stringify(Buffer.from(latin1(g.xml)).toString("base64")) });
    const texto = await r.text();
    let resp: unknown = null;
    try {
      resp = JSON.parse(texto);
    } catch {
      resp = { result: { message: texto } };
    }
    const lida = lerRespostaSngpc(resp);
    const id = uuidv7();
    const status = r.ok && lida.ok ? "enviado" : "recusado";
    await a.emTenant(s.tenantId, async (tx) => {
      await tx.insertInto("sngpc_envio").values({ id, tenant_id: s.tenantId, loja_id: loja, tipo: e.tipo, inicio: e.inicio, fim, hash: lida.hash, status, mensagem: lida.mensagem.slice(0, 1000) || null, xml: g.xml, usuario_id: s.usuarioId, momento: a.agora(), validado_em: null, ...a.controle() }).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "estoque", acao: "sngpc_envio", entidade: "sngpc_envio", entidadeId: id, depois: { tipo: e.tipo, inicio: e.inicio, fim, status } });
    });
    if (status !== "enviado") throw new ErroApi(422, "sngpc_recusado", `A ANVISA recusou o arquivo: ${lida.mensagem || `HTTP ${r.status}`}`, { envio_id: id });
    return c.json({ id, status, hash: lida.hash, mensagem: lida.mensagem }, 201);
  });

  rota("GET", "/v1/farmacia/sngpc/envios", { tela: "estoque" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDa(s, c.req.query("loja"));
    const r = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("sngpc_envio").select(["id", "tipo", "inicio", "fim", "hash", "status", "mensagem", "momento", "validado_em"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("apagado_em", "is", null).orderBy("momento", "desc").limit(60).execute());
    return c.json(r);
  });

  /** Consulta a validação na ANVISA pelo hash (o processamento é assíncrono). */
  rota("POST", "/v1/farmacia/sngpc/envios/:id/consultar", { tela: "estoque" }, async (c) => {
    const s = c.get("sessao");
    const id = z.uuid().parse(c.req.param("id"));
    const { env, cfg, cnpj } = await a.emTenant(s.tenantId, async (tx) => {
      const env = await tx.selectFrom("sngpc_envio").selectAll().where("tenant_id", "=", s.tenantId).where("id", "=", id).executeTakeFirst();
      if (!env) throw naoEncontrado("Envio");
      exigirTela(s.acesso, "estoque", env.loja_id);
      const cfg = await config(tx, s.tenantId, env.loja_id);
      const l = await tx.selectFrom("loja").select("cnpj").where("id", "=", env.loja_id).executeTakeFirst();
      return { env, cfg, cnpj: l?.cnpj ?? "" };
    });
    if (!env.hash || !cfg?.email) throw new ErroApi(422, "sngpc_sem_hash", "Envio sem hash ou e-mail do farmacêutico não cadastrado.");
    const tk = await token(cfg);
    const r = await buscar(`${base}/v1/FileXml/ConsultaDadosArquivoXml/${encodeURIComponent(cfg.email)}/${cnpj}/${encodeURIComponent(env.hash)}`, { headers: { accept: "application/json", authorization: `Bearer ${tk}` } });
    const texto = await r.text();
    let corpoR: unknown = null;
    try {
      corpoR = JSON.parse(texto);
    } catch {
      corpoR = { result: { message: texto } };
    }
    const msg = JSON.stringify((corpoR as { result?: unknown }).result ?? corpoR).slice(0, 1000);
    const validado = /"validado"\s*:\s*"?S/i.test(texto) || /validado com sucesso|arquivo validado/i.test(texto);
    const invalido = /"validado"\s*:\s*"?N/i.test(texto) || /inv[aá]lido|rejeitad/i.test(texto);
    const status = validado ? "validado" : invalido ? "invalido" : env.status;
    const ctl = a.controle();
    await a.emTenant(s.tenantId, (tx) => tx.updateTable("sngpc_envio").set({ status, mensagem: msg, validado_em: validado ? a.agora() : null, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", id).execute());
    return c.json({ id, status, retorno: corpoR });
  });
}
