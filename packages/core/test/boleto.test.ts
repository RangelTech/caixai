import { describe, expect, it } from "vitest";
import { faltaParaBoleto, lerIni, montarIniBoleto, titulosDoRetorno } from "../src/boleto.js";

const sacado = { nome: "Maria da Silva", documento: "529.982.247-25", logradouro: "Rua 10", numero: "200", bairro: "Centro", cidade: "Goiânia", uf: "go", cep: "74000-000", email: "maria@x.com" };

describe("boleto pela API NeXT (spec 72 §6)", () => {
  it("monta o INI no layout do ACBrBoleto: datas dd/MM/yyyy, vírgula, híbrido com Pix, juros ao dia e multa", () => {
    const ini = montarIniBoleto({
      cedente: { nome: "Padaria Pão Quente", documento: "11.222.333/0001-81", cidade: "Goiânia", uf: "GO", cep: "74000000", convenio: "123456", carteira: "1", chavePix: "11222333000181", tipoChavePix: 3 },
      conta: { agencia: "0001", conta: "123456", digitoConta: "7" },
      banco: { numero: "077", tipoCobranca: 42 },
      titulos: [{ numeroDocumento: "V12-1", seuNumero: "abc123", valor: 15000, vencimento: "2026-12-28", emissao: "2026-12-03", multaPct: 2, jurosMesPct: 1, parcela: 1, totalParcelas: 3, mensagens: ["Pedido 12"], sacado }],
    });
    const l = lerIni(ini);
    expect(l.Cedente).toMatchObject({ CNPJCPF: "11222333000181", TipoPessoa: "1", "PIX.TipoChavePix": "3", "PIX.Chave": "11222333000181" });
    expect(l.Banco).toMatchObject({ Numero: "077", TipoCobranca: "42" });
    expect(l.Titulo1).toMatchObject({ ValorDocumento: "150,00", Vencimento: "28/12/2026", DataDocumento: "03/12/2026", PercentualMulta: "2,00", DataMulta: "29/12/2026", ValorMoraJuros: "0,05", DataMoraJuros: "29/12/2026", "Sacado.CNPJCPF": "52998224725", "Sacado.Pessoa": "0", "Sacado.UF": "GO", "Sacado.CEP": "74000000", Parcela: "1", TotalParcelas: "3" });
    expect(ini).toContain("\r\n");
  });

  it("lê o retorno da consulta (exemplo do Banco do Brasil da documentação) e reconhece pago", () => {
    const ret = lerIni(
      "[REGISTRO2]\nCodRetorno=\nHTTPResultCode=200\nIDNossoNum=00031285570000000002\nIndicadorContinuidade=0\n\n[TITULORETORNO2]\nCarteira=17\nCodigoEstadoTituloCobranca=6\nDataCredito=06/10/2026\nDataMovimento=05/10/2026\nEstadoTituloCobranca=LIQUIDADO\nNossoNumero=00031285570000000002\nValorDocumento=1234,56\nValorPago=1.234,56\nVencimento=20/10/2026\n\n[TITULORETORNO3]\nNossoNumero=9\nValorPago=0,00\n",
    );
    const t = titulosDoRetorno(ret);
    expect(t[0]).toMatchObject({ nossoNumero: "00031285570000000002", valorPago: 123456, dataCredito: "2026-10-06", estado: "LIQUIDADO", pago: true });
    expect(t[1]!.pago).toBe(false);
    // REST já devolve o objeto
    expect(titulosDoRetorno(lerIni({ TITULORETORNO1: { NossoNumero: "5", ValorPago: "10,00", DataBaixa: "01/12/2026" } }))[0]!.pago).toBe(true);
  });

  it("diz o que falta no cadastro do cliente para registrar", () => {
    expect(faltaParaBoleto(sacado)).toEqual([]);
    expect(faltaParaBoleto({ nome: "X", documento: "123" })).toEqual(["CPF/CNPJ", "endereço", "número", "bairro", "cidade", "UF", "CEP"]);
  });
});

describe("boleto por arquivo (CNAB)", () => {
  it("layout 240/400 no INI e leitura tolerante do retorno", async () => {
    const { montarIniBoleto: m, lerIni: l, ocorrenciasDoRetorno, BANCOS_CNAB } = await import("../src/boleto.js");
    const base = { cedente: { nome: "X", documento: "11222333000181" }, conta: { agencia: "1", conta: "2" }, titulos: [] };
    expect(l(m({ ...base, banco: { numero: "756", tipoCobranca: 9, cnab: 240 } })).Banco!.CNAB).toBe("0");
    expect(l(m({ ...base, banco: { numero: "237", tipoCobranca: 5, cnab: 400 } })).Banco!.CNAB).toBe("1");
    expect(BANCOS_CNAB.find((b) => b.numero === "756")).toMatchObject({ tipoCobranca: 9, layout: 240 });
    const oc = ocorrenciasDoRetorno({
      Titulo1: { NossoNumero: "1", ValorRecebido: "15,30", DataCredito: "05/12/2026", "OcorrenciaOriginal.Descricao": "Liquidação Normal" },
      Titulo2: { NossoNumero: "2", ValorRecebido: "0,00", "OcorrenciaOriginal.Descricao": "Entrada Confirmada" },
      Titulo3: { NossoNumero: "3", "OcorrenciaOriginal.Descricao": "Entrada Rejeitada" },
      Cedente: { Nome: "X" },
    });
    expect(oc.map((o) => [o.nossoNumero, o.tipo, o.valorPago])).toEqual([["1", "pago", 1530], ["2", "confirmado", 0], ["3", "rejeitado", 0]]);
  });
});
