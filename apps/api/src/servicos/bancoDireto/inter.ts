/**
 * Banco Inter direto (spec 95): Pix (padrão BCB), boleto com Pix (Cobrança v3), extrato completo (Banking v2) e
 * pagamento de boleto/guia (Banking v2). mTLS com o certificado que o próprio Inter gera e token por escopo.
 * Contrato: OpenAPI do developers.inter.co e o brbank (MIT, adapters/inter*.py). Validar no 1º cliente com conta PJ.
 */
import { createHash } from "node:crypto";
import { lerLinhaDigitavel } from "@caixai/core";
import { chaveDeSaida } from "./chave.js";
import { ClienteBanco, contadorDeIguais, ErroBanco, centavos, reais, tokenOAuth } from "./http.js";
import { avisoPix, pixBcb } from "./pixBcb.js";
import type { Ambiente, BoletoEmitido, BoletoPedido, BoletoSituacao, LancamentoExtrato, PagamentoFeito, ProvedorDireto, SituacaoPagamento } from "./tipos.js";

const HOST: Record<Ambiente, string> = { sandbox: "https://cdpj-sandbox.partners.uatinter.co", producao: "https://cdpj.partners.bancointer.com.br" };

const SITUACAO_BOLETO: Record<string, BoletoSituacao["status"]> = { PAGO: "pago", RECEBIDO: "pago", MARCADO_RECEBIDO: "pago", CANCELADO: "cancelado", EXPIRADO: "cancelado", FALHA_EMISSAO: "cancelado" };
const SITUACAO_PAGAMENTO: Record<string, SituacaoPagamento> = {
  EMPROCESSAMENTO: "processando", APROVADO: "processando", AGUARDANDO_APROVACAO: "aguardando_aprovacao", AGENDADO: "agendado", REALIZADO: "pago",
  CANCELADO: "cancelado", AGENDADO_CANCELADO: "cancelado", REPROVADO: "cancelado", APROVACAO_EXPIRADA: "cancelado", ERRO: "recusado", NAO_COMPENSADO: "recusado",
};

