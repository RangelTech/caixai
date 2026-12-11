/**
 * Banco do Brasil direto (spec 95): Pix (padrão BCB), boleto com Pix (Cobrança v2) e extrato (Extratos v2).
 * A chave `gw-dev-app-key` vai na URL de toda chamada de negócio. O nosso número é do cliente: 000 + convênio (7) +
 * 10 dígitos tirados do próprio título: a tentativa repetida usa o mesmo número, então o BB nunca registra dois. Extrato só com certificado. Contrato: brbank (MIT,
 * adapters/bb*.py; boleto validado por ele na homologação do BB). Pagamento de contas do BB (lote) ainda não entra.
 */
import { createHash } from "node:crypto";
import { ClienteBanco, contadorDeIguais, ErroBanco, centavos, reais, tokenOAuth } from "./http.js";
import { avisoPix, PERFIS_PIX, pixBcb } from "./pixBcb.js";
import type { Ambiente, BoletoEmitido, BoletoPedido, BoletoSituacao, LancamentoExtrato, ProvedorDireto } from "./tipos.js";
import type { CapacidadeDireta } from "@caixai/core";

const COBRANCA: Record<Ambiente, string> = { sandbox: "https://api.hm.bb.com.br/cobrancas/v2", producao: "https://api.bb.com.br/cobrancas/v2" };
const EXTRATO: Record<Ambiente, string> = { sandbox: "https://extratos.mtls.api.hm.bb.com.br/v2", producao: "https://extratos.mtls.api.bb.com.br/v2" };
const ponto = (iso: string) => iso.split("-").reverse().join(".");
const semAcento = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase();
/** "dd.mm.aaaa" -> ISO; "00.00.0000" e vazio = sem data */
const isoDePonto = (s: unknown) => {
  const m = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(String(s ?? ""));
  return m && m[3] !== "0000" ? `${m[3]}-${m[2]}-${m[1]}` : null;
};

