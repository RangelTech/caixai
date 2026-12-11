/**
 * A IA da empresa aprende (spec 79 §4). Três camadas, da mais geral para a mais específica:
 *  1. Gesthor (global): habilidades padrão que valem para toda loja (boas práticas de atendimento e de uso do sistema).
 *  2. Empresa: habilidades (.md) escritas ou enviadas pelo dono, base de conhecimento (site, PDF, planilha, texto)
 *     e memórias confirmadas (o que a loja ensinou respondendo clientes ou dizendo "lembra que...").
 *  3. Usuário: memórias de cada pessoa da equipe para o assistente interno (preferências, jeito de trabalhar).
 * O que a IA "aprende sozinha" entra como SUGERIDA; só vale depois que alguém confirma na tela (evita aprender errado).
 */
import { SKILLS_PUBLICAS } from "../dados/skillsPublicas.js";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { podeAcessar, uuidv7 } from "@caixai/core";
import type { Tx } from "@caixai/db";
import { z } from "zod";
import type { Contexto, Sessao } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { extrairTexto, maisRelevantes, pedacos, textoDeHtml } from "../servicos/extrair.js";
import type { ModeloIa } from "../servicos/ia.js";

export type Alvo = "atendente" | "assistente";

/** Camada global: vale para toda empresa, não aparece para editar (só para ler). */
export const SKILLS_GLOBAIS: { nome: string; descricao: string; alvo: Alvo | "ambos"; conteudo: string }[] = [
  {
    nome: "Atendimento que vende",
    descricao: "Como conversar com o cliente no WhatsApp e no Instagram",
    alvo: "atendente",
    conteudo: [
      "- Cumprimente pelo nome quando souber. Responda o que foi perguntado primeiro, depois ofereça o próximo passo (pedido, horário, link).",
      "- Uma pergunta por vez. Se faltar dado para fechar (tamanho, cor, endereço, horário), pergunte só o que falta.",
      "- Ofereça no máximo 3 opções. Diga preço com R$ e o que está incluso.",
      "- Cliente indeciso: sugira o mais vendido ou o que combina com o que ele já pediu.",
      "- Nunca prometa prazo, desconto ou troca que não esteja na base da loja; nesse caso chame alguém da loja.",
      "- Fechou: confirme o resumo (itens, total, entrega ou retirada, forma de pagamento) antes de anotar.",
    ].join("\n"),
  },
  {
    nome: "Base da loja primeiro",
    descricao: "Como usar a base de conhecimento e o que a loja ensinou",
    alvo: "ambos",
    conteudo: [
      "- Para dúvidas sobre a loja (políticas, horário, garantia, troca, como funciona), use primeiro o que está em 'Conhecimento da loja' e 'O que a loja já ensinou'.",
      "- Se a base e o sistema não responderem, diga que vai confirmar e chame alguém (não invente).",
      "- Se a base contradiz o cadastro do sistema (preço, estoque), vale o sistema.",
    ].join("\n"),
  },
  {
    nome: "Assistente do dono",
    descricao: "Como ajudar quem usa o sistema",
    alvo: "assistente",
    conteudo: [
      "- Quando a pessoa disser 'lembra que...', 'sempre...', 'de agora em diante...' ou ensinar uma regra da empresa, use a ferramenta lembrar.",
      "- Prefira mostrar o caminho na tela (menu > tela > botão) e oferecer para fazer junto.",
      "- Números sempre das ferramentas; diga o período.",
    ].join("\n"),
  },
];

const LIMITE_SKILLS = 14_000;
const LIMITE_BASE = 7_000;

/** Lê o frontmatter de um .md de skill (name/description), como as skills do Hermes/Claude. */
export function lerSkillMd(arquivo: string, md: string): { nome: string; descricao: string; conteudo: string } {
  const t = md.replace(/^﻿/, "");
  const fm = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(t);
  const campo = (k: string) => (fm ? new RegExp(`^${k}:\\s*["']?(.+?)["']?\\s*$`, "m").exec(fm[1]!)?.[1]?.trim() : undefined);
  const corpo = (fm ? t.slice(fm[0].length) : t).trim();
  const titulo = /^#\s+(.+)$/m.exec(corpo)?.[1]?.trim();
  const nome = (campo("name") ?? titulo ?? arquivo.replace(/\.md$/i, "").replace(/[-_]+/g, " ")).slice(0, 80);
  const descricao = (campo("description") ?? corpo.split("\n").find((l) => l.trim() && !l.startsWith("#"))?.trim() ?? "").slice(0, 300);
  return { nome, descricao, conteudo: corpo.slice(0, 40_000) };
}