/** Situação do Pix enviado (GET /banking/v2/pix/{codigo}); CRIADO/ENVIADO/PIX_ENVIADO ainda não são pagamento. */
const SITUACAO_PIX: Record<string, SituacaoPagamento> = {
  PAGO: "pago", PIX_PAGO: "pago", AGENDADO: "agendado", AGUARDANDO_APROVACAO: "aguardando_aprovacao", APROVACAO: "aguardando_aprovacao",
  REPROVADO: "cancelado", EXPIRADO: "cancelado", CANCELADO: "cancelado", AGENDAMENTO_CANCELADO: "cancelado", FALHA: "recusado", CANCELADO_SEM_SALDO: "recusado", NAO_DEBITADO: "recusado",
};
/** UUID estável para a mesma conta e o mesmo pedido: o reenvio leva a mesma chave de idempotência. */
const uuidDe = (s: string) => {
  const h = createHash("sha256").update(s).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

export function inter(cli: ClienteBanco, amb: Ambiente, dorme: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))): ProvedorDireto {
  const base = HOST[amb];
  const cab = async (escopo: string) => ({
    authorization: `Bearer ${await tokenOAuth(cli, { url: `${base}/oauth/v2/token`, modo: "form", escopo })}`,
    ...(cli.cred.conta_corrente ? { "x-conta-corrente": cli.cred.conta_corrente } : {}),
  });
  const pix = pixBcb(cli, "inter", amb);

  async function lerCobranca(id: string) {
    return (await cli.chamar<{ cobranca?: Record<string, unknown>; boleto?: Record<string, unknown>; pix?: Record<string, unknown> }>({ metodo: "GET", url: `${base}/cobranca/v3/cobrancas/${id}`, operacao: "boleto_consultar", cabecalhos: await cab("boleto-cobranca.read") })).json ?? {};
  }

  return {
    banco: "inter",
    /** Inter: webhook do Pix (padrão BC) e o da cobrança (boleto com Pix), no mesmo endereço. */
    avisos: {
      async registrar(url, chavePix) {
        const feitos: string[] = [];
        if (chavePix) feitos.push(...(await avisoPix(pix).registrar(url, chavePix)));
        await cli.chamar({ metodo: "PUT", url: `${base}/cobranca/v3/cobrancas/webhook`, operacao: "boleto_webhook", json: { webhookUrl: url }, cabecalhos: await cab("boleto-cobranca.write") });
        return [...feitos, "boleto"];
      },
    },
    capacidades: new Set(["pix", "boleto", "extrato", "pagar", "pagar_pix"]),
    async testar() {
      const hoje = new Date(Date.now() - 3 * 3_600_000).toISOString().slice(0, 10);
      await cli.chamar({ metodo: "GET", url: `${base}/banking/v2/saldo?dataSaldo=${hoje}`, operacao: "saldo", cabecalhos: await cab("extrato.read") });
      return "saldo consultado";
    },
    async saldo() {
      const hoje = new Date(Date.now() - 3 * 3_600_000).toISOString().slice(0, 10);
      const r = await cli.chamar<{ disponivel?: number }>({ metodo: "GET", url: `${base}/banking/v2/saldo?dataSaldo=${hoje}`, operacao: "saldo", cabecalhos: await cab("extrato.read") });
      return Math.round(Number(r.json?.disponivel ?? 0) * 100);
    },
    pix: { criar: pix.criar, consultar: pix.consultar, cancelar: pix.cancelar },
    boleto: {
      async emitir(p: BoletoPedido): Promise<BoletoEmitido> {
        if (p.valor < 250) throw new ErroBanco("O Inter só emite boleto a partir de R$ 2,50.", 422);
        const doc = p.pagador.documento.replace(/\D/g, "");
        const corpo = {
          seuNumero: p.seuNumero.slice(0, 15),
          valorNominal: Number(reais(p.valor)),
          dataVencimento: p.vencimento,
          numDiasAgenda: 60,
          pagador: { cpfCnpj: doc, tipoPessoa: doc.length === 14 ? "JURIDICA" : "FISICA", nome: p.pagador.nome.slice(0, 100), endereco: p.pagador.logradouro.slice(0, 100), numero: p.pagador.numero || "S/N", ...(p.pagador.complemento ? { complemento: p.pagador.complemento.slice(0, 30) } : {}), bairro: p.pagador.bairro.slice(0, 60), cidade: p.pagador.cidade.slice(0, 60), uf: p.pagador.uf, cep: p.pagador.cep.replace(/\D/g, ""), ...(p.pagador.email ? { email: p.pagador.email } : {}) },
          ...(p.multaPct ? { multa: { codigo: "PERCENTUAL", taxa: p.multaPct } } : {}),
          ...(p.jurosMesPct ? { mora: { codigo: "TAXAMENSAL", taxa: p.jurosMesPct } } : {}),
          ...(p.mensagens?.length ? { mensagem: Object.fromEntries(p.mensagens.slice(0, 5).map((m, i) => [`linha${i + 1}`, m.slice(0, 78)])) } : {}),
        };
        const r = await cli.chamar<{ codigoSolicitacao?: string }>({ metodo: "POST", url: `${base}/cobranca/v3/cobrancas`, operacao: "boleto_emitir", json: corpo, cabecalhos: await cab("boleto-cobranca.write") });
        const id = r.json?.codigoSolicitacao;
        if (!id) throw new ErroBanco("O Inter não devolveu o código da cobrança.", r.status, r.json);
        // a emissão é assíncrona: a linha digitável aparece em segundos
        let d = await lerCobranca(id);
        for (let i = 0; i < 6 && !d.boleto?.linhaDigitavel && String(d.cobranca?.situacao ?? "") !== "FALHA_EMISSAO"; i++) {
          await dorme(1000);
          d = await lerCobranca(id);
        }
        if (String(d.cobranca?.situacao ?? "") === "FALHA_EMISSAO") throw new ErroBanco("O Inter recusou a emissão do boleto.", 422, d);
        let pdf: string | null = null;
        try {
          const rp = await cli.chamar<{ pdf?: string }>({ metodo: "GET", url: `${base}/cobranca/v3/cobrancas/${id}/pdf`, operacao: "boleto_pdf", cabecalhos: await cab("boleto-cobranca.read") });
          pdf = rp.json?.pdf ?? null;
        } catch {
          pdf = null; // o PDF sai depois; a linha digitável já basta
        }
        return { id, nossoNumero: String(d.boleto?.nossoNumero ?? id), linhaDigitavel: String(d.boleto?.linhaDigitavel ?? ""), codBarras: String(d.boleto?.codigoBarras ?? ""), pixCopiaECola: (d.pix?.pixCopiaECola as string) ?? null, url: null, pdfBase64: pdf };
      },
      async consultar(id: string): Promise<BoletoSituacao> {
        const d = await lerCobranca(id);
        const st = SITUACAO_BOLETO[String(d.cobranca?.situacao ?? "").toUpperCase()] ?? "aberto";
        return { status: st, valorPago: st === "pago" ? centavos(d.cobranca?.valorTotalRecebido ?? d.cobranca?.valorNominal) : null, pagoEm: st === "pago" ? String(d.cobranca?.dataSituacao ?? "").slice(0, 10) || null : null };
      },
      async cancelar(id: string) {
        await cli.chamar({ metodo: "POST", url: `${base}/cobranca/v3/cobrancas/${id}/cancelar`, operacao: "boleto_cancelar", json: { motivoCancelamento: "APEDIDODOCLIENTE" }, cabecalhos: await cab("boleto-cobranca.write") });
      },
    },
    async extrato(de: string, ate: string): Promise<LancamentoExtrato[]> {
      const out: LancamentoExtrato[] = [];
      const unico = contadorDeIguais();
      for (let pagina = 0; pagina < 50; pagina++) {
        const r = await cli.chamar<{ transacoes?: Record<string, unknown>[]; ultimaPagina?: boolean }>({ metodo: "GET", url: `${base}/banking/v2/extrato/completo?dataInicio=${de}&dataFim=${ate}&pagina=${pagina}&tamanhoPagina=100`, operacao: "extrato", cabecalhos: await cab("extrato.read") });
        for (const t of r.json?.transacoes ?? []) {
          const det = (t.detalhes ?? {}) as Record<string, unknown>;
          const valor = Math.abs(centavos(t.valor));
          out.push({
            ident: t.idTransacao ? String(t.idTransacao).slice(0, 200) : unico(`${t.dataInclusao}|${t.valor}|${t.tipoOperacao}|${t.descricao}`),
            data: String(t.dataTransacao ?? t.dataInclusao ?? de).slice(0, 10),
            valor,
            credito: String(t.tipoOperacao).toUpperCase() === "C",
            descricao: String(t.titulo ?? t.descricao ?? t.tipoTransacao ?? "").slice(0, 200),
            contraparte: String(det.nomePagador ?? det.nomeRecebedor ?? det.nomeEmpresa ?? "").slice(0, 120) || null,
            e2e: (det.endToEndId as string) ?? null,
            txid: (det.txId as string) ?? (det.txid as string) ?? null,
            nossoNumero: (det.nossoNumero as string) ?? null,
          });
        }
        if (r.json?.ultimaPagina !== false) break;
      }
      return out;
    },
    pagar: {
      async consultar(linha: string) {
        const l = lerLinhaDigitavel(linha);
        if (!l) throw new ErroBanco("Linha digitável inválida.", 422);
        return { valor: l.valor, vencimento: l.vencimento, beneficiario: null, documentoBeneficiario: null, taxa: null };
      },
      async pagar(p): Promise<PagamentoFeito> {
        const l = lerLinhaDigitavel(p.linha);
        const venc = p.vencimento ?? l?.vencimento;
        if (!venc) throw new ErroBanco("Informe o vencimento do boleto.", 422);
        const r = await cli.chamar<{ codigoTransacao?: string; statusPagamento?: string }>({
          metodo: "POST",
          url: `${base}/banking/v2/pagamento`,
          operacao: "pagar_boleto",
          json: { codBarraLinhaDigitavel: p.linha.replace(/\D/g, ""), valorPagar: reais(p.valor), dataPagamento: p.data, dataVencimento: venc, ...(p.documentoBeneficiario && /^\d{11}$|^\d{14}$/.test(p.documentoBeneficiario) ? { cpfCnpjBeneficiario: p.documentoBeneficiario } : {}) },
          cabecalhos: await cab("pagamento-boleto.write"),
        });
        if (!r.json?.codigoTransacao) throw new ErroBanco("O Inter não confirmou o pagamento: confira no Internet Banking antes de tentar de novo.", 0, r.json);
        return { id: r.json.codigoTransacao, situacao: SITUACAO_PAGAMENTO[String(r.json.statusPagamento ?? "").toUpperCase()] ?? "processando", mensagem: null };
      },
      async situacao(id: string): Promise<PagamentoFeito> {
        const r = await cli.chamar<{ codigoTransacao?: string; statusPagamento?: string }[]>({ metodo: "GET", url: `${base}/banking/v2/pagamento?codigoTransacao=${encodeURIComponent(id)}`, operacao: "pagar_consultar", cabecalhos: await cab("pagamento-boleto.read") });
        const it = r.json?.[0];
        return { id, situacao: SITUACAO_PAGAMENTO[String(it?.statusPagamento ?? "").toUpperCase()] ?? "processando", mensagem: null };
      },
    },
    pagarPix: {
      async pagar(p): Promise<PagamentoFeito> {
        const r = await cli.chamar<{ codigoSolicitacao?: string; tipoRetorno?: string }>({
          metodo: "POST", url: `${base}/banking/v2/pix`, operacao: "pix_pagar",
          json: { valor: Number(reais(p.valor)), dataPagamento: p.data, descricao: p.descricao.slice(0, 140), destinatario: { tipo: "CHAVE", chave: chaveDeSaida(p.chave).chave } },
          cabecalhos: { ...(await cab("pagamento-pix.write")), "x-id-idempotente": uuidDe(`${cli.cred.client_id}|${p.idempotencia}`) },
        });
        if (!r.json?.codigoSolicitacao) throw new ErroBanco("O Inter não confirmou o Pix: confira no Internet Banking antes de tentar de novo.", 0, r.json);
        // "PROCESSADO" aqui é só "recebido": quem diz que pagou é a consulta
        return { id: r.json.codigoSolicitacao, situacao: SITUACAO_PIX[String(r.json.tipoRetorno ?? "").toUpperCase()] ?? "processando", mensagem: null };
      },
      async situacao(id: string): Promise<PagamentoFeito> {
        const r = await cli.chamar<{ transacaoPix?: { status?: string; erros?: { descricaoErro?: string }[] } }>({ metodo: "GET", url: `${base}/banking/v2/pix/${encodeURIComponent(id)}`, operacao: "pix_pagar_consultar", cabecalhos: await cab("pagamento-pix.read") });
        const t = r.json?.transacaoPix;
        return { id, situacao: SITUACAO_PIX[String(t?.status ?? "").toUpperCase()] ?? "processando", mensagem: t?.erros?.map((e) => e.descricaoErro).filter(Boolean).join("; ") || null };
      },
    },
  };
}
