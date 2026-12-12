/**
 * Contratos (spec 92, o Fecha Aí dentro do Gesthor). Caminho A: sobe o PDF, escolhe quem assina e dispara. Caminho B: o
 * Sócio monta o texto (rotas em contratosIa.ts) e cai aqui como PDF. A empresa assina primeiro; cada pessoa recebe um
 * link pelo WhatsApp ou e-mail e um código de 6 números pelo OUTRO canal; confere nome e CPF, aceita o método e assina.
 * Tudo vira evento encadeado por hash. No fim: PDF final (original + página de assinaturas + evidências + QR), selo
 * PAdES com o A1 da empresa (ou o da plataforma) e verificação pública pelo código.
 */
import { createHash, randomBytes, randomInt } from "node:crypto";
import { mascararDocumento, montarDocumentoFinal, pdfAbre, proximoEvento, carimbadorHttp, selarPdf, sha256, textoParaPdf, verificarCadeia, verificarPdf, type CertificadoSelo, type EventoAssinatura } from "@caixai/assinatura";
import { CAMPOS_EMPRESA, cpfValido, MODELOS_CONTRATO, modelosDoRamo, preencherModelo, uuidv7, type ModeloContrato } from "@caixai/core";
import type { Tx } from "@caixai/db";
import { lerPfx } from "@caixai/fiscal";
import { z } from "zod";
import type { Contexto, Sessao } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { decifrar } from "../servicos/cofre.js";
import { auditar } from "../servicos/empresa.js";

export interface OpcoesContratos {
  /** endereço público (links de assinatura e verificação) */
  urlPublica?: string | null;
  /** chave que decifra o A1 da empresa (a mesma do fiscal) */
  chaveFiscal?: Uint8Array | null;
  /** A1 da plataforma (Rangel Tech) para selar quando a empresa não tem certificado */
  selo?: CertificadoSelo | null;
  /** TSA RFC 3161 (carimbo do tempo no selo, nível B-T); sem ela, o selo sai sem carimbo */
  tsaUrl?: string | null;
  /** testes e desenvolvimento: recebe o código de 6 números (nunca em produção) */
  aoEnviarCodigo?: (destino: string, codigo: string) => void;
}

/** Quem trata um contrato concluído de um vínculo (ex.: rematrícula). */
type AoConcluir = (tx: Tx, tenantId: string, contrato: { id: string; vinculo_id: string | null }) => Promise<void>;
const aoConcluir = new Map<string, AoConcluir>();
export const quandoConcluirContrato = (vinculoTipo: string, fn: AoConcluir) => void aoConcluir.set(vinculoTipo, fn);

const hashToken = (t: string) => createHash("sha256").update(`ctr:${t}`).digest("hex");
const novoCodigoVerificacao = () => {
  const a = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let s = "";
  for (let i = 0; i < 8; i++) s += a[randomInt(a.length)];
  return `${s.slice(0, 4)}-${s.slice(4)}`;
};
const soDigitos = (t: string | null | undefined) => (t ?? "").replace(/\D/g, "");
const PDF64 = z.string().min(100).max(14_000_000, "O PDF passa de 10 MB.");

const TEXTO_EVENTO: Record<string, (d: Record<string, unknown>) => string> = {
  criado: () => "Contrato criado",
  enviado: (d) => `Enviado para assinatura (${d.ordem === "sequencial" ? "em ordem" : "todos ao mesmo tempo"})`,
  empresa_assinou: (d) => `${d.nome} assinou pela empresa${d.icp ? " (certificado ICP-Brasil)" : ""}`,
  link_enviado: (d) => `Link de assinatura para ${d.nome} por ${d.canal}${d.entregue ? "" : " (não entregue: link copiado pela empresa)"}`,
  aberto: (d) => `${d.nome} abriu o documento (IP ${d.ip ?? "?"})`,
  codigo_enviado: (d) => `Código de confirmação enviado a ${d.nome} por ${d.canal}`,
  codigo_errado: (d) => `${d.nome} digitou um código errado`,
  assinado: (d) => `${d.nome} assinou (código conferido${d.cpf_conferido ? ", CPF conferido" : ""}, aceite do método; IP ${d.ip ?? "?"}, ${d.aparelho ?? "aparelho ?"})`,
  recusado: (d) => `${d.nome} recusou: ${d.motivo ?? "sem motivo"}`,
  lembrete: (d) => `Lembrete enviado a ${d.nome}`,
  cancelado: (d) => `Cancelado: ${d.motivo ?? ""}`,
  concluido: (d) => `Concluído; documento final ${String(d.hash_final ?? "").slice(0, 16)}…`,
};