/** Endereço privado/local: não deixa a busca de link virar porta para a rede interna (SSRF). */
export function ipPrivado(ip: string): boolean {
  if (isIP(ip) === 6) {
    const l = ip.toLowerCase();
    return l === "::1" || l.startsWith("fc") || l.startsWith("fd") || l.startsWith("fe80") || l.startsWith("::ffff:127.") || l.startsWith("::ffff:10.") || l.startsWith("::ffff:192.168.") || l === "::";
  }
  const [a, b] = ip.split(".").map(Number) as [number, number];
  return a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}

export type BuscarLink = (url: string) => Promise<{ tipo: string; corpo: Buffer }>;
/** Baixa a página (até 3 MB, 12 s, só http/https, sem IP interno). */
export const buscarLinkPadrao: BuscarLink = async (url) => {
  const u = new URL(url);
  if (!/^https?:$/.test(u.protocol)) throw new ErroApi(422, "link_invalido", "Use um link que comece com http:// ou https://.");
  const ips = isIP(u.hostname) ? [{ address: u.hostname }] : await lookup(u.hostname, { all: true }).catch(() => []);
  if (!ips.length) throw new ErroApi(422, "link_invalido", "Não achei esse endereço. Confira o link.");
  if (ips.some((x) => ipPrivado(x.address))) throw new ErroApi(422, "link_invalido", "Esse endereço não é público.");
  const r = await fetch(u, { redirect: "follow", signal: AbortSignal.timeout(12_000), headers: { "user-agent": "Mozilla/5.0 (compatible; CaixaiBot/1.0)", accept: "text/html,application/pdf,*/*" } });
  if (!r.ok) throw new ErroApi(422, "link_falhou", `O site respondeu ${r.status}. Confira se o link abre no navegador.`);
  const tam = Number(r.headers.get("content-length") ?? 0);
  if (tam > 3_000_000) throw new ErroApi(422, "link_grande", "A página é grande demais (mais de 3 MB).");
  const corpo = Buffer.from(await r.arrayBuffer());
  if (corpo.length > 3_000_000) throw new ErroApi(422, "link_grande", "A página é grande demais (mais de 3 MB).");
  return { tipo: r.headers.get("content-type") ?? "", corpo };
};

/** Bloco de texto que entra nas instruções da IA: skills, trechos da base que batem com a pergunta e memórias. */
/**
 * Bloco de texto que entra nas instruções da IA. Com `indice`, as skills da empresa e as públicas entram só como uma linha cada
 * (nome e para que serve) e a IA abre a que precisar com a ferramenta abrir_skill: "bom dia" não carrega 100 mil tokens.
 */
