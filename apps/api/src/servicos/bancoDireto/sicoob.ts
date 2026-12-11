/**
 * Sicoob direto (spec 95): Pix (padrão BCB), boleto com Pix (Cobrança Bancária v3) e extrato (Conta Corrente v4).
 * Token só com client_id (a identidade é o certificado mTLS) e cabeçalho `client_id` em toda chamada. No sandbox o portal
 * entrega um token fixo e não há certificado. Contrato: brbank (MIT, adapters/sicoob*.py, boleto validado por ele no
 * sandbox do Sicoob). O boleto precisa do número do cliente (contrato de cobrança) e da conta corrente.
 */
import { ClienteBanco, contadorDeIguais, ErroBanco, centavos, reais, tokenOAuth } from "./http.js";
import { avisoPix, PERFIS_PIX, pixBcb } from "./pixBcb.js";
import type { Ambiente, BoletoEmitido, BoletoPedido, BoletoSituacao, LancamentoExtrato, PagamentoFeito, PixSaida, ProvedorDireto, SituacaoPagamento } from "./tipos.js";
import { chaveDeSaida } from "./chave.js";
import type { CapacidadeDireta } from "@caixai/core";

const HOST: Record<Ambiente, string> = { sandbox: "https://sandbox.sicoob.com.br/sicoob/sandbox", producao: "https://api.sicoob.com.br" };
const dia1 = (iso: string) => new Date(Date.parse(`${iso}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/** Estado do pagamento Pix no Sicoob (Pix Pagamentos v2). EM_PROCESSAMENTO com data futura = agendado. */
const ESTADO_PIX: Record<string, SituacaoPagamento> = { EM_PROCESSAMENTO: "processando", FINALIZADO: "pago", REJEITADO: "recusado", NAO_REALIZADO: "recusado", CANCELADO: "cancelado" };
const ISPB_SICOOB = "02038232";

export function sicoob(cli: ClienteBanco, amb: Ambiente, capacidades: CapacidadeDireta[], hojeIso: () => string, empresa: { nome: string; documento: string } = { nome: "", documento: "" }): ProvedorDireto {
  const base = HOST[amb];
  const c = cli.cred;
  const mtls = amb === "producao";
  const pix = pixBcb(cli, "sicoob", amb);
  const tem = (k: CapacidadeDireta) => capacidades.includes(k);
  const cab = async (escopo: string) => ({
    authorization: `Bearer ${await tokenOAuth(cli, { url: PERFIS_PIX.sicoob!.token.producao, modo: amb === "sandbox" ? "estatico" : "sem_segredo", escopo })}`,
    client_id: c.client_id ?? "",
  });
  const conta = () => Number((c.conta_corrente ?? "").replace(/\D/g, ""));
  const contrato = () => ({ numeroCliente: Number((c.numero_cliente ?? "").replace(/\D/g, "")), codigoModalidade: 1 });
  /** `resultado` vem objeto, lista ou dentro de `boleto`, conforme a rota */
  const resultado = (j: unknown): Record<string, unknown> => {
    let r = (j as { resultado?: unknown } | null)?.resultado;
    if (Array.isArray(r)) r = r[0];
    const b = (r as { boleto?: unknown } | null)?.boleto;
    return ((b && typeof b === "object" ? b : r) ?? {}) as Record<string, unknown>;
  };
  const ler = async (nosso: string) => resultado((await cli.chamar({ metodo: "GET", url: `${base}/cobranca-bancaria/v3/boletos?${new URLSearchParams({ ...Object.fromEntries(Object.entries(contrato()).map(([k, v]) => [k, String(v)])), nossoNumero: nosso })}`, operacao: "boleto_consultar", cabecalhos: await cab("boletos_consulta"), mtls })).json);
  const pdfDe = async (nosso: string) => {
    const q = new URLSearchParams({ ...Object.fromEntries(Object.entries(contrato()).map(([k, v]) => [k, String(v)])), nossoNumero: nosso, gerarPdf: "true" });
    const b = String(resultado((await cli.chamar({ metodo: "GET", url: `${base}/cobranca-bancaria/v3/boletos/segunda-via?${q}`, operacao: "boleto_pdf", cabecalhos: await cab("boletos_consulta"), mtls })).json).pdfBoleto ?? "");
    return Buffer.from(b, "base64").subarray(0, 4).toString("latin1") === "%PDF" ? b : null;
  };

  return {
    banco: "sicoob",
    capacidades: new Set(capacidades),
    avisos: avisoPix(pix),
    async testar() {
      if (!tem("extrato")) return pix.testar();
      const h = hojeIso();
      await this.extrato!(h, h);
      return "extrato consultado";
    },
    pix: { criar: pix.criar, consultar: pix.consultar, cancelar: pix.cancelar },
    ...(tem("extrato")
      ? {
          // o saldo vem junto do extrato (Conta Corrente v4): consulta só o dia de hoje
          async saldo() {
            const h = hojeIso();
            const q = new URLSearchParams({ numeroContaCorrente: String(conta()), diaInicial: String(Number(h.slice(8))), diaFinal: String(Number(h.slice(8))), agruparCNAB: "true" });
            const j = (await cli.chamar<Record<string, unknown>>({ metodo: "GET", url: `${base}/conta-corrente/v4/extrato/${Number(h.slice(5, 7))}/${h.slice(0, 4)}?${q}`, operacao: "saldo", cabecalhos: await cab("cco_extrato"), mtls })).json ?? {};
            const v = ((j.resultado ?? j) as { saldoAtual?: unknown }).saldoAtual;
            if (v === undefined || !Number.isFinite(Number(String(v).replace(",", ".")))) throw new ErroBanco("O Sicoob não informou o saldo.", 0, j);
            return centavos(v);
          },
        }
      : {}),
    ...(tem("boleto")
      ? {
          boleto: {
            async emitir(p: BoletoPedido): Promise<BoletoEmitido> {
              const g = p.pagador;
              const r = resultado((await cli.chamar({
                metodo: "POST",
                url: `${base}/cobranca-bancaria/v3/boletos`,
                operacao: "boleto_emitir",
                json: {
                  ...contrato(), numeroContaCorrente: conta(), codigoEspecieDocumento: "DM", dataEmissao: hojeIso(),
                  seuNumero: p.seuNumero.slice(0, 18), identificacaoBoletoEmpresa: p.seuNumero.slice(0, 18), identificacaoEmissaoBoleto: 1, identificacaoDistribuicaoBoleto: 1,
                  valor: Number(reais(p.valor)), dataVencimento: p.vencimento, numeroParcela: 1, aceite: false,
                  tipoDesconto: 0,
                  ...(p.multaPct ? { tipoMulta: 2, dataMulta: dia1(p.vencimento), valorMulta: p.multaPct } : { tipoMulta: 0, valorMulta: 0 }),
                  ...(p.jurosMesPct ? { tipoJurosMora: 2, dataJurosMora: dia1(p.vencimento), valorJurosMora: p.jurosMesPct } : { tipoJurosMora: 3, valorJurosMora: 0 }),
                  pagador: { numeroCpfCnpj: g.documento.replace(/\D/g, ""), nome: g.nome.slice(0, 50), endereco: `${g.logradouro} ${g.numero}`.trim().slice(0, 40), bairro: g.bairro.slice(0, 30), cidade: g.cidade.slice(0, 40), cep: g.cep.replace(/\D/g, ""), uf: g.uf, ...(g.email ? { email: g.email } : {}) },
                  ...(p.mensagens?.length ? { mensagensInstrucao: p.mensagens.slice(0, 5).map((m) => m.slice(0, 40)) } : {}),
                  gerarPdf: false,
                  codigoCadastrarPIX: 1, // boleto com QR Pix
                },
                cabecalhos: await cab("boletos_inclusao"),
                mtls,
              })).json);
              const nosso = r.nossoNumero;
              if (!nosso) throw new ErroBanco("O Sicoob não devolveu o nosso número do boleto.", 0, r);
              const pdf = await pdfDe(String(nosso)).catch(() => null); // a linha digitável já basta
              return { id: String(nosso), nossoNumero: String(nosso), linhaDigitavel: String(r.linhaDigitavel ?? ""), codBarras: String(r.codigoBarras ?? ""), pixCopiaECola: (r.qrCode as string) ?? null, url: null, pdfBase64: pdf };
            },
            async consultar(id: string): Promise<BoletoSituacao> {
              const r = await ler(id);
              const st = String(r.situacaoBoleto ?? "").toUpperCase();
              if (st === "LIQUIDADO") {
                // valor e data só existem no histórico (tipo 6 = liquidação), o valor em texto ("... - R$ 150,00")
                const h = ((r.listaHistorico ?? []) as { tipoHistorico?: unknown; descricaoHistorico?: string; dataHistorico?: string }[]).find((x) => String(x.tipoHistorico) === "6");
                const v = /R\$\s*([0-9][0-9.,]*)/.exec(h?.descricaoHistorico ?? "")?.[1]?.replace(/[.,]+$/, "");
                return { status: "pago", valorPago: v ? centavos(v.includes(",") ? v.replace(/\./g, "") : v) : null, pagoEm: h?.dataHistorico?.slice(0, 10) ?? null };
              }
              return { status: st === "BAIXADO" || st === "CANCELADO" ? "cancelado" : "aberto", valorPago: null, pagoEm: null };
            },
            async cancelar(id: string) {
              await cli.chamar({ metodo: "POST", url: `${base}/cobranca-bancaria/v3/boletos/${encodeURIComponent(id)}/baixar`, operacao: "boleto_cancelar", json: contrato(), cabecalhos: await cab("boletos_alteracao"), mtls });
            },
          },
        }
      : {}),
    ...(tem("pagar_pix")
      ? {
          // Pix de saída (Pix Pagamentos v2; contrato do brbank, adapters/sicoob_pagamento.py): reserva a chave (devolve o
          // endToEndId e o dono da chave) e confirma com a conta de origem. O endToEndId é o id do pagamento.
          pagarPix: {
            async pagar(p: PixSaida): Promise<PagamentoFeito> {
              const k = chaveDeSaida(p.chave);
              const chave = k.tipo === "telefone" ? `+55${k.chave.replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "")}` : k.chave;
              const agenda = p.data > hojeIso() ? { dataAgendamento: p.data } : {};
              const ini = (await cli.chamar<Record<string, unknown>>({ metodo: "POST", url: `${base}/pix-pagamentos/v2/pagamentos`, operacao: "pagar_pix_iniciar", json: { chave, ...agenda }, cabecalhos: await cab("pixpagamentos_escrita"), mtls })).json ?? {};
              const e2e = String(ini.endToEndId ?? "");
              if (!e2e) throw new ErroBanco("O Sicoob não reconheceu a chave Pix.", 422, ini);
              const origem = { ispb: ISPB_SICOOB, cpfCnpj: empresa.documento.replace(/\D/g, ""), nome: empresa.nome.slice(0, 140), conta: (c.conta_corrente ?? "").replace(/\D/g, ""), agencia: (c.agencia ?? "").replace(/\D/g, "").slice(0, 4), tipo: "CORRENTE" };
              const r = (await cli.chamar<Record<string, unknown>>({
                metodo: "POST",
                url: `${base}/pix-pagamentos/v2/pagamentos/confirmacao`,
                operacao: "pagar_pix",
                json: { valor: reais(p.valor).replace(".", ","), repeticao: false, origem, endToEndId: e2e, meioIniciacao: "CHAVE", descricao: p.descricao.slice(0, 140), ...agenda },
                cabecalhos: await cab("pixpagamentos_escrita"),
                mtls,
              })).json ?? {};
              return lerPix(r, e2e, !!agenda.dataAgendamento);
            },
            async situacao(id: string): Promise<PagamentoFeito> {
              const r = (await cli.chamar<Record<string, unknown>>({ metodo: "GET", url: `${base}/pix-pagamentos/v2/pagamentos/${encodeURIComponent(id)}`, operacao: "pagar_pix_situacao", cabecalhos: await cab("pixpagamentos_consulta"), mtls })).json ?? {};
              return lerPix(r, id, false);
            },
          },
        }
      : {}),
    ...(tem("extrato")
      ? {
          async extrato(de: string, ate: string): Promise<LancamentoExtrato[]> {
            // uma chamada por mês (o Sicoob não aceita período que atravessa o mês)
            const partes = de.slice(0, 7) === ate.slice(0, 7) ? [[de, ate]] : [[de, new Date(Date.UTC(Number(de.slice(0, 4)), Number(de.slice(5, 7)), 0)).toISOString().slice(0, 10)], [`${ate.slice(0, 7)}-01`, ate]];
            const out: LancamentoExtrato[] = [];
            const unico = contadorDeIguais();
            for (const [a, b] of partes as [string, string][]) {
              const q = new URLSearchParams({ numeroContaCorrente: String(conta()), diaInicial: String(Number(a.slice(8))), diaFinal: String(Number(b.slice(8))), agruparCNAB: "false" });
              const j = (await cli.chamar<Record<string, unknown>>({ metodo: "GET", url: `${base}/conta-corrente/v4/extrato/${Number(a.slice(5, 7))}/${a.slice(0, 4)}?${q}`, operacao: "extrato", cabecalhos: await cab("cco_extrato"), mtls })).json ?? {};
              for (const t of (((j.resultado ?? j) as { transacoes?: Record<string, unknown>[] }).transacoes ?? [])) {
                const tipo = String(t.tipo ?? "").toUpperCase();
                if (tipo !== "CREDITO" && tipo !== "DEBITO") continue; // sem sinal não dá para conciliar
                const data = String(t.dataLote ?? t.data ?? a).slice(0, 10);
                out.push({ ident: t.transactionId ? String(t.transactionId).slice(0, 200) : unico(`${data}|${t.valor}|${tipo}|${t.numeroDocumento ?? ""}|${t.descricao ?? ""}`), data, valor: Math.abs(centavos(t.valor)), credito: tipo === "CREDITO", descricao: String(t.descricao ?? "").slice(0, 200), contraparte: String(t.descInfComplementar ?? t.cpfCnpj ?? "").slice(0, 120) || null, e2e: null, txid: null, nossoNumero: null });
              }
            }
            return out;
          },
        }
      : {}),
  };
}

/** Resposta do Pix de saída: sem estado legível o pagamento fica "processando" (nunca vira recusado no escuro). */
function lerPix(r: Record<string, unknown>, e2e: string, agendado: boolean): PagamentoFeito {
  const est = String(r.estado ?? r.status ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase();
  let situacao: SituacaoPagamento = ESTADO_PIX[est] ?? "processando";
  if (situacao === "processando" && (agendado || (r.dataAgendamento && String(r.dataAgendamento) > new Date().toISOString().slice(0, 10)))) situacao = "agendado";
  const rej = r.detalheRejeicao ?? r.motivo;
  return { id: String(r.endToEndId ?? e2e), situacao, mensagem: situacao === "recusado" && rej ? String(rej).slice(0, 200) : null };
}

