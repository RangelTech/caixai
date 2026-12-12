/**
 * Boleto pelo banco do lojista via API NeXT (spec 72 §6): configurar o boleto da conta, emitir (um ou em lote, sempre
 * híbrido com Pix quando há chave), PDF, reenviar ao cliente, cancelar no banco, atualizar a situação, e as rotinas:
 * emitir os "a emitir" (faturar pedido / venda a prazo) e baixar os pagos (consulta em lote por período, que não gasta
 * cota). A cota de boletos do plano conta só o boleto registrado.
 */
import { bancoDe, BANCOS, consultasDeBaixa, faltaParaBoleto, hojeEm, lerIni, montarIniBoleto, TIPO_CHAVE_NEXT, titulosDoRetorno, uuidv7, type BancoId, type SacadoBoleto } from "@caixai/core";
import type { Tx } from "@caixai/db";
import { z } from "zod";
import type { Contexto, Sessao } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { decifrar } from "../servicos/cofre.js";
import { emailValido, enviarEmSegundoPlano } from "../servicos/email.js";
import { auditar } from "../servicos/empresa.js";
import { boletosPagos, configurarBoleto, consultarBoleto, enviarBoleto } from "../servicos/next.js";
import { exigirCota, registrarUso } from "../servicos/uso.js";
import { baixarTitulos } from "./receber.js";
import type { OpcoesBanco } from "./pagamentos.js";
import type { OpcoesDireto } from "../servicos/bancoDireto/index.js";
import { contaDireta, PROVEDOR_DIRETO } from "../servicos/bancoDireto/contas.js";

export interface ConfigBoleto {
  agencia: string;
  digito_agencia?: string | undefined;
  conta: string;
  digito_conta?: string | undefined;
  convenio?: string | undefined;
  codigo_cedente?: string | undefined;
  carteira?: string | undefined;
  modalidade?: string | undefined;
  multa_pct: number;
  juros_mes_pct: number;
  instrucoes?: string | undefined;
  envio_auto: boolean;
  configurado_em: number;
}

interface MetaConta {
  banco: BancoId;
  psp: number | null;
  chave: string | null;
  chave_tipo: string | null;
  boleto?: ConfigBoleto;
}

const reais = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const ler = <T,>(j: unknown): T => (typeof j === "string" ? JSON.parse(j) : (j ?? {})) as T;

/** Boleto pelo Mercado Pago (spec 73 §9.2): devolve null quando a loja não tem conta MP. */
export type BoletoMp = (tenantId: string, usuarioId: string, tituloId: string) => Promise<{ titulo_id: string; nosso_numero: string; linha_digitavel: string | null; url: string | null; pdf: boolean; provedor: "mercadopago" } | null>;

/** Boleto com cancelamento pedido e esperando o prazo do banco (BB: 30 min depois de registrar). */
export const BAIXA_AGENDADA = "baixa_agendada";
export const ESPERA_BB_MS = 31 * 60_000;