export async function contextoBase(tx: Tx, tenantId: string, alvo: Alvo, pergunta: string, usuarioId: string | null, indice = false): Promise<string> {
  const partes: string[] = [];
  const globais = SKILLS_GLOBAIS.filter((s) => s.alvo === alvo || s.alvo === "ambos");
  const todas = await tx.selectFrom("ia_skill").select(["nome", "descricao", "conteudo"]).where("tenant_id", "=", tenantId).where("ativa", "=", 1).where("alvo", "in", [alvo, "ambos"]).orderBy("criado_em").execute();
  const skills = indice ? [] : todas;
  if (indice) {
    const linhas = [...todas.map((s) => `- ${s.nome}: ${(s.descricao || s.conteudo.split("\n").find((l) => l.trim() && !l.startsWith("#")) || "").slice(0, 140)} (da empresa)`), ...SKILLS_PUBLICAS.map((s) => `- ${s.nome}: ${s.descricao}`)];
    partes.push("## Skills disponíveis\nAbra com a ferramenta abrir_skill SÓ quando a pergunta precisar do assunto; se nenhuma serve, siga sem abrir.\n" + linhas.join("\n"));
  }
  let orcamento = LIMITE_SKILLS;
  const blocos = [...globais.map((s) => ({ nome: `${s.nome} (padrão Gesthor)`, conteudo: s.conteudo })), ...skills];
  const textoSkills: string[] = [];
  for (const s of blocos) {
    const c = s.conteudo.slice(0, Math.max(0, orcamento));
    if (!c) break;
    textoSkills.push(`### ${s.nome}\n${c}`);
    orcamento -= c.length;
  }
  if (textoSkills.length) partes.push("## Habilidades\n" + textoSkills.join("\n\n"));

  const docs = await tx.selectFrom("ia_conhecimento").select(["titulo", "texto"]).where("tenant_id", "=", tenantId).where("ativo", "=", 1).execute();
  if (docs.length) {
    const pecas = docs.flatMap((d) => pedacos(d.texto).map((t) => ({ origem: d.titulo, texto: t })));
    const escolhidos = maisRelevantes(pecas, pergunta, 6);
    let resto = LIMITE_BASE;
    const linhas: string[] = [];
    for (const p of escolhidos) {
      if (resto <= 0) break;
      linhas.push(`[${p.origem}]\n${p.texto.slice(0, resto)}`);
      resto -= p.texto.length;
    }
    if (linhas.length) partes.push("## Conhecimento da loja (trechos que combinam com a conversa)\n" + linhas.join("\n---\n"));
  }

  const mems = await tx
    .selectFrom("ia_memoria")
    .select(["texto", "escopo", "usuario_id"])
    .where("tenant_id", "=", tenantId)
    .where("status", "=", "confirmada")
    .where((w) => (alvo === "assistente" && usuarioId ? w.or([w("escopo", "=", "empresa"), w.and([w("escopo", "=", "usuario"), w("usuario_id", "=", usuarioId)])]) : w("escopo", "=", "empresa")))
    .orderBy("atualizado_em", "desc")
    .limit(60)
    .execute();
  if (mems.length) partes.push("## O que a loja já ensinou\n" + mems.map((m) => `- ${m.texto}${m.escopo === "usuario" ? " (preferência desta pessoa)" : ""}`).join("\n"));
  return partes.join("\n\n");
}

const NovaSkill = z.object({ nome: z.string().trim().min(2).max(80), descricao: z.string().trim().max(300).default(""), conteudo: z.string().trim().min(5).max(40_000), alvo: z.enum(["atendente", "assistente", "ambos"]).default("atendente"), ativa: z.boolean().default(true) });

