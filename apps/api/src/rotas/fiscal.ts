import { exigirTela, hojeEm, uuidv7, type Forma } from "@caixai/core";
import { buscarApelido } from "../servicos/ncmApelido.js";
import { sql } from "kysely";
import type { Tx } from "@caixai/db";
import {
  assinarXml,
  autorizar,
  consultarProtocolo,
  confirmarAutorizada,
  diasParaVencer,
  digestDaNota,
  enviarEvento,
  inutilizar,
  ErroFiscal,
  ErroNota,
  gerarDanfePdf, gerarDanfcePdf,
  gerarDanfsePdf,
  enviarDpsComRepeticao,
  consultarAliquotaIss,
  consultarDfeNfse,
  resumoNfse,
  consultarConvenio,
  type TransporteGet,
  enviarEventoNfse,
  gerarCancelamentoNfse,
  gerarDps,
  type TransporteRest,
  valorTag,
  statusServico,
  AUTORIZADORES,
  CRT,
  ibscbsRegular,
  conferirTipoRegime,
  type TipoRegimeIbsCbs,
  ErroReforma,
  aliquotasReforma,
  anoReforma,
  gerarEfd,
  gerarSintegra,
  lerNotaCompra,
  type DocumentoEfd,
  gerarNota,
  inserirSupl,
  lerPfx,
  montarQrCode,
  sortearCNF,
  ErroCertificado,
  type DadosNota,
  type Endereco,
  type PagamentoNota,
  type PerfilTributario,
  type Regime,
  type Transporte,
  corpoSincCte,
  envelopeCte,
  ErroCte,
  ErroChave,
  transporteHttps,
  eventoCancelamentoCte,
  lerRetornoCte,
  montarCte,
  urlCte,
  type DadosCte,
  distribuicaoPorNsu,
  manifestar,
} from "@caixai/fiscal";
import { z } from "zod";
import type { Context } from "hono";
import type { Contexto, Env, Sessao } from "../contexto.js";
import { ErroApi, naoEncontrado } from "../erros.js";
import { cifrar, decifrar } from "../servicos/cofre.js";
import { auditar } from "../servicos/empresa.js";
import { filtroBusca, palavrasDe } from "../servicos/busca.js";
import { buscarNcm, ncmPorCodigo, vigenciaNcm } from "../servicos/ncm.js";
import { cestsDoNcm } from "../servicos/cest.js";
import { travarSequencia } from "../servicos/trava.js";
import { buscarCclass, cclassExiste, fonteReforma, sugestaoReforma } from "../servicos/reforma.js";
import { transporteAdnDemo, transporteDemo, transporteNfseDemo } from "../servicos/sefazDemo.js";
import { modeloDaChave, modelosDoRamo, nomeDaChave, RAMOS_CATALOGO, sugerirChave, type RamoCatalogo } from "../servicos/catalogoModelos.js";

/** Responsável técnico (infRespTec): a Rangel Tech, que desenvolve o Gesthor. Vários estados recusam a NF-e sem ele. */
const RESP_TEC_PADRAO = { cnpj: "65505647000110", contato: "Rangel Tech", email: "comercial@rangeltech.net", fone: "6299671998" };


/** Falha de conexão com o Ambiente Nacional em linguagem de quem usa (o texto técnico do OpenSSL não ajuda ninguém). */
export function motivoAdn(err: unknown): string {
  const m = err instanceof Error ? err.message : String(err);
  if (/handshake|alert number 4\d|certificate|unknown ca|bad certificate/i.test(m)) return "o Ambiente Nacional recusou o certificado digital da loja. Confira se é o e-CNPJ A1 da empresa e se está dentro da validade.";
  if (/não respondeu|timeout|ETIMEDOUT|ECONNRESET|ENOTFOUND|EAI_AGAIN/i.test(m)) return "o Ambiente Nacional não respondeu. Tente de novo em alguns minutos.";
  return m.replace(/^falha de conexão com o ADN:\s*/i, "").slice(0, 200);
}
export interface OpcoesFiscal {
  /** 32 bytes que cifram certificado, senha e CSC no banco (variável CAIXAI_CHAVE_FISCAL). */
  chave: Uint8Array;
  /** Troca o HTTPS da SEFAZ (testes). */
  transporte?: Transporte;
  /** Troca o HTTPS da Sefin Nacional da NFS-e (testes). */
  transporteNfse?: TransporteRest;
  /** Troca o HTTPS das consultas ao ADN (parâmetros municipais) (testes). */
  transporteAdn?: TransporteGet;
  /** Ambiente das empresas novas: 1 produção (a nuvem usa este), 2 homologação (padrão dos testes). Quem já configurou não muda. */
  ambientePadrao?: 1 | 2;
}

/** Kit de contingência guardado no computador do caixa (cópia do certificado e do CSC, série só deste terminal). */
export interface KitContingencia {
  loja_id: string;
  serie: number;
  proximo: number;
  pfx: string;
  senha: string;
  csc_id: string;
  csc: string;
  validade: number | null;
  config: { ambiente: number; razao_social: string | null; resp_tec_json: string | null; reforma_json: string | null; tp_regime_ibscbs: number | null };
}
export interface OpcoesContingencia {
  kit: () => KitContingencia | null;
}

const REGIMES = ["mei", "simples", "simples_excesso", "presumido", "real"] as const;
const TPAG: Record<Forma, PagamentoNota["tPag"]> = { dinheiro: "01", pix: "17", cartao_credito: "03", cartao_debito: "04", crediario: "05", boleto: "15", outro: "99", vale_refeicao: "11", vale_alimentacao: "10", cheque: "02", vale_troca: "05" };

const EsquemaPerfil = z.object({
  icms: z.enum(["tributado", "reducao", "st_anterior", "substituto", "isento", "nao_tributado", "imune", "suspenso"]),
  aliq_icms_bp: z.number().int().min(0).max(10000).optional(),
  aliq_icms_inter_bp: z.number().int().min(0).max(10000).optional(),
  reducao_bc_bp: z.number().int().min(0).max(10000).optional(),
  cbenef: z.string().trim().toUpperCase().regex(/^[A-Z]{2}[0-9A-Z]{6,8}$/, "cBenef tem a sigla da UF e 6 a 8 caracteres (ex.: GO821005).").optional(),
  credito_sn_bp: z.number().int().min(0).max(10000).optional(),
  mva_bp: z.number().int().min(0).max(100000).optional(),
  aliq_icms_st_bp: z.number().int().min(0).max(10000).optional(),
  aliq_ipi_bp: z.number().int().min(0).max(10000).optional(),
  pis_cofins: z.enum(["tributado", "monofasico", "aliquota_zero", "isento"]),
  producao_propria: z.boolean().optional(),
  aprox_federal_bp: z.number().int().min(0).max(10000).optional(),
  aprox_estadual_bp: z.number().int().min(0).max(10000).optional(),
  origem: z.number().int().min(0).max(8).optional(),
  cst_ibscbs: z.string().regex(/^\d{3}$/, "CST do IBS/CBS tem 3 números.").optional(),
  cclass_trib: z.string().regex(/^\d{6}$/, "cClassTrib tem 6 números.").refine((v) => !!cclassExiste(v), "Esse cClassTrib não está na tabela oficial vigente.").optional(),
  reducao_ibscbs_bp: z.number().int().min(0).max(10000).optional(),
});

const EsquemaEndereco = z.object({
  logradouro: z.string().trim().min(2).max(60),
  numero: z.string().trim().min(1).max(60),
  complemento: z.string().trim().max(60).nullable().optional(),
  bairro: z.string().trim().min(2).max(60),
  cMun: z.string().regex(/^\d{7}$/, "Código do município (IBGE) tem 7 números."),
  municipio: z.string().trim().min(2).max(60),
  uf: z.string().regex(/^[A-Z]{2}$/),
  cep: z.string().regex(/^\d{5}-?\d{3}$/),
  fone: z.string().max(20).nullable().optional(),
});

/** Data e hora de Brasília no formato da NF-e (2026-11-26T16:50:00-03:00). */
export function dhBrasilia(ms: number): string {
  return new Date(ms - 3 * 3600_000).toISOString().slice(0, 19) + "-03:00";
}

function lojaDe(s: Sessao, pedida: string | undefined, tela: "notas" | "pdv"): string {
  const l = pedida ?? (s.acesso.lojas.length === 1 ? s.acesso.lojas[0] : undefined);
  if (!l) throw new ErroApi(422, "escolher_loja", "Escolha a loja.");
  exigirTela(s.acesso, tela, l);
  return l;
}