export function registrarContratos({ a, rota, corpo, idDaRota, correio, whatsapp }: Contexto, o: OpcoesContratos = {}) {
  const TELA = { tela: "contratos" } as const;
  const url = (caminho: string) => `${(o.urlPublica ?? "").replace(/\/$/, "")}/#${caminho}`;

  async function evento(tx: Tx, tenantId: string, contratoId: string, tipo: string, signatarioId: string | null, dados: Record<string, unknown>) {
    const ant = await tx.selectFrom("ctr_evento").select(["seq", "hash"]).where("contrato_id", "=", contratoId).orderBy("seq", "desc").executeTakeFirst();
    const e = proximoEvento(ant ?? null, { tipo, em: a.agora(), signatario_id: signatarioId, dados });
    await tx.insertInto("ctr_evento").values({ id: uuidv7(), tenant_id: tenantId, contrato_id: contratoId, seq: e.seq, tipo: e.tipo, em: e.em, signatario_id: e.signatario_id, dados: JSON.stringify(e.dados), hash_anterior: e.hash_anterior, hash: e.hash }).execute();
  }
  async function eventosDe(tx: Tx, contratoId: string): Promise<EventoAssinatura[]> {
    return (await tx.selectFrom("ctr_evento").select(["seq", "tipo", "em", "signatario_id", "dados", "hash_anterior", "hash"]).where("contrato_id", "=", contratoId).orderBy("seq").execute()).map((e) => ({ ...e, dados: JSON.parse(e.dados) as Record<string, unknown> }));
  }
  async function contratoDa(tx: Tx, tenantId: string, id: string) {
    const ct = await tx.selectFrom("ctr_contrato").selectAll().where("tenant_id", "=", tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
    if (!ct) throw naoEncontrado("Contrato");
    return ct;
  }
  async function arquivo(tx: Tx, contratoId: string, tipo: "original" | "final") {
    return tx.selectFrom("ctr_arquivo").select(["conteudo", "hash", "mime"]).where("contrato_id", "=", contratoId).where("tipo", "=", tipo).where("apagado_em", "is", null).executeTakeFirst();
  }
  async function nomeDaEmpresa(tx: Tx, tenantId: string) {
    return (await tx.selectFrom("tenant").select("nome").where("id", "=", tenantId).executeTakeFirst())?.nome ?? "Empresa";
  }

  /** Cria o contrato com o PDF original. Exportado para o caminho B e para os vínculos (matrícula). */
  async function criarContrato(tx: Tx, s: Pick<Sessao, "tenantId" | "usuarioId">, e: { titulo: string; pdf: Uint8Array; origem: string; texto?: string | null; ficha?: unknown; vinculo_tipo?: string | null; vinculo_id?: string | null }) {
    if (!(await pdfAbre(e.pdf))) throw new ErroApi(422, "pdf_invalido", "O arquivo não é um PDF que dê para abrir.");
    if (verificarPdf(e.pdf).assinaturas.length) throw new ErroApi(422, "pdf_assinado", "Este PDF já tem assinatura digital: assinar de novo apagaria a anterior. Suba o documento sem assinatura.");
    const id = uuidv7();
    let codigo = novoCodigoVerificacao();
    while (await tx.selectFrom("ctr_contrato").select("id").where("codigo", "=", codigo).executeTakeFirst()) codigo = novoCodigoVerificacao();
    const hash = sha256(e.pdf);
    await tx.insertInto("ctr_contrato").values({ id, tenant_id: s.tenantId, titulo: e.titulo, fonte: e.origem, estado: "rascunho", vinculo_tipo: e.vinculo_tipo ?? null, vinculo_id: e.vinculo_id ?? null, ficha: e.ficha ? JSON.stringify(e.ficha) : null, texto: e.texto ?? null, hash_original: hash, hash_final: null, codigo, ordem: "paralela", prazo: null, enviado_em: null, concluido_em: null, motivo: null, criado_por: s.usuarioId, selo: null, ...a.controle() }).execute();
    await tx.insertInto("ctr_arquivo").values({ id: uuidv7(), tenant_id: s.tenantId, contrato_id: id, tipo: "original", mime: "application/pdf", conteudo: Buffer.from(e.pdf).toString("base64"), hash, ...a.controle() }).execute();
    await evento(tx, s.tenantId, id, "criado", null, { origem: e.origem, hash_original: hash, titulo: e.titulo });
    return { id, codigo };
  }

  /** Texto → PDF padrão (rodapé com o código). Com contrato_id: nova versão do rascunho (enviado nunca muda). */
  async function salvarTexto(tx: Tx, s: Pick<Sessao, "tenantId" | "usuarioId">, e: { contrato_id: string | null; titulo: string; texto: string; ficha?: unknown; origem?: string }) {
    const emissor = await nomeDaEmpresa(tx, s.tenantId);
    if (e.contrato_id) {
      const ct = await contratoDa(tx, s.tenantId, e.contrato_id);
      if (ct.estado !== "rascunho") throw new ErroApi(409, "ja_enviado", "Contrato enviado não muda: cancele e faça uma nova versão.");
      const final = await textoParaPdf(e.titulo, e.texto, { emissor, codigo: ct.codigo });
      const hash = sha256(final);
      await tx.updateTable("ctr_contrato").set({ titulo: e.titulo, texto: e.texto, ficha: e.ficha ? JSON.stringify(e.ficha) : ct.ficha, hash_original: hash, atualizado_em: a.agora() }).where("id", "=", ct.id).execute();
      await tx.updateTable("ctr_arquivo").set({ conteudo: Buffer.from(final).toString("base64"), hash, atualizado_em: a.agora() }).where("contrato_id", "=", ct.id).where("tipo", "=", "original").execute();
      return { id: ct.id, codigo: ct.codigo };
    }
    const pdf = await textoParaPdf(e.titulo, e.texto, { emissor, codigo: "rascunho" });
    const novo = await criarContrato(tx, s, { titulo: e.titulo, pdf, origem: e.origem ?? "ia", texto: e.texto, ficha: e.ficha });
    // o rodapé leva o código de verificação: regera com ele
    const comCodigo = await textoParaPdf(e.titulo, e.texto, { emissor, codigo: novo.codigo });
    const hash = sha256(comCodigo);
    await tx.updateTable("ctr_contrato").set({ hash_original: hash }).where("id", "=", novo.id).execute();
    await tx.updateTable("ctr_arquivo").set({ conteudo: Buffer.from(comCodigo).toString("base64"), hash }).where("contrato_id", "=", novo.id).where("tipo", "=", "original").execute();
    return novo;
  }

  const Signatario = z.object({
    papel: z.string().trim().min(2).max(60),
    nome: z.string().trim().min(3, "Nome completo de quem assina.").max(120),
    documento: z.string().trim().max(20).nullable().default(null),
    email: z.email().nullable().default(null),
    telefone: z.string().trim().max(30).nullable().default(null),
    cliente_id: z.uuid().nullable().default(null),
  });

  // ---------------- equipe ----------------
  rota("GET", "/v1/contratos", TELA, async (c) => {
    const s = c.get("sessao");
    const estado = c.req.query("estado");
    return c.json(await a.emTenant(s.tenantId, async (tx) => {
      let q = tx.selectFrom("ctr_contrato").select(["id", "titulo", "fonte", "estado", "codigo", "vinculo_tipo", "criado_em", "enviado_em", "concluido_em", "prazo"]).where("tenant_id", "=", s.tenantId).where("apagado_em", "is", null);
      if (estado) q = q.where("estado", "=", estado);
      const cts = await q.orderBy("criado_em", "desc").limit(200).execute();
      const sigs = cts.length ? await tx.selectFrom("ctr_signatario").select(["contrato_id", "nome", "papel", "estado"]).where("tenant_id", "=", s.tenantId).where("contrato_id", "in", cts.map((x) => x.id)).where("apagado_em", "is", null).orderBy("ordem").execute() : [];
      return cts.map((x) => ({ ...x, signatarios: sigs.filter((g) => g.contrato_id === x.id) }));
    }));
  });

  // ---------------- modelos por ramo (spec 94 §2.1) ----------------
  /** Dados da empresa que entram em todo modelo: nome, CNPJ/CPF, endereço e cidade da loja principal, data de hoje. */
  async function dadosDaEmpresa(tx: Tx, tenantId: string) {
    const t = await tx.selectFrom("tenant").select(["nome", "documento", "ramo"]).where("id", "=", tenantId).executeTakeFirstOrThrow();
    const l = await tx.selectFrom("loja").select(["cnpj", "endereco_json"]).where("tenant_id", "=", tenantId).where("ativa", "=", 1).orderBy("criado_em").executeTakeFirst();
    let e: { logradouro?: string; numero?: string; bairro?: string; municipio?: string; uf?: string; cep?: string } = {};
    try {
      e = l?.endereco_json ? JSON.parse(String(l.endereco_json)) : {};
    } catch { /* endereço inválido: fica em branco para preencher */ }
    const cidade = e.municipio ? `${e.municipio}${e.uf ? `/${e.uf}` : ""}` : "";
    const endereco = [e.logradouro && `${e.logradouro}${e.numero ? `, ${e.numero}` : ""}`, e.bairro, cidade, e.cep && `CEP ${e.cep}`].filter(Boolean).join(", ");
    const doc = l?.cnpj || t.documento || "";
    const hoje = new Date(a.agora()).toLocaleDateString("pt-BR", { day: "numeric", month: "long", year: "numeric", timeZone: "America/Sao_Paulo" });
    return { ramo: t.ramo, valores: { empresa_nome: t.nome, empresa_documento: doc, empresa_endereco: endereco, cidade, data: hoje } };
  }

  rota("GET", "/v1/contratos/modelos", TELA, async (c) => {
    const s = c.get("sessao");
    return c.json(await a.emTenant(s.tenantId, async (tx) => {
      const emp = await dadosDaEmpresa(tx, s.tenantId);
      const { recomendados, outros } = modelosDoRamo(emp.ramo);
      const resumo = (m: ModeloContrato) => ({ id: m.id, titulo: m.titulo, descricao: m.descricao, campos: m.campos });
      return { empresa: emp.valores, recomendados: recomendados.map(resumo), outros: outros.map(resumo) };
    }));
  });

  rota("POST", "/v1/contratos/modelos/:modelo", TELA, async (c) => {
    const s = c.get("sessao");
    const m = MODELOS_CONTRATO.find((x) => x.id === c.req.param("modelo"));
    if (!m) throw new ErroApi(404, "modelo", "Modelo não encontrado.");
    const e = await corpo(c, z.object({ valores: z.record(z.string().max(40), z.string().max(4000).nullable()), empresa: z.record(z.string().max(40), z.string().max(400).nullable()).optional() }));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const emp = await dadosDaEmpresa(tx, s.tenantId);
      // a empresa pode corrigir o que veio do cadastro (ex.: cidade do foro) sem mexer no cadastro
      const empresa = Object.fromEntries(Object.entries({ ...emp.valores, ...(e.empresa ?? {}) }).filter(([k]) => (CAMPOS_EMPRESA as readonly string[]).includes(k)));
      const p = preencherModelo(m, { ...empresa, ...e.valores });
      if (p.faltam.length) throw new ErroApi(422, "faltam_dados", `Falta preencher: ${p.faltam.join("; ")}.`);
      return salvarTexto(tx, s, { contrato_id: null, titulo: p.titulo.slice(0, 160), texto: p.texto, origem: "modelo", ficha: { modelo: m.id } });
    });
    return c.json(r, 201);
  });

  rota("GET", "/v1/contratos/:id", TELA, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    return c.json(await a.emTenant(s.tenantId, async (tx) => {
      const ct = await contratoDa(tx, s.tenantId, id);
      const sigs = await tx.selectFrom("ctr_signatario").select(["id", "ordem", "papel", "nome", "documento", "email", "telefone", "tipo", "estado", "assinado_em", "motivo", "codigo_canal"]).where("contrato_id", "=", id).where("apagado_em", "is", null).orderBy("ordem").execute();
      const ev = await eventosDe(tx, id);
      return {
        ...ct,
        ficha: ct.ficha ? JSON.parse(ct.ficha) : null,
        signatarios: sigs,
        eventos: ev.map((e) => ({ em: e.em, tipo: e.tipo, texto: (TEXTO_EVENTO[e.tipo] ?? (() => e.tipo))(e.dados) })),
        cadeia_integra: verificarCadeia(ev) === null,
        verificar: url(`/verificar/${ct.codigo}`),
      };
    }));
  });

  rota("POST", "/v1/contratos", TELA, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ titulo: z.string().trim().min(3).max(160), pdf_base64: PDF64 }));
    const r = await a.emTenant(s.tenantId, (tx) => criarContrato(tx, s, { titulo: e.titulo, pdf: Buffer.from(e.pdf_base64, "base64"), origem: "upload" }));
    return c.json(r, 201);
  });

  /** Caminho B (ou modelo pronto): o texto vira PDF com o padrão do Gesthor. */
  rota("POST", "/v1/contratos/texto", TELA, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ titulo: z.string().trim().min(3).max(160), texto: z.string().trim().min(20).max(200_000), ficha: z.unknown().optional(), contrato_id: z.uuid().optional() }));
    const r = await a.emTenant(s.tenantId, (tx) => salvarTexto(tx, s, { contrato_id: e.contrato_id ?? null, titulo: e.titulo, texto: e.texto, ficha: e.ficha }));
    return c.json(r, 201);
  });

  rota("PUT", "/v1/contratos/:id/signatarios", TELA, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const lista = await corpo(c, z.array(Signatario).min(1, "Pelo menos uma pessoa assina.").max(20));
    for (const x of lista) {
      if (!x.email && !x.telefone) throw new ErroApi(422, "contato", `${x.nome}: informe o WhatsApp ou o e-mail (é por onde chega o link).`);
      if (x.documento && soDigitos(x.documento).length === 11 && !cpfValido(soDigitos(x.documento))) throw new ErroApi(422, "cpf", `${x.nome}: CPF inválido.`);
    }
    await a.emTenant(s.tenantId, async (tx) => {
      const ct = await contratoDa(tx, s.tenantId, id);
      if (ct.estado !== "rascunho") throw new ErroApi(409, "ja_enviado", "Depois de enviado não dá para trocar quem assina; cancele e envie de novo.");
      await tx.updateTable("ctr_signatario").set({ apagado_em: a.agora(), atualizado_em: a.agora() }).where("contrato_id", "=", id).where("tipo", "!=", "empresa").where("apagado_em", "is", null).execute();
      let ordem = 1;
      for (const x of lista) await tx.insertInto("ctr_signatario").values({ id: uuidv7(), tenant_id: s.tenantId, contrato_id: id, ordem: ordem++, papel: x.papel, nome: x.nome, documento: soDigitos(x.documento) || null, email: x.email, telefone: x.telefone, cliente_id: x.cliente_id, usuario_id: null, tipo: "avancada", estado: "pendente", token_hash: null, codigo_hash: null, codigo_expira: null, codigo_canal: null, tentativas: 0, assinado_em: null, desenho: null, ip: null, aparelho: null, motivo: null, lembretes: 0, ultimo_lembrete: null, ...a.controle() }).execute();
    });
    return c.json({ ok: true });
  });

  /** Manda o link a um signatário: WhatsApp (se tiver) senão e-mail. Devolve o link (a empresa pode copiar e mandar). */
  async function mandarLink(tx: Tx, tenantId: string, ct: { id: string; titulo: string }, g: { id: string; nome: string; telefone: string | null; email: string | null; cliente_id: string | null }, emissor: string, lembrete = false) {
    const token = randomBytes(24).toString("base64url");
    await tx.updateTable("ctr_signatario").set({ token_hash: hashToken(token), estado: "aberto", atualizado_em: a.agora() }).where("id", "=", g.id).execute();
    const link = url(`/assinar/${token}`);
    const texto = `${lembrete ? "Lembrete: " : ""}${emissor} enviou "${ct.titulo}" para você assinar. Abra o link, confira o documento e assine pelo celular: ${link}`;
    let canal = "link copiado";
    let entregue = false;
    if (g.telefone) {
      canal = "WhatsApp";
      entregue = await whatsapp.avisar(tenantId, g.cliente_id, g.telefone, texto).catch(() => false);
    }
    if (!entregue && g.email && correio) {
      canal = "e-mail";
      entregue = await correio.enviar({ para: g.email, assunto: `${lembrete ? "Lembrete: " : ""}documento para assinar: ${ct.titulo}`, loja: emissor, titulo: "Documento para assinar", linhas: [`${emissor} enviou "${ct.titulo}" para você assinar.`, "Abra, confira o documento e assine pelo celular. Um código de confirmação chega pelo outro canal."], botao: { texto: "Abrir e assinar", url: link } }).then(() => true).catch(() => false);
    }
    await evento(tx, tenantId, ct.id, lembrete ? "lembrete" : "link_enviado", g.id, { nome: g.nome, canal, entregue });
    return { signatario_id: g.id, nome: g.nome, link, canal, entregue };
  }

  /** Envio feito pelo sistema (rematrícula, matrícula nova): põe quem assina e manda, sem a assinatura da empresa na hora. */
  async function enviarPeloSistema(tx: Tx, tenantId: string, contratoId: string, sigs: { papel: string; nome: string; documento: string | null; email: string | null; telefone: string | null; cliente_id: string | null }[]) {
    const ct = await contratoDa(tx, tenantId, contratoId);
    if (ct.estado !== "rascunho") throw new ErroApi(409, "ja_enviado", "Este contrato já foi enviado.");
    let ordem = 1;
    const ids: string[] = [];
    for (const x of sigs) {
      const id = uuidv7();
      ids.push(id);
      await tx.insertInto("ctr_signatario").values({ id, tenant_id: tenantId, contrato_id: contratoId, ordem: ordem++, papel: x.papel, nome: x.nome, documento: soDigitos(x.documento) || null, email: x.email, telefone: x.telefone, cliente_id: x.cliente_id, usuario_id: null, tipo: "avancada", estado: "pendente", token_hash: null, codigo_hash: null, codigo_expira: null, codigo_canal: null, tentativas: 0, assinado_em: null, desenho: null, ip: null, aparelho: null, motivo: null, lembretes: 0, ultimo_lembrete: null, ...a.controle() }).execute();
    }
    await tx.updateTable("ctr_contrato").set({ estado: "enviado", ordem: "paralela", prazo: a.agora() + 15 * 864e5, enviado_em: a.agora(), atualizado_em: a.agora() }).where("id", "=", contratoId).execute();
    await evento(tx, tenantId, contratoId, "enviado", null, { ordem: "paralela", prazo_dias: 15, signatarios: sigs.length, pelo_sistema: true });
    const emissor = await nomeDaEmpresa(tx, tenantId);
    const links = [];
    for (const [i, x] of sigs.entries()) links.push(await mandarLink(tx, tenantId, ct, { id: ids[i]!, nome: x.nome, telefone: x.telefone, email: x.email, cliente_id: x.cliente_id }, emissor));
    return links;
  }

  rota("POST", "/v1/contratos/:id/enviar", TELA, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ ordem: z.enum(["paralela", "sequencial"]).default("paralela"), prazo_dias: z.number().int().min(1).max(90).default(15), empresa_assina: z.boolean().default(true) }));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const ct = await contratoDa(tx, s.tenantId, id);
      if (ct.estado !== "rascunho") throw new ErroApi(409, "ja_enviado", "Este contrato já foi enviado.");
      const sigs = await tx.selectFrom("ctr_signatario").selectAll().where("contrato_id", "=", id).where("apagado_em", "is", null).orderBy("ordem").execute();
      if (!sigs.length) throw new ErroApi(422, "sem_signatario", "Escolha quem assina antes de enviar.");
      const emissor = await nomeDaEmpresa(tx, s.tenantId);
      await tx.updateTable("ctr_contrato").set({ estado: "enviado", ordem: e.ordem, prazo: a.agora() + e.prazo_dias * 864e5, enviado_em: a.agora(), atualizado_em: a.agora() }).where("id", "=", id).execute();
      await evento(tx, s.tenantId, id, "enviado", null, { ordem: e.ordem, prazo_dias: e.prazo_dias, signatarios: sigs.length });
      if (e.empresa_assina) {
        const pode = !!s.acesso.dono || s.acesso.perfis.some((p) => p.telas.includes("contratos_assinar"));
        if (!pode) throw new ErroApi(403, "sem_permissao", "Você não tem permissão para assinar pela empresa. Peça a quem tem, ou envie sem a assinatura da empresa.");
        const u = await tx.selectFrom("usuario").select(["nome", "email"]).where("id", "=", s.usuarioId).executeTakeFirst();
        const sid = uuidv7();
        await tx.insertInto("ctr_signatario").values({ id: sid, tenant_id: s.tenantId, contrato_id: id, ordem: 0, papel: "Pela empresa", nome: `${u?.nome ?? "Responsável"} (${emissor})`, documento: null, email: u?.email ?? null, telefone: null, cliente_id: null, usuario_id: s.usuarioId, tipo: "empresa", estado: "assinado", token_hash: null, codigo_hash: null, codigo_expira: null, codigo_canal: "login no Gesthor", tentativas: 0, assinado_em: a.agora(), desenho: null, ip: c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ?? null, aparelho: c.req.header("user-agent")?.slice(0, 120) ?? null, motivo: null, lembretes: 0, ultimo_lembrete: null, ...a.controle() }).execute();
        await evento(tx, s.tenantId, id, "empresa_assinou", sid, { nome: u?.nome ?? "Responsável", usuario_id: s.usuarioId });
      }
      const alvos = e.ordem === "sequencial" ? sigs.slice(0, 1) : sigs;
      const links = [];
      for (const g of alvos) links.push(await mandarLink(tx, s.tenantId, ct, g, emissor));
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "contratos", acao: "enviar", entidade: "ctr_contrato", entidadeId: id, depois: { ordem: e.ordem, signatarios: sigs.length } });
      return { links };
    });
    return c.json(r);
  });

  rota("POST", "/v1/contratos/:id/lembrar", TELA, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const ct = await contratoDa(tx, s.tenantId, id);
      if (ct.estado !== "enviado") throw new ErroApi(409, "estado", "Só dá para lembrar contrato que está esperando assinatura.");
      const pend = await tx.selectFrom("ctr_signatario").selectAll().where("contrato_id", "=", id).where("estado", "=", "aberto").where("apagado_em", "is", null).execute();
      const emissor = await nomeDaEmpresa(tx, s.tenantId);
      const out = [];
      for (const g of pend) {
        out.push(await mandarLink(tx, s.tenantId, ct, g, emissor, true));
        await tx.updateTable("ctr_signatario").set({ lembretes: g.lembretes + 1, ultimo_lembrete: a.agora() }).where("id", "=", g.id).execute();
      }
      return { links: out };
    });
    return c.json(r);
  });

  rota("POST", "/v1/contratos/:id/cancelar", TELA, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ motivo: z.string().trim().min(3, "Diga o motivo.").max(300) }));
    await a.emTenant(s.tenantId, async (tx) => {
      const ct = await contratoDa(tx, s.tenantId, id);
      if (ct.estado === "concluido") throw new ErroApi(409, "concluido", "Contrato concluído não se cancela: faça um distrato.");
      await tx.updateTable("ctr_contrato").set({ estado: "cancelado", motivo: e.motivo, atualizado_em: a.agora() }).where("id", "=", id).execute();
      await tx.updateTable("ctr_signatario").set({ token_hash: null, atualizado_em: a.agora() }).where("contrato_id", "=", id).execute();
      await evento(tx, s.tenantId, id, "cancelado", null, { motivo: e.motivo });
    });
    return c.json({ ok: true });
  });

  rota("GET", "/v1/contratos/:id/pdf", TELA, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const f = await a.emTenant(s.tenantId, async (tx) => {
      await contratoDa(tx, s.tenantId, id);
      return (c.req.query("final") === "1" ? await arquivo(tx, id, "final") : null) ?? (await arquivo(tx, id, "original"));
    });
    if (!f) throw naoEncontrado("Arquivo");
    return c.body(new Uint8Array(Buffer.from(f.conteudo, "base64")), 200, { "content-type": "application/pdf", "cache-control": "private, no-store" });
  });

  // ---------------- quem assina (sem conta) ----------------
  async function porToken(token: string) {
    const g = await a.semTenant((tx) => tx.selectFrom("ctr_signatario").select(["id", "tenant_id", "contrato_id"]).where("token_hash", "=", hashToken(token)).where("apagado_em", "is", null).executeTakeFirst());
    if (!g) throw new ErroApi(404, "link", "Este link não vale mais. Peça um novo a quem enviou o documento.");
    return g;
  }
  const ipDe = (c: { req: { header(n: string): string | undefined } }) => c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ?? null;

  rota("GET", "/v1/publico/assinar/:token", { publica: true }, async (c) => {
    const ref = await porToken(c.req.param("token") ?? "");
    return c.json(await a.emTenant(ref.tenant_id, async (tx) => {
      const ct = await contratoDa(tx, ref.tenant_id, ref.contrato_id);
      const g = await tx.selectFrom("ctr_signatario").selectAll().where("id", "=", ref.id).executeTakeFirstOrThrow();
      const todos = await tx.selectFrom("ctr_signatario").select(["nome", "papel", "estado"]).where("contrato_id", "=", ct.id).where("apagado_em", "is", null).orderBy("ordem").execute();
      const prazoVencido = !!ct.prazo && ct.prazo < a.agora() && ct.estado === "enviado";
      if (g.estado === "aberto" && !(await tx.selectFrom("ctr_evento").select("id").where("contrato_id", "=", ct.id).where("tipo", "=", "aberto").where("signatario_id", "=", g.id).executeTakeFirst())) await evento(tx, ref.tenant_id, ct.id, "aberto", g.id, { nome: g.nome, ip: ipDe(c) });
      return {
        emissor: await nomeDaEmpresa(tx, ref.tenant_id),
        titulo: ct.titulo,
        estado: prazoVencido ? "expirado" : ct.estado,
        voce: { nome: g.nome, papel: g.papel, estado: g.estado, pede_documento: !!g.documento, canal_codigo: g.email && g.telefone ? "e-mail" : g.telefone ? "WhatsApp" : "e-mail" },
        signatarios: todos,
        termo: "Concordo em assinar este documento por meio eletrônico, com a identificação por código de confirmação, CPF e registro de data, hora, IP e aparelho (MP 2.200-2/2001, art. 10, §2º).",
        final_disponivel: ct.estado === "concluido",
      };
    }));
  });

  rota("GET", "/v1/publico/assinar/:token/pdf", { publica: true }, async (c) => {
    const ref = await porToken(c.req.param("token") ?? "");
    const f = await a.emTenant(ref.tenant_id, async (tx) => (c.req.query("final") === "1" ? await arquivo(tx, ref.contrato_id, "final") : null) ?? (await arquivo(tx, ref.contrato_id, "original")));
    if (!f) throw naoEncontrado("Arquivo");
    return c.body(new Uint8Array(Buffer.from(f.conteudo, "base64")), 200, { "content-type": "application/pdf", "cache-control": "private, no-store", ...(c.req.query("baixar") === "1" ? { "content-disposition": 'attachment; filename="documento.pdf"' } : {}) });
  });

  /** Código de 6 números pelo OUTRO canal (link no WhatsApp → código no e-mail, e vice-versa). Vale 10 minutos. */
  rota("POST", "/v1/publico/assinar/:token/codigo", { publica: true }, async (c) => {
    const ref = await porToken(c.req.param("token") ?? "");
    const r = await a.emTenant(ref.tenant_id, async (tx) => {
      const ct = await contratoDa(tx, ref.tenant_id, ref.contrato_id);
      const g = await tx.selectFrom("ctr_signatario").selectAll().where("id", "=", ref.id).executeTakeFirstOrThrow();
      if (ct.estado !== "enviado" || g.estado !== "aberto") throw new ErroApi(409, "estado", "Este documento não está esperando a sua assinatura.");
      if (g.codigo_expira && g.codigo_expira - 9 * 60_000 > a.agora()) throw new ErroApi(429, "espere", "Espere um minuto para pedir outro código.");
      const codigo = String(randomInt(0, 1_000_000)).padStart(6, "0");
      const emissor = await nomeDaEmpresa(tx, ref.tenant_id);
      // canal do código: o contrário do link quando há os dois
      let canal = "e-mail";
      let entregue = false;
      if (g.email && correio) entregue = await correio.enviar({ para: g.email, assunto: `Código para assinar: ${codigo}`, loja: emissor, titulo: `Seu código: ${codigo}`, linhas: [`Use este código para assinar "${ct.titulo}". Vale por 10 minutos.`, "Se não foi você, ignore este e-mail."] }).then(() => true).catch(() => false);
      if (!entregue && g.telefone) {
        canal = "WhatsApp";
        entregue = await whatsapp.avisar(ref.tenant_id, g.cliente_id, g.telefone, `Seu código para assinar "${ct.titulo}": ${codigo} (vale 10 minutos).`).catch(() => false);
      }
      o.aoEnviarCodigo?.(g.email ?? g.telefone ?? g.nome, codigo);
      await tx.updateTable("ctr_signatario").set({ codigo_hash: hashToken(`${g.id}:${codigo}`), codigo_expira: a.agora() + 10 * 60_000, codigo_canal: canal, tentativas: 0, atualizado_em: a.agora() }).where("id", "=", g.id).execute();
      await evento(tx, ref.tenant_id, ct.id, "codigo_enviado", g.id, { nome: g.nome, canal, entregue });
      const mascara = canal === "e-mail" && g.email ? g.email.replace(/^(.).*(@.*)$/, "$1***$2") : `WhatsApp final ${soDigitos(g.telefone).slice(-4)}`;
      return { enviado_para: mascara, entregue };
    });
    return c.json(r);
  });

  rota("POST", "/v1/publico/assinar/:token", { publica: true }, async (c) => {
    const token = c.req.param("token") ?? "";
    const ref = await porToken(token);
    const e = await corpo(c, z.object({ codigo: z.string().regex(/^\d{6}$/, "Código de 6 números."), nome: z.string().trim().min(3).max(120), documento: z.string().trim().max(20).nullable().default(null), aceite: z.literal(true, { error: "É preciso aceitar a assinatura eletrônica." }), desenho: z.string().max(200_000).regex(/^data:image\/png;base64,/).nullable().default(null) }));
    const concluiu = await a.emTenant(ref.tenant_id, async (tx) => {
      const ct = await contratoDa(tx, ref.tenant_id, ref.contrato_id);
      const g = await tx.selectFrom("ctr_signatario").selectAll().where("id", "=", ref.id).executeTakeFirstOrThrow();
      if (ct.estado !== "enviado" || g.estado !== "aberto") throw new ErroApi(409, "estado", "Este documento não está esperando a sua assinatura.");
      if (ct.prazo && ct.prazo < a.agora()) throw new ErroApi(409, "expirado", "O prazo para assinar acabou. Peça um novo envio.");
      if (!g.codigo_hash || !g.codigo_expira || g.codigo_expira < a.agora()) throw new ErroApi(422, "codigo_vencido", "Peça um código novo.");
      if (g.tentativas >= 5) throw new ErroApi(429, "tentativas", "Muitas tentativas. Peça um código novo.");
      if (hashToken(`${g.id}:${e.codigo}`) !== g.codigo_hash) {
        await tx.updateTable("ctr_signatario").set({ tentativas: g.tentativas + 1 }).where("id", "=", g.id).execute();
        await evento(tx, ref.tenant_id, ct.id, "codigo_errado", g.id, { nome: g.nome });
        return "codigo_errado" as const;
      }
      if (g.documento && soDigitos(e.documento) !== g.documento) throw new ErroApi(422, "cpf", "O CPF não confere com o do documento.");
      const norm = (t: string) => t.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
      if (norm(e.nome) !== norm(g.nome)) throw new ErroApi(422, "nome", "Digite o seu nome completo como está no documento.");
      await tx.updateTable("ctr_signatario").set({ estado: "assinado", assinado_em: a.agora(), desenho: e.desenho, ip: ipDe(c), aparelho: c.req.header("user-agent")?.slice(0, 160) ?? null, codigo_hash: null, atualizado_em: a.agora() }).where("id", "=", g.id).execute();
      await evento(tx, ref.tenant_id, ct.id, "assinado", g.id, { nome: g.nome, ip: ipDe(c), aparelho: c.req.header("user-agent")?.slice(0, 80) ?? null, canal_codigo: g.codigo_canal, hash_documento: ct.hash_original, aceite: true, cpf_conferido: !!g.documento });
      return proximoOuConcluir(tx, ref.tenant_id, ct.id);
    });
    if (concluiu === "codigo_errado") throw new ErroApi(422, "codigo", "Código errado. Confira e tente de novo.");
    return c.json({ ok: true, concluido: concluiu === "concluido" });
  });

  rota("POST", "/v1/publico/assinar/:token/recusar", { publica: true }, async (c) => {
    const ref = await porToken(c.req.param("token") ?? "");
    const e = await corpo(c, z.object({ motivo: z.string().trim().min(3, "Diga o motivo.").max(300) }));
    await a.emTenant(ref.tenant_id, async (tx) => {
      const g = await tx.selectFrom("ctr_signatario").selectAll().where("id", "=", ref.id).executeTakeFirstOrThrow();
      if (g.estado !== "aberto") throw new ErroApi(409, "estado", "Este documento não está esperando a sua assinatura.");
      await tx.updateTable("ctr_signatario").set({ estado: "recusado", motivo: e.motivo, atualizado_em: a.agora() }).where("id", "=", g.id).execute();
      await tx.updateTable("ctr_contrato").set({ estado: "recusado", motivo: `${g.nome}: ${e.motivo}`, atualizado_em: a.agora() }).where("id", "=", ref.contrato_id).execute();
      await evento(tx, ref.tenant_id, ref.contrato_id, "recusado", g.id, { nome: g.nome, motivo: e.motivo });
    });
    return c.json({ ok: true });
  });

  /** Depois de cada assinatura: na ordem sequencial manda o próximo; com todos assinados, fecha o documento. */
  async function proximoOuConcluir(tx: Tx, tenantId: string, contratoId: string): Promise<"aguardando" | "concluido"> {
    const ct = await contratoDa(tx, tenantId, contratoId);
    const sigs = await tx.selectFrom("ctr_signatario").selectAll().where("contrato_id", "=", contratoId).where("apagado_em", "is", null).orderBy("ordem").execute();
    const faltam = sigs.filter((g) => g.estado !== "assinado");
    const emissor = await nomeDaEmpresa(tx, tenantId);
    if (faltam.length) {
      if (ct.ordem === "sequencial" && !faltam.some((g) => g.estado === "aberto")) await mandarLink(tx, tenantId, ct, faltam[0]!, emissor);
      return "aguardando";
    }
    await concluir(tx, tenantId, ct, sigs, emissor);
    return "concluido";
  }

  async function certificadoDoSelo(tx: Tx, tenantId: string): Promise<{ cert: CertificadoSelo; descricao: string } | null> {
    if (o.chaveFiscal) {
      const cf = await tx.selectFrom("config_fiscal").select(["certificado_cifrado", "senha_cifrada"]).where("tenant_id", "=", tenantId).where("certificado_cifrado", "is not", null).where("apagado_em", "is", null).executeTakeFirst();
      if (cf?.certificado_cifrado && cf.senha_cifrada) {
        try {
          const c = lerPfx(decifrar(o.chaveFiscal, cf.certificado_cifrado), decifrar(o.chaveFiscal, cf.senha_cifrada).toString("utf8"));
          if (c.validoAte.getTime() > a.agora()) return { cert: { chavePem: c.chavePem, certPem: c.certPem }, descricao: `A1 da empresa (${c.titular})` };
        } catch {
          // certificado da empresa ilegível: cai no selo da plataforma
        }
      }
    }
    return o.selo ? { cert: o.selo, descricao: "A1 da plataforma (Rangel Tech)" } : null;
  }

  async function concluir(tx: Tx, tenantId: string, ct: { id: string; titulo: string; codigo: string; hash_original: string | null; vinculo_tipo: string | null; vinculo_id: string | null }, sigs: { nome: string; papel: string; documento: string | null; tipo: string; assinado_em: number | null; codigo_canal: string | null; email: string | null; telefone: string | null; cliente_id: string | null }[], emissor: string) {
    const orig = await arquivo(tx, ct.id, "original");
    const ev = await eventosDe(tx, ct.id);
    const textoEv = ev.map((e) => ({ em: e.em, texto: (TEXTO_EVENTO[e.tipo] ?? (() => e.tipo))(e.dados), hash: e.hash }));
    textoEv.push({ em: a.agora(), texto: "Todas as partes assinaram", hash: ev.at(-1)?.hash ?? "" });
    let pdf = await montarDocumentoFinal(new Uint8Array(Buffer.from(orig!.conteudo, "base64")), {
      titulo: ct.titulo,
      emissor,
      codigo: ct.codigo,
      url_verificar: url(`/verificar/${ct.codigo}`),
      hash_original: ct.hash_original ?? orig!.hash,
      signatarios: sigs.map((g) => ({ nome: g.nome, papel: g.papel, documento: mascararDocumento(g.documento), tipo: g.tipo === "icp" ? "icp" : "avancada", assinado_em: g.assinado_em ?? a.agora(), canal: g.tipo === "empresa" ? "login no Gesthor" : `código por ${g.codigo_canal ?? "?"}` })),
      eventos: textoEv,
    });
    const selo = await certificadoDoSelo(tx, tenantId);
    if (selo) {
      const base = { nome: emissor, motivo: `Documento assinado pelas partes (código ${ct.codigo})` };
      // carimbo do tempo: se a TSA falhar, o selo sai sem ele (a assinatura não pode travar por causa da TSA)
      pdf = o.tsaUrl ? await selarPdf(pdf, selo.cert, { ...base, carimbador: carimbadorHttp(o.tsaUrl) }).catch(() => selarPdf(pdf, selo.cert, base)) : await selarPdf(pdf, selo.cert, base);
    }
    const hashFinal = sha256(pdf);
    await tx.insertInto("ctr_arquivo").values({ id: uuidv7(), tenant_id: tenantId, contrato_id: ct.id, tipo: "final", mime: "application/pdf", conteudo: Buffer.from(pdf).toString("base64"), hash: hashFinal, ...a.controle() }).execute();
    await tx.updateTable("ctr_contrato").set({ estado: "concluido", concluido_em: a.agora(), hash_final: hashFinal, selo: selo?.descricao ?? "sem selo (sem certificado)", atualizado_em: a.agora() }).where("id", "=", ct.id).execute();
    await evento(tx, tenantId, ct.id, "concluido", null, { hash_final: hashFinal, selo: selo?.descricao ?? null });
    if (ct.vinculo_tipo) await aoConcluir.get(ct.vinculo_tipo)?.(tx, tenantId, { id: ct.id, vinculo_id: ct.vinculo_id });
    // a via de cada um (fora do caminho crítico; falhou, fica o link de verificação)
    for (const g of sigs) {
      if (g.email && correio) void correio.enviar({ para: g.email, assunto: `Documento assinado: ${ct.titulo}`, loja: emissor, titulo: "Todos assinaram", linhas: [`"${ct.titulo}" foi assinado por todas as partes.`, `Código de verificação: ${ct.codigo}.`], botao: { texto: "Conferir o documento", url: url(`/verificar/${ct.codigo}`) }, anexos: [{ nome: `${ct.codigo}.pdf`, conteudo: pdf, tipo: "application/pdf" }] }).catch(() => undefined);
    }
  }

  // ---------------- verificação pública ----------------
  rota("GET", "/v1/publico/verificar/:codigo", { publica: true }, async (c) => {
    const codigo = (c.req.param("codigo") ?? "").toUpperCase();
    const ct = await a.semTenant((tx) => tx.selectFrom("ctr_contrato").select(["id", "tenant_id", "titulo", "estado", "concluido_em", "hash_final", "selo"]).where("codigo", "=", codigo).where("apagado_em", "is", null).executeTakeFirst());
    if (!ct) throw new ErroApi(404, "nao_existe", "Nenhum documento com este código.");
    return c.json(await a.emTenant(ct.tenant_id, async (tx) => {
      const sigs = await tx.selectFrom("ctr_signatario").select(["nome", "papel", "estado", "assinado_em", "tipo"]).where("contrato_id", "=", ct.id).where("apagado_em", "is", null).orderBy("ordem").execute();
      const ev = await eventosDe(tx, ct.id);
      return { emissor: await nomeDaEmpresa(tx, ct.tenant_id), titulo: ct.titulo, estado: ct.estado, concluido_em: ct.concluido_em, hash_final: ct.hash_final, selo: ct.selo, trilha_integra: verificarCadeia(ev) === null, signatarios: sigs.map((g) => ({ nome: g.nome, papel: g.papel, estado: g.estado, assinado_em: g.assinado_em })) };
    }));
  });

  /** Confere um PDF enviado: é exatamente o documento final daquele código? */
  rota("POST", "/v1/publico/verificar/:codigo", { publica: true }, async (c) => {
    const codigo = (c.req.param("codigo") ?? "").toUpperCase();
    const e = await corpo(c, z.object({ pdf_base64: PDF64 }));
    const ct = await a.semTenant((tx) => tx.selectFrom("ctr_contrato").select(["hash_final"]).where("codigo", "=", codigo).where("apagado_em", "is", null).executeTakeFirst());
    if (!ct?.hash_final) throw new ErroApi(404, "nao_existe", "Nenhum documento concluído com este código.");
    const bytes = Buffer.from(e.pdf_base64, "base64");
    const confere = sha256(bytes) === ct.hash_final;
    const sel = verificarPdf(bytes).assinaturas;
    return c.json({ confere, selo_valido: sel.length > 0 && sel.every((x) => x.valida), mensagem: confere ? "É o documento original, sem nenhuma alteração." : "Este arquivo NÃO é o documento assinado (foi alterado ou é outro)." });
  });

  return { criarContrato, contratoDa, mandarLink, salvarTexto, nomeDaEmpresa, enviarPeloSistema };
}