export function registrarBoletos({ a, rota, corpo, idDaRota, correio, whatsapp }: Contexto, bancoOp: OpcoesBanco | null, boletoMp?: BoletoMp, bancoDireto: OpcoesDireto | null = null) {
  const hoje = () => hojeEm("America/Sao_Paulo", a.agora());

  /** Conta DIRETA (spec 95) do boleto: a do título, se já emitido; senão a da loja (conta do boleto ou a do Pix). */
  async function diretaDe(tx: Tx, tenantId: string, loja: string, contaId?: string | null) {
    if (!bancoDireto) return null;
    let id = contaId ?? null;
    if (!id) {
      const cfg = await tx.selectFrom("pix_config").select(["conta_banco_id", "conta_boleto_id"]).where("tenant_id", "=", tenantId).where("loja_id", "=", loja).where("apagado_em", "is", null).executeTakeFirst();
      id = cfg?.conta_boleto_id ?? cfg?.conta_banco_id ?? null;
    }
    if (!id) return null;
    const d = await contaDireta(a, bancoDireto, tx, tenantId, id);
    return d?.prov.boleto && d.meta.boleto ? d : null;
  }

  /** Emite pela conta direta: o adaptador do banco registra e devolve linha, código de barras e Pix. */
  async function emitirDireto(tenantId: string, usuarioId: string, tituloId: string, enviar: boolean) {
    const prep = await a.emTenant(tenantId, async (tx) => {
      const t = await tx.selectFrom("titulo_receber").selectAll().where("tenant_id", "=", tenantId).where("id", "=", tituloId).executeTakeFirst();
      if (!t) throw naoEncontrado("Título");
      if (t.status === "pago") throw new ErroApi(409, "ja_pago", "Este título já está pago.");
      if (t.boleto_status === "emitido") throw new ErroApi(409, "ja_emitido", "O boleto deste título já foi emitido.");
      if (t.boleto_status === BAIXA_AGENDADA) throw new ErroApi(409, "baixa_pendente", "O boleto anterior ainda está sendo baixado no banco (até 30 minutos). Emita o novo depois.");
      const dir = await diretaDe(tx, tenantId, t.loja_id);
      if (!dir) throw new ErroApi(409, "sem_boleto", "Conecte um banco com boleto em Pagamentos > Meu banco antes de emitir.");
      const cl = await tx.selectFrom("cliente").select(["nome", "documento", "email", "endereco_json"]).where("tenant_id", "=", tenantId).where("id", "=", t.cliente_id).executeTakeFirst();
      const e = ler<{ logradouro?: string; numero?: string; bairro?: string; municipio?: string; uf?: string; cep?: string; complemento?: string }>(cl?.endereco_json);
      const sacado: SacadoBoleto = { nome: cl?.nome ?? "", documento: cl?.documento ?? "", logradouro: e.logradouro ?? "", numero: e.numero ?? "", bairro: e.bairro ?? "", cidade: e.municipio ?? "", uf: e.uf ?? "", cep: e.cep ?? "", complemento: e.complemento ?? "", email: cl?.email ?? null };
      const falta = faltaParaBoleto(sacado);
      if (falta.length) throw new ErroApi(422, "cliente_incompleto", `Para registrar o boleto, complete no cadastro do cliente: ${falta.join(", ")}.`, { falta, cliente_id: t.cliente_id });
      await exigirCota(a, tx, tenantId, "boletos");
      return { t, dir, sacado };
    });
    const b = prep.dir.meta.boleto!;
    let reg;
    try {
      reg = await prep.dir.prov.boleto!.emitir({ seuNumero: prep.t.id.replace(/-/g, "").slice(-15), valor: prep.t.valor, vencimento: prep.t.vencimento, pagador: { ...prep.sacado, email: prep.sacado.email ?? null }, multaPct: b.multa_pct, jurosMesPct: b.juros_mes_pct, mensagens: [b.instrucoes ?? "", `Parcela ${prep.t.parcela} de ${prep.t.parcelas}`].filter(Boolean), unico: `${prep.t.id}|${prep.t.valor}|${prep.t.vencimento}|${prep.t.boleto_ref ?? ""}` });
    } catch (err) {
      await a.emTenant(tenantId, (tx) => tx.updateTable("titulo_receber").set({ boleto_status: "erro", atualizado_em: a.agora() }).where("id", "=", tituloId).where("boleto_status", "in", ["a_emitir", "erro"]).execute());
      throw new ErroApi(422, "banco_recusou", `O banco não registrou o boleto: ${err instanceof Error ? err.message : "erro"}.`);
    }
    await a.emTenant(tenantId, async (tx) => {
      const ctl = a.controle();
      // boleto_ref = id do banco (código da solicitação no Inter, id da cobrança no Asaas): é com ele que consulta e cancela
      await tx.updateTable("titulo_receber").set({ forma: "boleto", boleto_status: "emitido", boleto_ref: reg.id, boleto_linha: reg.linhaDigitavel, boleto_codbarras: reg.codBarras || null, boleto_url: reg.url, boleto_emitido_em: a.agora(), conta_pagamento_id: prep.dir.id, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", tituloId).execute();
      if (reg.pdfBase64) await tx.insertInto("boleto_pdf").values({ id: uuidv7(), tenant_id: tenantId, titulo_id: tituloId, pdf: reg.pdfBase64, momento: a.agora() }).execute();
      await registrarUso(a, tx, tenantId, "boletos");
      await auditar(a, tx, { tenantId, usuarioId, lojaId: prep.t.loja_id, tela: "contas_receber", acao: "emitir_boleto", entidade: "titulo_receber", entidadeId: tituloId, depois: { nosso_numero: reg.nossoNumero, via: "direto", banco: prep.dir.meta.banco } });
    });
    if (enviar && b.envio_auto !== false) void mandarAoCliente(tenantId, tituloId).catch(() => undefined);
    return { titulo_id: tituloId, nosso_numero: reg.nossoNumero, linha_digitavel: reg.linhaDigitavel, url: reg.url, pdf: !!reg.pdfBase64 };
  }

  /** Conta do banco com boleto configurado para a loja (a mesma do "Meu banco"). */
  async function contaBoletoDa(tx: Tx, tenantId: string, loja: string) {
    if (!bancoOp) return null;
    const cfg = await tx.selectFrom("pix_config").select(["conta_banco_id", "conta_boleto_id"]).where("tenant_id", "=", tenantId).where("loja_id", "=", loja).where("apagado_em", "is", null).executeTakeFirst();
    // conta própria do boleto (spec 81 item 66) ou a mesma do Pix
    const id = cfg?.conta_boleto_id ?? cfg?.conta_banco_id;
    if (!id) return null;
    return contaPorId(tx, tenantId, id);
  }
  async function contaPorId(tx: Tx, tenantId: string, id: string) {
    if (!bancoOp) return null;
    const ct = await tx.selectFrom("conta_pagamento").select(["id", "token_cifrado", "banco_json"]).where("tenant_id", "=", tenantId).where("id", "=", id).where("provedor", "=", "next").where("apagado_em", "is", null).executeTakeFirst();
    if (!ct) return null;
    const meta = ler<MetaConta>(ct.banco_json);
    const banco = bancoDe(meta.banco);
    const t = await tx.selectFrom("tenant").select(["nome", "documento"]).where("id", "=", tenantId).executeTakeFirst();
    if (!banco || !t?.documento) return null;
    return { id: ct.id, meta, banco, empresa: t, cliente: { cnpj: t.documento, token: decifrar(bancoOp.chave, ct.token_cifrado).toString("utf8") } };
  }

  type Conta = NonNullable<Awaited<ReturnType<typeof contaPorId>>>;

  async function cedenteDe(tx: Tx, tenantId: string, loja: string, ct: Conta) {
    const l = await tx.selectFrom("loja").select(["nome", "endereco_json"]).where("id", "=", loja).executeTakeFirst();
    const e = ler<{ logradouro?: string; numero?: string; bairro?: string; municipio?: string; uf?: string; cep?: string; complemento?: string }>(l?.endereco_json);
    const b = ct.meta.boleto!;
    return {
      cedente: { nome: ct.empresa.nome, documento: ct.empresa.documento!, logradouro: e.logradouro ?? "", numero: e.numero ?? "", bairro: e.bairro ?? "", cidade: e.municipio ?? "", uf: e.uf ?? "", cep: e.cep ?? "", complemento: e.complemento ?? "", convenio: b.convenio ?? "", codigoCedente: b.codigo_cedente ?? "", carteira: b.carteira ?? "", modalidade: b.modalidade ?? "", chavePix: ct.meta.chave ?? "", tipoChavePix: ct.meta.chave_tipo ? (TIPO_CHAVE_NEXT[ct.meta.chave_tipo] ?? 0) : 0 },
      conta: { agencia: b.agencia, digitoAgencia: b.digito_agencia ?? "", conta: b.conta, digitoConta: b.digito_conta ?? "" },
      banco: { numero: ct.banco.codigo, tipoCobranca: ct.banco.tipoCobranca ?? 0 },
    };
  }

  // ---------------- configurar o boleto da conta ----------------
  const b64 = z.string().max(400_000).regex(/^[A-Za-z0-9+/=\s]*$/, "Arquivo inválido.").optional();
  rota("POST", "/v1/bancos/:id/boleto", { tela: "config_pagamentos" }, async (c) => {
    const s = c.get("sessao");
    if (!s.acesso.dono) throw new ErroApi(403, "so_dono", "Só o dono configura o boleto.");
    if (!bancoOp) throw new ErroApi(503, "sem_next", "A conexão com bancos ainda não está ligada neste servidor.");
    const id = idDaRota(c);
    const e = await corpo(
      c,
      z.object({
        loja: z.uuid().optional(),
        agencia: z.string().trim().regex(/^\d{1,6}$/, "Agência só com números."),
        digito_agencia: z.string().trim().max(2).optional(),
        conta: z.string().trim().regex(/^\d{1,15}$/, "Conta só com números."),
        digito_conta: z.string().trim().max(2).optional(),
        convenio: z.string().trim().max(20).optional(),
        codigo_cedente: z.string().trim().max(20).optional(),
        carteira: z.string().trim().max(5).optional(),
        modalidade: z.string().trim().max(10).optional(),
        multa_pct: z.number().min(0).max(2).default(2),
        juros_mes_pct: z.number().min(0).max(10).default(1),
        instrucoes: z.string().trim().max(160).optional(),
        envio_auto: z.boolean().default(true),
        client_id: z.string().trim().max(300).optional(),
        client_secret: z.string().trim().max(500).optional(),
        dev_app_key: z.string().trim().max(300).optional(),
        api_key: z.string().trim().max(500).optional(),
        cert_key: b64,
        cert_cer: b64,
      }),
    );
    const ct = await a.emTenant(s.tenantId, (tx) => contaPorId(tx, s.tenantId, id));
    if (!ct) throw naoEncontrado("Conta do banco");
    if (ct.banco.tipoCobranca === null) throw new ErroApi(422, "boleto_por_arquivo", `O boleto do ${ct.banco.nome} é por arquivo (remessa e retorno): configure em Contas a receber > Remessa e retorno.`);
    const cfg: ConfigBoleto = { agencia: e.agencia, digito_agencia: e.digito_agencia, conta: e.conta, digito_conta: e.digito_conta, convenio: e.convenio, codigo_cedente: e.codigo_cedente, carteira: e.carteira, modalidade: e.modalidade, multa_pct: e.multa_pct, juros_mes_pct: e.juros_mes_pct, instrucoes: e.instrucoes, envio_auto: e.envio_auto, configurado_em: a.agora() };
    const loja = e.loja ?? s.acesso.lojas[0]!;
    const ced = await a.emTenant(s.tenantId, (tx) => cedenteDe(tx, s.tenantId, loja, { ...ct, meta: { ...ct.meta, boleto: cfg } }));
    const cedenteIni = montarIniBoleto({ ...ced, titulos: [] });
    try {
      await configurarBoleto(bancoOp.next, ct.cliente, { tipoCobranca: ct.banco.tipoCobranca, numeroBanco: Number(ct.banco.codigo), chavePix: ct.meta.chave, tipoChavePix: ct.meta.chave_tipo ? (TIPO_CHAVE_NEXT[ct.meta.chave_tipo] ?? 0) : 0, cedenteIni, ...(e.instrucoes ? { instrucoes: e.instrucoes } : {}) }, { clientId: e.client_id, clientSecret: e.client_secret, devAppKey: e.dev_app_key, apiKey: e.api_key, certKey: e.cert_key?.replace(/\s/g, ""), certCer: e.cert_cer?.replace(/\s/g, "") });
    } catch (err) {
      throw new ErroApi(422, "banco_recusou", `O banco não aceitou a configuração do boleto: ${err instanceof Error ? err.message : "erro"}.`);
    }
    await a.emTenant(s.tenantId, async (tx) => {
      await tx.updateTable("conta_pagamento").set({ banco_json: JSON.stringify({ ...ct.meta, boleto: cfg }), atualizado_em: a.agora() }).where("id", "=", ct.id).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "config_pagamentos", acao: "configurar_boleto", entidade: "conta_pagamento", entidadeId: ct.id, depois: { banco: ct.banco.id, carteira: e.carteira ?? null } });
    });
    return c.json({ ok: true });
  });

  // ---------------- emitir ----------------
  /** Emite um título "boleto" no banco: registra, guarda linha/nosso número/PDF, conta na cota e manda ao cliente. */
  async function emitir(tenantId: string, usuarioId: string, tituloId: string, enviar = true) {
    // sem boleto configurado num banco: emite pelo Mercado Pago da loja, se houver (spec 73 §9.2)
    if (boletoMp) {
      const temBanco = await a.emTenant(tenantId, async (tx) => {
        const t = await tx.selectFrom("titulo_receber").select("loja_id").where("tenant_id", "=", tenantId).where("id", "=", tituloId).executeTakeFirst();
        if (!t) return true;
        return !!(await contaBoletoDa(tx, tenantId, t.loja_id))?.meta.boleto || !!(await diretaDe(tx, tenantId, t.loja_id));
      });
      if (!temBanco) {
        const r = await boletoMp(tenantId, usuarioId, tituloId);
        if (r) {
          if (enviar) void mandarAoCliente(tenantId, tituloId).catch(() => undefined);
          return r;
        }
      }
    }
    // conta direta no banco (spec 95) tem preferência quando é ela a conta do boleto da loja
    const direta = await a.emTenant(tenantId, async (tx) => {
      const t = await tx.selectFrom("titulo_receber").select("loja_id").where("tenant_id", "=", tenantId).where("id", "=", tituloId).executeTakeFirst();
      return t ? !!(await diretaDe(tx, tenantId, t.loja_id)) : false;
    });
    if (direta) return emitirDireto(tenantId, usuarioId, tituloId, enviar);
    if (!bancoOp) throw new ErroApi(503, "sem_next", "Para emitir boleto, conecte um banco (Pagamentos › Meu banco) ou uma conta Mercado Pago.");
    const prep = await a.emTenant(tenantId, async (tx) => {
      const t = await tx.selectFrom("titulo_receber").selectAll().where("tenant_id", "=", tenantId).where("id", "=", tituloId).executeTakeFirst();
      if (!t) throw naoEncontrado("Título");
      if (t.status === "pago") throw new ErroApi(409, "ja_pago", "Este título já está pago.");
      if (t.boleto_status === "emitido") throw new ErroApi(409, "ja_emitido", "O boleto deste título já foi emitido.");
      if (t.boleto_status === BAIXA_AGENDADA) throw new ErroApi(409, "baixa_pendente", "O boleto anterior ainda está sendo baixado no banco (até 30 minutos). Emita o novo depois.");
      const ct = await contaBoletoDa(tx, tenantId, t.loja_id);
      if (!ct?.meta.boleto) throw new ErroApi(409, "sem_boleto", "Configure o boleto em Pagamentos > Meu banco antes de emitir.");
      const cl = await tx.selectFrom("cliente").select(["nome", "documento", "email", "endereco_json"]).where("tenant_id", "=", tenantId).where("id", "=", t.cliente_id).executeTakeFirst();
      const e = ler<{ logradouro?: string; numero?: string; bairro?: string; municipio?: string; uf?: string; cep?: string; complemento?: string }>(cl?.endereco_json);
      const sacado: SacadoBoleto = { nome: cl?.nome ?? "", documento: cl?.documento ?? "", logradouro: e.logradouro ?? "", numero: e.numero ?? "", bairro: e.bairro ?? "", cidade: e.municipio ?? "", uf: e.uf ?? "", cep: e.cep ?? "", complemento: e.complemento ?? "", email: cl?.email ?? null };
      const falta = faltaParaBoleto(sacado);
      if (falta.length) throw new ErroApi(422, "cliente_incompleto", `Para registrar o boleto, complete no cadastro do cliente: ${falta.join(", ")}.`, { falta, cliente_id: t.cliente_id });
      await exigirCota(a, tx, tenantId, "boletos");
      const ced = await cedenteDe(tx, tenantId, t.loja_id, ct);
      const b = ct.meta.boleto;
      const ini = montarIniBoleto({
        ...ced,
        titulos: [
          {
            numeroDocumento: `${t.parcela}/${t.parcelas}-${t.id.replace(/-/g, "").slice(-6)}`,
            seuNumero: t.id.replace(/-/g, "").slice(-15),
            valor: t.valor,
            vencimento: t.vencimento,
            emissao: hoje(),
            multaPct: b.multa_pct,
            jurosMesPct: ct.banco.jurosNoBoleto ? b.juros_mes_pct : 0,
            parcela: t.parcela,
            totalParcelas: t.parcelas,
            mensagens: [b.instrucoes ?? "", `Parcela ${t.parcela} de ${t.parcelas}`].filter(Boolean),
            sacado,
          },
        ],
      });
      return { t, ct, ini, sacado, loja: t.loja_id };
    });
    let reg;
    try {
      reg = await enviarBoleto(bancoOp.next, prep.ct.cliente, 0, prep.ini);
    } catch (err) {
      await a.emTenant(tenantId, (tx) => tx.updateTable("titulo_receber").set({ boleto_status: "erro", atualizado_em: a.agora() }).where("id", "=", tituloId).where("boleto_status", "in", ["a_emitir", "erro"]).execute());
      throw new ErroApi(422, "banco_recusou", `O banco não registrou o boleto: ${err instanceof Error ? err.message : "erro"}.`);
    }
    await a.emTenant(tenantId, async (tx) => {
      const ctl = a.controle();
      await tx
        .updateTable("titulo_receber")
        .set({ forma: "boleto", boleto_status: "emitido", boleto_ref: reg.nossoNumero, boleto_linha: reg.linhaDigitavel, boleto_codbarras: reg.codBarras || null, boleto_url: reg.url, boleto_emitido_em: a.agora(), conta_pagamento_id: prep.ct.id, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc })
        .where("id", "=", tituloId)
        .execute();
      if (reg.pdfBase64) await tx.insertInto("boleto_pdf").values({ id: uuidv7(), tenant_id: tenantId, titulo_id: tituloId, pdf: reg.pdfBase64, momento: a.agora() }).execute();
      await registrarUso(a, tx, tenantId, "boletos");
      await auditar(a, tx, { tenantId, usuarioId, lojaId: prep.loja, tela: "contas_receber", acao: "emitir_boleto", entidade: "titulo_receber", entidadeId: tituloId, depois: { nosso_numero: reg.nossoNumero } });
    });
    if (enviar && prep.ct.meta.boleto?.envio_auto !== false) void mandarAoCliente(tenantId, tituloId).catch(() => undefined);
    return { titulo_id: tituloId, nosso_numero: reg.nossoNumero, linha_digitavel: reg.linhaDigitavel, url: reg.url, pdf: !!reg.pdfBase64 };
  }

  /** E-mail com o PDF + WhatsApp com a linha digitável. */
  async function mandarAoCliente(tenantId: string, tituloId: string) {
    const d = await a.emTenant(tenantId, async (tx) => {
      const t = await tx.selectFrom("titulo_receber").select(["cliente_id", "loja_id", "valor", "vencimento", "parcela", "parcelas", "boleto_linha", "boleto_url"]).where("tenant_id", "=", tenantId).where("id", "=", tituloId).executeTakeFirstOrThrow();
      const cl = await tx.selectFrom("cliente").select(["nome", "email", "telefone"]).where("id", "=", t.cliente_id).executeTakeFirst();
      const lj = await tx.selectFrom("loja").select("nome").where("id", "=", t.loja_id).executeTakeFirst();
      const pdf = await tx.selectFrom("boleto_pdf").select("pdf").where("tenant_id", "=", tenantId).where("titulo_id", "=", tituloId).orderBy("momento", "desc").executeTakeFirst();
      return { t, cl, loja: lj?.nome ?? "Sua loja", pdf: pdf?.pdf ?? null };
    });
    if (!d.t.boleto_linha) return { email: false, whatsapp: false };
    const venc = d.t.vencimento.split("-").reverse().join("/");
    const texto = `${d.loja}: boleto de ${reais(d.t.valor)} (parcela ${d.t.parcela} de ${d.t.parcelas}), vencimento ${venc}.\nLinha digitável: ${d.t.boleto_linha}${d.t.boleto_url ? `\n${d.t.boleto_url}` : ""}`;
    let email = false;
    if (emailValido(d.cl?.email)) {
      enviarEmSegundoPlano(correio, {
        para: d.cl!.email!.trim(),
        loja: d.loja,
        assunto: `Boleto de ${reais(d.t.valor)} - ${d.loja}`,
        titulo: "Seu boleto",
        linhas: [`Olá, ${(d.cl?.nome ?? "").split(" ")[0]}!`, `Segue o boleto de ${reais(d.t.valor)}, parcela ${d.t.parcela} de ${d.t.parcelas}, com vencimento em ${venc}.`, `Linha digitável: ${d.t.boleto_linha}`, "Você também pode pagar pelo QR Pix impresso no boleto."],
        ...(d.pdf ? { anexos: [{ nome: `boleto-${venc.replace(/\//g, "-")}.pdf`, conteudo: Buffer.from(d.pdf, "base64"), tipo: "application/pdf" }] } : {}),
      });
      email = true;
    }
    const whats = await whatsapp.avisar(tenantId, d.t.cliente_id, d.cl?.telefone ?? null, texto).catch(() => false);
    return { email, whatsapp: whats };
  }

  const lojaDoTitulo = async (s: Sessao, id: string) => {
    const t = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("titulo_receber").select(["loja_id"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).executeTakeFirst());
    if (!t) throw naoEncontrado("Título");
    if (!s.acesso.dono && !s.acesso.lojas.includes(t.loja_id)) throw naoEncontrado("Título");
    return t.loja_id;
  };

  rota("POST", "/v1/receber/titulos/:id/boleto", { tela: "contas_receber" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    await lojaDoTitulo(s, id);
    return c.json(await emitir(s.tenantId, s.usuarioId, id), 201);
  });

  rota("POST", "/v1/receber/boletos/emitir", { tela: "contas_receber" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ ids: z.array(z.uuid()).min(1).max(100) }));
    const feitos: unknown[] = [];
    const falhas: { titulo_id: string; motivo: string }[] = [];
    for (const id of e.ids) {
      try {
        await lojaDoTitulo(s, id);
        feitos.push(await emitir(s.tenantId, s.usuarioId, id));
      } catch (err) {
        falhas.push({ titulo_id: id, motivo: err instanceof Error ? err.message : "erro" });
        if (err instanceof ErroApi && err.codigo === "cota_esgotada") break;
      }
    }
    return c.json({ emitidos: feitos.length, feitos, falhas });
  });

  rota("GET", "/v1/receber/titulos/:id/boleto.pdf", { tela: "contas_receber" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    await lojaDoTitulo(s, id);
    const p = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("boleto_pdf").select("pdf").where("tenant_id", "=", s.tenantId).where("titulo_id", "=", id).orderBy("momento", "desc").executeTakeFirst());
    if (!p) throw naoEncontrado("PDF do boleto");
    return new Response(Buffer.from(p.pdf, "base64"), { headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="boleto.pdf"` } });
  });

  rota("POST", "/v1/receber/titulos/:id/boleto/enviar", { tela: "contas_receber" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    await lojaDoTitulo(s, id);
    return c.json(await mandarAoCliente(s.tenantId, id));
  });

  rota("POST", "/v1/receber/titulos/:id/boleto/cancelar", { tela: "contas_receber" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const loja = await lojaDoTitulo(s, id);
    const dirC = await a.emTenant(s.tenantId, async (tx) => {
      const t = await tx.selectFrom("titulo_receber").select(["conta_pagamento_id", "boleto_status", "boleto_ref", "status", "boleto_emitido_em"]).where("id", "=", id).executeTakeFirstOrThrow();
      return t.conta_pagamento_id ? { t, dir: await diretaDe(tx, s.tenantId, loja, t.conta_pagamento_id) } : null;
    });
    if (dirC?.dir) {
      if (dirC.t.boleto_status !== "emitido" || !dirC.t.boleto_ref) throw new ErroApi(409, "nao_emitido", "Este boleto não está emitido no banco.");
      if (dirC.t.status === "pago") throw new ErroApi(409, "ja_pago", "Este título já está pago.");
      // BB: nos primeiros 30 min o boleto está "em processamento" e o banco recusa a baixa; fica agendada (spec 95 1.5)
      const bb = dirC.dir.meta.banco === "bb";
      const emitido = dirC.t.boleto_emitido_em ?? 0;
      const agendar = async () => {
        await a.emTenant(s.tenantId, async (tx) => {
          await tx.updateTable("titulo_receber").set({ boleto_status: BAIXA_AGENDADA, atualizado_em: a.agora() }).where("id", "=", id).execute();
          await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: loja, tela: "contas_receber", acao: "cancelar_boleto", entidade: "titulo_receber", entidadeId: id, depois: { via: "direto", agendado: true } });
        });
        return c.json({ agendado: true, depois_de: Math.max(emitido + ESPERA_BB_MS, a.agora()), mensagem: "O Banco do Brasil só aceita a baixa 30 minutos depois de registrar o boleto. A baixa fica agendada e sai sozinha." }, 202);
      };
      if (bb && emitido && a.agora() - emitido < ESPERA_BB_MS) return agendar();
      try {
        await dirC.dir.prov.boleto!.cancelar(dirC.t.boleto_ref);
      } catch (err) {
        if (bb && /processamento/i.test(err instanceof Error ? err.message : "")) return agendar();
        throw new ErroApi(422, "banco_recusou", `O banco não cancelou o boleto: ${err instanceof Error ? err.message : "erro"}.`);
      }
      await a.emTenant(s.tenantId, async (tx) => {
        await tx.updateTable("titulo_receber").set({ boleto_status: "cancelado", atualizado_em: a.agora() }).where("id", "=", id).execute();
        await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: loja, tela: "contas_receber", acao: "cancelar_boleto", entidade: "titulo_receber", entidadeId: id, depois: { via: "direto" } });
      });
      return c.body(null, 204);
    }
    if (!bancoOp) throw new ErroApi(503, "sem_next", "A conexão com bancos ainda não está ligada neste servidor.");
    const prep = await a.emTenant(s.tenantId, async (tx) => {
      const t = await tx.selectFrom("titulo_receber").selectAll().where("id", "=", id).executeTakeFirstOrThrow();
      if (t.boleto_status !== "emitido" || !t.boleto_ref) throw new ErroApi(409, "nao_emitido", "Este boleto não está emitido no banco.");
      if (t.status === "pago") throw new ErroApi(409, "ja_pago", "Este título já está pago.");
      const ct = t.conta_pagamento_id ? await contaPorId(tx, s.tenantId, t.conta_pagamento_id) : await contaBoletoDa(tx, s.tenantId, loja);
      if (!ct?.meta.boleto) throw new ErroApi(409, "sem_boleto", "A conta do banco deste boleto não está mais conectada.");
      const ced = await cedenteDe(tx, s.tenantId, loja, ct);
      return { t, ct, ini: montarIniBoleto({ ...ced, titulos: [{ numeroDocumento: id.slice(-6), seuNumero: id.replace(/-/g, "").slice(-15), nossoNumero: t.boleto_ref, valor: t.valor, vencimento: t.vencimento, emissao: hoje(), sacado: { nome: "", documento: "", logradouro: "", numero: "", bairro: "", cidade: "", uf: "", cep: "" } }] }) };
    });
    try {
      await enviarBoleto(bancoOp.next, prep.ct.cliente, 2, prep.ini);
    } catch (err) {
      throw new ErroApi(422, "banco_recusou", `O banco não cancelou o boleto: ${err instanceof Error ? err.message : "erro"}.`);
    }
    await a.emTenant(s.tenantId, async (tx) => {
      await tx.updateTable("titulo_receber").set({ boleto_status: "cancelado", atualizado_em: a.agora() }).where("id", "=", id).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: loja, tela: "contas_receber", acao: "cancelar_boleto", entidade: "titulo_receber", entidadeId: id, depois: null });
    });
    return c.body(null, 204);
  });

  /** Altera o boleto no banco (spec 81 item 59): novo vencimento e/ou valor (operação 1 do EnviarBoleto); o título acompanha. */
  rota("POST", "/v1/receber/titulos/:id/boleto/alterar", { tela: "contas_receber" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const loja = await lojaDoTitulo(s, id);
    const ehDireto = await a.emTenant(s.tenantId, async (tx) => {
      const t = await tx.selectFrom("titulo_receber").select("conta_pagamento_id").where("id", "=", id).executeTakeFirstOrThrow();
      return !!(t.conta_pagamento_id && (await diretaDe(tx, s.tenantId, loja, t.conta_pagamento_id)));
    });
    if (ehDireto) throw new ErroApi(422, "alterar_direto", "Pela conexão direta o boleto não é alterado: cancele este e emita outro com o vencimento ou o valor novo.");
    if (!bancoOp) throw new ErroApi(503, "sem_next", "A conexão com bancos ainda não está ligada neste servidor.");
    const e = await corpo(c, z.object({ vencimento: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), valor: z.number().int().min(1).optional() }));
    if (!e.vencimento && !e.valor) throw new ErroApi(422, "nada_a_alterar", "Informe o novo vencimento ou o novo valor.");
    if (e.vencimento && e.vencimento < hoje()) throw new ErroApi(422, "vencimento_passado", "O novo vencimento não pode ser antes de hoje.");
    const prep = await a.emTenant(s.tenantId, async (tx) => {
      const t = await tx.selectFrom("titulo_receber").selectAll().where("id", "=", id).executeTakeFirstOrThrow();
      if (t.boleto_status !== "emitido" || !t.boleto_ref) throw new ErroApi(409, "nao_emitido", "Este boleto não está emitido no banco.");
      if (t.status === "pago") throw new ErroApi(409, "ja_pago", "Este título já está pago.");
      const ct = t.conta_pagamento_id ? await contaPorId(tx, s.tenantId, t.conta_pagamento_id) : await contaBoletoDa(tx, s.tenantId, loja);
      if (!ct?.meta.boleto) throw new ErroApi(409, "sem_boleto", "A conta do banco deste boleto não está mais conectada.");
      const ced = await cedenteDe(tx, s.tenantId, loja, ct);
      const venc = e.vencimento ?? t.vencimento;
      const valor = e.valor ?? t.valor;
      return { t, ct, venc, valor, ini: montarIniBoleto({ ...ced, titulos: [{ numeroDocumento: id.slice(-6), seuNumero: id.replace(/-/g, "").slice(-15), nossoNumero: t.boleto_ref, valor, vencimento: venc, emissao: hoje(), sacado: { nome: "", documento: "", logradouro: "", numero: "", bairro: "", cidade: "", uf: "", cep: "" } }] }) };
    });
    try {
      await enviarBoleto(bancoOp.next, prep.ct.cliente, 1, prep.ini);
    } catch (err) {
      throw new ErroApi(422, "banco_recusou", `O banco não alterou o boleto: ${err instanceof Error ? err.message : "erro"}.`);
    }
    await a.emTenant(s.tenantId, async (tx) => {
      await tx.updateTable("titulo_receber").set({ vencimento: prep.venc, valor: prep.valor, atualizado_em: a.agora() }).where("id", "=", id).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: loja, tela: "contas_receber", acao: "alterar_boleto", entidade: "titulo_receber", entidadeId: id, antes: { vencimento: prep.t.vencimento, valor: prep.t.valor }, depois: { vencimento: prep.venc, valor: prep.valor } });
    });
    return c.json({ id, vencimento: prep.venc, valor: prep.valor });
  });

  /** Baixa um título pago no banco (valor pago e data de crédito do banco). Idempotente. */
  async function baixarPago(tx: Tx, tenantId: string, t: { id: string; cliente_id: string; loja_id: string; status: string }, valorPago: number) {
    if (t.status === "pago") return false;
    const saldo = await tx.selectFrom("titulo_receber").select(["id", "loja_id", "cliente_id", "origem_id", "parcela", "parcelas", "vencimento", "valor", "status", "forma", "boleto_status"]).where("id", "=", t.id).executeTakeFirstOrThrow();
    const pagoAntes = await tx.selectFrom("baixa").select((x) => x.fn.sum<number>("valor").as("v")).where("tenant_id", "=", tenantId).where("titulo_id", "=", t.id).executeTakeFirst();
    const restante = saldo.valor - Number(pagoAntes?.v ?? 0);
    if (restante <= 0) return false;
    const dono = await tx.selectFrom("usuario").select("id").where("tenant_id", "=", tenantId).where("dono", "=", 1).where("apagado_em", "is", null).executeTakeFirstOrThrow();
    await baixarTitulos(a, tx, { tenantId, usuarioId: dono.id, clienteId: t.cliente_id, abertos: [{ ...saldo, saldo: restante }] as never, valor: Math.max(valorPago, 1), forma: "boleto", cobrarEncargos: false, sessaoId: null, hoje: hoje() });
    await tx.updateTable("titulo_receber").set({ boleto_status: "pago", atualizado_em: a.agora() }).where("id", "=", t.id).execute();
    if (valorPago && valorPago !== restante) await auditar(a, tx, { tenantId, usuarioId: dono.id, lojaId: t.loja_id, tela: "contas_receber", acao: valorPago < restante ? "boleto_pago_a_menor" : "boleto_pago_a_maior", entidade: "titulo_receber", entidadeId: t.id, depois: { esperado: restante, pago: valorPago } });
    return true;
  }

  rota("POST", "/v1/receber/titulos/:id/boleto/atualizar", { tela: "contas_receber" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const loja = await lojaDoTitulo(s, id);
    const dirA = await a.emTenant(s.tenantId, async (tx) => {
      const t = await tx.selectFrom("titulo_receber").selectAll().where("id", "=", id).executeTakeFirstOrThrow();
      return t.conta_pagamento_id && t.boleto_ref ? { t, dir: await diretaDe(tx, s.tenantId, loja, t.conta_pagamento_id) } : null;
    });
    if (dirA?.dir) {
      const q = await dirA.dir.prov.boleto!.consultar(dirA.t.boleto_ref!).catch((err: unknown) => {
        throw new ErroApi(422, "banco_recusou", `O banco não respondeu: ${err instanceof Error ? err.message : "erro"}.`);
      });
      const baixou = q.status === "pago" ? await a.emTenant(s.tenantId, (tx) => baixarPago(tx, s.tenantId, dirA.t, q.valorPago ?? dirA.t.valor)) : false;
      if (q.status === "cancelado") await a.emTenant(s.tenantId, (tx) => tx.updateTable("titulo_receber").set({ boleto_status: "cancelado", atualizado_em: a.agora() }).where("id", "=", id).where("status", "=", "aberto").execute());
      return c.json({ pago: q.status === "pago", baixou, valor_pago: q.valorPago ?? 0, data_credito: q.pagoEm, estado: q.status });
    }
    if (!bancoOp) throw new ErroApi(503, "sem_next", "A conexão com bancos ainda não está ligada neste servidor.");
    const prep = await a.emTenant(s.tenantId, async (tx) => {
      const t = await tx.selectFrom("titulo_receber").selectAll().where("id", "=", id).executeTakeFirstOrThrow();
      if (!t.boleto_ref) throw new ErroApi(409, "nao_emitido", "Este boleto ainda não foi emitido.");
      const ct = t.conta_pagamento_id ? await contaPorId(tx, s.tenantId, t.conta_pagamento_id) : await contaBoletoDa(tx, s.tenantId, loja);
      if (!ct) throw new ErroApi(409, "sem_boleto", "A conta do banco deste boleto não está mais conectada.");
      return { t, ct };
    });
    const ret = await consultarBoleto(bancoOp.next, prep.ct.cliente, { nossoNumero: prep.t.boleto_ref!, data: new Date(prep.t.boleto_emitido_em ?? a.agora()).toISOString().slice(0, 10), numeroBanco: Number(prep.ct.banco.codigo) }).catch((err: unknown) => {
      throw new ErroApi(422, "banco_recusou", `O banco não respondeu: ${err instanceof Error ? err.message : "erro"}.`);
    });
    const r = titulosDoRetorno(lerIni(ret as never))[0];
    const baixou = r?.pago ? await a.emTenant(s.tenantId, (tx) => baixarPago(tx, s.tenantId, prep.t, r.valorPago)) : false;
    return c.json({ pago: !!r?.pago, baixou, valor_pago: r?.valorPago ?? 0, data_credito: r?.dataCredito ?? null, estado: r?.estado ?? "" });
  });

  return {
    /** A cada 5 min: emite os boletos "a emitir" das lojas com boleto configurado (faturar pedido, venda a prazo). */
    async emitirPendentes() {
      if (!bancoOp && !bancoDireto) return 0;
      const desde = a.agora() - 7 * 86_400_000;
      const ts = await a.semTenant((tx) => tx.selectFrom("tenant").select("id").where("ativo", "=", 1).execute());
      let n = 0;
      for (const t of ts) {
        const pend = await a
          .emTenant(t.id, (tx) => tx.selectFrom("titulo_receber").select(["id", "loja_id"]).where("tenant_id", "=", t.id).where("forma", "=", "boleto").where("boleto_status", "=", "a_emitir").where("status", "=", "aberto").where("momento", ">=", desde).limit(50).execute())
          .catch(() => []);
        if (!pend.length) continue;
        const dono = await a.emTenant(t.id, (tx) => tx.selectFrom("usuario").select("id").where("tenant_id", "=", t.id).where("dono", "=", 1).executeTakeFirst());
        for (const p of pend) {
          const temConta = await a.emTenant(t.id, async (tx) => !!(await contaBoletoDa(tx, t.id, p.loja_id))?.meta.boleto || !!(await diretaDe(tx, t.id, p.loja_id))).catch(() => false);
          if (!temConta) continue;
          await emitir(t.id, dono?.id ?? "", p.id).then(() => n++).catch(() => undefined);
        }
      }
      return n;
    },
    /** Baixas agendadas (BB, regra dos 30 min): a cada 5 min tenta a baixa dos que já passaram do prazo. */
    async baixasAgendadas() {
      if (!bancoDireto) return 0;
      const ts = await a.semTenant((tx) => tx.selectFrom("tenant").select("id").where("ativo", "=", 1).execute());
      let n = 0;
      for (const t of ts) {
        const lista = await a
          .emTenant(t.id, (tx) => tx.selectFrom("titulo_receber").select(["id", "cliente_id", "loja_id", "status", "valor", "boleto_ref", "conta_pagamento_id", "boleto_emitido_em"]).where("tenant_id", "=", t.id).where("boleto_status", "=", BAIXA_AGENDADA).limit(200).execute())
          .catch(() => []);
        for (const tit of lista) {
          if (a.agora() - (tit.boleto_emitido_em ?? 0) < ESPERA_BB_MS || !tit.boleto_ref) continue;
          n += await a
            .emTenant(t.id, async (tx) => {
              const dir = await diretaDe(tx, t.id, tit.loja_id, tit.conta_pagamento_id);
              if (!dir) return 0;
              // pagou antes da baixa: vale o pagamento, não cancela
              const q = await dir.prov.boleto!.consultar(tit.boleto_ref!).catch(() => null);
              if (q?.status === "pago") {
                await tx.updateTable("titulo_receber").set({ boleto_status: "emitido", atualizado_em: a.agora() }).where("id", "=", tit.id).execute();
                await baixarPago(tx, t.id, tit, q.valorPago ?? tit.valor);
                return 0;
              }
              if (q?.status !== "cancelado") await dir.prov.boleto!.cancelar(tit.boleto_ref!);
              await tx.updateTable("titulo_receber").set({ boleto_status: "cancelado", atualizado_em: a.agora() }).where("id", "=", tit.id).execute();
              return 1;
            })
            .catch(() => 0); // ainda em processamento ou banco fora: tenta na próxima volta
        }
      }
      return n;
    },
    /** 10h, 14h, 18h e 22h: lista os boletos pagos de ontem e hoje em cada conta e dá baixa (consulta não gasta cota). */
    async baixarPagos() {
      if (!bancoOp && !bancoDireto) return 0;
      const ts = await a.semTenant((tx) => tx.selectFrom("tenant").select("id").where("ativo", "=", 1).execute());
      let n = 0;
      // conexão direta (spec 95): consulta cada boleto em aberto emitido por ela (o banco não lista "pagos do dia" igual para todos)
      if (bancoDireto) {
        for (const t of ts) {
          const abertos = await a
            .emTenant(t.id, (tx) => tx.selectFrom("titulo_receber as tr").innerJoin("conta_pagamento as cp", "cp.id", "tr.conta_pagamento_id").select(["tr.id", "tr.cliente_id", "tr.loja_id", "tr.status", "tr.valor", "tr.boleto_ref", "tr.conta_pagamento_id"]).where("tr.tenant_id", "=", t.id).where("tr.boleto_status", "=", "emitido").where("tr.status", "=", "aberto").where("cp.provedor", "=", PROVEDOR_DIRETO).limit(300).execute())
            .catch(() => []);
          for (const tit of abertos) {
            n += await a
              .emTenant(t.id, async (tx) => {
                const dir = await diretaDe(tx, t.id, tit.loja_id, tit.conta_pagamento_id);
                if (!dir || !tit.boleto_ref) return 0;
                const q = await dir.prov.boleto!.consultar(tit.boleto_ref).catch(() => null);
                if (q?.status === "cancelado") await tx.updateTable("titulo_receber").set({ boleto_status: "cancelado", atualizado_em: a.agora() }).where("id", "=", tit.id).execute();
                return q?.status === "pago" && (await baixarPago(tx, t.id, tit, q.valorPago ?? tit.valor)) ? 1 : 0;
              })
              .catch(() => 0);
          }
        }
      }
      if (!bancoOp) return n;
      const ate = hoje();
      const de = new Date(Date.parse(`${ate}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
      for (const t of ts) {
        const contas = await a
          .emTenant(t.id, (tx) => tx.selectFrom("conta_pagamento").select("id").where("tenant_id", "=", t.id).where("provedor", "=", "next").where("apagado_em", "is", null).execute())
          .catch(() => []);
        for (const k of contas) {
          const ct = await a.emTenant(t.id, (tx) => contaPorId(tx, t.id, k.id)).catch(() => null);
          if (!ct?.meta.boleto) continue;
          if (ct.banco.tipoCobranca === null) continue;
          // cada banco tem a sua regra de consulta (spec 81 item 58): situação aceita e tamanho do período
          for (const p of consultasDeBaixa(ct.banco.id, de, ate)) {
            const ret = await boletosPagos(bancoOp.next, ct.cliente, { numeroBanco: Number(ct.banco.codigo), de: p.de, ate: p.ate, situacao: p.situacao }).catch(() => null);
            if (!ret) continue;
            for (const r of titulosDoRetorno(lerIni(ret as never)).filter((x) => x.pago && x.nossoNumero)) {
              n += await a
                .emTenant(t.id, async (tx) => {
                  const tit = await tx.selectFrom("titulo_receber").select(["id", "cliente_id", "loja_id", "status"]).where("tenant_id", "=", t.id).where("boleto_ref", "=", r.nossoNumero).executeTakeFirst();
                  return tit && (await baixarPago(tx, t.id, tit, r.valorPago)) ? 1 : 0;
                })
                .catch(() => 0);
            }
          }
        }
      }
      return n;
    },
    bancosComBoleto: BANCOS.map((b) => b.id),
  };
}