export function registrarFiscal({ a, rota, corpo, idDaRota, assinatura, ganchos }: Contexto, f: OpcoesFiscal | null, contingencia: OpcoesContingencia | null = null) {
  const exigirFiscal = () => {
    if (!f) throw new ErroApi(503, "fiscal_desligado", "Emissão de nota não está ligada neste servidor.");
    return f;
  };
  /** Empresa de demonstração (spec 73 §4): mesma configuração, mas SEFAZ e Sefin simuladas (nada vai ao fisco). */
  async function fiscalDo(tenantId: string): Promise<OpcoesFiscal> {
    const fs = exigirFiscal();
    const t = await a.semTenant((tx) => tx.selectFrom("tenant").select("demonstracao").where("id", "=", tenantId).executeTakeFirst());
    return t?.demonstracao === 1 ? { ...fs, transporte: transporteDemo, transporteNfse: transporteNfseDemo, transporteAdn: transporteAdnDemo } : fs;
  }

  async function configDaLoja(tx: Tx, tenantId: string, loja: string) {
    return tx.selectFrom("config_fiscal").selectAll().where("tenant_id", "=", tenantId).where("loja_id", "=", loja).where("apagado_em", "is", null).executeTakeFirst();
  }

  // ================= configuração da loja =================
  rota("GET", "/v1/fiscal/config", { tela: "notas" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDe(s, c.req.query("loja"), "notas");
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const l = await tx.selectFrom("loja").select(["cnpj", "ie", "regime", "endereco_json", "nome"]).where("tenant_id", "=", s.tenantId).where("id", "=", loja).executeTakeFirst();
      const cf = await configDaLoja(tx, s.tenantId, loja);
      return { l, cf };
    });
    if (!r.l) throw naoEncontrado("Loja");
    const cf = r.cf;
    return c.json({
      loja,
      cnpj: r.l.cnpj,
      ie: r.l.ie,
      regime: r.l.regime,
      endereco: r.l.endereco_json ? JSON.parse(r.l.endereco_json) : null,
      razao_social: cf?.razao_social ?? null,
      ambiente: cf?.ambiente ?? f?.ambientePadrao ?? 2,
      serie_nfce: cf?.serie_nfce ?? 1,
      proximo_nfce: cf?.proximo_nfce ?? 1,
      serie_nfe: cf?.serie_nfe ?? 1,
      proximo_nfe: cf?.proximo_nfe ?? 1,
      csc_id: cf?.csc_id ?? null,
      tem_csc: !!cf?.csc_cifrado,
      contador: cf?.contador_json ? JSON.parse(cf.contador_json) : null,
      reforma: cf?.reforma_json ? JSON.parse(cf.reforma_json) : null,
      tp_regime_ibscbs: cf?.tp_regime_ibscbs ?? null,
      nfse: { ambiente: cf?.ambiente_nfse ?? f?.ambientePadrao ?? 2, im: cf?.im ?? null, serie_dps: cf?.serie_dps ?? 1, proximo_dps: cf?.proximo_dps ?? 1, ctribnac_padrao: cf?.ctribnac_padrao ?? null, cnbs_padrao: cf?.cnbs_padrao ?? null, aliq_iss_bp: cf?.aliq_iss_bp ?? null, ptottribsn_bp: cf?.ptottribsn_bp ?? null },
      reforma_ano: anoReforma(new Date(a.agora()).getUTCFullYear()),
      certificado: cf?.certificado_cifrado
        ? { titular: cf.certificado_titular, validade: cf.certificado_validade, dias_para_vencer: diasParaVencer({ validoAte: new Date(cf.certificado_validade ?? 0) }, new Date(a.agora())) }
        : null,
    });
  });

  rota("PUT", "/v1/fiscal/config", { tela: "config_fiscal" }, async (c) => {
    const s = c.get("sessao");
    const fs = await fiscalDo(c.get("sessao").tenantId);
    const e = await corpo(
      c,
      z.object({
        loja: z.uuid().optional(),
        cnpj: z.string().regex(/^\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}$/, "CNPJ inválido."),
        ie: z.string().trim().max(20),
        regime: z.enum(REGIMES),
        razao_social: z.string().trim().min(2).max(60),
        endereco: EsquemaEndereco,
        // só mudam quando enviados: salvar outro campo nunca tira a loja de produção nem apaga o CSC
        ambiente: z.union([z.literal(1), z.literal(2)]).optional(),
        /** Ambiente da NFS-e, independente (só muda quando enviado). */
        ambiente_nfse: z.union([z.literal(1), z.literal(2)]).optional(),
        // série e numeração só mudam quando enviadas (salvar outro campo nunca volta a numeração)
        serie_nfce: z.number().int().min(0).max(889).optional(),
        proximo_nfce: z.number().int().min(1).max(999_999_999).optional(),
        serie_nfe: z.number().int().min(0).max(889).optional(),
        proximo_nfe: z.number().int().min(1).max(999_999_999).optional(),
        csc_id: z.string().regex(/^\d{1,6}$/).nullable().optional(),
        csc: z.string().trim().min(16).max(36).optional(),
        /** Contador responsável (registro 0100 do SPED). */
        /** Alíquotas de IBS/CBS por ano para anos ainda sem publicação oficial (o contador informa). */
        /** tpRegimeIBSCBS (NT 2026.005): 1 Simples optante pelo regime regular; 2 a 4 regime normal com opção pendente. */
        tp_regime_ibscbs: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).nullable().optional(),
        reforma: z.record(z.string().regex(/^20\d{2}$/), z.object({ cbs_bp: z.number().int().min(0).max(5000), ibs_uf_bp: z.number().int().min(0).max(5000), ibs_mun_bp: z.number().int().min(0).max(5000) })).nullable().optional(),
        // NFS-e (só mudam quando enviados)
        im: z.string().trim().max(15).nullable().optional(),
        serie_dps: z.number().int().min(1).max(89999).optional(),
        proximo_dps: z.number().int().min(1).max(999_999_999).optional(),
        ctribnac_padrao: z.string().regex(/^\d{6}$/, "Código de tributação nacional tem 6 números.").nullable().optional(),
        cnbs_padrao: z.string().regex(/^\d{9}$/, "NBS tem 9 números.").nullable().optional(),
        aliq_iss_bp: z.number().int().min(0).max(1000).nullable().optional(),
        ptottribsn_bp: z.number().int().min(0).max(9999).nullable().optional(),
        contador: z.object({ nome: z.string().trim().min(2).max(100), cpf: z.string().regex(/^\d{3}\.?\d{3}\.?\d{3}-?\d{2}$/), crc: z.string().trim().min(3).max(20), email: z.string().email().nullable().optional(), fone: z.string().max(20).nullable().optional() }).nullable().optional(),
      }),
    );
    const loja = lojaDe(s, e.loja, "notas");
    const erroTp = conferirTipoRegime(e.regime as Regime, e.tp_regime_ibscbs ?? null);
    if (erroTp) throw new ErroApi(422, "tipo_regime_invalido", erroTp);
    // produção só com quem é dono: é a nota de verdade
    if ((e.ambiente === 1 || e.ambiente_nfse === 1) && !s.acesso.dono) throw new ErroApi(403, "so_dono", "Só o dono liga a emissão em produção.");
    await a.emTenant(s.tenantId, async (tx) => {
      const ctl = a.controle();
      await tx
        .updateTable("loja")
        .set({ cnpj: e.cnpj.replace(/\D/g, ""), ie: e.ie.replace(/\D/g, "") || null, regime: e.regime, endereco_json: JSON.stringify(e.endereco), atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc })
        .where("tenant_id", "=", s.tenantId)
        .where("id", "=", loja)
        .execute();
      const atual = await configDaLoja(tx, s.tenantId, loja);
      // numeração nunca volta para um número já usado na série
      for (const [modelo, serieK, proxK] of [[65, "serie_nfce", "proximo_nfce"], [55, "serie_nfe", "proximo_nfe"]] as const) {
        const prox = e[proxK];
        if (prox === undefined) continue;
        const serie = e[serieK] ?? atual?.[serieK] ?? 1;
        const maior = await tx.selectFrom("nota_fiscal").select((eb) => eb.fn.max("numero").as("m")).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("modelo", "=", modelo).where("serie", "=", serie).executeTakeFirst();
        const ultimo = Number(maior?.m ?? 0);
        if (prox <= ultimo) throw new ErroApi(422, "numeracao_usada", `O número ${prox} da série ${serie} já foi usado (último: ${ultimo}). Use ${ultimo + 1} ou mais.`);
      }
      const dados = {
        ...(e.ambiente !== undefined ? { ambiente: e.ambiente } : {}),
        razao_social: e.razao_social,
        ...(e.serie_nfce !== undefined ? { serie_nfce: e.serie_nfce } : {}),
        ...(e.proximo_nfce !== undefined ? { proximo_nfce: e.proximo_nfce } : {}),
        ...(e.serie_nfe !== undefined ? { serie_nfe: e.serie_nfe } : {}),
        ...(e.proximo_nfe !== undefined ? { proximo_nfe: e.proximo_nfe } : {}),
        ...(e.csc_id !== undefined ? { csc_id: e.csc_id } : {}),
        ...(e.csc ?{ csc_cifrado: cifrar(fs.chave, e.csc) } : {}),
        ...(e.contador !== undefined ? { contador_json: e.contador ? JSON.stringify(e.contador) : null } : {}),
        ...(e.reforma !== undefined ? { reforma_json: e.reforma ? JSON.stringify(e.reforma) : null } : {}),
        ...(e.tp_regime_ibscbs !== undefined ? { tp_regime_ibscbs: e.tp_regime_ibscbs } : {}),
        ...(e.ambiente_nfse !== undefined ? { ambiente_nfse: e.ambiente_nfse } : {}),
        ...Object.fromEntries((["im", "serie_dps", "proximo_dps", "ctribnac_padrao", "cnbs_padrao", "aliq_iss_bp", "ptottribsn_bp"] as const).filter((k) => e[k] !== undefined).map((k) => [k, e[k]])),
      };
      if (atual) {
        await tx.updateTable("config_fiscal").set({ ...dados, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", atual.id).execute();
      } else {
        await tx
          .insertInto("config_fiscal")
          .values({ id: uuidv7(), tenant_id: s.tenantId, loja_id: loja, ambiente: s.acesso.dono ? (fs.ambientePadrao ?? 2) : 2, csc_id: null, serie_nfce: 1, proximo_nfce: 1, serie_nfe: 1, proximo_nfe: 1, serie_cte: 1, proximo_cte: 1, rntrc: null, im: null, serie_dps: 1, proximo_dps: 1, ctribnac_padrao: null, cnbs_padrao: null, aliq_iss_bp: null, ptottribsn_bp: null, tp_regime_ibscbs: null, ult_nsu_nfse: 0, ambiente_nfse: s.acesso.dono ? (fs.ambientePadrao ?? 2) : 2, contador_json: null, reforma_json: null, csc_cifrado: null, certificado_cifrado: null, senha_cifrada: null, certificado_titular: null, certificado_validade: null, resp_tec_json: null, ...dados, ...ctl })
          .execute();
      }
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: loja, tela: "notas", acao: "config_fiscal", entidade: "loja", entidadeId: loja, depois: { ...e, csc: e.csc ? "***" : undefined } });
    });
    return c.json({ ok: true });
  });

  rota("POST", "/v1/fiscal/certificado", { tela: "config_fiscal" }, async (c) => {
    const s = c.get("sessao");
    const fs = await fiscalDo(c.get("sessao").tenantId);
    const e = await corpo(c, z.object({ loja: z.uuid().optional(), pfx_base64: z.string().min(100).max(200_000), senha: z.string().min(1).max(200) }));
    const loja = lojaDe(s, e.loja, "notas");
    if (!s.acesso.dono) throw new ErroApi(403, "so_dono", "Só o dono troca o certificado.");
    let cert;
    try {
      cert = lerPfx(Buffer.from(e.pfx_base64, "base64"), e.senha);
    } catch (err) {
      throw new ErroApi(422, "certificado_invalido", err instanceof ErroCertificado ? err.message.replace(/^./, (x) => x.toUpperCase()) + "." : "Certificado inválido.");
    }
    if (cert.validoAte.getTime() < a.agora()) throw new ErroApi(422, "certificado_vencido", "Esse certificado já venceu.");
    await a.emTenant(s.tenantId, async (tx) => {
      const l = await tx.selectFrom("loja").select("cnpj").where("tenant_id", "=", s.tenantId).where("id", "=", loja).executeTakeFirst();
      if (!l?.cnpj) throw new ErroApi(422, "sem_cnpj", "Preencha os dados fiscais da loja antes do certificado.");
      // e-CNPJ da matriz assina as filiais: confere a raiz (8 primeiros dígitos)
      if (cert.cnpj && cert.cnpj.slice(0, 8) !== l.cnpj.slice(0, 8)) throw new ErroApi(422, "certificado_outro_cnpj", "Esse certificado é de outra empresa.");
      const cf = await configDaLoja(tx, s.tenantId, loja);
      if (!cf) throw new ErroApi(422, "sem_config", "Preencha os dados fiscais da loja antes do certificado.");
      const ctl = a.controle();
      await tx
        .updateTable("config_fiscal")
        .set({ certificado_cifrado: cifrar(fs.chave, Buffer.from(e.pfx_base64, "base64")), senha_cifrada: cifrar(fs.chave, e.senha), certificado_titular: cert.titular, certificado_validade: cert.validoAte.getTime(), atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc })
        .where("id", "=", cf.id)
        .execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: loja, tela: "notas", acao: "certificado", entidade: "loja", entidadeId: loja, depois: { titular: cert.titular, validade: cert.validoAte.toISOString() } });
    });
    return c.json({ titular: cert.titular, cnpj: cert.cnpj, validade: cert.validoAte.getTime(), dias_para_vencer: diasParaVencer(cert, new Date(a.agora())) });
  });

  /** O caixa pergunta se emite NFC-e ao concluir a venda. */
  rota("GET", "/v1/fiscal/pronto", { tela: "pdv" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDe(s, c.req.query("loja"), "pdv");
    if (!f) return c.json({ nfce: false, motivo: "desligado" });
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const l = await tx.selectFrom("loja").select(["cnpj", "regime", "endereco_json"]).where("tenant_id", "=", s.tenantId).where("id", "=", loja).executeTakeFirst();
      const cf = await configDaLoja(tx, s.tenantId, loja);
      return { l, cf };
    });
    const nfce = !!(r.l?.cnpj && r.l.regime && r.l.endereco_json && r.cf?.certificado_cifrado && r.cf.csc_cifrado && r.cf.csc_id);
    return c.json({ nfce, ambiente: r.cf?.ambiente ?? 2 });
  });

  // ================= situação da SEFAZ (monitoramento para o lojista) =================
  /** Última consulta de status por UF/modelo/ambiente (3 min): a tela pode abrir à vontade sem martelar a SEFAZ. */
  const cacheStatus = new Map<string, { em: number; r: { cStat: string | null; xMotivo: string | null; tMed: string | null; erro: string | null } }>();
  rota("GET", "/v1/fiscal/sefaz", { tela: "notas" }, async (c) => {
    const s = c.get("sessao");
    const fs = await fiscalDo(s.tenantId);
    const loja = lojaDe(s, c.req.query("loja"), "notas");
    const prep = await a.emTenant(s.tenantId, async (tx) => {
      const l = await tx.selectFrom("loja").select(["endereco_json", "cnpj"]).where("tenant_id", "=", s.tenantId).where("id", "=", loja).executeTakeFirst();
      const cf = await configDaLoja(tx, s.tenantId, loja);
      const fila = await tx.selectFrom("nota_fiscal").select(["status", "tp_emis", "momento"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("status", "in", ["pendente", "contingencia"]).where("apagado_em", "is", null).execute();
      return { uf: (JSON.parse(l?.endereco_json ?? "{}") as Endereco).uf ?? null, cf, fila };
    });
    const ambiente = (prep.cf?.ambiente === 1 ? 1 : 2) as 1 | 2;
    const certificado = prep.cf?.certificado_validade ? { titular: prep.cf.certificado_titular, dias_para_vencer: diasParaVencer({ validoAte: new Date(prep.cf.certificado_validade) }, new Date(a.agora())) } : null;
    const consultar = async (modelo: 55 | 65) => {
      if (!prep.uf || !prep.cf?.certificado_cifrado || !prep.cf.senha_cifrada) return { situacao: "sem_certificado" as const };
      const chave = `${prep.uf}:${modelo}:${ambiente}`;
      let cache = cacheStatus.get(chave);
      if (!cache || a.agora() - cache.em > 3 * 60_000) {
        const cert = lerPfx(decifrar(fs.chave, prep.cf.certificado_cifrado), decifrar(fs.chave, prep.cf.senha_cifrada).toString("utf8"));
        const r = await statusServico({ uf: prep.uf, ambiente, cert, modelo, ...(fs.transporte ? { transporte: fs.transporte } : {}) })
          .then((x) => ({ cStat: x.cStat, xMotivo: x.xMotivo, tMed: x.tMed, erro: null }))
          .catch((e: unknown) => ({ cStat: null, xMotivo: null, tMed: null, erro: e instanceof Error ? e.message : String(e) }));
        cache = { em: a.agora(), r };
        cacheStatus.set(chave, cache);
      }
      const r = cache.r;
      // 107 em operação; 108 paralisado momentaneamente; 109 paralisado sem previsão; sem resposta = fora do ar para nós
      const situacao = r.cStat === "107" ? ("em_operacao" as const) : r.cStat === "108" || r.cStat === "109" ? ("paralisado" as const) : r.erro ? ("sem_resposta" as const) : ("instavel" as const);
      return { situacao, cStat: r.cStat, mensagem: r.xMotivo ?? r.erro, tempo_medio_s: r.tMed ? Number(r.tMed) : null, consultado_em: cache.em, autorizador: AUTORIZADORES[String(modelo) as "55" | "65"][prep.uf] ?? null };
    };
    const [nfce, nfe] = await Promise.all([consultar(65), consultar(55)]);
    const agora = a.agora();
    return c.json({
      uf: prep.uf,
      ambiente,
      nfce,
      nfe,
      certificado,
      contingencia: { aguardando: prep.fila.filter((n) => n.status === "contingencia").length, mais_antiga_horas: prep.fila.filter((n) => n.status === "contingencia").reduce((m, n) => Math.max(m, Math.floor((agora - Number(n.momento)) / 3_600_000)), 0) },
      pendentes: prep.fila.filter((n) => n.status === "pendente").length,
    });
  });

  // ================= modelos tributários =================
  /** Tabela oficial de NCM (Siscomex): busca por nome do produto ou pelo começo do código. */
  rota("GET", "/v1/fiscal/ncm", { tela: "produtos" }, async (c) => {
    const q = c.req.query("q") ?? "";
    // nomes do dia a dia (base aprendida com notas de compra e produtos) primeiro; depois a tabela oficial
    const doDia = /^[\d.\s]+$/.test(q) ? [] : await buscarApelido(a, q, 5).catch(() => []);
    const limite = Math.min(Math.max(Number(c.req.query("limite")) || 20, 1), 80);
    const oficial = buscarNcm(q, limite).filter((x) => !doDia.some((d) => d.codigo === x.codigo));
    return c.json({ vigencia: vigenciaNcm(), itens: [...doDia, ...oficial].slice(0, limite) });
  });

  /** CEST que o Convênio ICMS 142/18 prevê para o NCM (vazio = sem substituição tributária). */
  rota("GET", "/v1/fiscal/cest", { tela: "produtos" }, async (c) => c.json(cestsDoNcm(c.req.query("ncm") ?? "")));

  /** Em quais anexos da LC 214 o NCM aparece (redução de 60% ou zero) e o cClassTrib oficial de cada um. */
  rota("GET", "/v1/fiscal/reforma", { tela: "produtos" }, async (c) => c.json({ fonte: fonteReforma(), sugestoes: sugestaoReforma(c.req.query("ncm") ?? "") }));

  /** Tabela oficial de cClassTrib (busca por código ou nome). */
  rota("GET", "/v1/fiscal/cclasstrib", { tela: "produtos" }, async (c) => c.json(buscarCclass(c.req.query("q") ?? "")));

  rota("GET", "/v1/fiscal/ncm/:codigo", { tela: "produtos" }, async (c) => {
    const n = ncmPorCodigo(c.req.param("codigo") ?? "");
    if (!n) throw new ErroApi(404, "ncm_inexistente", "Esse NCM não existe na tabela vigente da Receita.");
    return c.json(n);
  });

  rota("GET", "/v1/fiscal/modelos", { tela: "produtos" }, async (c) => {
    const s = c.get("sessao");
    const [r, uso] = await a.emTenant(s.tenantId, (tx) =>
      Promise.all([
        tx.selectFrom("modelo_tributario").select(["id", "nome", "perfil_json", "padrao"]).where("tenant_id", "=", s.tenantId).where("apagado_em", "is", null).orderBy("nome").execute(),
        tx.selectFrom("produto").select(["modelo_tributario_id", (eb) => eb.fn.countAll<number>().as("n")]).where("tenant_id", "=", s.tenantId).where("apagado_em", "is", null).groupBy("modelo_tributario_id").execute(),
      ]),
    );
    const qtd = (id: string | null) => Number(uso.find((u) => u.modelo_tributario_id === id)?.n ?? 0);
    const padrao = r.find((m) => m.padrao === 1);
    // produto sem modelo usa o padrão: a contagem do padrão soma os dois e diz quantos são "sem modelo"
    return c.json(r.map((m) => ({ id: m.id, nome: m.nome, perfil: JSON.parse(m.perfil_json), padrao: m.padrao === 1, produtos: qtd(m.id) + (m.id === padrao?.id ? qtd(null) : 0), ...(m.id === padrao?.id ? { sem_modelo: qtd(null) } : {}) })));
  });

  async function gravarModelo(tx: Tx, s: Sessao, id: string, e: { nome: string; perfil: PerfilTributario & { origem?: number }; padrao: boolean }, novo: boolean) {
    const ja = await tx.selectFrom("modelo_tributario").select("id").where("tenant_id", "=", s.tenantId).where("nome", "=", e.nome).where("id", "<>", id).where("apagado_em", "is", null).executeTakeFirst();
    if (ja) throw new ErroApi(409, "modelo_existe", "Já existe um modelo com esse nome.");
    const ctl = a.controle();
    if (e.padrao) await tx.updateTable("modelo_tributario").set({ padrao: 0, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("tenant_id", "=", s.tenantId).where("padrao", "=", 1).execute();
    const dados = { nome: e.nome, perfil_json: JSON.stringify(e.perfil), padrao: e.padrao ? 1 : 0 };
    if (novo) await tx.insertInto("modelo_tributario").values({ id, tenant_id: s.tenantId, ...dados, ...ctl }).execute();
    else await tx.updateTable("modelo_tributario").set({ ...dados, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("tenant_id", "=", s.tenantId).where("id", "=", id).execute();
  }
  const EntradaModelo = z.object({ nome: z.string().trim().min(2).max(60), perfil: EsquemaPerfil, padrao: z.boolean().default(false) });

  rota("POST", "/v1/fiscal/modelos", { tela: "notas" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, EntradaModelo);
    const id = uuidv7();
    await a.emTenant(s.tenantId, (tx) => gravarModelo(tx, s, id, e as never, true));
    return c.json({ id }, 201);
  });

  /**
   * Modelo tributário para um cClassTrib da reforma (vem da sugestão pelo NCM na ficha do produto): reaproveita um
   * modelo que já tenha esse cClassTrib; senão cria um a partir do modelo padrão (mesmo ICMS/PIS/COFINS), só trocando
   * o IBS/CBS. Quem cadastra produto usa, sem precisar abrir a tela de notas.
   */
  rota("POST", "/v1/fiscal/modelos/reforma", { tela: "produtos" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ cclass_trib: z.string().regex(/^\d{6}$/), titulo: z.string().trim().max(40).optional() }));
    const cc = cclassExiste(e.cclass_trib);
    if (!cc) throw new ErroApi(422, "cclass_inexistente", "Esse cClassTrib não está na tabela oficial vigente.");
    const [cst, , , redIbs, redCbs] = cc;
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const modelos = await tx.selectFrom("modelo_tributario").select(["id", "nome", "perfil_json", "padrao"]).where("tenant_id", "=", s.tenantId).where("apagado_em", "is", null).execute();
      const ja = modelos.find((m) => (JSON.parse(m.perfil_json) as { cclass_trib?: string }).cclass_trib === e.cclass_trib);
      if (ja) return { id: ja.id, nome: ja.nome, criado: false };
      const base = modelos.find((m) => m.padrao === 1);
      const perfil = { ...(base ? JSON.parse(base.perfil_json) : { icms: "tributado", pis_cofins: "tributado" }), cst_ibscbs: cst, cclass_trib: e.cclass_trib, reducao_ibscbs_bp: Math.round(Math.max(redIbs, redCbs) * 100) };
      const red = Math.max(redIbs, redCbs);
      // nome curto e claro na lista de modelos: o que é e quanto reduz (o ICMS vem do modelo padrão)
      const nome = `${e.titulo ?? `cClassTrib ${e.cclass_trib}`} · IBS/CBS ${red === 100 ? "zero" : `-${red}%`}`.slice(0, 60);
      const id = uuidv7();
      await gravarModelo(tx, s, id, { nome, perfil, padrao: false } as never, true);
      return { id, nome, criado: true };
    });
    return c.json(r, r.criado ? 201 : 200);
  });

  rota("PUT", "/v1/fiscal/modelos/:id", { tela: "notas" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, EntradaModelo);
    await a.emTenant(s.tenantId, async (tx) => {
      const m = await tx.selectFrom("modelo_tributario").select("id").where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
      if (!m) throw naoEncontrado("Modelo");
      await gravarModelo(tx, s, id, e as never, false);
    });
    return c.json({ ok: true });
  });

  // ---------- catálogo por ramo, sugestão pelo NCM e troca em lote (spec 81 itens 44, 45 e 46) ----------
  async function regimeDaEmpresa(tx: Tx, tenantId: string) {
    const l = await tx.selectFrom("loja").select("regime").where("tenant_id", "=", tenantId).where("apagado_em", "is", null).orderBy("criado_em").executeTakeFirst();
    return l?.regime ?? "simples";
  }

  rota("GET", "/v1/fiscal/modelos/catalogo", { tela: "produtos" }, async (c) => {
    const s = c.get("sessao");
    const regime = await a.emTenant(s.tenantId, (tx) => regimeDaEmpresa(tx, s.tenantId));
    return c.json({ regime, aviso: "Modelos de partida para Goiás. Confira com o seu contador antes de emitir.", ramos: RAMOS_CATALOGO.map((r) => ({ ramo: r.ramo, nome: r.nome, modelos: modelosDoRamo(r.ramo, regime) })) });
  });

  rota("POST", "/v1/fiscal/modelos/catalogo", { tela: "notas" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ ramo: z.enum(RAMOS_CATALOGO.map((r) => r.ramo) as [RamoCatalogo, ...RamoCatalogo[]]), chaves: z.array(z.string()).max(20).optional() }));
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const regime = await regimeDaEmpresa(tx, s.tenantId);
      const lista = (modelosDoRamo(e.ramo, regime) ?? []).filter((m) => !e.chaves || e.chaves.includes(m.chave));
      const criados: string[] = [];
      const ja: string[] = [];
      for (const m of lista) {
        const modelos = await tx.selectFrom("modelo_tributario").select(["id", "nome", "perfil_json", "padrao"]).where("tenant_id", "=", s.tenantId).where("apagado_em", "is", null).execute();
        const existe = modelos.find((x) => (JSON.parse(x.perfil_json) as { catalogo?: string }).catalogo === m.chave || x.nome.toLowerCase() === m.nome.toLowerCase());
        if (existe) {
          ja.push(existe.nome);
          continue;
        }
        // o primeiro modelo comum vira o padrão se a empresa ainda não tem um
        const padrao = (m.chave === "tributada" || m.chave === "refeicao") && !modelos.some((x) => x.padrao === 1);
        await gravarModelo(tx, s, uuidv7(), { nome: m.nome, perfil: m.perfil, padrao }, true);
        criados.push(m.nome);
      }
      return { criados, ja_tinha: ja };
    });
    return c.json(r, r.criados.length ? 201 : 200);
  });

  rota("GET", "/v1/fiscal/modelos/sugestao", { tela: "produtos" }, async (c) => {
    const s = c.get("sessao");
    const sug = sugerirChave(c.req.query("ncm"), c.req.query("cfop"));
    if (!sug) return c.json({ chave: null, modelo: null, motivo: null });
    const modelos = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("modelo_tributario").select(["id", "nome", "perfil_json", "padrao"]).where("tenant_id", "=", s.tenantId).where("apagado_em", "is", null).execute());
    const m = modeloDaChave(modelos, sug.chave);
    return c.json({ chave: sug.chave, nome: nomeDaChave(sug.chave), motivo: sug.motivo, modelo: m ? { id: m.id, nome: m.nome } : null });
  });

  /** Trocar o modelo de vários produtos: de um modelo (ou "sem modelo") para outro, só os escolhidos, ou aplicar a sugestão pelo NCM nos produtos sem modelo. */
  rota("POST", "/v1/fiscal/modelos/trocar", { tela: "notas" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, z.object({ de: z.uuid().nullable().optional(), para: z.uuid().nullable().optional(), produto_ids: z.array(z.uuid()).max(5000).optional(), pela_sugestao: z.boolean().default(false) }));
    if (!e.pela_sugestao && e.para === undefined) throw new ErroApi(422, "sem_destino", "Escolha o modelo novo.");
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const modelos = await tx.selectFrom("modelo_tributario").select(["id", "nome", "perfil_json", "padrao"]).where("tenant_id", "=", s.tenantId).where("apagado_em", "is", null).execute();
      if (e.para && !modelos.some((m) => m.id === e.para)) throw naoEncontrado("Modelo");
      let q = tx.selectFrom("produto").select(["id", "ncm", "modelo_tributario_id"]).where("tenant_id", "=", s.tenantId).where("apagado_em", "is", null);
      if (e.produto_ids) q = q.where("id", "in", e.produto_ids.length ? e.produto_ids : ["00000000-0000-0000-0000-000000000000"]);
      if (e.pela_sugestao) q = q.where("modelo_tributario_id", "is", null);
      else if (e.de !== undefined) q = e.de === null ? q.where("modelo_tributario_id", "is", null) : q.where("modelo_tributario_id", "=", e.de);
      const prods = await q.execute();
      let trocados = 0;
      for (const p of prods) {
        let alvo: string | null | undefined = e.para;
        if (e.pela_sugestao) {
          const sug = sugerirChave(p.ncm);
          alvo = sug ? modeloDaChave(modelos, sug.chave)?.id : undefined;
          if (!alvo) continue;
        }
        if (alvo === undefined || alvo === p.modelo_tributario_id) continue;
        const ctl = a.controle();
        await tx.updateTable("produto").set({ modelo_tributario_id: alvo, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("tenant_id", "=", s.tenantId).where("id", "=", p.id).execute();
        trocados++;
      }
      return { trocados };
    });
    return c.json(r);
  });

  // ================= emissão da nota da venda (NFC-e no caixa, NF-e para cliente identificado) =================
  /** O que a nota da venda precisa da configuração fiscal (na nuvem vem do banco; no caixa, do kit de contingência). */
  type CfNota = { ambiente: number; razao_social: string | null; resp_tec_json: string | null; reforma_json: string | null; tp_regime_ibscbs: number | null };

  /** Confere a venda e monta os dados da nota (sem série, número e cNF). Igual na nuvem e na contingência do caixa. */
  async function montarDaVenda(tx: Tx, s: Sessao, vendaId: string, modelo: 55 | 65, cf: CfNota | undefined) {
    const nfce = modelo === 65;
    const v = await tx.selectFrom("venda").selectAll().where("tenant_id", "=", s.tenantId).where("id", "=", vendaId).executeTakeFirst();
    if (!v) throw naoEncontrado("Venda");
    exigirTela(s.acesso, nfce ? "pdv" : "notas", v.loja_id);
    if (v.status !== "concluida") throw new ErroApi(409, "venda_cancelada", "Venda cancelada não emite nota.");
    // a NFS-e (modelo 0) é do serviço: numa venda mista (OS com peças e mão de obra) ela convive com a NFC-e/NF-e das peças
    const notas = (await tx.selectFrom("nota_fiscal").selectAll().where("tenant_id", "=", s.tenantId).where("venda_id", "=", vendaId).where("apagado_em", "is", null).orderBy("momento", "desc").execute()).filter((n) => n.modelo !== 0);
    // uma venda tem uma nota de mercadoria só: autorizada (NFC-e ou NF-e) ou em contingência bloqueia a outra
    if (notas.some((n) => n.status === "autorizada" || n.status === "denegada")) throw new ErroApi(409, "ja_tem_nota", "Essa venda já tem nota autorizada.");
    if (notas.some((n) => n.status === "contingencia")) throw new ErroApi(409, "ja_tem_nota", "Essa venda já tem nota emitida em contingência.");
    const anterior = notas.find((n) => n.modelo === modelo && n.status !== "cancelada");

    const l = await tx.selectFrom("loja").select(["cnpj", "ie", "regime", "endereco_json", "nome"]).where("tenant_id", "=", s.tenantId).where("id", "=", v.loja_id).executeTakeFirst();
    if (!l?.cnpj || !l.regime || !l.endereco_json || !cf) throw new ErroApi(422, "sem_config", "Preencha os dados fiscais da loja.");
    const endereco = JSON.parse(l.endereco_json) as Endereco;

    // NF-e: o destinatário é o cliente da venda, com documento e endereço
    let destinatario: DadosNota["destinatario"] = null;
    let destino: "interna" | "interestadual" = "interna";
    if (!nfce) {
      const cli = v.cliente_id ? await tx.selectFrom("cliente").select(["nome", "documento", "email", "endereco_json"]).where("tenant_id", "=", s.tenantId).where("id", "=", v.cliente_id).executeTakeFirst() : undefined;
      if (!cli) throw new ErroApi(422, "sem_cliente", "A NF-e precisa de um cliente na venda.");
      const doc = (cli.documento ?? "").replace(/\D/g, "");
      const end = cli.endereco_json ? (JSON.parse(cli.endereco_json) as Endereco & { ie?: string | null }) : null;
      if (doc.length !== 11 && doc.length !== 14) throw new ErroApi(422, "cliente_sem_documento", `Cadastre o CPF ou CNPJ de ${cli.nome}.`);
      if (!end?.cMun || !end.uf || !end.logradouro) throw new ErroApi(422, "cliente_sem_endereco", `Cadastre o endereço completo de ${cli.nome} (com o código IBGE da cidade).`);
      const ie = (end.ie ?? "").replace(/\D/g, "");
      destinatario = { ...(doc.length === 14 ? { cnpj: doc } : { cpf: doc }), nome: cli.nome, indIEDest: ie ? 1 : 9, ie: ie || null, email: cli.email, endereco: end };
      destino = end.uf === endereco.uf ? "interna" : "interestadual";
    }

    const todosItens = await tx.selectFrom("venda_item").selectAll().where("tenant_id", "=", s.tenantId).where("venda_id", "=", vendaId).orderBy("ordem").execute();
    const prods = await tx.selectFrom("produto").select(["id", "ncm", "cest", "modelo_tributario_id", "tipo"]).where("tenant_id", "=", s.tenantId).where("id", "in", todosItens.map((i) => i.produto_id)).execute();
    // serviço não vai na NFC-e/NF-e (vai na NFS-e); venda mista leva só a mercadoria
    const servico = new Set(prods.filter((p) => p.tipo === "servico").map((p) => p.id));
    const itens = todosItens.filter((i) => !servico.has(i.produto_id));
    if (!itens.length) throw new ErroApi(422, "venda_so_servico", "Esta venda só tem serviço: emita a NFS-e.");
    const parteMercadoria = todosItens.length === itens.length ? 1 : itens.reduce((t, i) => t + i.total, 0) / Math.max(todosItens.reduce((t, i) => t + i.total, 0), 1);
    const modelos = await tx.selectFrom("modelo_tributario").select(["id", "perfil_json", "padrao"]).where("tenant_id", "=", s.tenantId).where("apagado_em", "is", null).execute();
    const padrao = modelos.find((m) => m.padrao === 1);
    const pags = (await tx.selectFrom("pagamento").select(["forma", "valor"]).where("tenant_id", "=", s.tenantId).where("venda_id", "=", vendaId).execute()).map((p) => ({ ...p, valor: parteMercadoria === 1 ? p.valor : Math.ceil(p.valor * parteMercadoria) }));

    // farmácia: grupo med (registro ANVISA + PMC) e rastro (lotes que saíram nesta venda, com fabricação e validade)
    const farm = await tx.selectFrom("produto_farmacia").select(["produto_id", "registro_ms", "pmc"]).where("tenant_id", "=", s.tenantId).where("produto_id", "in", itens.map((i) => i.produto_id)).where("apagado_em", "is", null).execute();
    const movLotes = farm.length
      ? await tx
          .selectFrom("estoque_mov as m")
          .innerJoin("estoque_lote as l", "l.id", "m.lote_id")
          .select(["m.produto_id", "m.quantidade", "l.lote", "l.fabricacao", "l.validade", "l.momento"])
          .where("m.tenant_id", "=", s.tenantId)
          .where("m.origem_id", "=", vendaId)
          .where("m.tipo", "=", "venda")
          .execute()
      : [];
    const pendencias: string[] = [];
    const itensNota = itens.map((it) => {
      const p = prods.find((x) => x.id === it.produto_id);
      const m = modelos.find((x) => x.id === p?.modelo_tributario_id) ?? padrao;
      if (!p?.ncm) pendencias.push(`${it.descricao}: sem NCM`);
      if (!m) pendencias.push(`${it.descricao}: sem modelo tributário`);
      const perfil: PerfilTributario & { origem?: number } = m ? JSON.parse(m.perfil_json) : { icms: "tributado", pis_cofins: "tributado" };
      return {
        codigo: it.codigo,
        descricao: it.descricao,
        unidade: it.unidade,
        entrada: { ncm: (p?.ncm ?? "").replace(/\D/g, ""), cest: p?.cest ?? null, origem: perfil.origem ?? 0, quantidade: it.quantidade, valor_unitario: it.preco_unitario, desconto: it.desconto, perfil },
        ...(() => {
          const f = farm.find((x) => x.produto_id === it.produto_id);
          if (!f) return {};
          // sem data de fabricação no lote, vale a data em que o lote entrou (o leiaute exige dFab)
          const lotes = movLotes
            .filter((m) => m.produto_id === it.produto_id)
            .map((m) => ({ lote: m.lote, quantidade: Math.abs(Number(m.quantidade)), fabricacao: m.fabricacao ?? new Date(Number(m.momento) - 3 * 3_600_000).toISOString().slice(0, 10), validade: m.validade }));
          return { medicamento: { registro: f.registro_ms, pmc: f.pmc }, ...(lotes.length ? { lotes } : {}) };
        })(),
      };
    });
    if (pendencias.length) throw new ErroApi(422, "produto_sem_fiscal", `Falta dado fiscal: ${pendencias.slice(0, 5).join("; ")}.`);

    const cpf = v.cpf_nota?.replace(/\D/g, "") ?? "";
    const base: Omit<DadosNota, "serie" | "numero" | "cNF"> = {
      ambiente: cf.ambiente === 1 ? 1 : 2,
      modelo,
      dhEmi: dhBrasilia(a.agora()),
      emitente: { cnpj: l.cnpj, razao: cf.razao_social ?? l.nome, fantasia: l.nome, ie: l.ie ?? "", regime: l.regime as Regime, tpRegimeIBSCBS: (cf.tp_regime_ibscbs as TipoRegimeIbsCbs | null) ?? null, endereco },
      destinatario: nfce ? (cpf.length === 11 ? { cpf } : cpf.length === 14 ? { cnpj: cpf } : null) : destinatario,
      destino,
      ...(nfce ? {} : { indPres: 1 as const }),
      itens: itensNota,
      pagamentos: pags.map((p) => ({ tPag: TPAG[p.forma as Forma] ?? "99", valor: p.valor })),
      respTec: cf.resp_tec_json ? JSON.parse(cf.resp_tec_json) : RESP_TEC_PADRAO,
    };
    // reforma tributária: IBS/CBS no regime normal, pelo cronograma (ou pela alíquota que a empresa informou)
    if (ibscbsRegular(l.regime as Regime, cf.tp_regime_ibscbs as TipoRegimeIbsCbs | null)) {
      try {
        base.reforma = aliquotasReforma(Number(base.dhEmi.slice(0, 4)), cf.reforma_json ? JSON.parse(cf.reforma_json) : null);
      } catch (err) {
        if (err instanceof ErroReforma) throw new ErroApi(422, "reforma_sem_aliquota", err.message);
        throw err;
      }
    }
    // NF-e de pedido faturado: frete, transportadora e volumes vêm do pedido
    if (!nfce) {
      const ped = await tx.selectFrom("pedido").select(["mod_frete", "transportadora_id", "volumes", "peso_bruto_g", "transporte"]).where("tenant_id", "=", s.tenantId).where("venda_id", "=", vendaId).executeTakeFirst();
      if (ped) {
        base.modFrete = (ped.mod_frete ?? (ped.transporte === "transportadora" ? 1 : ped.transporte === "entrega" ? 0 : 9)) as 0 | 1 | 2 | 9;
        const t = ped.transportadora_id ? await tx.selectFrom("transportadora").selectAll().where("tenant_id", "=", s.tenantId).where("id", "=", ped.transportadora_id).executeTakeFirst() : undefined;
        const doc = (t?.documento ?? "").replace(/\D/g, "");
        base.transporte = {
          transportadora: t ? { ...(doc.length === 14 ? { cnpj: doc } : doc.length === 11 ? { cpf: doc } : {}), nome: t.nome, ie: t.ie, endereco: t.endereco, municipio: t.municipio, uf: t.uf } : null,
          veiculo: t?.placa && t.placa_uf ? { placa: t.placa, uf: t.placa_uf, rntc: t.rntc } : null,
          volumes: ped.volumes || ped.peso_bruto_g ? { quantidade: ped.volumes, especie: ped.volumes ? "VOLUMES" : null, pesoBrutoG: ped.peso_bruto_g } : null,
        };
      }
    }
    const totalEsperado = parteMercadoria === 1 ? v.total : itens.reduce((t, i) => t + i.total, 0);
    return { v, anterior, endereco, base, totalEsperado };
  }

  /** Gera a nota e confere o total com o da venda. */
  function gerarConferida(dados: DadosNota, totalEsperado: number) {
    let nota;
    try {
      nota = gerarNota(dados);
    } catch (err) {
      if (err instanceof ErroFiscal || err instanceof ErroNota) throw new ErroApi(422, "nota_invalida", err.message);
      throw err;
    }
    if (nota.calculo.totais.vNF !== totalEsperado) throw new ErroApi(422, "total_diferente", "O total da nota não bate com o da venda.");
    return nota;
  }

  async function emitirDaVenda(c: Context<Env>, modelo: 55 | 65) {
    const s = c.get("sessao");
    const fs = await fiscalDo(c.get("sessao").tenantId);
    await assinatura.exigir(c.get("sessao").tenantId, "nota");
    const vendaId = idDaRota(c);
    const nfce = modelo === 65;

    // 0) tentativa anterior sem resposta: antes de gerar outra chave para o mesmo número, pergunta à SEFAZ se ela já foi
    // autorizada (senão a nova chave volta "duplicidade" para sempre e a nota autorizada some do sistema)
    const pend = await a.emTenant(s.tenantId, async (tx) => {
      const n = await tx.selectFrom("nota_fiscal").selectAll().where("tenant_id", "=", s.tenantId).where("venda_id", "=", vendaId).where("modelo", "=", modelo).where("status", "=", "pendente").where("tp_emis", "=", 1).executeTakeFirst();
      if (!n?.chave || !n.xml) return null;
      const l = await tx.selectFrom("loja").select("endereco_json").where("id", "=", n.loja_id).executeTakeFirst();
      const cf = await configDaLoja(tx, s.tenantId, n.loja_id);
      if (!cf?.certificado_cifrado || !cf.senha_cifrada) return null;
      return { n, uf: (JSON.parse(l?.endereco_json ?? "{}") as Endereco).uf ?? "GO", cert: lerPfx(decifrar(fs.chave, cf.certificado_cifrado), decifrar(fs.chave, cf.senha_cifrada).toString("utf8")) };
    });
    if (pend) {
      const amb = (pend.n.ambiente === 1 ? 1 : 2) as 1 | 2;
      const ok = await confirmarAutorizada({ uf: pend.uf, ambiente: amb, cert: pend.cert, ...(fs.transporte ? { transporte: fs.transporte } : {}) }, pend.n.chave!, pend.n.xml!).catch(() => null);
      if (ok)
        return transmitir(c, fs, { notaId: pend.n.id, xml: pend.n.xml!, chave: pend.n.chave!, uf: pend.uf, ambiente: amb, cert: pend.cert, qr: nfce ? (/<qrCode>(?:<!\[CDATA\[)?([^<\]]+)/.exec(pend.n.xml!)?.[1] ?? null) : null, idLote: pend.n.numero }, {
          tela: nfce ? "pdv" : "notas",
          acao: nfce ? "emitir_nfce" : "emitir_nfe",
          resultado: { autorizada: true, cStat: ok.cStat, xMotivo: ok.xMotivo, protocolo: ok.protocolo, nfeProc: ok.nfeProc },
        });
    }

    // 1) monta, numera, assina e grava como pendente (tudo numa transação; a SEFAZ fica fora dela)
    const prep = await a.emTenant(s.tenantId, async (tx) => {
      const lojaVenda = (await tx.selectFrom("venda").select("loja_id").where("tenant_id", "=", s.tenantId).where("id", "=", vendaId).executeTakeFirst())?.loja_id;
      const cf = lojaVenda ? await configDaLoja(tx, s.tenantId, lojaVenda) : undefined;
      const { v, anterior, endereco, base, totalEsperado } = await montarDaVenda(tx, s, vendaId, modelo, cf);
      if (!cf!.certificado_cifrado || !cf!.senha_cifrada) throw new ErroApi(422, "sem_certificado", "Envie o certificado digital da loja.");
      if (nfce && (!cf!.csc_cifrado || !cf!.csc_id)) throw new ErroApi(422, "sem_csc", "Cadastre o CSC (código da NFC-e) da loja.");

      // número: reaproveita o da tentativa rejeitada; senão pega o próximo da série
      let serie = nfce ? cf!.serie_nfce : cf!.serie_nfe;
      let numero: number;
      let notaId: string;
      if (anterior && (anterior.status === "rejeitada" || anterior.status === "pendente")) {
        serie = anterior.serie;
        numero = anterior.numero;
        notaId = anterior.id;
      } else {
        // trava a série e relê o contador: duas vendas emitindo juntas não pegam o mesmo número
        await travarSequencia(tx, "nota", s.tenantId, cf!.id, nfce ? 65 : 55);
        const fresco = await tx.selectFrom("config_fiscal").select(["proximo_nfce", "proximo_nfe"]).where("id", "=", cf!.id).executeTakeFirstOrThrow();
        numero = nfce ? fresco.proximo_nfce : fresco.proximo_nfe;
        notaId = uuidv7();
        const ctl = a.controle();
        await tx.updateTable("config_fiscal").set({ ...(nfce ? { proximo_nfce: numero + 1 } : { proximo_nfe: numero + 1 }), atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", cf!.id).execute();
      }
      const dados: DadosNota = { ...base, serie, numero, cNF: sortearCNF(numero) };
      const nota = gerarConferida(dados, totalEsperado);

      const cert = lerPfx(decifrar(fs.chave, cf!.certificado_cifrado), decifrar(fs.chave, cf!.senha_cifrada).toString("utf8"));
      const assinada = assinarXml(nota.xml, "infNFe", cert);
      const qr = nfce ? montarQrCode({ uf: endereco.uf, ambiente: dados.ambiente, chave: nota.chave, csc: { id: cf!.csc_id!, token: decifrar(fs.chave, cf!.csc_cifrado!).toString("utf8") } }) : null;
      const xml = qr ? inserirSupl(assinada, qr) : assinada;

      const ctl = a.controle();
      const linha = { serie, numero, chave: nota.chave, ambiente: dados.ambiente, tp_emis: 1, status: "pendente", cstat: null, motivo: null, protocolo: null, total: nota.calculo.totais.vNF, xml, usuario_id: s.usuarioId, momento: a.agora() };
      if (notaId === anterior?.id) await tx.updateTable("nota_fiscal").set({ ...linha, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", notaId).execute();
      else await tx.insertInto("nota_fiscal").values({ id: notaId, tenant_id: s.tenantId, loja_id: v.loja_id, venda_id: vendaId, pedido_id: null, modelo, autorizada_em: null, cancelada_em: null, finalidade: 1, ref_chave: null, ...linha, ...ctl }).execute();
      return { notaId, xml, chave: nota.chave, uf: endereco.uf, ambiente: dados.ambiente as 1 | 2, cert, qr: qr?.qrCode ?? null, idLote: numero };
    });

    return transmitir(c, fs, prep, { tela: nfce ? "pdv" : "notas", acao: nfce ? "emitir_nfce" : "emitir_nfe" });
  }

  // ================= contingência off-line da NFC-e (tpEmis 9) =================
  // O caixa recebe uma cópia do certificado (kit), emite sem internet numa série só dele e transmite quando a rede volta.
  const SERIE_CONTINGENCIA = 500;

  /** A nuvem entrega o kit ao terminal ativado (só sessão de terminal, tela pdv). */
  rota("POST", "/v1/fiscal/contingencia/kit", { tela: "pdv" }, async (c) => {
    const s = c.get("sessao");
    const fs = await fiscalDo(c.get("sessao").tenantId);
    await assinatura.exigir(c.get("sessao").tenantId, "nota");
    if (!s.terminalId) throw new ErroApi(403, "so_terminal", "O kit de contingência só vai para um computador de caixa ativado.");
    const loja = lojaDe(s, c.req.query("loja"), "pdv");
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const cf = await configDaLoja(tx, s.tenantId, loja);
      if (!cf?.certificado_cifrado || !cf.senha_cifrada || !cf.csc_cifrado || !cf.csc_id) return null;
      let sc = await tx.selectFrom("serie_contingencia").selectAll().where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("terminal_id", "=", s.terminalId!).executeTakeFirst();
      if (!sc) {
        const usadas = await tx.selectFrom("serie_contingencia").select("serie").where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).execute();
        const serie = SERIE_CONTINGENCIA + usadas.length + 1;
        sc = { id: uuidv7(), tenant_id: s.tenantId, loja_id: loja, terminal_id: s.terminalId!, serie, criado_em: a.agora() };
        await tx.insertInto("serie_contingencia").values(sc).execute();
        await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: loja, tela: "pdv", acao: "kit_contingencia", entidade: "terminal", entidadeId: s.terminalId!, depois: { serie } });
      }
      // continua de onde parou (reinstalação não repete número)
      const ult = await tx.selectFrom("nota_fiscal").select((e) => e.fn.max("numero").as("n")).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("modelo", "=", 65).where("serie", "=", sc.serie).executeTakeFirst();
      return {
        loja_id: loja,
        serie: sc.serie,
        proximo: Number(ult?.n ?? 0) + 1,
        pfx: decifrar(fs.chave, cf.certificado_cifrado).toString("base64"),
        senha: decifrar(fs.chave, cf.senha_cifrada).toString("utf8"),
        csc_id: cf.csc_id,
        csc: decifrar(fs.chave, cf.csc_cifrado).toString("utf8"),
        validade: cf.certificado_validade,
        config: { ambiente: cf.ambiente, razao_social: cf.razao_social, resp_tec_json: cf.resp_tec_json, reforma_json: cf.reforma_json, tp_regime_ibscbs: cf.tp_regime_ibscbs },
      };
    });
    if (!r) return c.json({ erro: "sem_certificado", mensagem: "A loja ainda não tem certificado e CSC cadastrados." }, 422);
    return c.json(r);
  });

  /** O caixa sobe a nota emitida em contingência: a nuvem grava e transmite com o próprio certificado. */
  const EntradaContingencia = z.object({ id: z.uuid(), venda_id: z.uuid(), serie: z.number().int(), numero: z.number().int().min(1), chave: z.string().regex(/^\d{44}$/), xml: z.string().min(100).max(2_000_000), momento: z.number().int() });
  rota("POST", "/v1/fiscal/contingencia/transmitir", { tela: "pdv" }, async (c) => {
    const s = c.get("sessao");
    const fs = await fiscalDo(c.get("sessao").tenantId);
    if (!s.terminalId) throw new ErroApi(403, "so_terminal", "Só o computador de caixa sobe nota de contingência.");
    const e = await corpo(c, EntradaContingencia);
    const prep = await a.emTenant(s.tenantId, async (tx) => {
      const v = await tx.selectFrom("venda").select(["loja_id", "total"]).where("tenant_id", "=", s.tenantId).where("id", "=", e.venda_id).executeTakeFirst();
      if (!v) throw new ErroApi(409, "venda_nao_subiu", "A venda ainda não chegou na nuvem.");
      const sc = await tx.selectFrom("serie_contingencia").select("serie").where("tenant_id", "=", s.tenantId).where("loja_id", "=", v.loja_id).where("terminal_id", "=", s.terminalId!).executeTakeFirst();
      if (!sc || sc.serie !== e.serie) throw new ErroApi(403, "serie_de_outro", "Esta série de contingência não é deste computador.");
      if (valorTag(e.xml, "chNFe") !== e.chave && !e.xml.includes(`Id="NFe${e.chave}"`)) throw new ErroApi(422, "xml_invalido", "A chave não bate com o XML.");
      const cf = await configDaLoja(tx, s.tenantId, v.loja_id);
      if (!cf?.certificado_cifrado || !cf.senha_cifrada) throw new ErroApi(422, "sem_certificado", "Envie o certificado digital da loja.");
      const ja = await tx.selectFrom("nota_fiscal").selectAll().where("tenant_id", "=", s.tenantId).where("id", "=", e.id).executeTakeFirst();
      if (ja && ja.status !== "contingencia" && ja.status !== "pendente") return { pronta: ja };
      if (!ja) {
        const ctl = a.controle();
        await tx
          .insertInto("nota_fiscal")
          .values({
            id: e.id, tenant_id: s.tenantId, loja_id: v.loja_id, venda_id: e.venda_id, pedido_id: null, modelo: 65, serie: e.serie, numero: e.numero, chave: e.chave, ambiente: cf.ambiente === 1 ? 1 : 2, tp_emis: 9, status: "contingencia",
            cstat: null, motivo: null, protocolo: null, total: Math.round(Number(/<vNF>([\d.]+)</.exec(e.xml)?.[1] ?? v.total / 100) * 100), xml: e.xml, usuario_id: s.usuarioId, momento: e.momento, autorizada_em: null, cancelada_em: null, finalidade: 1, ref_chave: null, ...ctl,
          })
          .execute();
      }
      const l = await tx.selectFrom("loja").select("endereco_json").where("tenant_id", "=", s.tenantId).where("id", "=", v.loja_id).executeTakeFirst();
      const cert = lerPfx(decifrar(fs.chave, cf.certificado_cifrado), decifrar(fs.chave, cf.senha_cifrada).toString("utf8"));
      return { notaId: e.id, xml: e.xml, chave: e.chave, uf: (JSON.parse(l!.endereco_json!) as Endereco).uf, ambiente: (cf.ambiente === 1 ? 1 : 2) as 1 | 2, cert, qr: null, idLote: e.numero };
    });
    if ("pronta" in prep) return c.json({ id: prep.pronta.id, status: prep.pronta.status, linha: prep.pronta }, 200);
    const resp = await transmitir(c, fs, prep, { tela: "pdv", acao: "transmitir_contingencia" });
    await substituirOriginais(s.tenantId, s.usuarioId, e.venda_id, prep.notaId, prep.chave, fs).catch(() => {});
    return resp;
  });

  /**
   * A venda foi para contingência porque a tentativa online não teve resposta (SEFAZ fora ou nuvem lenta). Com a nota de
   * contingência autorizada, a tentativa online precisa ser resolvida: se chegou a ser autorizada, cancela por substituição
   * (evento 110112); se nunca chegou à SEFAZ, o número fica marcado como pulado (vai para a inutilização).
   */
  async function substituirOriginais(tenantId: string, usuarioId: string, vendaId: string, substitutaId: string, chaveSubstituta: string, fs: OpcoesFiscal) {
    const ctx = await a.emTenant(tenantId, async (tx) => {
      const sub = await tx.selectFrom("nota_fiscal").select("status").where("id", "=", substitutaId).executeTakeFirst();
      if (sub?.status !== "autorizada") return null;
      const outras = await tx
        .selectFrom("nota_fiscal")
        .selectAll()
        .where("tenant_id", "=", tenantId)
        .where("venda_id", "=", vendaId)
        .where("modelo", "=", 65)
        .where("id", "!=", substitutaId)
        .where("status", "in", ["pendente", "autorizada", "rejeitada"])
        .execute();
      if (!outras.length) return null;
      const l = await tx.selectFrom("loja").select(["cnpj", "endereco_json"]).where("id", "=", outras[0]!.loja_id).executeTakeFirst();
      const cf = await configDaLoja(tx, tenantId, outras[0]!.loja_id);
      if (!cf?.certificado_cifrado || !cf.senha_cifrada || !l?.cnpj) return null;
      return { outras, cnpj: l.cnpj, uf: (JSON.parse(l.endereco_json ?? "{}") as Endereco).uf ?? "GO", cert: lerPfx(decifrar(fs.chave, cf.certificado_cifrado), decifrar(fs.chave, cf.senha_cifrada).toString("utf8")) };
    });
    if (!ctx) return;
    for (const n of ctx.outras) {
      const amb = n.ambiente === 1 ? 1 : 2;
      const cli = { uf: ctx.uf, ambiente: amb as 1 | 2, cert: ctx.cert, ...(fs.transporte ? { transporte: fs.transporte } : {}) };
      let protocolo = n.status === "autorizada" ? n.protocolo : null;
      if (!protocolo && n.chave) {
        const q = await consultarProtocolo(cli, n.chave);
        if (q.cStat === "100" || q.cStat === "150") protocolo = q.protocolo;
      }
      const ctl = a.controle();
      if (!protocolo) {
        // não existe na SEFAZ: o número ficou pulado. Inutiliza na hora; se a SEFAZ recusar, fica marcado para a mão.
        const ano = Number(dhBrasilia(a.agora()).slice(0, 4));
        const justificativa = "Numero pulado: venda emitida em contingencia por falta de resposta da SEFAZ";
        const inut = await inutilizar(cli, { ambiente: amb, uf: ctx.uf, cnpj: ctx.cnpj, ano, modelo: 65, serie: n.serie, inicio: n.numero, fim: n.numero, justificativa }).catch(() => null);
        await a.emTenant(tenantId, async (tx) => {
          if (inut) {
            await tx
              .insertInto("inutilizacao")
              .values({ id: uuidv7(), tenant_id: tenantId, loja_id: n.loja_id, modelo: 65, serie: n.serie, inicio: n.numero, fim: n.numero, ano, justificativa, status: inut.aceito ? "homologada" : "rejeitada", cstat: inut.cStat, motivo: inut.xMotivo, protocolo: inut.protocolo, xml: inut.procInut, usuario_id: usuarioId, momento: a.agora(), ...ctl })
              .execute();
          }
          await tx
            .updateTable("nota_fiscal")
            .set(
              inut?.aceito
                ? { status: "inutilizada", motivo: `Número pulado (venda em contingência); inutilizado, protocolo ${inut.protocolo}.`, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }
                : { status: "substituida", motivo: "Substituída pela nota de contingência; número pulado (inutilizar).", atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc },
            )
            .where("id", "=", n.id)
            .execute();
        });
        continue;
      }
      const r = await enviarEvento(cli, { tipo: "cancelamento_substituicao", ambiente: amb, cnpj: ctx.cnpj, chave: n.chave!, dhEvento: dhBrasilia(a.agora()), protocolo, texto: "Venda emitida em contingencia por falta de resposta da SEFAZ", chaveSubstituta }, n.numero);
      await a.emTenant(tenantId, async (tx) => {
        const c2 = a.controle();
        await tx.insertInto("nota_evento").values({ id: uuidv7(), tenant_id: tenantId, nota_id: n.id, tipo: "cancelamento_substituicao", seq: 1, cstat: r.cStat, motivo: r.xMotivo, protocolo: r.protocolo, texto: `Substituída por ${chaveSubstituta}`, xml: r.procEvento, usuario_id: usuarioId, momento: a.agora(), ...c2 }).execute();
        await tx
          .updateTable("nota_fiscal")
          .set(r.aceito ? { status: "cancelada", protocolo, cancelada_em: a.agora(), motivo: `Cancelada por substituição (${chaveSubstituta}).`, atualizado_em: c2.atualizado_em, versao: c2.versao, origem: c2.origem, sinc: c2.sinc } : { status: "autorizada", protocolo, motivo: `Substituição recusada: ${r.xMotivo ?? r.cStat}. Cancele à mão.`, atualizado_em: c2.atualizado_em, versao: c2.versao, origem: c2.origem, sinc: c2.sinc })
          .where("id", "=", n.id)
          .execute();
        await auditar(a, tx, { tenantId, usuarioId, tela: "pdv", acao: "cancelar_substituicao", entidade: "nota_fiscal", entidadeId: n.id, depois: { cstat: r.cStat, substituta: chaveSubstituta } });
      });
    }
  }

  /** No caixa (sem internet): emite a NFC-e em contingência com o kit, numa série só deste computador. */
  if (contingencia) {
    rota("POST", "/v1/vendas/:id/nfce-contingencia", { tela: "pdv" }, async (c) => {
      const s = c.get("sessao");
      const kit = contingencia.kit();
      if (!kit) throw new ErroApi(409, "sem_kit", "Este computador ainda não recebeu o certificado para emitir sem internet.");
      const vendaId = idDaRota(c);
      const r = await a.emTenant(s.tenantId, async (tx) => {
        const { v, endereco, base, totalEsperado } = await montarDaVenda(tx, s, vendaId, 65, kit.config);
        if (v.loja_id !== kit.loja_id) throw new ErroApi(409, "loja_diferente", "O certificado deste computador é de outra loja.");
        // continua do maior número já usado neste computador (ou do que a nuvem mandou no kit)
        const ult = await tx.selectFrom("nota_fiscal").select((e) => e.fn.max("numero").as("n")).where("tenant_id", "=", s.tenantId).where("loja_id", "=", v.loja_id).where("modelo", "=", 65).where("serie", "=", kit.serie).executeTakeFirst();
        const numero = Math.max(kit.proximo, Number(ult?.n ?? 0) + 1);
        const dados: DadosNota = { ...base, serie: kit.serie, numero, cNF: sortearCNF(numero), tpEmis: 9, contingencia: { dhCont: base.dhEmi, xJust: "Sem conexao com a internet no momento da venda" } };
        const nota = gerarConferida(dados, totalEsperado);
        const cert = lerPfx(Buffer.from(kit.pfx, "base64"), kit.senha);
        const assinada = assinarXml(nota.xml, "infNFe", cert);
        const qr = montarQrCode({ uf: endereco.uf, ambiente: dados.ambiente, chave: nota.chave, csc: { id: kit.csc_id, token: kit.csc }, offline: { dhEmi: dados.dhEmi, vNF: nota.calculo.totais.vNF, digestValue: digestDaNota(assinada) } });
        const xml = inserirSupl(assinada, qr);
        const id = uuidv7();
        const ctl = a.controle();
        await tx
          .insertInto("nota_fiscal")
          .values({
            id, tenant_id: s.tenantId, loja_id: v.loja_id, venda_id: vendaId, pedido_id: null, modelo: 65, serie: kit.serie, numero, chave: nota.chave, ambiente: dados.ambiente, tp_emis: 9, status: "contingencia",
            cstat: null, motivo: "Emitida sem internet; transmite quando a rede voltar.", protocolo: null, total: nota.calculo.totais.vNF, xml, usuario_id: s.usuarioId, momento: a.agora(), autorizada_em: null, cancelada_em: null, finalidade: 1, ref_chave: null, ...ctl,
          })
          .execute();
        return { id, chave: nota.chave, qrcode: qr.qrCode, numero, serie: kit.serie };
      });
      return c.json({ ...r, status: "contingencia", motivo: "Sem internet: nota emitida em contingência. Ela será transmitida sozinha quando a rede voltar." }, 201);
    });
  }

  type Resultado = { autorizada: boolean; cStat: string | null; xMotivo: string | null; protocolo: string | null; nfeProc: string | null };

  /** Passos 2 e 3 de toda emissão: transmite fora da transação e grava o resultado. `aoAutorizar` roda na transação do resultado. */
  async function transmitir(
    c: Context<Env>,
    fs: OpcoesFiscal,
    prep: { notaId: string; xml: string; chave: string; uf: string; ambiente: 1 | 2; cert: Parameters<typeof autorizar>[0]["cert"]; qr: string | null; idLote: number },
    o: { tela: "pdv" | "notas"; acao: string; aoAutorizar?: (tx: Tx) => Promise<void>; resultado?: Resultado },
  ) {
    const s = c.get("sessao");
    const cli = { uf: prep.uf, ambiente: prep.ambiente, cert: prep.cert, ...(fs.transporte ? { transporte: fs.transporte } : {}) };
    let r: Resultado;
    try {
      r = o.resultado ?? (await autorizar(cli, prep.xml, prep.idLote));
      // "duplicidade": a mesma nota pode já estar autorizada (resposta perdida num envio anterior). Só vale se o resumo bater.
      if (!r.autorizada && (r.cStat === "204" || r.cStat === "539")) {
        const ok = await confirmarAutorizada(cli, prep.chave, prep.xml).catch(() => null);
        if (ok) r = { autorizada: true, cStat: ok.cStat, xMotivo: ok.xMotivo, protocolo: ok.protocolo, nfeProc: ok.nfeProc };
      }
    } catch (err) {
      // sem resposta: a nota fica pendente (consultar/reenviar depois)
      await a.emTenant(s.tenantId, (tx) => tx.updateTable("nota_fiscal").set({ motivo: err instanceof Error ? err.message.slice(0, 200) : "falha", atualizado_em: a.agora() }).where("id", "=", prep.notaId).execute());
      return c.json({ id: prep.notaId, chave: prep.chave, status: "pendente", motivo: "A SEFAZ não respondeu. A nota ficou pendente." }, 202);
    }
    // a linha volta inteira para o instalado guardar sem esperar a sincronização
    const status = r.autorizada ? "autorizada" : r.cStat === "110" || r.cStat === "301" || r.cStat === "302" ? "denegada" : "rejeitada";
    const linhaNota = await a.emTenant(s.tenantId, async (tx) => {
      const ctl = a.controle();
      await tx
        .updateTable("nota_fiscal")
        .set({ status, cstat: r.cStat, motivo: r.xMotivo, protocolo: r.protocolo, ...(r.nfeProc ? { xml: r.nfeProc } : {}), autorizada_em: r.autorizada ? a.agora() : null, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc })
        .where("id", "=", prep.notaId)
        .execute();
      if (r.autorizada && o.aoAutorizar) await o.aoAutorizar(tx);
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: o.tela, acao: o.acao, entidade: "nota_fiscal", entidadeId: prep.notaId, depois: { chave: prep.chave, status, cstat: r.cStat } });
      return s.terminalId ? tx.selectFrom("nota_fiscal").selectAll().where("id", "=", prep.notaId).executeTakeFirst() : undefined;
    });
    // nota autorizada: vai sozinha para o cliente (e-mail com XML/DANFE, WhatsApp com a consulta), sem segurar a resposta
    if (r.autorizada) ganchos.notaAutorizada(s.tenantId, prep.notaId);
    return c.json({ id: prep.notaId, chave: prep.chave, status, cstat: r.cStat, motivo: r.xMotivo, protocolo: r.protocolo, ...(prep.qr ? { qrcode: prep.qr } : {}), ...(linhaNota ? { linha: linhaNota } : {}) }, r.autorizada ? 201 : 422);
  }
  // ================= devolução (NF-e finalidade 4 referenciando a nota original) =================
  /** Endereço de um bloco emit/dest do XML. */
  const enderecoDo = (bloco: string, tag: "enderEmit" | "enderDest"): Endereco | null => {
    const e = valorTag(bloco, tag);
    if (!e || !valorTag(e, "cMun")) return null;
    return { logradouro: valorTag(e, "xLgr") ?? "", numero: valorTag(e, "nro") ?? "S/N", complemento: valorTag(e, "xCpl"), bairro: valorTag(e, "xBairro") ?? "", cMun: valorTag(e, "cMun")!, municipio: valorTag(e, "xMun") ?? "", uf: valorTag(e, "UF") ?? "", cep: valorTag(e, "CEP") ?? "", fone: valorTag(e, "fone") };
  };
  const soDigitos = (t: string | null | undefined) => (t ?? "").replace(/\D/g, "");

  rota("POST", "/v1/notas/devolucao", { tela: "notas" }, async (c) => {
    const s = c.get("sessao");
    const fs = await fiscalDo(c.get("sessao").tenantId);
    await assinatura.exigir(c.get("sessao").tenantId, "nota");
    const e = await corpo(
      c,
      z.object({
        /** venda: o cliente devolve (NF-e de entrada); compra: a loja devolve ao fornecedor (NF-e de saída). */
        tipo: z.enum(["venda", "compra"]),
        /** venda: id da nota emitida; compra: id da entrada lançada. */
        origem_id: z.uuid(),
        itens: z.array(z.object({ n: z.number().int().min(1), quantidade: z.number().int().min(1) })).min(1).optional(),
        motivo: z.string().trim().min(5, "Diga o motivo da devolução.").max(500),
      }),
    );
    const devVenda = e.tipo === "venda";
    const prep = await a.emTenant(s.tenantId, async (tx) => {
      let xmlOrig: string;
      let loja: string;
      let fornecedorId: string | null = null;
      let clienteId: string | null = null;
      let vendaId: string | null = null;
      if (devVenda) {
        const n = await tx.selectFrom("nota_fiscal").selectAll().where("tenant_id", "=", s.tenantId).where("id", "=", e.origem_id).where("apagado_em", "is", null).executeTakeFirst();
        if (!n) throw naoEncontrado("Nota");
        if (n.status !== "autorizada" || !n.xml || n.finalidade === 4) throw new ErroApi(409, "nao_devolvivel", "Só nota de venda autorizada pode ser devolvida.");
        xmlOrig = n.xml;
        loja = n.loja_id;
        vendaId = n.venda_id;
        if (n.venda_id) clienteId = (await tx.selectFrom("venda").select("cliente_id").where("id", "=", n.venda_id).executeTakeFirst())?.cliente_id ?? null;
      } else {
        const en = await tx.selectFrom("entrada_nota").selectAll().where("tenant_id", "=", s.tenantId).where("id", "=", e.origem_id).where("apagado_em", "is", null).executeTakeFirst();
        if (!en) throw naoEncontrado("Entrada");
        if (en.status !== "lancada") throw new ErroApi(409, "nao_devolvivel", "Só nota de compra já lançada pode ser devolvida.");
        xmlOrig = en.xml;
        loja = en.loja_id;
        fornecedorId = en.fornecedor_id;
      }
      exigirTela(s.acesso, "notas", loja);
      const orig = lerNotaCompra(xmlOrig);
      const inf = valorTag(xmlOrig, "infNFe") ?? "";

      const l = await tx.selectFrom("loja").select(["cnpj", "ie", "regime", "endereco_json", "nome"]).where("tenant_id", "=", s.tenantId).where("id", "=", loja).executeTakeFirst();
      const cf = await configDaLoja(tx, s.tenantId, loja);
      if (!l?.cnpj || !l.regime || !l.endereco_json || !cf) throw new ErroApi(422, "sem_config", "Preencha os dados fiscais da loja.");
      if (!cf.certificado_cifrado || !cf.senha_cifrada) throw new ErroApi(422, "sem_certificado", "Envie o certificado digital da loja.");
      const endLoja = JSON.parse(l.endereco_json) as Endereco;

      // quem recebe a nota de devolução
      let destinatario: NonNullable<DadosNota["destinatario"]>;
      if (devVenda) {
        const dest = valorTag(inf, "dest") ?? "";
        let end = dest ? enderecoDo(dest, "enderDest") : null;
        let nome = valorTag(dest, "xNome") ?? "";
        let doc = soDigitos(valorTag(dest, "CNPJ") ?? valorTag(dest, "CPF"));
        if ((!end || !doc) && clienteId) {
          const cli = await tx.selectFrom("cliente").select(["nome", "documento", "endereco_json"]).where("id", "=", clienteId).executeTakeFirst();
          if (!end && cli?.endereco_json) end = JSON.parse(cli.endereco_json) as Endereco;
          doc = doc || soDigitos(cli?.documento);
          nome = cli?.nome ?? nome;
        }
        if (!end || (doc.length !== 11 && doc.length !== 14)) throw new ErroApi(422, "devolucao_sem_cliente", "Para devolver, o cliente precisa de CPF ou CNPJ e endereço: cadastre e vincule o cliente à venda.");
        const ie = soDigitos(valorTag(dest, "IE"));
        destinatario = { ...(doc.length === 14 ? { cnpj: doc } : { cpf: doc }), nome, indIEDest: ie ? 1 : 9, ie: ie || null, endereco: end };
      } else {
        const end = enderecoDo(valorTag(inf, "emit") ?? "", "enderEmit");
        const doc = soDigitos(orig.emitente.cnpj ?? orig.emitente.cpf);
        if (!end || !doc) throw new ErroApi(422, "fornecedor_sem_endereco", "A nota do fornecedor não tem endereço completo.");
        const ie = soDigitos(orig.emitente.ie);
        destinatario = { ...(doc.length === 14 ? { cnpj: doc } : { cpf: doc }), nome: orig.emitente.nome, indIEDest: ie ? 1 : 9, ie: ie || null, endereco: end };
      }

      // itens escolhidos (ou todos), pelo preço e NCM da nota original, tributados pelo modelo do nosso produto
      const escolha = e.itens ? new Map(e.itens.map((i) => [i.n, i.quantidade])) : null;
      const modelos = await tx.selectFrom("modelo_tributario").select(["id", "perfil_json", "padrao"]).where("tenant_id", "=", s.tenantId).where("apagado_em", "is", null).execute();
      const padrao = modelos.find((m) => m.padrao === 1);
      const itensNota: DadosNota["itens"] = [];
      const estoque: { produtoId: string; quantidade: number }[] = [];
      for (const it of orig.itens) {
        const qtd = escolha ? escolha.get(it.n) : it.quantidade;
        if (!qtd) continue;
        if (qtd > it.quantidade) throw new ErroApi(422, "quantidade_maior", `Item ${it.n}: devolução maior que a quantidade da nota.`);
        let produto: { id: string; modelo_tributario_id: string | null } | undefined;
        let fator = 1000;
        if (devVenda) produto = await tx.selectFrom("produto").select(["id", "modelo_tributario_id"]).where("tenant_id", "=", s.tenantId).where("codigo", "=", it.codigo).where("apagado_em", "is", null).executeTakeFirst();
        else if (fornecedorId) {
          const pf = await tx.selectFrom("produto_fornecedor as pf").innerJoin("produto as p", "p.id", "pf.produto_id").select(["p.id", "p.modelo_tributario_id", "pf.fator"]).where("pf.tenant_id", "=", s.tenantId).where("pf.fornecedor_id", "=", fornecedorId).where("pf.codigo", "=", it.codigo).executeTakeFirst();
          if (pf) {
            produto = pf;
            fator = pf.fator;
          }
        }
        const m = modelos.find((x) => x.id === produto?.modelo_tributario_id) ?? padrao;
        if (!m) throw new ErroApi(422, "produto_sem_fiscal", "Cadastre um modelo tributário padrão antes de devolver.");
        const perfil = JSON.parse(m.perfil_json) as PerfilTributario & { origem?: number };
        const unit = Math.round((it.vProd * 1000) / it.quantidade);
        itensNota.push({ codigo: it.codigo, descricao: it.descricao, unidade: it.unidade, entrada: { ncm: soDigitos(it.ncm), cest: it.cest, origem: perfil.origem ?? 0, quantidade: qtd, valor_unitario: unit, desconto: Math.round((it.vDesc * qtd) / it.quantidade), perfil } });
        if (produto) estoque.push({ produtoId: produto.id, quantidade: Math.round((qtd * fator) / 1000) });
      }
      if (!itensNota.length) throw new ErroApi(422, "sem_itens", "Escolha ao menos um item para devolver.");

      const numero = cf.proximo_nfe;
      const ctlNum = a.controle();
      await tx.updateTable("config_fiscal").set({ proximo_nfe: numero + 1, atualizado_em: ctlNum.atualizado_em, versao: ctlNum.versao, origem: ctlNum.origem, sinc: ctlNum.sinc }).where("id", "=", cf.id).execute();
      const dados: DadosNota = {
        ambiente: cf.ambiente === 1 ? 1 : 2,
        modelo: 55,
        serie: cf.serie_nfe,
        numero,
        cNF: sortearCNF(numero),
        dhEmi: dhBrasilia(a.agora()),
        natOp: devVenda ? "DEVOLUCAO DE VENDA" : "DEVOLUCAO DE COMPRA",
        finNFe: 4,
        operacao: devVenda ? "devolucao_venda" : "devolucao_compra",
        destino: destinatario.endereco!.uf === endLoja.uf ? "interna" : "interestadual",
        indPres: 1,
        emitente: { cnpj: l.cnpj, razao: cf.razao_social ?? l.nome, fantasia: l.nome, ie: l.ie ?? "", regime: l.regime as Regime, tpRegimeIBSCBS: (cf.tp_regime_ibscbs as TipoRegimeIbsCbs | null) ?? null, endereco: endLoja },
        destinatario,
        itens: itensNota,
        pagamentos: [{ tPag: "90", valor: 0 }],
        referencias: [orig.chave],
        infCpl: `Devolucao referente a NF-e ${orig.numero} serie ${orig.serie}, chave ${orig.chave}. Motivo: ${e.motivo}`,
        respTec: cf.resp_tec_json ? JSON.parse(cf.resp_tec_json) : RESP_TEC_PADRAO,
      };
      if (ibscbsRegular(l.regime as Regime, cf.tp_regime_ibscbs as TipoRegimeIbsCbs | null)) {
        try {
          dados.reforma = aliquotasReforma(Number(dados.dhEmi.slice(0, 4)), cf.reforma_json ? JSON.parse(cf.reforma_json) : null);
        } catch (err) {
          if (err instanceof ErroReforma) throw new ErroApi(422, "reforma_sem_aliquota", err.message);
          throw err;
        }
      }
      let nota;
      try {
        nota = gerarNota(dados);
      } catch (err) {
        if (err instanceof ErroFiscal || err instanceof ErroNota) throw new ErroApi(422, "nota_invalida", err.message);
        throw err;
      }
      const cert = lerPfx(decifrar(fs.chave, cf.certificado_cifrado), decifrar(fs.chave, cf.senha_cifrada).toString("utf8"));
      const xml = assinarXml(nota.xml, "infNFe", cert);
      const notaId = uuidv7();
      await tx
        .insertInto("nota_fiscal")
        .values({
          id: notaId, tenant_id: s.tenantId, loja_id: loja, venda_id: null, pedido_id: null, modelo: 55, serie: cf.serie_nfe, numero, chave: nota.chave, ambiente: dados.ambiente, tp_emis: 1, status: "pendente",
          cstat: null, motivo: null, protocolo: null, total: nota.calculo.totais.vNF, xml, usuario_id: s.usuarioId, momento: a.agora(), autorizada_em: null, cancelada_em: null, finalidade: 4, ref_chave: orig.chave, ...a.controle(),
        })
        .execute();
      return { notaId, xml, chave: nota.chave, uf: endLoja.uf, ambiente: dados.ambiente as 1 | 2, cert, qr: null, idLote: numero, loja, estoque, total: nota.calculo.totais.vNF, vendaId, numero, nomeDest: destinatario.nome };
    });
    return transmitir(c, fs, prep, {
      tela: "notas",
      acao: devVenda ? "devolucao_venda" : "devolucao_compra",
      // o estoque só mexe quando a SEFAZ autoriza
      aoAutorizar: async (tx) => {
        for (const m of prep.estoque)
          await tx
            .insertInto("estoque_mov")
            .values({ id: uuidv7(), tenant_id: s.tenantId, loja_id: prep.loja, produto_id: m.produtoId, tipo: devVenda ? "devolucao" : "ajuste", quantidade: devVenda ? m.quantidade : -m.quantidade, custo_unitario: null, origem_tipo: "nota_devolucao", origem_id: prep.notaId, motivo: e.motivo, usuario_id: s.usuarioId, momento: a.agora(), ...a.controle() })
            .execute();
        // o dinheiro da devolução: abate o que ainda está em aberto; o que sobrar vira conta a pagar (devolver ao cliente)
        await estornarDevolucao(tx, { tenantId: s.tenantId, loja: prep.loja, devVenda, valor: prep.total, vendaId: prep.vendaId, entradaId: devVenda ? null : e.origem_id, notaId: prep.notaId, numero: prep.numero, nome: prep.nomeDest ?? "" });
      },
    });
  });

  /**
   * Financeiro da devolução. Venda: abate parcelas do crediário ainda em aberto (da mais nova para a mais velha) e o resto vira
   * conta a pagar "Devolução ao cliente". Compra: abate as contas a pagar daquela compra ainda em aberto.
   */
  async function estornarDevolucao(tx: Tx, o: { tenantId: string; loja: string; devVenda: boolean; valor: number; vendaId: string | null; entradaId: string | null; notaId: string; numero: number; nome: string }) {
    let resta = o.valor;
    const ctl = () => a.controle();
    if (o.devVenda && o.vendaId) {
      const tits = await tx.selectFrom("titulo_receber").select(["id", "valor", "status", "vencimento"]).where("tenant_id", "=", o.tenantId).where("origem_id", "=", o.vendaId).where("status", "!=", "cancelado").where("apagado_em", "is", null).orderBy("vencimento", "desc").execute();
      for (const t of tits) {
        if (resta <= 0) break;
        const pago = Number((await tx.selectFrom("baixa").select(sql<string>`coalesce(sum(valor), 0)`.as("v")).where("tenant_id", "=", o.tenantId).where("titulo_id", "=", t.id).executeTakeFirst())?.v ?? 0);
        const saldo = Math.max(t.valor - pago, 0);
        if (!saldo) continue;
        const abate = Math.min(saldo, resta);
        resta -= abate;
        const c = ctl();
        await tx.updateTable("titulo_receber").set({ valor: t.valor - abate, status: t.valor - abate <= pago ? (pago > 0 ? "pago" : "cancelado") : t.status, atualizado_em: c.atualizado_em, versao: c.versao, origem: c.origem, sinc: c.sinc }).where("id", "=", t.id).execute();
      }
    }
    if (!o.devVenda && o.entradaId) {
      const tits = await tx.selectFrom("titulo_pagar").select(["id", "valor", "status"]).where("tenant_id", "=", o.tenantId).where("origem_id", "=", o.entradaId).where("status", "!=", "cancelado").where("apagado_em", "is", null).orderBy("vencimento", "desc").execute();
      for (const t of tits) {
        if (resta <= 0) break;
        const pago = Number((await tx.selectFrom("pagamento_conta").select(sql<string>`coalesce(sum(valor), 0)`.as("v")).where("tenant_id", "=", o.tenantId).where("titulo_id", "=", t.id).executeTakeFirst())?.v ?? 0);
        const saldo = Math.max(t.valor - pago, 0);
        if (!saldo) continue;
        const abate = Math.min(saldo, resta);
        resta -= abate;
        const c = ctl();
        await tx.updateTable("titulo_pagar").set({ valor: t.valor - abate, status: t.valor - abate <= pago ? (pago > 0 ? "pago" : "cancelado") : t.status, atualizado_em: c.atualizado_em, versao: c.versao, origem: c.origem, sinc: c.sinc }).where("id", "=", t.id).execute();
      }
    }
    if (o.devVenda && resta > 0) {
      await tx
        .insertInto("titulo_pagar")
        .values({
          id: uuidv7(), tenant_id: o.tenantId, loja_id: o.loja, fornecedor_id: null, categoria_id: null, descricao: `Devolução ao cliente ${o.nome}`.slice(0, 200), documento: `NF-e ${o.numero}`,
          vencimento: hojeEm("America/Sao_Paulo", a.agora()), valor: resta, status: "aberto", grupo_id: null, parcela: 1, parcelas: 1, origem_tipo: "nota_devolucao", origem_id: o.notaId, momento: a.agora(), ...a.controle(),
        })
        .execute();
    }
  }

  // ================= NFS-e Nacional (serviços) =================
  /** opSimpNac / regApTribSN da DPS a partir do regime da empresa. */
  const regimeDps = (r: Regime): { opSimpNac: 1 | 2 | 3; regApTribSN: 1 | 2 | 3 | null } =>
    r === "mei" ? { opSimpNac: 2, regApTribSN: null } : r === "simples" ? { opSimpNac: 3, regApTribSN: 1 } : r === "simples_excesso" ? { opSimpNac: 3, regApTribSN: 2 } : { opSimpNac: 1, regApTribSN: null };

  /** Busca no ADN as NFS-e e eventos em que a loja aparece (serviços tomados), do último NSU lido em diante. */
  rota("POST", "/v1/nfse/recebidas/sincronizar", { tela: "notas" }, async (c) => {
    const s = c.get("sessao");
    const fs = await fiscalDo(c.get("sessao").tenantId);
    await assinatura.exigir(c.get("sessao").tenantId, "nota");
    const e = await corpo(c, z.object({ loja: z.uuid().optional() }));
    const loja = lojaDe(s, e.loja, "notas");
    const ini = await a.emTenant(s.tenantId, async (tx) => ({ l: await tx.selectFrom("loja").select("cnpj").where("tenant_id", "=", s.tenantId).where("id", "=", loja).executeTakeFirst(), cf: await configDaLoja(tx, s.tenantId, loja) }));
    if (!ini.l?.cnpj || !ini.cf?.certificado_cifrado || !ini.cf.senha_cifrada) throw new ErroApi(422, "sem_certificado", "Configure o CNPJ e o certificado digital da loja.");
    const cert = lerPfx(decifrar(fs.chave, ini.cf.certificado_cifrado), decifrar(fs.chave, ini.cf.senha_cifrada).toString("utf8"));
    const ambiente = ini.cf.ambiente_nfse === 1 ? 1 : 2;
    let ultimo = ini.cf.ult_nsu_nfse ?? 0;
    let novos = 0;
    // no máximo 10 lotes por vez; o resto vem na próxima sincronização
    for (let pagina = 0; pagina < 10; pagina++) {
      let r;
      try {
        r = await consultarDfeNfse({ ambiente, cnpj: ini.l.cnpj, ultimoNsu: ultimo, cert, ...(fs.transporteAdn ? { transporte: fs.transporteAdn } : {}) });
      } catch (err) {
        if (novos) break;
        throw new ErroApi(422, "adn_indisponivel", `Não consegui buscar as notas no Ambiente Nacional: ${motivoAdn(err)}`);
      }
      if (!r.documentos.length) break;
      await a.emTenant(s.tenantId, async (tx) => {
        for (const d of r.documentos) {
          const ja = await tx.selectFrom("nfse_recebida").select("id").where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("nsu", "=", d.nsu).executeTakeFirst();
          if (ja) continue;
          const rs = d.tipo === "NFSE" ? resumoNfse(d.xml) : null;
          await tx
            .insertInto("nfse_recebida")
            .values({
              id: uuidv7(), tenant_id: s.tenantId, loja_id: loja, nsu: d.nsu, tipo: d.tipo, tipo_evento: d.tipoEvento, chave: rs?.chave ?? d.chave, numero: rs?.numero ?? null,
              prestador_doc: rs?.prestadorDoc ?? null, prestador_nome: rs?.prestadorNome ?? null, tomador_doc: rs?.tomadorDoc ?? null, emissao: rs?.emissao ?? null,
              valor: rs?.valor ?? 0, descricao: rs?.descricao ?? null, cancelada: 0, xml: d.xml, momento: a.agora(), ...a.controle(),
            })
            .execute();
          novos++;
          // evento de cancelamento marca a NFS-e
          if (d.tipo === "EVENTO" && d.tipoEvento?.startsWith("CANCELAMENTO") && d.chave)
            await tx.updateTable("nfse_recebida").set({ cancelada: 1, atualizado_em: a.agora() }).where("tenant_id", "=", s.tenantId).where("chave", "=", d.chave).where("tipo", "=", "NFSE").execute();
        }
        ultimo = Math.max(ultimo, ...r.documentos.map((d) => d.nsu));
        const ctl = a.controle();
        await tx.updateTable("config_fiscal").set({ ult_nsu_nfse: ultimo, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", ini.cf!.id).execute();
      });
    }
    return c.json({ novos, ultimo_nsu: ultimo });
  });

  /** NFS-e lidas do ADN; papel "tomada" = a loja é a tomadora (serviço que a loja contratou). */
  rota("GET", "/v1/nfse/recebidas", { tela: "notas" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDe(s, c.req.query("loja"), "notas");
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const l = await tx.selectFrom("loja").select("cnpj").where("tenant_id", "=", s.tenantId).where("id", "=", loja).executeTakeFirst();
      const linhas = await tx
        .selectFrom("nfse_recebida")
        .select(["id", "nsu", "chave", "numero", "prestador_doc", "prestador_nome", "tomador_doc", "emissao", "valor", "descricao", "cancelada"])
        .where("tenant_id", "=", s.tenantId)
        .where("loja_id", "=", loja)
        .where("tipo", "=", "NFSE")
        .orderBy("nsu", "desc")
        .limit(200)
        .execute();
      return linhas.map((x) => ({ ...x, cancelada: !!x.cancelada, papel: x.tomador_doc && x.tomador_doc === l?.cnpj ? "tomada" : x.prestador_doc === l?.cnpj ? "emitida" : "outra" }));
    });
    const papel = c.req.query("papel");
    return c.json(papel ? r.filter((x) => x.papel === papel) : r);
  });

  /** Alíquota do ISS do serviço no município e situação do convênio (API oficial de parâmetros municipais). */
  rota("GET", "/v1/nfse/parametros", { tela: "notas" }, async (c) => {
    const s = c.get("sessao");
    const fs = await fiscalDo(c.get("sessao").tenantId);
    await assinatura.exigir(c.get("sessao").tenantId, "nota");
    const loja = lojaDe(s, c.req.query("loja"), "notas");
    const ctribnac = c.req.query("ctribnac") ?? "";
    if (!/^\d{6}$/.test(ctribnac)) throw new ErroApi(422, "codigo_invalido", "Informe o código de tributação nacional (6 números).");
    const r = await a.emTenant(s.tenantId, async (tx) => ({ l: await tx.selectFrom("loja").select("endereco_json").where("tenant_id", "=", s.tenantId).where("id", "=", loja).executeTakeFirst(), cf: await configDaLoja(tx, s.tenantId, loja) }));
    if (!r.cf?.certificado_cifrado || !r.cf.senha_cifrada || !r.l?.endereco_json) throw new ErroApi(422, "sem_certificado", "Configure a loja e o certificado digital.");
    const cMun = c.req.query("cmun") ?? (JSON.parse(r.l.endereco_json) as Endereco).cMun;
    const cert = lerPfx(decifrar(fs.chave, r.cf.certificado_cifrado), decifrar(fs.chave, r.cf.senha_cifrada).toString("utf8"));
    const t = fs.transporteAdn ? { transporte: fs.transporteAdn } : {};
    try {
      const [aliq, conv] = await Promise.all([consultarAliquotaIss({ cMun, cTribNac: ctribnac, competencia: dhBrasilia(a.agora()).slice(0, 10), cert, ...t }), consultarConvenio({ cMun, cert, ...t })]);
      return c.json({ cmun: cMun, aliquota_iss_bp: aliq?.aliquotaBp ?? null, incidencia: aliq?.incidencia ?? null, desde: aliq?.desde ?? null, aderente_emissor_nacional: conv.aderenteEmissorNacional, aderente_ambiente_nacional: conv.aderenteAmbienteNacional });
    } catch (err) {
      throw new ErroApi(422, "adn_indisponivel", `Não consegui consultar os parâmetros do município agora: ${motivoAdn(err)}`);
    }
  });

  rota("POST", "/v1/nfse", { tela: "notas" }, async (c) => {
    const s = c.get("sessao");
    const fs = await fiscalDo(c.get("sessao").tenantId);
    await assinatura.exigir(c.get("sessao").tenantId, "nota");
    const e = await corpo(
      c,
      z.object({
        loja: z.uuid().optional(),
        cliente_id: z.uuid().optional(),
        /** NFS-e da venda: os itens do tipo serviço viram a descrição e o valor; o cliente da venda é o tomador. */
        venda_id: z.uuid().optional(),
        /** Tomador sem cadastro (CPF/CNPJ e nome). */
        tomador: z.object({ documento: z.string().regex(/^[\d./-]{11,18}$/), nome: z.string().trim().min(2).max(150) }).optional(),
        descricao: z.string().trim().min(5, "Descreva o serviço.").max(2000).optional(),
        valor: z.number().int().min(1).optional(),
        ctribnac: z.string().regex(/^\d{6}$/).optional(),
        cnbs: z.string().regex(/^\d{9}$/).optional(),
        /** Serviço prestado em outro município (padrão: o da loja). */
        cmun_prestacao: z.string().regex(/^\d{7}$/).optional(),
        /** O tomador retém o ISS. */
        iss_retido: z.boolean().default(false),
        /** Retenções federais feitas pelo tomador (centavos). */
        retencoes: z.object({ irrf: z.number().int().min(0).optional(), csll: z.number().int().min(0).optional(), cp: z.number().int().min(0).optional() }).optional(),
        /** Reforma: CST/cClassTrib/indicador da operação do IBS/CBS (padrão: tributação integral). */
        ibscbs: z.object({ cst: z.string().regex(/^\d{3}$/), cclass_trib: z.string().regex(/^\d{6}$/), cindop: z.string().regex(/^\d{6}$/).optional() }).optional(),
      }),
    );
    const loja = lojaDe(s, e.loja, "notas");
    // NFS-e da venda: o código do serviço vem do cadastro do serviço vendido (cada serviço pode ter o seu)
    if (e.venda_id && (!e.ctribnac || !e.cnbs)) {
      const cods = await a.emTenant(s.tenantId, (tx) =>
        tx.selectFrom("venda_item").innerJoin("produto", "produto.id", "venda_item.produto_id").select(["produto.ctribnac", "produto.cnbs"]).where("venda_item.tenant_id", "=", s.tenantId).where("venda_item.venda_id", "=", e.venda_id!).where("produto.tipo", "=", "servico").orderBy("venda_item.ordem").execute(),
      );
      const distintos = [...new Set(cods.map((x) => x.ctribnac).filter(Boolean))];
      if (distintos.length > 1 && !e.ctribnac) throw new ErroApi(422, "servicos_codigos_diferentes", "Esta venda tem serviços com códigos de tributação diferentes: emita uma NFS-e para cada um (informe o código).");
      e.ctribnac ??= distintos[0] ?? undefined;
      e.cnbs ??= cods.find((x) => x.cnbs)?.cnbs ?? undefined;
    }
    // regime normal sem alíquota de ISS cadastrada: busca a oficial do município (parâmetros municipais do ADN)
    let aliqAuto: number | null = null;
    {
      const pre = await a.emTenant(s.tenantId, async (tx) => ({ l: await tx.selectFrom("loja").select(["regime", "endereco_json"]).where("tenant_id", "=", s.tenantId).where("id", "=", loja).executeTakeFirst(), cf: await configDaLoja(tx, s.tenantId, loja) }));
      const normal = pre.l?.regime === "presumido" || pre.l?.regime === "real";
      const ct = e.ctribnac ?? pre.cf?.ctribnac_padrao;
      if (normal && pre.cf && !pre.cf.aliq_iss_bp && ct && pre.cf.certificado_cifrado && pre.cf.senha_cifrada && pre.l?.endereco_json) {
        const cert = lerPfx(decifrar(fs.chave, pre.cf.certificado_cifrado), decifrar(fs.chave, pre.cf.senha_cifrada).toString("utf8"));
        const cMun = e.cmun_prestacao ?? (JSON.parse(pre.l.endereco_json) as Endereco).cMun;
        const al = await consultarAliquotaIss({ cMun, cTribNac: ct, competencia: dhBrasilia(a.agora()).slice(0, 10), cert, ...(fs.transporteAdn ? { transporte: fs.transporteAdn } : {}) }).catch(() => null);
        aliqAuto = al?.aliquotaBp ?? null;
      }
    }
    const prep = await a.emTenant(s.tenantId, async (tx) => {
      const l = await tx.selectFrom("loja").select(["cnpj", "regime", "endereco_json", "nome", "telefone"]).where("tenant_id", "=", s.tenantId).where("id", "=", loja).executeTakeFirst();
      const cf = await configDaLoja(tx, s.tenantId, loja);
      if (!l?.cnpj || !l.regime || !l.endereco_json || !cf) throw new ErroApi(422, "sem_config", "Preencha os dados fiscais da loja.");
      if (!cf.certificado_cifrado || !cf.senha_cifrada) throw new ErroApi(422, "sem_certificado", "Envie o certificado digital da loja.");
      const ctribnac = e.ctribnac ?? cf.ctribnac_padrao;
      if (!ctribnac) throw new ErroApi(422, "sem_codigo_servico", "Informe o código de tributação nacional do serviço (ou cadastre um padrão na configuração fiscal).");
      const end = JSON.parse(l.endereco_json) as Endereco;

      // NFS-e da venda: itens do tipo serviço (com o desconto geral da venda rateado) e o cliente da venda
      let descricao = e.descricao ?? null;
      let valor = e.valor ?? null;
      let clienteId = e.cliente_id ?? null;
      let cpfVenda: string | null = null;
      if (e.venda_id) {
        const v = await tx.selectFrom("venda").select(["loja_id", "status", "cliente_id", "cpf_nota", "subtotal", "desconto"]).where("tenant_id", "=", s.tenantId).where("id", "=", e.venda_id).executeTakeFirst();
        if (!v || v.loja_id !== loja) throw naoEncontrado("Venda");
        if (v.status === "cancelada") throw new ErroApi(409, "venda_cancelada", "Venda cancelada não gera nota.");
        const ja = await tx.selectFrom("nota_fiscal").select("id").where("tenant_id", "=", s.tenantId).where("venda_id", "=", e.venda_id).where("modelo", "=", 0).where("status", "in", ["autorizada", "pendente"]).executeTakeFirst();
        if (ja) throw new ErroApi(409, "venda_ja_tem_nfse", "Esta venda já tem NFS-e.");
        const servicos = await tx
          .selectFrom("venda_item")
          .innerJoin("produto", "produto.id", "venda_item.produto_id")
          .select(["venda_item.descricao", "venda_item.quantidade", "venda_item.total"])
          .where("venda_item.tenant_id", "=", s.tenantId)
          .where("venda_item.venda_id", "=", e.venda_id)
          .where("produto.tipo", "=", "servico")
          .orderBy("venda_item.ordem")
          .execute();
        if (!servicos.length) throw new ErroApi(422, "venda_sem_servico", "Esta venda não tem serviço. Produto vai na NFC-e ou NF-e.");
        const bruto = servicos.reduce((t, x) => t + x.total, 0);
        valor ??= bruto - (v.desconto && v.subtotal ? Math.round((v.desconto * bruto) / v.subtotal) : 0);
        descricao ??= servicos.map((x) => (x.quantidade === 1000 ? x.descricao : `${x.descricao} (${x.quantidade / 1000})`)).join("; ");
        clienteId ??= v.cliente_id;
        cpfVenda = v.cpf_nota;
      }
      if (!descricao || descricao.length < 5) throw new ErroApi(422, "sem_descricao", "Descreva o serviço.");
      if (!valor || valor < 1) throw new ErroApi(422, "sem_valor", "Informe o valor do serviço.");

      let tomador: { cpf?: string; cnpj?: string; nome: string; endereco?: Endereco | null; email?: string | null } | null = null;
      if (clienteId) {
        const cli = await tx.selectFrom("cliente").select(["nome", "documento", "email", "endereco_json"]).where("tenant_id", "=", s.tenantId).where("id", "=", clienteId).executeTakeFirst();
        if (!cli) throw naoEncontrado("Cliente");
        const doc = soDigitos(cli.documento);
        if (doc.length !== 11 && doc.length !== 14) throw new ErroApi(422, "cliente_sem_documento", `Cadastre o CPF ou CNPJ de ${cli.nome}.`);
        tomador = { ...(doc.length === 14 ? { cnpj: doc } : { cpf: doc }), nome: cli.nome, email: cli.email, endereco: cli.endereco_json ? (JSON.parse(cli.endereco_json) as Endereco) : null };
      } else if (e.tomador) {
        const doc = soDigitos(e.tomador.documento);
        tomador = { ...(doc.length === 14 ? { cnpj: doc } : { cpf: doc }), nome: e.tomador.nome };
      } else if (cpfVenda && (soDigitos(cpfVenda).length === 11 || soDigitos(cpfVenda).length === 14)) {
        // CPF na nota sem cadastro: tomador identificado só pelo documento
        const doc = soDigitos(cpfVenda);
        tomador = { ...(doc.length === 14 ? { cnpj: doc } : { cpf: doc }), nome: "Consumidor" };
      }

      const numero = cf.proximo_dps;
      const ctl = a.controle();
      await tx.updateTable("config_fiscal").set({ proximo_dps: numero + 1, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", cf.id).execute();
      const dh = dhBrasilia(a.agora());
      const reg = regimeDps(l.regime as Regime);
      let dps;
      try {
        dps = gerarDps({
          ambiente: cf.ambiente_nfse === 1 ? 1 : 2,
          dhEmi: dh,
          competencia: dh.slice(0, 10),
          serie: cf.serie_dps,
          numero,
          cMunEmissor: end.cMun,
          prestador: { cnpj: l.cnpj, im: cf.im, fone: l.telefone, opSimpNac: reg.opSimpNac, regApTribSN: reg.regApTribSN, regEspTrib: 0 },
          tomador,
          servico: { cMunPrestacao: e.cmun_prestacao ?? end.cMun, cTribNac: ctribnac, cNBS: e.cnbs ?? cf.cnbs_padrao, descricao },
          valor,
          aliqIssBp: reg.opSimpNac === 1 ? (cf.aliq_iss_bp ?? aliqAuto) : null,
          pTotTribSNBp: cf.ptottribsn_bp,
          tpRetISSQN: e.iss_retido ? 2 : 1,
          // regime normal: PIS/COFINS da operação (cumulativo no Presumido, não cumulativo no Real) e retenções informadas
          ...(reg.opSimpNac === 1
            ? {
                federal: (() => {
                  const [pp, pcof] = l.regime === "real" ? [165, 760] : [65, 300];
                  return {
                    pisCofins: { cst: "01", base: valor, aliqPisBp: pp, aliqCofinsBp: pcof, vPis: Math.round((valor * pp) / 10000), vCofins: Math.round((valor * pcof) / 10000) },
                    vRetIRRF: e.retencoes?.irrf ?? null,
                    vRetCSLL: e.retencoes?.csll ?? null,
                    vRetCP: e.retencoes?.cp ?? null,
                  };
                })(),
                ibscbs: { cst: e.ibscbs?.cst ?? "000", cClassTrib: e.ibscbs?.cclass_trib ?? "000001", cIndOp: e.ibscbs?.cindop ?? null, indFinal: tomador?.cpf ? 1 : 0 },
              }
            : {}),
        });
      } catch (err) {
        throw new ErroApi(422, "nfse_invalida", err instanceof Error ? err.message : "DPS inválida.");
      }
      const cert = lerPfx(decifrar(fs.chave, cf.certificado_cifrado), decifrar(fs.chave, cf.senha_cifrada).toString("utf8"));
      const xml = assinarXml(dps.xml, "infDPS", cert, "infDPS", 256);
      const notaId = uuidv7();
      await tx
        .insertInto("nota_fiscal")
        .values({
          id: notaId, tenant_id: s.tenantId, loja_id: loja, venda_id: e.venda_id ?? null, pedido_id: null, modelo: 0, serie: cf.serie_dps, numero, chave: null, ambiente: cf.ambiente_nfse === 1 ? 1 : 2, tp_emis: 1, status: "pendente",
          cstat: null, motivo: null, protocolo: null, total: valor, xml, usuario_id: s.usuarioId, momento: a.agora(), autorizada_em: null, cancelada_em: null, finalidade: 1, ref_chave: null, ...ctl,
        })
        .execute();
      return { notaId, xml, ambiente: (cf.ambiente_nfse === 1 ? 1 : 2) as 1 | 2, cert, idDps: dps.id };
    });

    let r;
    try {
      r = await enviarDpsComRepeticao({ ambiente: prep.ambiente, cert: prep.cert, dpsAssinada: prep.xml, idDps: prep.idDps, ...(fs.transporteNfse ? { transporte: fs.transporteNfse } : {}) });
    } catch (err) {
      await a.emTenant(s.tenantId, (tx) => tx.updateTable("nota_fiscal").set({ motivo: err instanceof Error ? err.message.slice(0, 200) : "falha", atualizado_em: a.agora() }).where("id", "=", prep.notaId).execute());
      return c.json({ id: prep.notaId, status: "pendente", motivo: "A Sefin Nacional não respondeu. A nota ficou pendente." }, 202);
    }
    const status = r.ok ? "autorizada" : "rejeitada";
    const motivo = r.ok ? (r.alertas.map((x) => `${x.codigo} ${x.descricao}`).join("; ") || null) : r.erros.map((x) => `${x.codigo} - ${x.descricao}`).join("; ");
    await a.emTenant(s.tenantId, async (tx) => {
      const ctl = a.controle();
      await tx
        .updateTable("nota_fiscal")
        .set({ status, chave: r.chaveAcesso, cstat: r.ok ? "100" : (r.erros[0]?.codigo ?? String(r.status)), motivo, ...(r.nfseXml ? { xml: r.nfseXml } : {}), autorizada_em: r.ok ? a.agora() : null, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc })
        .where("id", "=", prep.notaId)
        .execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "notas", acao: "emitir_nfse", entidade: "nota_fiscal", entidadeId: prep.notaId, depois: { dps: prep.idDps, status, chave: r.chaveAcesso } });
    });
    return c.json({ id: prep.notaId, status, chave: r.chaveAcesso, erros: r.erros, alertas: r.alertas }, r.ok ? 201 : 422);
  });

  rota("POST", "/v1/vendas/:id/nfce", { tela: "pdv" }, (c) => emitirDaVenda(c, 65));
  rota("POST", "/v1/vendas/:id/nfe", { tela: "notas" }, (c) => emitirDaVenda(c, 55));

  // ================= SPED Fiscal (EFD ICMS/IPI) do mês =================
  /** Notas do mês (saídas autorizadas e canceladas, entradas lançadas) com o nosso código dos itens comprados. */
  async function documentosDoMes(c: Context<Env>) {
    const s = c.get("sessao");
    const loja = lojaDe(s, c.req.query("loja"), "notas");
    const mes = c.req.query("mes") ?? "";
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) throw new ErroApi(422, "mes_invalido", "Informe o mês no formato AAAA-MM.");
    const [ano, m] = mes.split("-").map(Number) as [number, number];
    // mês no horário de Brasília (UTC−3)
    const ini = Date.UTC(ano, m - 1, 1, 3);
    const fim = Date.UTC(ano, m, 1, 3) - 1;
    const ultimo = new Date(Date.UTC(ano, m, 0)).getUTCDate();
    const r = await a.emTenant(s.tenantId, async (tx) => {
      const l = await tx.selectFrom("loja").select(["cnpj", "ie", "endereco_json", "nome", "telefone"]).where("tenant_id", "=", s.tenantId).where("id", "=", loja).executeTakeFirst();
      const cf = await configDaLoja(tx, s.tenantId, loja);
      if (!l?.cnpj || !l.endereco_json || !cf) throw new ErroApi(422, "sem_config", "Preencha os dados fiscais da loja.");
      const notas = await tx.selectFrom("nota_fiscal").select(["xml", "status"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("status", "in", ["autorizada", "cancelada"]).where("momento", ">=", ini).where("momento", "<=", fim).where("apagado_em", "is", null).orderBy("momento").execute();
      const entradas = await tx.selectFrom("entrada_nota").select(["id", "xml", "fornecedor_id", "lancada_em"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("status", "=", "lancada").where("lancada_em", ">=", ini).where("lancada_em", "<=", fim).where("apagado_em", "is", null).orderBy("lancada_em").execute();
      const fornecedores = [...new Set(entradas.map((e) => e.fornecedor_id).filter((x): x is string => !!x))];
      const casados = fornecedores.length
        ? await tx
            .selectFrom("produto_fornecedor as pf")
            .innerJoin("produto as p", "p.id", "pf.produto_id")
            .select(["pf.fornecedor_id", "pf.codigo as cod_forn", "p.codigo", "p.descricao", "p.unidade", "p.ncm", "p.cest"])
            .where("pf.tenant_id", "=", s.tenantId)
            .where("pf.fornecedor_id", "in", fornecedores)
            .execute()
        : [];
      const inutilizadas = await tx.selectFrom("inutilizacao").select(["modelo", "serie", "inicio", "fim", "momento"]).where("tenant_id", "=", s.tenantId).where("loja_id", "=", loja).where("status", "=", "homologada").where("momento", ">=", ini).where("momento", "<=", fim).where("apagado_em", "is", null).orderBy("momento").execute();
      return { l, cf, notas, entradas, casados, inutilizadas };
    });
    const endereco = JSON.parse(r.l.endereco_json!) as Endereco;
    const docs: DocumentoEfd[] = [
      ...r.notas.filter((n) => n.xml).map((n) => ({ xml: n.xml!, tipo: "saida" as const, cancelada: n.status === "cancelada" })),
      ...r.entradas.map((e) => {
        const compra = lerNotaCompra(e.xml);
        const itens: DocumentoEfd["itens"] = {};
        for (const it of compra.itens) {
          const p = r.casados.find((x) => x.fornecedor_id === e.fornecedor_id && x.cod_forn === it.codigo);
          if (p) itens[it.n] = { codigo: p.codigo, descricao: p.descricao, unidade: p.unidade, ncm: p.ncm, cest: p.cest, ean: /^\d{8,14}$/.test(p.codigo) ? p.codigo : null };
        }
        return { xml: e.xml, tipo: "entrada" as const, itens, dataEntrada: dhBrasilia(e.lancada_em ?? ini).slice(0, 10) };
      }),
    ];
    const empresa = { nome: r.cf.razao_social ?? r.l.nome, fantasia: r.l.nome, cnpj: r.l.cnpj!, uf: endereco.uf, ie: r.l.ie ?? "", cMun: endereco.cMun, cep: endereco.cep, endereco: endereco.logradouro, numero: endereco.numero, complemento: endereco.complemento ?? null, bairro: endereco.bairro, fone: r.l.telefone };
    const inutilizadas = r.inutilizadas.map((x) => ({ modelo: (x.modelo === 65 ? 65 : 55) as 55 | 65, serie: x.serie, inicio: x.inicio, fim: x.fim, data: dhBrasilia(x.momento).slice(0, 10) }));
    return { r, mes, de: `${mes}-01`, ate: `${mes}-${String(ultimo).padStart(2, "0")}`, docs, empresa, endereco, inutilizadas };
  }

  rota("GET", "/v1/fiscal/sped", { tela: "notas" }, async (c) => {
    const { r, mes, de, ate, docs, empresa, inutilizadas } = await documentosDoMes(c);
    const texto = gerarEfd({ empresa, contador: r.cf.contador_json ? JSON.parse(r.cf.contador_json) : null, de, ate, documentos: docs, inutilizadas });
    return c.body(texto, 200, {
      "content-type": "text/plain; charset=utf-8",
      "content-disposition": `attachment; filename="EFD_${r.l.cnpj}_${mes}.txt"`,
      "x-caixai-aviso": r.cf.contador_json ? "rascunho-validar-no-pva" : "falta-contador-0100",
    });
  });

  // ================= Sintegra (Convênio 57/95) do mês =================
  rota("GET", "/v1/fiscal/sintegra", { tela: "notas" }, async (c) => {
    const { r, mes, de, ate, docs, empresa, endereco, inutilizadas } = await documentosDoMes(c);
    const contador = r.cf.contador_json ? (JSON.parse(r.cf.contador_json) as { nome?: string }) : null;
    const texto = gerarSintegra({ empresa: { ...empresa, municipio: endereco.municipio, contato: contador?.nome ?? null }, de, ate, documentos: docs, inutilizadas });
    return c.body(texto, 200, {
      "content-type": "text/plain; charset=utf-8",
      "content-disposition": `attachment; filename="SINTEGRA_${r.l.cnpj}_${mes}.txt"`,
      "x-caixai-aviso": "rascunho-validar-no-validador-da-uf",
    });
  });

  // ================= consulta e cancelamento =================
  rota("GET", "/v1/notas", { tela: "notas" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDe(s, c.req.query("loja"), "notas");
    const st = c.req.query("status");
    const r = await a.emTenant(s.tenantId, (tx) => {
      let q = tx.selectFrom("nota_fiscal as n").leftJoin("venda as vn", "vn.id", "n.venda_id").leftJoin("cliente as cl", "cl.id", "vn.cliente_id").select(["n.id", "n.venda_id", "n.modelo", "n.serie", "n.numero", "n.chave", "n.status", "n.cstat", "n.motivo", "n.protocolo", "n.total", "n.ambiente", "n.momento", "cl.nome as cliente"]).where("n.tenant_id", "=", s.tenantId).where("n.loja_id", "=", loja).where("n.apagado_em", "is", null);
      if (st) q = q.where("n.status", "=", st);
      const busca = filtroBusca(palavrasDe(c.req.query("q")), { alias: "n", clienteAlias: "cl", textos: ["n.chave"], itens: { tabela: "venda_item", fk: "venda_id", ref: "n.venda_id" } });
      if (busca) q = q.where(busca);
      return q.orderBy("n.momento", "desc").limit(200).execute();
    });
    return c.json(r);
  });

  rota("GET", "/v1/notas/:id", { tela: "notas" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const n = await a.emTenant(s.tenantId, async (tx) => {
      const n = await tx.selectFrom("nota_fiscal").selectAll().where("tenant_id", "=", s.tenantId).where("id", "=", id).executeTakeFirst();
      if (!n) return null;
      const eventos = await tx.selectFrom("nota_evento").select(["id", "tipo", "seq", "cstat", "motivo", "protocolo", "texto", "momento"]).where("nota_id", "=", id).orderBy("momento").execute();
      return { ...n, eventos };
    });
    if (!n) throw naoEncontrado("Nota");
    exigirTela(s.acesso, "notas", n.loja_id);
    if (c.req.query("pdf") === "1" && n.modelo === 65 && n.xml) {
      // cupom da NFC-e em PDF (loja sem impressora manda ao cliente pelo celular; vale também em contingência)
      return c.body((await gerarDanfcePdf(n.xml)) as unknown as ArrayBuffer, 200, { "content-type": "application/pdf", "content-disposition": `inline; filename="NFCe-${n.numero}.pdf"` });
    }
    if (c.req.query("pdf") === "1") {
      if ((n.modelo !== 55 && n.modelo !== 0) || !n.xml || (n.modelo === 0 && n.status !== "autorizada" && n.status !== "cancelada")) throw new ErroApi(409, "sem_danfe", "O PDF é da NF-e (DANFE) e da NFS-e autorizada (DANFSe).");
      return c.body((await (n.modelo === 0 ? gerarDanfsePdf(n.xml) : gerarDanfePdf(n.xml))) as unknown as ArrayBuffer, 200, { "content-type": "application/pdf", "content-disposition": `inline; filename="${n.chave}.pdf"` });
    }
    if (c.req.query("xml") === "1") return c.body(n.xml ?? "", 200, { "content-type": "application/xml; charset=utf-8", "content-disposition": `attachment; filename="${n.chave}.xml"` });
    // itens da NF-e/NFC-e (para escolher o que devolver), quantidade em milésimos e valor em centavos
    let itens: { n: number; codigo: string; descricao: string; unidade: string; quantidade: number; valor: number }[] = [];
    if ((n.modelo === 55 || n.modelo === 65) && n.xml) {
      try {
        itens = lerNotaCompra(n.xml).itens.map((i) => ({ n: i.n, codigo: i.codigo, descricao: i.descricao, unidade: i.unidade, quantidade: i.quantidade, valor: i.vProd - i.vDesc }));
      } catch {
        itens = [];
      }
    }
    return c.json({ ...n, xml: undefined, tem_xml: !!n.xml, itens });
  });

  /** Carta de correção (CC-e) da NF-e autorizada: até 20, cada uma substitui a anterior. Não corrige valor, imposto, quantidade nem destinatário. */
  rota("POST", "/v1/notas/:id/correcao", { tela: "notas" }, async (c) => {
    const s = c.get("sessao");
    const fs = await fiscalDo(c.get("sessao").tenantId);
    await assinatura.exigir(c.get("sessao").tenantId, "nota");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ texto: z.string().trim().min(15, "Descreva a correção com pelo menos 15 letras.").max(1000) }));
    const prep = await a.emTenant(s.tenantId, async (tx) => {
      const n = await tx.selectFrom("nota_fiscal").selectAll().where("tenant_id", "=", s.tenantId).where("id", "=", id).executeTakeFirst();
      if (!n) throw naoEncontrado("Nota");
      exigirTela(s.acesso, "notas", n.loja_id);
      if (n.modelo !== 55) throw new ErroApi(409, "sem_cce", "Carta de correção é só da NF-e (modelo 55). NFC-e errada se cancela.");
      if (n.status !== "autorizada" || !n.chave) throw new ErroApi(409, "nao_autorizada", "Só nota autorizada recebe carta de correção.");
      const feitas = await tx.selectFrom("nota_evento").select("seq").where("nota_id", "=", id).where("tipo", "=", "carta_correcao").where("protocolo", "is not", null).execute();
      const seq = feitas.reduce((m, x) => Math.max(m, x.seq), 0) + 1;
      if (seq > 20) throw new ErroApi(409, "limite_cce", "Esta nota já tem 20 cartas de correção (o limite da SEFAZ).");
      const l = await tx.selectFrom("loja").select(["cnpj", "endereco_json"]).where("id", "=", n.loja_id).executeTakeFirst();
      const cf = await configDaLoja(tx, s.tenantId, n.loja_id);
      if (!cf?.certificado_cifrado || !cf.senha_cifrada || !l?.cnpj) throw new ErroApi(422, "sem_certificado", "Envie o certificado digital da loja.");
      const cert = lerPfx(decifrar(fs.chave, cf.certificado_cifrado), decifrar(fs.chave, cf.senha_cifrada).toString("utf8"));
      return { n, cert, seq, cnpj: l.cnpj, uf: (JSON.parse(l.endereco_json ?? "{}") as Endereco).uf ?? "GO" };
    });
    const amb = prep.n.ambiente === 1 ? 1 : 2;
    const r = await enviarEvento(
      { uf: prep.uf, ambiente: amb, cert: prep.cert, ...(fs.transporte ? { transporte: fs.transporte } : {}) },
      { tipo: "carta_correcao", ambiente: amb, cnpj: prep.cnpj, chave: prep.n.chave!, dhEvento: dhBrasilia(a.agora()), seq: prep.seq, texto: e.texto },
      prep.n.numero,
    );
    await a.emTenant(s.tenantId, async (tx) => {
      await tx
        .insertInto("nota_evento")
        .values({ id: uuidv7(), tenant_id: s.tenantId, nota_id: id, tipo: "carta_correcao", seq: prep.seq, cstat: r.cStat, motivo: r.xMotivo, protocolo: r.aceito ? r.protocolo : null, texto: e.texto, xml: r.procEvento, usuario_id: s.usuarioId, momento: a.agora(), ...a.controle() })
        .execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "notas", acao: "carta_correcao", entidade: "nota_fiscal", entidadeId: id, depois: { seq: prep.seq, cstat: r.cStat } });
    });
    if (!r.aceito) throw new ErroApi(422, "cce_recusada", `A SEFAZ recusou a carta de correção: ${r.xMotivo ?? r.cStat}`);
    return c.json({ ok: true, seq: prep.seq, protocolo: r.protocolo });
  });

  /** Inutiliza uma faixa de números que nunca vai virar nota (pulo de numeração, nota rejeitada que não será reenviada). */
  rota("POST", "/v1/fiscal/inutilizacoes", { tela: "notas" }, async (c) => {
    const s = c.get("sessao");
    const fs = await fiscalDo(c.get("sessao").tenantId);
    await assinatura.exigir(c.get("sessao").tenantId, "nota");
    const e = await corpo(
      c,
      z
        .object({
          loja: z.uuid().optional(),
          modelo: z.union([z.literal(55), z.literal(65)]),
          serie: z.number().int().min(0).max(999),
          inicio: z.number().int().min(1).max(999_999_999),
          fim: z.number().int().min(1).max(999_999_999),
          justificativa: z.string().trim().min(15, "Explique o motivo com pelo menos 15 letras.").max(255),
        })
        .refine((x) => x.fim >= x.inicio, { message: "O número final não pode ser menor que o inicial.", path: ["fim"] })
        .refine((x) => x.fim - x.inicio < 10_000, { message: "Faixa grande demais: confira os números.", path: ["fim"] }),
    );
    const loja = lojaDe(s, e.loja, "notas");
    const prep = await a.emTenant(s.tenantId, async (tx) => {
      // número que já virou nota válida não se inutiliza
      const usada = await tx
        .selectFrom("nota_fiscal")
        .select(["numero", "status"])
        .where("tenant_id", "=", s.tenantId)
        .where("loja_id", "=", loja)
        .where("modelo", "=", e.modelo)
        .where("serie", "=", e.serie)
        .where("numero", ">=", e.inicio)
        .where("numero", "<=", e.fim)
        .where("status", "in", ["autorizada", "cancelada", "denegada", "contingencia"])
        .executeTakeFirst();
      if (usada) throw new ErroApi(409, "numero_usado", `O número ${usada.numero} já é uma nota ${usada.status}: não pode ser inutilizado.`);
      const l = await tx.selectFrom("loja").select(["cnpj", "endereco_json"]).where("tenant_id", "=", s.tenantId).where("id", "=", loja).executeTakeFirst();
      const cf = await configDaLoja(tx, s.tenantId, loja);
      if (!cf?.certificado_cifrado || !cf.senha_cifrada || !l?.cnpj) throw new ErroApi(422, "sem_certificado", "Envie o certificado digital da loja.");
      const cert = lerPfx(decifrar(fs.chave, cf.certificado_cifrado), decifrar(fs.chave, cf.senha_cifrada).toString("utf8"));
      return { cert, cnpj: l.cnpj, uf: (JSON.parse(l.endereco_json ?? "{}") as Endereco).uf ?? "GO", ambiente: (cf.ambiente === 1 ? 1 : 2) as 1 | 2, cf };
    });
    const ano = Number(dhBrasilia(a.agora()).slice(0, 4));
    let r;
    try {
      r = await inutilizar(
        { uf: prep.uf, ambiente: prep.ambiente, cert: prep.cert, ...(fs.transporte ? { transporte: fs.transporte } : {}) },
        { ambiente: prep.ambiente, uf: prep.uf, cnpj: prep.cnpj, ano, modelo: e.modelo, serie: e.serie, inicio: e.inicio, fim: e.fim, justificativa: e.justificativa },
      );
    } catch (err) {
      throw new ErroApi(503, "sefaz_indisponivel", `A SEFAZ não respondeu (${err instanceof Error ? err.message : "erro"}). Tente de novo.`);
    }
    const id = uuidv7();
    await a.emTenant(s.tenantId, async (tx) => {
      const ctl = a.controle();
      await tx
        .insertInto("inutilizacao")
        .values({ id, tenant_id: s.tenantId, loja_id: loja, modelo: e.modelo, serie: e.serie, inicio: e.inicio, fim: e.fim, ano, justificativa: e.justificativa, status: r.aceito ? "homologada" : "rejeitada", cstat: r.cStat, motivo: r.xMotivo, protocolo: r.protocolo, xml: r.procInut, usuario_id: s.usuarioId, momento: a.agora(), ...ctl })
        .execute();
      if (r.aceito) {
        // tentativas rejeitadas/pendentes nessa faixa deixam de ser reenviadas
        await tx
          .updateTable("nota_fiscal")
          .set({ status: "inutilizada", atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc })
          .where("tenant_id", "=", s.tenantId)
          .where("loja_id", "=", loja)
          .where("modelo", "=", e.modelo)
          .where("serie", "=", e.serie)
          .where("numero", ">=", e.inicio)
          .where("numero", "<=", e.fim)
          .where("status", "in", ["rejeitada", "pendente", "substituida"])
          .execute();
        // faixa que alcança o próximo número: a numeração pula para depois dela
        const nfce = e.modelo === 65;
        const proximo = nfce ? prep.cf.proximo_nfce : prep.cf.proximo_nfe;
        const serieAtual = nfce ? prep.cf.serie_nfce : prep.cf.serie_nfe;
        if (serieAtual === e.serie && proximo >= e.inicio && proximo <= e.fim)
          await tx
            .updateTable("config_fiscal")
            .set({ ...(nfce ? { proximo_nfce: e.fim + 1 } : { proximo_nfe: e.fim + 1 }), atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc })
            .where("id", "=", prep.cf.id)
            .execute();
      }
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "notas", acao: "inutilizar", entidade: "inutilizacao", entidadeId: id, depois: { modelo: e.modelo, serie: e.serie, inicio: e.inicio, fim: e.fim, cstat: r.cStat } });
    });
    if (!r.aceito) throw new ErroApi(422, "inutilizacao_recusada", `A SEFAZ recusou: ${r.xMotivo ?? r.cStat}`);
    return c.json({ id, status: "homologada", protocolo: r.protocolo }, 201);
  });

  /** O que pede ação do lojista: contingência rejeitada, número pulado sem inutilizar, nota presa em pendente. */
  rota("GET", "/v1/fiscal/avisos", { tela: "notas" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDe(s, c.req.query("loja"), "notas");
    const umaHora = a.agora() - 3_600_000;
    const notas = await a.emTenant(s.tenantId, (tx) =>
      tx
        .selectFrom("nota_fiscal")
        .select(["id", "modelo", "serie", "numero", "status", "tp_emis", "motivo", "momento"])
        .where("tenant_id", "=", s.tenantId)
        .where("loja_id", "=", loja)
        .where("apagado_em", "is", null)
        .where((w) => w.or([w.and([w("status", "=", "rejeitada"), w("tp_emis", "=", 9)]), w("status", "=", "substituida"), w.and([w("status", "=", "pendente"), w("momento", "<", umaHora)])]))
        .orderBy("momento", "desc")
        .limit(50)
        .execute(),
    );
    const de = (f: (n: (typeof notas)[number]) => boolean) => notas.filter(f).map(({ id, modelo, serie, numero, motivo, momento }) => ({ id, modelo, serie, numero, motivo, momento }));
    return c.json({
      contingencia_rejeitada: de((n) => n.status === "rejeitada"),
      a_inutilizar: de((n) => n.status === "substituida"),
      pendentes: de((n) => n.status === "pendente"),
    });
  });

  rota("GET", "/v1/fiscal/inutilizacoes", { tela: "notas" }, async (c) => {
    const s = c.get("sessao");
    const loja = lojaDe(s, c.req.query("loja"), "notas");
    return c.json(
      await a.emTenant(s.tenantId, (tx) =>
        tx
          .selectFrom("inutilizacao")
          .select(["id", "modelo", "serie", "inicio", "fim", "ano", "justificativa", "status", "cstat", "motivo", "protocolo", "momento"])
          .where("tenant_id", "=", s.tenantId)
          .where("loja_id", "=", loja)
          .orderBy("momento", "desc")
          .limit(100)
          .execute(),
      ),
    );
  });

  rota("POST", "/v1/notas/:id/cancelar", { tela: "notas" }, async (c) => {
    const s = c.get("sessao");
    const fs = await fiscalDo(c.get("sessao").tenantId);
    await assinatura.exigir(c.get("sessao").tenantId, "nota");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ motivo: z.string().trim().min(15, "Explique o motivo com pelo menos 15 letras.").max(255) }));
    const prep = await a.emTenant(s.tenantId, async (tx) => {
      const n = await tx.selectFrom("nota_fiscal").selectAll().where("tenant_id", "=", s.tenantId).where("id", "=", id).executeTakeFirst();
      if (!n) throw naoEncontrado("Nota");
      exigirTela(s.acesso, "notas", n.loja_id);
      if (n.status !== "autorizada" || !n.chave || (n.modelo !== 0 && !n.protocolo)) throw new ErroApi(409, "nao_autorizada", "Só nota autorizada pode ser cancelada.");
      const l = await tx.selectFrom("loja").select(["cnpj", "endereco_json"]).where("id", "=", n.loja_id).executeTakeFirst();
      const cf = await configDaLoja(tx, s.tenantId, n.loja_id);
      if (!cf?.certificado_cifrado || !cf.senha_cifrada || !l?.cnpj) throw new ErroApi(422, "sem_certificado", "Envie o certificado digital da loja.");
      const cert = lerPfx(decifrar(fs.chave, cf.certificado_cifrado), decifrar(fs.chave, cf.senha_cifrada).toString("utf8"));
      return { n, cert, cnpj: l.cnpj, uf: (JSON.parse(l.endereco_json ?? "{}") as Endereco).uf ?? "GO" };
    });
    // NFS-e: evento de cancelamento (e101101) na Sefin Nacional
    if (prep.n.modelo === 0) {
      const amb = prep.n.ambiente === 1 ? 1 : 2;
      const ped = gerarCancelamentoNfse({ ambiente: amb, dhEvento: dhBrasilia(a.agora()), cnpjAutor: prep.cnpj, chave: prep.n.chave!, cMotivo: 9, xMotivo: e.motivo });
      const assinado = assinarXml(ped.xml, "infPedReg", prep.cert);
      const rn = await enviarEventoNfse({ ambiente: amb, cert: prep.cert, chave: prep.n.chave!, pedidoAssinado: assinado, ...(fs.transporteNfse ? { transporte: fs.transporteNfse } : {}) });
      const motivoSefin = rn.erros.map((x) => `${x.codigo} - ${x.descricao}`).join("; ") || null;
      await a.emTenant(s.tenantId, async (tx) => {
        const ctl = a.controle();
        await tx.insertInto("nota_evento").values({ id: uuidv7(), tenant_id: s.tenantId, nota_id: id, tipo: "cancelamento", seq: 1, cstat: rn.ok ? "101101" : (rn.erros[0]?.codigo ?? String(rn.status)), motivo: motivoSefin, protocolo: null, texto: e.motivo, xml: rn.eventoXml ?? assinado, usuario_id: s.usuarioId, momento: a.agora(), ...ctl }).execute();
        if (rn.ok) await tx.updateTable("nota_fiscal").set({ status: "cancelada", cancelada_em: a.agora(), atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", id).execute();
        await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "notas", acao: "cancelar_nfse", entidade: "nota_fiscal", entidadeId: id, depois: { ok: rn.ok, motivo: e.motivo } });
      });
      if (!rn.ok) throw new ErroApi(422, "cancelamento_recusado", `A Sefin Nacional recusou: ${motivoSefin ?? rn.status}`);
      return c.json({ ok: true, protocolo: null });
    }
    const r = await enviarEvento(
      { uf: prep.uf, ambiente: prep.n.ambiente === 1 ? 1 : 2, cert: prep.cert, ...(fs.transporte ? { transporte: fs.transporte } : {}) },
      { tipo: "cancelamento", ambiente: prep.n.ambiente === 1 ? 1 : 2, cnpj: prep.cnpj, chave: prep.n.chave!, dhEvento: dhBrasilia(a.agora()), protocolo: prep.n.protocolo!, texto: e.motivo },
      prep.n.numero,
    );
    await a.emTenant(s.tenantId, async (tx) => {
      const ctl = a.controle();
      await tx.insertInto("nota_evento").values({ id: uuidv7(), tenant_id: s.tenantId, nota_id: id, tipo: "cancelamento", seq: 1, cstat: r.cStat, motivo: r.xMotivo, protocolo: r.protocolo, texto: e.motivo, xml: r.procEvento, usuario_id: s.usuarioId, momento: a.agora(), ...ctl }).execute();
      if (r.aceito) await tx.updateTable("nota_fiscal").set({ status: "cancelada", cancelada_em: a.agora(), atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", id).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "notas", acao: "cancelar_nota", entidade: "nota_fiscal", entidadeId: id, depois: { cstat: r.cStat, motivo: e.motivo } });
    });
    if (!r.aceito) throw new ErroApi(422, "cancelamento_recusado", `A SEFAZ recusou: ${r.xMotivo ?? r.cStat}`);
    return c.json({ ok: true, protocolo: r.protocolo });
  });

  // ================= CT-e (spec 73 §8.6): transportadora, modal rodoviário =================
  const EntradaCte = z.object({
    loja_id: z.uuid().optional(),
    remetente_id: z.uuid(),
    destinatario_id: z.uuid(),
    tomador: z.enum(["remetente", "destinatario"]).default("remetente"),
    chaves_nfe: z.array(z.string().transform((x) => x.replace(/\D/g, ""))).min(1).max(200),
    valor_frete: z.number().int().positive(),
    componentes: z.array(z.object({ nome: z.string().trim().min(1).max(15), valor: z.number().int().positive() })).max(10).optional(),
    icms: z.object({ cst: z.enum(["00", "20", "40", "41", "51", "90", "SN"]), aliquota_bp: z.number().int().min(0).max(3000).optional(), reducao_bp: z.number().int().min(0).max(10000).optional() }).optional(),
    carga: z.object({ valor: z.number().int().positive(), produto: z.string().trim().min(2).max(60), peso_kg: z.number().positive(), volumes: z.number().int().positive().optional() }),
    rntrc: z.string().regex(/^\d{8}$/, "RNTRC com 8 números.").optional(),
    observacao: z.string().trim().max(2000).optional(),
  });

  rota("POST", "/v1/cte", { tela: "notas" }, async (c) => {
    const s = c.get("sessao");
    const e = await corpo(c, EntradaCte);
    const loja = lojaDe(s, e.loja_id, "notas");
    const fs = await fiscalDo(s.tenantId);
    const prep = await a.emTenant(s.tenantId, async (tx) => {
      const l = await tx.selectFrom("loja").select(["cnpj", "ie", "regime", "endereco_json", "nome"]).where("tenant_id", "=", s.tenantId).where("id", "=", loja).executeTakeFirst();
      const cf = await configDaLoja(tx, s.tenantId, loja);
      if (!l?.cnpj || !l.endereco_json || !cf?.certificado_cifrado || !cf.senha_cifrada) throw new ErroApi(409, "fiscal_incompleto", "Configure CNPJ, endereço e certificado da loja em Notas fiscais > Configuração.");
      const rntrc = e.rntrc ?? cf.rntrc ?? "";
      if (!/^\d{8}$/.test(rntrc)) throw new ErroApi(422, "sem_rntrc", "Informe o RNTRC da transportadora (registro na ANTT, 8 números).");
      const parte = async (id: string) => {
        const cl = await tx.selectFrom("cliente").select(["nome", "documento", "email", "telefone", "endereco_json"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).where("apagado_em", "is", null).executeTakeFirst();
        if (!cl) throw naoEncontrado("Cliente");
        const en = (cl.endereco_json ? (typeof cl.endereco_json === "string" ? JSON.parse(cl.endereco_json) : cl.endereco_json) : null) as (Endereco & { ie?: string | null }) | null;
        if (!cl.documento || !en?.cMun) throw new ErroApi(422, "cliente_incompleto", `Complete o CPF/CNPJ e o endereço (com o município) de ${cl.nome}.`);
        return { documento: cl.documento, ie: en.ie ?? null, nome: cl.nome, email: cl.email, endereco: { logradouro: en.logradouro, numero: en.numero, bairro: en.bairro, cMun: en.cMun, municipio: en.municipio, cep: en.cep, uf: en.uf, fone: cl.telefone } };
      };
      const rem = await parte(e.remetente_id);
      const dest = await parte(e.destinatario_id);
      const endLoja = JSON.parse(l.endereco_json) as Endereco;
      const toma = e.tomador === "remetente" ? rem : dest;
      const interestadual = rem.endereco.uf !== dest.endereco.uf;
      // tomador contribuinte (com IE) = 5353/6353 (comércio); sem IE = 5357/6357 (não contribuinte)
      const cfop = `${interestadual ? 6 : 5}${toma.ie ? "353" : "357"}`;
      const simples = l.regime === "simples" || l.regime === "mei";
      const numero = cf.proximo_cte ?? 1;
      const ctl = a.controle();
      await tx.updateTable("config_fiscal").set({ proximo_cte: numero + 1, ...(e.rntrc ? { rntrc: e.rntrc } : {}), atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", cf.id).execute();
      const dados: DadosCte = {
        ambiente: cf.ambiente === 1 ? 1 : 2,
        serie: cf.serie_cte ?? 1,
        numero,
        emissao: a.agora(),
        cCT: sortearCNF(numero),
        cfop,
        natOp: "PRESTACAO DE SERVICO DE TRANSPORTE",
        emitente: { cnpj: l.cnpj, ie: l.ie ?? "", nome: cf.razao_social ?? l.nome, fantasia: l.nome, endereco: { ...endLoja, fone: endLoja.fone ?? null }, crt: l.regime === "mei" ? 4 : simples ? 1 : 3, rntrc },
        remetente: rem,
        destinatario: dest,
        tomador: e.tomador === "remetente" ? 0 : 3,
        inicio: { cMun: rem.endereco.cMun, municipio: rem.endereco.municipio, uf: rem.endereco.uf },
        fim: { cMun: dest.endereco.cMun, municipio: dest.endereco.municipio, uf: dest.endereco.uf },
        valorPrestacao: e.valor_frete,
        componentes: e.componentes?.length ? e.componentes : [{ nome: "Frete peso", valor: e.valor_frete }],
        icms: e.icms ?? (simples ? { cst: "SN" } : { cst: "00", aliquota_bp: interestadual ? 1200 : 1700 }),
        carga: { valor: e.carga.valor, produto: e.carga.produto, pesoKg: e.carga.peso_kg, ...(e.carga.volumes ? { volumes: e.carga.volumes } : {}) },
        chavesNfe: e.chaves_nfe,
        observacao: e.observacao ?? null,
      };
      let cte;
      try {
        cte = montarCte(dados);
      } catch (err) {
        if (err instanceof ErroCte || err instanceof ErroChave) throw new ErroApi(422, "cte_invalido", err.message);
        throw err;
      }
      const cert = lerPfx(decifrar(fs.chave, cf.certificado_cifrado), decifrar(fs.chave, cf.senha_cifrada).toString("utf8"));
      const xml = assinarXml(cte.xml, "infCte", cert, "infCTeSupl");
      const id = uuidv7();
      await tx
        .insertInto("nota_fiscal")
        .values({ id, tenant_id: s.tenantId, loja_id: loja, venda_id: null, pedido_id: null, modelo: 57, serie: dados.serie, numero, chave: cte.chave, ambiente: dados.ambiente, tp_emis: 1, status: "pendente", cstat: null, motivo: null, protocolo: null, total: e.valor_frete, xml, usuario_id: s.usuarioId, momento: a.agora(), autorizada_em: null, cancelada_em: null, finalidade: 1, ref_chave: null, ...a.controle() })
        .execute();
      return { id, xml, chave: cte.chave, uf: endLoja.uf, ambiente: dados.ambiente as 1 | 2, cert, numero };
    });
    let resp: string;
    try {
      resp = await (fs.transporte ?? transporteHttps)(urlCte(prep.uf, prep.ambiente, "CTeRecepcaoSincV4"), envelopeCte("CTeRecepcaoSincV4", corpoSincCte(prep.xml)), prep.cert);
    } catch (err) {
      await a.emTenant(s.tenantId, (tx) => tx.updateTable("nota_fiscal").set({ status: "rejeitada", motivo: err instanceof Error ? err.message.slice(0, 250) : "Falha de comunicação", atualizado_em: a.agora() }).where("id", "=", prep.id).execute());
      throw new ErroApi(503, "sefaz_fora", `Não deu para falar com a SEFAZ: ${err instanceof Error ? err.message : "erro"}. O CT-e ficou salvo; tente de novo.`);
    }
    const ret = lerRetornoCte(resp);
    const autorizado = ret.cStat === "100";
    await a.emTenant(s.tenantId, async (tx) => {
      const prot = /<protCTe[\s\S]*?<\/protCTe>/.exec(resp)?.[0];
      const ctl = a.controle();
      await tx
        .updateTable("nota_fiscal")
        .set({ status: autorizado ? "autorizada" : "rejeitada", cstat: ret.cStat, motivo: ret.motivo.slice(0, 250), protocolo: ret.protocolo, autorizada_em: autorizado ? a.agora() : null, ...(autorizado && prot ? { xml: `<cteProc xmlns="http://www.portalfiscal.inf.br/cte" versao="4.00">${prep.xml.replace(/^<\?xml[^>]*>/, "")}${prot}</cteProc>` } : {}), atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc })
        .where("id", "=", prep.id)
        .execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "notas", acao: "emitir_cte", entidade: "nota_fiscal", entidadeId: prep.id, depois: { numero: prep.numero, cstat: ret.cStat } });
    });
    if (!autorizado) throw new ErroApi(422, "cte_rejeitado", `A SEFAZ rejeitou o CT-e ${prep.numero}: ${ret.cStat} ${ret.motivo}`, { nota_id: prep.id });
    return c.json({ id: prep.id, numero: prep.numero, chave: prep.chave, protocolo: ret.protocolo, status: "autorizada" }, 201);
  });

  rota("POST", "/v1/cte/:id/cancelar", { tela: "notas" }, async (c) => {
    const s = c.get("sessao");
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ motivo: z.string().trim().min(15, "Justificativa com pelo menos 15 letras.").max(255) }));
    const fs = await fiscalDo(s.tenantId);
    const prep = await a.emTenant(s.tenantId, async (tx) => {
      const n = await tx.selectFrom("nota_fiscal").select(["loja_id", "modelo", "status", "chave", "protocolo", "ambiente"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).executeTakeFirst();
      if (!n || n.modelo !== 57) throw naoEncontrado("CT-e");
      exigirTela(s.acesso, "notas", n.loja_id);
      if (n.status !== "autorizada" || !n.chave || !n.protocolo) throw new ErroApi(409, "nao_cancelavel", "Só CT-e autorizado pode ser cancelado.");
      const l = await tx.selectFrom("loja").select(["cnpj", "endereco_json"]).where("id", "=", n.loja_id).executeTakeFirstOrThrow();
      const cf = await configDaLoja(tx, s.tenantId, n.loja_id);
      const cert = lerPfx(decifrar(fs.chave, cf!.certificado_cifrado!), decifrar(fs.chave, cf!.senha_cifrada!).toString("utf8"));
      const ev = eventoCancelamentoCte({ chave: n.chave, cnpj: l.cnpj!, ambiente: n.ambiente === 1 ? 1 : 2, protocolo: n.protocolo, justificativa: e.motivo, momento: a.agora() });
      return { n, cert, xml: assinarXml(ev, "infEvento", cert), uf: (JSON.parse(l.endereco_json!) as Endereco).uf };
    });
    const resp = await (fs.transporte ?? transporteHttps)(urlCte(prep.uf, prep.n.ambiente === 1 ? 1 : 2, "CTeRecepcaoEventoV4"), envelopeCte("CTeRecepcaoEventoV4", prep.xml), prep.cert);
    const cStat = /<cStat>(\d+)<\/cStat>/.exec(resp)?.[1] ?? "999";
    if (cStat !== "135" && cStat !== "155") throw new ErroApi(422, "cancelamento_recusado", `A SEFAZ recusou: ${/<xMotivo>([\s\S]*?)<\/xMotivo>/.exec(resp)?.[1] ?? cStat}`);
    await a.emTenant(s.tenantId, async (tx) => {
      const ctl = a.controle();
      await tx.updateTable("nota_fiscal").set({ status: "cancelada", cancelada_em: a.agora(), motivo: e.motivo, atualizado_em: ctl.atualizado_em, versao: ctl.versao, origem: ctl.origem, sinc: ctl.sinc }).where("id", "=", id).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, tela: "notas", acao: "cancelar_cte", entidade: "nota_fiscal", entidadeId: id, depois: { motivo: e.motivo } });
    });
    return c.json({ ok: true });
  });

  // ================= notas contra o CNPJ pela SEFAZ (spec 81 item 40) =================
  const HORA = 3_600_000;
  /** Busca as NF-e emitidas contra o CNPJ de cada loja com certificado: resumo -> ciência sozinha -> XML completo. */
  async function buscarNotasSefaz(tenantId: string, so?: { loja?: string; manual?: boolean }): Promise<{ novas: number; completas: number; proxima: number | null }> {
    if (!f) return { novas: 0, completas: 0, proxima: null };
    // empresa de demonstração: a SEFAZ é simulada e não tem distribuição
    if ((await a.semTenant((tx) => tx.selectFrom("tenant").select("demonstracao").where("id", "=", tenantId).executeTakeFirst()))?.demonstracao === 1) return { novas: 0, completas: 0, proxima: null };
    const fs = f;
    const lojas = await a.emTenant(tenantId, (tx) => tx.selectFrom("loja").select(["id", "cnpj", "endereco_json"]).where("tenant_id", "=", tenantId).where("apagado_em", "is", null).execute());
    const dono = await a.emTenant(tenantId, (tx) => tx.selectFrom("usuario").select("id").where("tenant_id", "=", tenantId).where("dono", "=", 1).where("apagado_em", "is", null).executeTakeFirst());
    let novas = 0;
    let completas = 0;
    let proxima: number | null = null;
    const vistos = new Set<string>();
    for (const l of lojas.filter((x) => (!so?.loja || x.id === so.loja) && x.cnpj)) {
      if (vistos.has(l.cnpj!)) continue;
      vistos.add(l.cnpj!);
      const cf = await a.emTenant(tenantId, (tx) => configDaLoja(tx, tenantId, l.id));
      if (!cf?.certificado_cifrado || !cf.senha_cifrada || !dono) continue;
      const ctl = await a.emTenant(tenantId, (tx) => tx.selectFrom("dfe_controle").selectAll().where("tenant_id", "=", tenantId).where("cnpj", "=", l.cnpj!).executeTakeFirst());
      if (ctl?.proxima_busca && ctl.proxima_busca > a.agora()) {
        proxima = ctl.proxima_busca;
        if (so?.manual) throw new ErroApi(429, "sefaz_aguarde", `A SEFAZ só deixa buscar de novo às ${new Date(ctl.proxima_busca).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" })} (regra da SEFAZ depois de uma busca sem nota nova).`);
        continue;
      }
      const uf = (JSON.parse(l.endereco_json ?? "{}") as Endereco).uf ?? "GO";
      const amb = (cf.ambiente === 1 ? 1 : 2) as 1 | 2;
      const cert = lerPfx(decifrar(fs.chave, cf.certificado_cifrado), decifrar(fs.chave, cf.senha_cifrada).toString("utf8"));
      const cli = { uf, ambiente: amb, cert, ...(fs.transporte ? { transporte: fs.transporte } : {}) };
      let ult = ctl?.ult_nsu ?? "0";
      let ultimoCstat: string | null = null;
      let erro: string | null = null;
      let alcancou = false;
      for (let volta = 0; volta < 10; volta++) {
        let r;
        try {
          r = await distribuicaoPorNsu(cli, l.cnpj!, ult);
        } catch (e) {
          erro = e instanceof Error ? e.message : "erro";
          break;
        }
        ultimoCstat = r.cStat;
        if (r.cStat !== "138") break;
        for (const d of r.documentos.filter((x) => x.chave && (x.tipo === "resumo" || x.tipo === "completa"))) {
          const ja = await a.emTenant(tenantId, (tx) => tx.selectFrom("entrada_nota").select(["id", "status"]).where("tenant_id", "=", tenantId).where("chave", "=", d.chave!).executeTakeFirst());
          if (d.tipo === "completa") {
            if (ja && ja.status !== "sefaz_resumo") continue;
            const campos = { numero: d.numero ?? 0, serie: d.serie ?? 0, emissao: d.emissao ?? "", total: d.valor ?? 0, xml: d.xml, emitente_cnpj: d.emitenteCnpj, emitente_nome: d.emitenteNome };
            const c2 = a.controle();
            await a.emTenant(tenantId, async (tx) => {
              if (ja) await tx.updateTable("entrada_nota").set({ ...campos, status: "conferindo", atualizado_em: c2.atualizado_em, versao: c2.versao, origem: c2.origem, sinc: c2.sinc }).where("id", "=", ja.id).execute();
              else await tx.insertInto("entrada_nota").values({ id: uuidv7(), tenant_id: tenantId, loja_id: l.id, fornecedor_id: null, chave: d.chave!, ...campos, status: "conferindo", usuario_id: dono.id, momento: a.agora(), lancada_em: null, fonte: "sefaz", manifestacao: null, ...c2 }).execute();
            });
            completas++;
          } else if (!ja && d.situacao !== "3") {
            await a.emTenant(tenantId, (tx) => tx.insertInto("entrada_nota").values({ id: uuidv7(), tenant_id: tenantId, loja_id: l.id, fornecedor_id: null, chave: d.chave!, numero: d.numero ?? 0, serie: d.serie ?? 0, emissao: d.emissao ?? "", total: d.valor ?? 0, xml: d.xml, emitente_cnpj: d.emitenteCnpj, emitente_nome: d.emitenteNome, status: "sefaz_resumo", usuario_id: dono.id, momento: a.agora(), lancada_em: null, fonte: "sefaz", manifestacao: null, ...a.controle() }).execute());
            novas++;
            // ciência da operação sozinha: é ela que libera o XML completo na próxima busca
            const m = await manifestar({ ...cli, cert }, { tipo: "ciencia", ambiente: amb, cnpj: l.cnpj!, chave: d.chave!, dhEvento: dhAgora() }, Date.now() % 1e15).catch(() => null);
            if (m?.aceito) await a.emTenant(tenantId, (tx) => tx.updateTable("entrada_nota").set({ manifestacao: "ciencia", atualizado_em: a.agora() }).where("tenant_id", "=", tenantId).where("chave", "=", d.chave!).execute());
          }
        }
        ult = r.ultNSU;
        if (r.ultNSU >= r.maxNSU) {
          alcancou = true;
          break;
        }
      }
      // sem nada novo (137) ou consumo indevido (656): a SEFAZ manda esperar 1 hora
      // e quando já pegou tudo (último NSU = máximo), a regra também é esperar 1 hora
      const espera = ultimoCstat === "137" || ultimoCstat === "656" || alcancou ? a.agora() + HORA : null;
      proxima = espera ?? proxima;
      const dados = { ult_nsu: ult, ultima_busca: a.agora(), proxima_busca: espera, ultimo_cstat: ultimoCstat, erro };
      await a.emTenant(tenantId, async (tx) => {
        if (ctl) await tx.updateTable("dfe_controle").set(dados).where("id", "=", ctl.id).execute();
        else await tx.insertInto("dfe_controle").values({ id: uuidv7(), tenant_id: tenantId, cnpj: l.cnpj!, ...dados }).execute();
      });
    }
    return { novas, completas, proxima };
  }
  const dhAgora = () => {
    const d = new Date(a.agora() - 3 * HORA);
    return `${d.toISOString().slice(0, 19)}-03:00`;
  };

  rota("POST", "/v1/entradas/sefaz/buscar", { tela: "estoque" }, async (c) => {
    const s = c.get("sessao");
    if (!f) throw new ErroApi(503, "fiscal_desligado", "A emissão fiscal não está ligada neste servidor.");
    const e = await corpo(c, z.object({ loja: z.uuid().optional() }));
    const r = await buscarNotasSefaz(s.tenantId, { ...(e.loja ? { loja: e.loja } : {}), manual: true });
    return c.json(r);
  });

  rota("GET", "/v1/entradas/sefaz", { tela: "estoque" }, async (c) => {
    const s = c.get("sessao");
    const ctl = await a.emTenant(s.tenantId, (tx) => tx.selectFrom("dfe_controle").select(["cnpj", "ultima_busca", "proxima_busca", "ultimo_cstat", "erro"]).where("tenant_id", "=", s.tenantId).execute());
    return c.json({ ligado: !!f, controles: ctl });
  });

  /** Confirmar, desconhecer ou dizer que a operação não aconteceu (manifestação do destinatário). */
  rota("POST", "/v1/entradas/:id/manifestar", { tela: "estoque" }, async (c) => {
    const s = c.get("sessao");
    const fs = await fiscalDo(s.tenantId);
    const id = idDaRota(c);
    const e = await corpo(c, z.object({ tipo: z.enum(["confirmacao", "desconhecimento", "nao_realizada"]), justificativa: z.string().trim().max(255).optional() }));
    const prep = await a.emTenant(s.tenantId, async (tx) => {
      const n = await tx.selectFrom("entrada_nota").select(["id", "loja_id", "chave", "status"]).where("tenant_id", "=", s.tenantId).where("id", "=", id).executeTakeFirst();
      if (!n) throw naoEncontrado("Nota recebida");
      const l = await tx.selectFrom("loja").select(["cnpj", "endereco_json"]).where("id", "=", n.loja_id).executeTakeFirst();
      const cf = await configDaLoja(tx, s.tenantId, n.loja_id);
      if (!cf?.certificado_cifrado || !cf.senha_cifrada || !l?.cnpj) throw new ErroApi(409, "sem_certificado", "Cadastre o certificado digital da loja em Notas > Configuração.");
      return { n, cnpj: l.cnpj, uf: (JSON.parse(l.endereco_json ?? "{}") as Endereco).uf ?? "GO", amb: (cf.ambiente === 1 ? 1 : 2) as 1 | 2, cert: lerPfx(decifrar(fs.chave, cf.certificado_cifrado), decifrar(fs.chave, cf.senha_cifrada).toString("utf8")) };
    });
    let m;
    try {
      m = await manifestar({ uf: prep.uf, ambiente: prep.amb, cert: prep.cert, ...(fs.transporte ? { transporte: fs.transporte } : {}) }, { tipo: e.tipo, ambiente: prep.amb, cnpj: prep.cnpj, chave: prep.n.chave, dhEvento: dhAgora(), ...(e.justificativa ? { justificativa: e.justificativa } : {}) }, Date.now() % 1e15);
    } catch (err) {
      throw new ErroApi(422, "manifestacao", err instanceof Error ? err.message : "Não deu para registrar.");
    }
    if (!m.aceito) throw new ErroApi(422, "sefaz_recusou", `A SEFAZ não registrou: ${m.cStat ?? "?"} ${m.xMotivo ?? ""}`.trim());
    await a.emTenant(s.tenantId, async (tx) => {
      await tx.updateTable("entrada_nota").set({ manifestacao: e.tipo, ...(e.tipo !== "confirmacao" ? { status: "recusada" } : {}), atualizado_em: a.agora() }).where("id", "=", id).execute();
      await auditar(a, tx, { tenantId: s.tenantId, usuarioId: s.usuarioId, lojaId: prep.n.loja_id, tela: "estoque", acao: `manifestar_${e.tipo}`, entidade: "entrada_nota", entidadeId: id, depois: { protocolo: m.protocolo } });
    });
    return c.json({ ok: true, protocolo: m.protocolo });
  });

  return {
    /** De 6 em 6 horas: busca as notas de todas as empresas com certificado (decisão do Lucas, 03/12). */
    async buscarTodasNotasSefaz() {
      if (!f) return 0;
      const ts = await a.semTenant((tx) => tx.selectFrom("tenant").select("id").where("ativo", "=", 1).execute());
      let n = 0;
      for (const t of ts) n += (await buscarNotasSefaz(t.id).catch(() => ({ novas: 0, completas: 0 }))).novas;
      return n;
    },
  };
}
