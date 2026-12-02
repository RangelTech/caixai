import { describe, expect, it } from "vitest";
import { latin1, lerRespostaSngpc, pendenciasVenda, receituarioDaLista, xmlInventario, xmlMovimentacao, type VendaSngpc } from "../src/sngpc.js";

const venda: VendaSngpc = {
  lista: "B1",
  numeroNotificacao: "GO1234567",
  dataReceita: "2026-12-01",
  prescritor: { nome: "Dra. Ana Souza", registro: "12345", conselho: "CRM", uf: "GO" },
  comprador: { nome: "José Ávila", tipoDocumento: "2", documento: "1234567", orgao: "SSP", uf: "GO" },
  itens: [{ registroMs: "1.0235.0352.012-2", lote: "L2026A", quantidade: 1, usoProlongado: false }],
  data: "2026-12-02",
};

describe("SNGPC", () => {
  it("receituário pela lista da Portaria 344", () => {
    expect(["A1", "B1", "B2", "C1", "C2", "C5", "ANTIMICROBIANO"].map(receituarioDaLista)).toEqual(["4", "2", "2", "1", "3", "1", "5"]);
  });

  it("monta a movimentação no leiaute da ANVISA (ordem dos campos do schema)", () => {
    const x = xmlMovimentacao({
      cnpj: "65.505.647/0001-10",
      cpfTransmissor: "123.456.789-09",
      inicio: "2026-12-01",
      fim: "2026-12-07",
      entradas: [{ nota: { numero: 4521, data: "2026-12-01", cnpjOrigem: "11222333000181", cnpjDestino: "65505647000110" }, itens: [{ registroMs: "1023503520122", lote: "L1", quantidade: 10, lista: "ANTIMICROBIANO" }], recebidoEm: "2026-12-01" }],
      vendas: [venda],
      transferencias: [],
      perdas: [{ motivo: "3", itens: [{ registroMs: "1023503520122", lote: "L0", quantidade: 1 }], data: "2026-12-03" }],
    });
    expect(x).toContain('<mensagemSNGPC xmlns="urn:sngpc-schema"><cabecalho><cnpjEmissor>65505647000110</cnpjEmissor><cpfTransmissor>12345678909</cpfTransmissor>');
    expect(x).toContain("<medicamentoEntrada><classeTerapeutica>1</classeTerapeutica><registroMSMedicamento>1023503520122</registroMSMedicamento>");
    expect(x).toContain("<tipoReceituarioMedicamento>2</tipoReceituarioMedicamento><numeroNotificacaoMedicamento>GO1234567</numeroNotificacaoMedicamento>");
    expect(x).toContain("<medicamentoVenda><usoProlongado>N</usoProlongado><registroMSMedicamento>1023503520122</registroMSMedicamento>");
    expect(x).toContain("<saidaMedicamentoPerda><motivoPerdaMedicamento>3</motivoPerdaMedicamento>");
    expect(latin1("Ávila")[0]).toBe(0xc1);
  });

  it("inventário só com lote de saldo positivo", () => {
    const x = xmlInventario({ cnpj: "65505647000110", cpfTransmissor: "12345678909", data: "2026-12-01", itens: [{ registroMs: "1023503520122", lote: "A", quantidade: 3, lista: "C1" }, { registroMs: "1023503520122", lote: "B", quantidade: 0, lista: "C1" }] });
    expect(x.match(/<entradaMedicamentos>/g)).toHaveLength(1);
    expect(x).toContain("<classeTerapeutica>2</classeTerapeutica>");
  });

  it("pendências antes de enviar", () => {
    expect(pendenciasVenda(venda)).toEqual([]);
    expect(pendenciasVenda({ ...venda, numeroNotificacao: null, comprador: { ...venda.comprador, documento: "" } })).toEqual(["número da notificação da receita", "documento de quem comprou"]);
    expect(pendenciasVenda({ ...venda, lista: "ANTIMICROBIANO", numeroNotificacao: null })).toContain("idade e sexo do paciente (antimicrobiano)");
  });

  it("lê a resposta da API", () => {
    expect(lerRespostaSngpc({ sucess: true, result: { message: "Arquivo recebido", statusCode: 200, retorno: "ABC123" } })).toEqual({ ok: true, mensagem: "Arquivo recebido", hash: "ABC123" });
  });
});