export function bb(cli: ClienteBanco, amb: Ambiente, capacidades: CapacidadeDireta[], hojeIso: () => string): ProvedorDireto {
  const c = cli.cred;
  const pix = pixBcb(cli, "bb", amb);
  const tem = (k: CapacidadeDireta) => capacidades.includes(k);
  // o token do BB não usa certificado; só as rotas em host mTLS usam
  const cab = async (escopo: string) => ({ authorization: `Bearer ${await tokenOAuth(cli, { url: PERFIS_PIX.bb!.token[amb], modo: "basic", escopo, mtls: false })}` });
  const url = (u: string, q: Record<string, string> = {}) => `${u}?${new URLSearchParams({ "gw-dev-app-key": c.dev_app_key ?? "", ...q })}`;
  const convenio = () => (c.convenio ?? "").replace(/\D/g, "");

  return {
    banco: "bb",
    capacidades: new Set(capacidades),
    avisos: avisoPix(pix),
    async testar() {
      if (!tem("boleto")) return pix.testar();
      await cab("cobrancas.boletos-requisicao cobrancas.boletos-info");
      return "acesso à cobrança confirmado";
    },
    pix: { criar: pix.criar, consultar: pix.consultar, cancelar: pix.cancelar },
    ...(tem("boleto")
      ? {
          boleto: {
            async emitir(p: BoletoPedido): Promise<BoletoEmitido> {
              const g = p.pagador;
              const doc = g.documento.replace(/\D/g, "");
              const numero = `000${convenio().padStart(7, "0")}${String(Number(BigInt(`0x${createHash("sha256").update(p.unico ?? p.seuNumero).digest("hex").slice(0, 15)}`) % 9_999_999_999n) + 1).padStart(10, "0")}`;
              const registrar = async () => (await cli.chamar<{ numero?: string; linhaDigitavel?: string; codigoBarraNumerico?: string; qrCode?: { emv?: string } }>({
                metodo: "POST",
                url: url(`${COBRANCA[amb]}/boletos`),
                operacao: "boleto_emitir",
                mtls: false,
                json: {
                  numeroConvenio: Number(convenio()), numeroCarteira: Number(c.carteira), numeroVariacaoCarteira: Number(c.variacao), codigoModalidade: 1,
                  dataEmissao: ponto(hojeIso()), dataVencimento: ponto(p.vencimento), valorOriginal: Number(reais(p.valor)), valorAbatimento: 0, quantidadeDiasProtesto: 0,
                  codigoAceite: "N", codigoTipoTitulo: 2, descricaoTipoTitulo: "DM",
                  numeroTituloBeneficiario: p.seuNumero.toUpperCase().slice(0, 15), numeroTituloCliente: numero,
                  mensagemBloquetoOcorrencia: semAcento((p.mensagens ?? []).join(" ")).slice(0, 30),
                  ...(p.jurosMesPct ? { jurosMora: { tipo: 2, porcentagem: p.jurosMesPct } } : {}),
                  ...(p.multaPct ? { multa: { tipo: 2, data: ponto(new Date(Date.parse(`${p.vencimento}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10)), porcentagem: p.multaPct } } : {}),
                  pagador: { tipoInscricao: doc.length === 14 ? 2 : 1, numeroInscricao: Number(doc), nome: semAcento(g.nome).slice(0, 60), endereco: semAcento(`${g.logradouro} ${g.numero}`.trim()).slice(0, 60), cep: Number(g.cep.replace(/\D/g, "")), cidade: semAcento(g.cidade).slice(0, 20), bairro: semAcento(g.bairro).slice(0, 20), uf: g.uf },
                  indicadorPix: "S",
                },
                cabecalhos: await cab("cobrancas.boletos-requisicao"),
              })).json;
              let r: Awaited<ReturnType<typeof registrar>>;
              try {
                r = await registrar();
              } catch (err) {
                // já registrado numa tentativa que perdeu a resposta? o número é o mesmo: busca em vez de falhar
                const ja = (await cli.chamar<Record<string, unknown>>({ metodo: "GET", url: url(`${COBRANCA[amb]}/boletos/${numero}`, { numeroConvenio: convenio() }), operacao: "boleto_consultar", mtls: false, cabecalhos: await cab("cobrancas.boletos-info") }).catch(() => null))?.json;
                if (!ja?.codigoLinhaDigitavel || ["6", "7"].includes(String(ja.codigoEstadoTituloCobranca))) throw err;
                r = { numero, linhaDigitavel: String(ja.codigoLinhaDigitavel), codigoBarraNumerico: String(ja.textoCodigoBarrasTituloCobranca ?? "") };
              }
              if (!r?.numero) throw new ErroBanco("O BB não devolveu o número do boleto.", 0, r);
              return { id: r.numero, nossoNumero: r.numero, linhaDigitavel: r.linhaDigitavel ?? "", codBarras: r.codigoBarraNumerico ?? "", pixCopiaECola: r.qrCode?.emv ?? null, url: null, pdfBase64: null };
            },
            async consultar(id: string): Promise<BoletoSituacao> {
              const r = (await cli.chamar<Record<string, unknown>>({ metodo: "GET", url: url(`${COBRANCA[amb]}/boletos/${encodeURIComponent(id)}`, { numeroConvenio: convenio() }), operacao: "boleto_consultar", mtls: false, cabecalhos: await cab("cobrancas.boletos-info") })).json ?? {};
              // 6 = liquidado, 7 = baixado; os outros estados (cartório, agendado, parcial...) não provam pagamento
              const st = String(r.codigoEstadoTituloCobranca ?? "");
              if (st === "6") return { status: "pago", valorPago: centavos(r.valorPagoSacado) || null, pagoEm: isoDePonto(r.dataRecebimentoTitulo) };
              return { status: st === "7" ? "cancelado" : "aberto", valorPago: null, pagoEm: null };
            },
            async cancelar(id: string) {
              await cli.chamar({ metodo: "POST", url: url(`${COBRANCA[amb]}/boletos/${encodeURIComponent(id)}/baixar`), operacao: "boleto_cancelar", mtls: false, json: { numeroConvenio: Number(convenio()) }, cabecalhos: await cab("cobrancas.boletos-requisicao") });
            },
          },
        }
      : {}),
    ...(tem("extrato")
      ? {
          async extrato(de: string, ate: string): Promise<LancamentoExtrato[]> {
            const d = (iso: string) => `${Number(iso.slice(8))}${iso.slice(5, 7)}${iso.slice(0, 4)}`; // ddmmaaaa sem zero no dia
            const n = (s: string | undefined) => Number((s ?? "").replace(/\D/g, ""));
            // a conta vem com o dígito na tela; a API quer sem ele
            const conta = Number((c.conta_corrente ?? "").replace(/[^0-9xX]/g, "").slice(0, -1));
            const out: LancamentoExtrato[] = [];
            const unico = contadorDeIguais();
            for (let pagina = 1, i = 0; pagina > 0 && i < 50; i++) {
              let r: { listaLancamento?: Record<string, unknown>[]; numeroPaginaProximo?: number };
              try {
                r = (await cli.chamar<typeof r>({ metodo: "GET", url: url(`${EXTRATO[amb]}/conta-corrente/agencia/${n(c.agencia)}/conta/${conta}`, { dataInicioSolicitacao: d(de), dataFimSolicitacao: d(ate), numeroPaginaSolicitacao: String(pagina), quantidadeRegistroPaginaSolicitacao: "120" }), operacao: "extrato", cabecalhos: await cab("extrato-info") })).json ?? {};
              } catch (err) {
                if (err instanceof ErroBanco && err.http === 404) break; // o BB responde 404 quando não há lançamento no período
                throw err;
              }
              for (const l of r.listaLancamento ?? []) {
                const hist = String(l.codigoHistorico ?? "0");
                const sinal = String(l.indicadorSinalLancamento ?? "").toUpperCase();
                if (hist === "0" || hist === "999" || (sinal !== "C" && sinal !== "D")) continue; // linhas de saldo
                const t = String(l.dataLancamento ?? "").padStart(8, "0");
                const data = /^\d{8}$/.test(t) && t !== "00000000" ? `${t.slice(4)}-${t.slice(2, 4)}-${t.slice(0, 2)}` : de;
                out.push({ ident: l.textoIdentificadorUnicoTransacao ? String(l.textoIdentificadorUnicoTransacao).slice(0, 200) : unico(`${data}|${l.valorLancamento}|${sinal}|${hist}|${l.numeroDocumento ?? ""}|${l.numeroLote ?? ""}`), data, valor: Math.abs(centavos(l.valorLancamento)), credito: sinal === "C", descricao: String(l.textoDescricaoHistorico ?? "").slice(0, 200), contraparte: String(l.textoInformacaoComplementar ?? "").slice(0, 120) || null, e2e: null, txid: null, nossoNumero: null });
              }
              pagina = Number(r.numeroPaginaProximo ?? 0);
            }
            return out;
          },
        }
      : {}),
  };
}