export function registrarIaBase({ a, rota, corpo, idDaRota }: Contexto, d: { modeloDa: (tenantId: string) => Promise<ModeloIa | null>; buscarLink?: BuscarLink }) {
  const buscar = d.buscarLink ?? buscarLinkPadrao;
  const exigirConfig = (s: Sessao) => {
    if (!podeAcessar(s.acesso, "canais") && !podeAcessar(s.acesso, "ia")) throw new ErroApi(403, "sem_permissao", "Seu perfil não pode mudar a IA da empresa. Peça ao dono.");
  };

  rota("GET", "/v1/ia/base", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    const r = await a.emTenant(s.tenantId, async (tx) => ({
      skills: (await tx.selectFrom("ia_skill").selectAll().where("tenant_id", "=", s.tenantId).orderBy("criado_em").execute()).map((x) => ({ id: x.id, nome: x.nome, descricao: x.descricao, conteudo: x.conteudo, alvo: x.alvo, ativa: x.ativa === 1, origem: x.origem, atualizado_em: x.atualizado_em })),
      conhecimento: (await tx.selectFrom("ia_conhecimento").select(["id", "tipo", "titulo", "origem", "caracteres", "ativo", "erro", "atualizado_em", "texto"]).where("tenant_id", "=", s.tenantId).orderBy("criado_em", "desc").execute()).map(({ texto, ...x }) => ({ ...x, ativo: x.ativo === 1, trecho: texto.slice(0, 280) })),
      memorias: (await tx
        .selectFrom("ia_memoria")
        .select(["id", "escopo", "texto", "status", "origem", "usuario_id", "atualizado_em"])
        .where("tenant_id", "=", s.tenantId)
        .where("status", "!=", "recusada")
        .where((w) => w.or([w("escopo", "=", "empresa"), w("usuario_id", "=", s.usuarioId)]))
        .orderBy("atualizado_em", "desc")
        .limit(300)
        .execute()).map((m) => ({ ...m, minha: m.usuario_id === s.usuarioId })),
    }));
    return c.json({ ...r, globais: SKILLS_GLOBAIS });
  });

  // ---------- habilidades (.md) ----------
  rota("POST", "/v1/ia/skills", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    exigirConfig(s);
    const e = await corpo(c, NovaSkill);
    const id = uuidv7();
    await a.emTenant(s.tenantId, (tx) => tx.insertInto("ia_skill").values({ id, tenant_id: s.tenantId, nome: e.nome, descricao: e.descricao, conteudo: e.conteudo, alvo: e.alvo, ativa: e.ativa ? 1 : 0, origem: "tela", usuario_id: s.usuarioId, criado_em: a.agora(), atualizado_em: a.agora() }).execute());
    return c.json({ id }, 201);
  });
  /** Sobe um ou mais .md: cada arquivo vira uma habilidade (frontmatter name/description, como no Hermes). */
  rota("POST", "/v1/ia/skills/importar", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    exigirConfig(s);
    const e = await corpo(c, z.object({ alvo: z.enum(["atendente", "assistente", "ambos"]).default("atendente"), arquivos: z.array(z.object({ nome: z.string().trim().min(1).max(160), conteudo: z.string().min(5).max(60_000) })).min(1).max(20) }));
    const ids: string[] = [];
    await a.emTenant(s.tenantId, async (tx) => {
      for (const f of e.arquivos) {
        const k = lerSkillMd(f.nome, f.conteudo);
        const id = uuidv7();
        ids.push(id);
        await tx.insertInto("ia_skill").values({ id, tenant_id: s.tenantId, nome: k.nome, descricao: k.descricao, conteudo: k.conteudo, alvo: e.alvo, ativa: 1, origem: `arquivo:${f.nome.slice(0, 120)}`, usuario_id: s.usuarioId, criado_em: a.agora(), atualizado_em: a.agora() }).execute();
      }
    });
    return c.json({ ids }, 201);
  });
  rota("PUT", "/v1/ia/skills/:id", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    exigirConfig(s);
    const id = idDaRota(c);
    const e = await corpo(c, NovaSkill);
    const n = await a.emTenant(s.tenantId, (tx) => tx.updateTable("ia_skill").set({ nome: e.nome, descricao: e.descricao, conteudo: e.conteudo, alvo: e.alvo, ativa: e.ativa ? 1 : 0, atualizado_em: a.agora() }).where("tenant_id", "=", s.tenantId).where("id", "=", id).executeTakeFirst());
    if (!Number(n.numUpdatedRows)) throw naoEncontrado("Habilidade");
    return c.json({ ok: true });
  });
  rota("DELETE", "/v1/ia/skills/:id", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    exigirConfig(s);
    const id = idDaRota(c);
    await a.emTenant(s.tenantId, (tx) => tx.deleteFrom("ia_skill").where("tenant_id", "=", s.tenantId).where("id", "=", id).execute());
    return c.json({ ok: true });
  });

  // ---------- base de conhecimento ----------
  const NovoConhecimento = z.discriminatedUnion("tipo", [
    z.object({ tipo: z.literal("link"), url: z.string().trim().url().max(500) }),
    z.object({ tipo: z.literal("arquivo"), nome: z.string().trim().min(1).max(160), mime: z.string().max(120).default(""), base64: z.string().min(4).max(14_000_000) }),
    z.object({ tipo: z.literal("texto"), titulo: z.string().trim().min(2).max(120), texto: z.string().trim().min(5).max(200_000) }),
  ]);
  async function ler(e: z.infer<typeof NovoConhecimento>): Promise<{ tipo: string; titulo: string; origem: string; texto: string }> {
    if (e.tipo === "texto") return { tipo: "texto", titulo: e.titulo, origem: "digitado", texto: e.texto };
    if (e.tipo === "arquivo") {
      const x = extrairTexto(e.nome, e.mime, Buffer.from(e.base64, "base64"));
      return { tipo: x.tipo, titulo: e.nome, origem: e.nome, texto: x.texto };
    }
    const r = await buscar(e.url);
    const u = new URL(e.url);
    if (r.tipo.includes("pdf") || /\.pdf$/i.test(u.pathname)) {
      const x = extrairTexto("link.pdf", "application/pdf", r.corpo);
      return { tipo: "pdf", titulo: decodeURIComponent(u.pathname.split("/").pop() || u.hostname), origem: e.url, texto: x.texto };
    }
    if (r.tipo.includes("spreadsheetml") || /\.xlsx$/i.test(u.pathname)) return { tipo: "planilha", titulo: u.pathname.split("/").pop() || u.hostname, origem: e.url, texto: extrairTexto("x.xlsx", r.tipo, r.corpo).texto };
    const h = textoDeHtml(r.corpo.toString("utf8"));
    return { tipo: "link", titulo: (h.titulo ?? u.hostname).slice(0, 120), origem: e.url, texto: h.texto };
  }
  rota("POST", "/v1/ia/conhecimento", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    exigirConfig(s);
    const e = await corpo(c, NovoConhecimento);
    const x = await ler(e);
    const pouco = x.texto.replace(/\s+/g, "").length < 20;
    const id = uuidv7();
    await a.emTenant(s.tenantId, (tx) =>
      tx.insertInto("ia_conhecimento").values({ id, tenant_id: s.tenantId, tipo: x.tipo, titulo: x.titulo.slice(0, 120), origem: x.origem.slice(0, 500), texto: x.texto, caracteres: x.texto.length, ativo: pouco ? 0 : 1, erro: pouco ? (x.tipo === "pdf" ? "Quase não achei texto: o PDF pode ser uma imagem escaneada. Cole o texto em 'Escrever'." : "Quase não achei texto nesse conteúdo.") : null, usuario_id: s.usuarioId, criado_em: a.agora(), atualizado_em: a.agora() }).execute(),
    );
    return c.json({ id, caracteres: x.texto.length, titulo: x.titulo, aviso: pouco ? "pouco_texto" : null }, 201);
  });
  rota("POST", "/v1/ia/conhecimento/:id/atualizar", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    exigirConfig(s);
    const id = idDaRota(c);
    const k = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("ia_conhecimento").select(["tipo", "origem"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).executeTakeFirst());
    if (!k) throw naoEncontrado("Conteúdo");
    if (!/^https?:\/\//.test(k.origem)) throw new ErroApi(422, "nao_e_link", "Só dá para atualizar o que veio de um link.");
    const x = await ler({ tipo: "link", url: k.origem });
    await a.emTenant(s.tenantId, (tx) => tx.updateTable("ia_conhecimento").set({ texto: x.texto, caracteres: x.texto.length, titulo: x.titulo.slice(0, 120), erro: null, atualizado_em: a.agora() }).where("id", "=", id).where("tenant_id", "=", s.tenantId).execute());
    return c.json({ ok: true, caracteres: x.texto.length });
  });
  rota("PATCH", "/v1/ia/conhecimento/:id", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    exigirConfig(s);
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ ativo: z.boolean() }));
    await a.emTenant(s.tenantId, (tx) => tx.updateTable("ia_conhecimento").set({ ativo: e.ativo ? 1 : 0, atualizado_em: a.agora() }).where("tenant_id", "=", s.tenantId).where("id", "=", id).execute());
    return c.json({ ok: true });
  });
  rota("DELETE", "/v1/ia/conhecimento/:id", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    exigirConfig(s);
    const id = idDaRota(c);
    await a.emTenant(s.tenantId, (tx) => tx.deleteFrom("ia_conhecimento").where("tenant_id", "=", s.tenantId).where("id", "=", id).execute());
    return c.json({ ok: true });
  });
  /** Pergunta de teste: mostra quais trechos da base a IA usaria (para o dono conferir). */
  rota("POST", "/v1/ia/conhecimento/buscar", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ pergunta: z.string().trim().min(2).max(500) }));
    const docs = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("ia_conhecimento").select(["titulo", "texto"]).where("tenant_id", "=", s.tenantId).where("ativo", "=", 1).execute());
    return c.json(maisRelevantes(docs.flatMap((d) => pedacos(d.texto).map((t) => ({ origem: d.titulo, texto: t }))), e.pergunta, 4));
  });

  // ---------- memórias ----------
  rota("POST", "/v1/ia/memorias", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ texto: z.string().trim().min(3).max(600), escopo: z.enum(["empresa", "usuario"]).default("usuario"), origem: z.string().max(40).default("tela") }));
    // regra da empresa ensinada pelo assistente: dono/gerente grava direto; os outros deixam sugerida para o dono aprovar
    const podeEmpresa = s.acesso.dono || podeAcessar(s.acesso, "canais");
    const status = e.escopo === "usuario" || podeEmpresa ? "confirmada" : "sugerida";
    const id = uuidv7();
    await a.emTenant(s.tenantId, (tx) => tx.insertInto("ia_memoria").values({ id, tenant_id: s.tenantId, escopo: e.escopo, usuario_id: s.usuarioId, texto: e.texto, status, origem: e.origem, conversa_id: null, criado_em: a.agora(), atualizado_em: a.agora() }).execute());
    return c.json({ id, status }, 201);
  });
  rota("PATCH", "/v1/ia/memorias/:id", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ status: z.enum(["confirmada", "recusada"]).optional(), texto: z.string().trim().min(3).max(600).optional() }));
    const m = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("ia_memoria").select(["escopo", "usuario_id"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).executeTakeFirst());
    if (!m) throw naoEncontrado("Memória");
    if (m.escopo === "empresa") exigirConfig(s);
    else if (m.usuario_id !== s.usuarioId) throw naoEncontrado("Memória");
    await a.emTenant(s.tenantId, (tx) => tx.updateTable("ia_memoria").set({ ...(e.status ? { status: e.status } : {}), ...(e.texto ? { texto: e.texto } : {}), atualizado_em: a.agora() }).where("id", "=", id).where("tenant_id", "=", s.tenantId).execute());
    return c.json({ ok: true });
  });
  rota("DELETE", "/v1/ia/memorias/:id", { autenticado: true }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const m = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("ia_memoria").select(["escopo", "usuario_id"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).executeTakeFirst());
    if (!m) throw naoEncontrado("Memória");
    if (m.escopo === "empresa") exigirConfig(s);
    else if (m.usuario_id !== s.usuarioId) throw naoEncontrado("Memória");
    await a.emTenant(s.tenantId, (tx) => tx.deleteFrom("ia_memoria").where("id", "=", id).where("tenant_id", "=", s.tenantId).execute());
    return c.json({ ok: true });
  });

  /**
   * Aprende com a pessoa da loja: o cliente perguntou, a IA não soube (ou estava pausada) e alguém respondeu. Vira uma
   * memória SUGERIDA (a IA resume num fato reaproveitável; sem IA, guarda a pergunta e a resposta). O dono confirma.
   */
  async function aprenderDaConversa(tenantId: string, conversaId: string, pergunta: string, resposta: string) {
    if (pergunta.trim().length < 6 || resposta.trim().length < 6) return;
    let fato = `Quando o cliente pergunta "${pergunta.trim().slice(0, 200)}", a loja responde: "${resposta.trim().slice(0, 300)}"`;
    const modelo = await d.modeloDa(tenantId).catch(() => null);
    if (modelo) {
      let t = "";
      try {
        for await (const p of modelo.responder([
          { role: "system", content: "Você extrai conhecimento reaproveitável de atendimento. Dada a pergunta do cliente e a resposta da loja, escreva UM fato curto e geral (até 200 caracteres) que ajude a responder outros clientes no futuro (política, horário, prazo, preço de serviço, como funciona). Se for algo só daquele cliente (pedido dele, endereço, conversa social), responda exatamente NADA." },
          { role: "user", content: `Pergunta do cliente: ${pergunta.slice(0, 600)}\nResposta da loja: ${resposta.slice(0, 600)}` },
        ]))
          if (typeof p === "string") t += p;
      } catch {
        t = "";
      }
      t = t.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
      if (/^nada\.?$/i.test(t)) return;
      if (t.length >= 10) fato = t.slice(0, 400);
    }
    await a.emTenant(tenantId, async (tx) => {
      const ja = await tx.selectFrom("ia_memoria").select("id").where("tenant_id", "=", tenantId).where("texto", "=", fato).executeTakeFirst();
      if (ja) return;
      await tx.insertInto("ia_memoria").values({ id: uuidv7(), tenant_id: tenantId, escopo: "empresa", usuario_id: null, texto: fato, status: "sugerida", origem: "conversa", conversa_id: conversaId, criado_em: a.agora(), atualizado_em: a.agora() }).execute();
    });
  }

  return { aprenderDaConversa, contexto: (tenantId: string, alvo: Alvo, pergunta: string, usuarioId: string | null) => a.emTenant(tenantId, (tx) => contextoBase(tx, tenantId, alvo, pergunta, usuarioId)) };
}
