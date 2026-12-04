import { describe, expect, it } from "vitest";
import { lerOfx } from "../src/index.js";

const SGML = `OFXHEADER:100
DATA:OFXSGML
VERSION:102

<OFX>
<BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>BRL
<BANKACCTFROM><BANKID>0341<BRANCHID>1234<ACCTID>56789-0<ACCTTYPE>CHECKING</BANKACCTFROM>
<BANKTRANLIST><DTSTART>20261201<DTEND>20261203
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261201120000[-3:BRT]<TRNAMT>1500.00<FITID>A1<NAME>PIX RECEBIDO JOAO<MEMO>PIX RECEBIDO JOAO
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261202<TRNAMT>-49,90<FITID>A2<MEMO>TARIFA MENSALIDADE PACOTE
</BANKTRANLIST>
<LEDGERBAL><BALAMT>10450.10<DTASOF>20261203</LEDGERBAL>
</STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;

const XML = `<?xml version="1.0"?><OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKACCTFROM><BANKID>104</BANKID><ACCTID>001</ACCTID></BANKACCTFROM>
<BANKTRANLIST><STMTTRN><TRNTYPE>DEBIT</TRNTYPE><DTPOSTED>20261203</DTPOSTED><TRNAMT>-200.00</TRNAMT><FITID>X9</FITID><NAME>PAG BOLETO FORNECEDOR</NAME></STMTTRN></BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;

describe("extrato OFX (spec 81 item 81)", () => {
  it("SGML 1.x: conta, lançamentos com sinal e vírgula decimal, saldo", () => {
    const e = lerOfx(SGML);
    expect(e).toMatchObject({ banco: "0341", agencia: "1234", conta: "56789-0", saldo: { valor: 1045010, data: "2026-12-03" } });
    expect(e.lancamentos).toEqual([
      { id: "A1", data: "2026-12-01", valor: 150000, descricao: "PIX RECEBIDO JOAO", documento: null },
      { id: "A2", data: "2026-12-02", valor: -4990, descricao: "TARIFA MENSALIDADE PACOTE", documento: null },
    ]);
  });
  it("XML 2.x e arquivo que não é OFX", () => {
    expect(lerOfx(XML).lancamentos).toEqual([{ id: "X9", data: "2026-12-03", valor: -20000, descricao: "PAG BOLETO FORNECEDOR", documento: null }]);
    expect(() => lerOfx("data;valor\n")).toThrow(/não parece/);
  });
});
