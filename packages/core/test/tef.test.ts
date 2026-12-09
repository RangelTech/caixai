import { describe, expect, it } from "vitest";
import {
  acaoCaptura,
  acaoSitef,
  escreverGetData,
  LAYOUT_GETDATA,
  lerGetData,
  lerTefDial,
  menuSitef,
  operacaoPgweb,
  parametrosPgweb,
  pedidoTefDial,
  PWDAT,
  PWINFO,
  PWOPER,
  PWRET,
  respostaPgweb,
  respostaSitef,
  resultadoPgweb,
  resultadoSitef,
  resultadoTefDial,
  SITEF_CAMPO,
  SITEF_RET,
  statusControlPay,
  valorControlPay,
  valorSitef,
  funcaoSitef,
  SITEF_FUNCAO,
} from "../src/tef.js";

const app = { nome: "Caixai", versao: "1.0.0", empresa: "Rangel Tech", cnpj: "65.505.647/0001-10" };

describe("PayGo PGWebLib (spec 88 §2)", () => {
  it("PW_GetData: tamanho e offsets pelo alinhamento natural do MSVC", () => {
    expect(LAYOUT_GETDATA.tamanho).toBe(12500);
    expect(LAYOUT_GETDATA.pos.wIdentificador!.off).toBe(0);
    expect(LAYOUT_GETDATA.pos.bTipoDeDado!.off).toBe(2);
    expect(LAYOUT_GETDATA.pos.szPrompt!.off).toBe(3);
    // ulValorMinimo (u32) cai em múltiplo de 4
    expect(LAYOUT_GETDATA.pos.ulValorMinimo!.off % 4).toBe(0);
  });

  it("escreve e lê um PW_GetData (menu) de volta", () => {
    const buf = new Uint8Array(LAYOUT_GETDATA.tamanho * 2);
    escreverGetData(buf, 1, { wIdentificador: PWINFO.CARDTYPE, bTipoDeDado: PWDAT.MENU, szPrompt: "TIPO DE CARTAO", bNumOpcoesMenu: 2, vszTextoMenu: ["CREDITO", "DEBITO"], vszValorMenu: ["1", "2"], bItemInicial: 0 });
    const d = lerGetData(buf, 1);
    expect(d).toMatchObject({ wIdentificador: PWINFO.CARDTYPE, bTipoDeDado: PWDAT.MENU, szPrompt: "TIPO DE CARTAO", bNumOpcoesMenu: 2 });
    expect(d.vszTextoMenu.slice(0, 2)).toEqual(["CREDITO", "DEBITO"]);
    const acao = acaoCaptura(d);
    expect(acao).toMatchObject({ tipo: "operador", pergunta: { tipo: "menu", opcoes: [{ valor: "0", texto: "CREDITO" }, { valor: "1", texto: "DEBITO" }] } });
    if (acao.tipo !== "operador") throw new Error();
    expect(respostaPgweb(acao, "1")).toBe("2"); // devolve o vszValorMenu, não o índice
  });

  it("captura: dado digitado, valor, senha, cartão no pinpad, QR e mensagem", () => {
    const base = lerGetData(new Uint8Array(LAYOUT_GETDATA.tamanho));
    expect(acaoCaptura({ ...base, bTipoDeDado: PWDAT.TYPED, szPrompt: "DIGITE O CODIGO", bTiposEntradaPermitidos: 1, bTamanhoMinimo: 4, bTamanhoMaximo: 6 })).toMatchObject({ pergunta: { tipo: "numero", min: 4, max: 6 } });
    const valor = acaoCaptura({ ...base, bTipoDeDado: PWDAT.TYPED, szPrompt: "VALOR DO SAQUE", szMascaraDeCaptura: "@@@.@@@,@@", ulValorMaximo: 50000 });
    expect(valor).toMatchObject({ pergunta: { tipo: "valor", valorMax: 50000 } });
    if (valor.tipo === "operador") expect(respostaPgweb(valor, "1234.4")).toBe("1234");
    expect(acaoCaptura({ ...base, bTipoDeDado: PWDAT.USERAUTH, szPrompt: "SENHA TECNICA" })).toMatchObject({ pergunta: { tipo: "senha", oculto: true } });
    expect(acaoCaptura({ ...base, bTipoDeDado: PWDAT.CARDINF, ulTipoEntradaCartao: 2 })).toEqual({ tipo: "pinpad", funcao: "GetCard" });
    expect(acaoCaptura({ ...base, bTipoDeDado: PWDAT.CARDINF, ulTipoEntradaCartao: 1 })).toMatchObject({ tipo: "operador", pergunta: { tipo: "numero" } });
    expect(acaoCaptura({ ...base, bTipoDeDado: PWDAT.PPENCPIN })).toEqual({ tipo: "pinpad", funcao: "GetPIN" });
    expect(acaoCaptura({ ...base, bTipoDeDado: PWDAT.DSPQRCODE, szPrompt: "00020126..." })).toEqual({ tipo: "qrcode", texto: "00020126..." });
    expect(acaoCaptura({ ...base, bTipoDeDado: PWDAT.DSPCHECKOUT, szPrompt: "AGUARDE\rPROCESSANDO" })).toEqual({ tipo: "mostrar", texto: "AGUARDE\nPROCESSANDO" });
  });

  it("parâmetros da venda: moeda, valor, referência, tipo de cartão e parcelado pela loja", () => {
    const ps = new Map(parametrosPgweb({ operacao: "venda", valor: 100501, forma: "credito", parcelas: 3, referencia: "019a-bc12-3456-7890" }, app));
    expect(ps.get(PWINFO.MERCHCNPJCPF)).toBe("65505647000110");
    expect(ps.get(PWINFO.CURRENCY)).toBe("986");
    expect(ps.get(PWINFO.TOTAMNT)).toBe("100501");
    expect(ps.get(PWINFO.CARDTYPE)).toBe("1");
    expect(ps.get(PWINFO.FINTYPE)).toBe("4");
    expect(ps.get(PWINFO.INSTALLMENTS)).toBe("3");
    expect(ps.get(PWINFO.FISCALREF)!.length).toBeLessThanOrEqual(12);
    expect(new Map(parametrosPgweb({ operacao: "venda", valor: 500, forma: "pix", referencia: "x" }, app)).get(PWINFO.PAYMNTTYPE)).toBe("8");
    expect(operacaoPgweb("venda")).toBe(PWOPER.SALE);
    expect(operacaoPgweb("cancelamento")).toBe(PWOPER.SALEVOID);
    const adm = new Map(parametrosPgweb({ operacao: "administrativa", referencia: "x" }, app));
    expect(adm.has(PWINFO.TOTAMNT)).toBe(false);
  });

  it("resultado aprovado com confirmação e dados para desfazer depois", () => {
    const r = resultadoPgweb({ RESULTMSG: "TRANSACAO\rAPROVADA", CNFREQ: "1", REQNUM: "123", AUTLOCREF: "999", AUTEXTREF: "888", AUTHSYST: "C6 PAY", AUTHCODE: "A1B2", CARDTYPE: "2", TOTAMNT: "1000", RCPTCHOLDER: "VIA CLIENTE" }, PWRET.OK);
    expect(r).toMatchObject({ aprovada: true, forma: "debito", nsu: "999", autorizacao: "A1B2", rede: "C6 PAY", precisaConfirmar: true, valor: 1000, comprovanteCliente: "VIA CLIENTE" });
    expect(r.confirmacao).toMatchObject({ reqnum: "123", locref: "999", extref: "888", authsyst: "C6 PAY" });
    expect(resultadoPgweb({}, PWRET.CANCEL ?? -2490).aprovada).toBe(false);
  });
});

describe("PayGo ControlPay", () => {
  it("status da intenção e valor com vírgula", () => {
    expect(statusControlPay(10)).toBe("aprovada");
    expect(statusControlPay(6)).toBe("andamento");
    expect(statusControlPay(15)).toBe("cancelada");
    expect(statusControlPay(20)).toBe("desfeita");
    expect(statusControlPay(25)).toBe("negada");
    expect(valorControlPay(123456)).toBe("1234,56");
  });
});

describe("Fiserv CliSiTef", () => {
  it("função, valor, menu e comandos do loop", () => {
    expect(funcaoSitef({ operacao: "venda", forma: "debito", referencia: "x" })).toBe(SITEF_FUNCAO.debito);
    expect(funcaoSitef({ operacao: "cancelamento", referencia: "x" })).toBe(SITEF_FUNCAO.cancelamento);
    expect(valorSitef(1990)).toBe("19,90");
    expect(menuSitef("1:Crédito;2:Débito;")).toEqual([{ valor: "1", texto: "Crédito" }, { valor: "2", texto: "Débito" }]);
    expect(acaoSitef(0, SITEF_CAMPO.nsuSitef, 0, 0, "", "")).toEqual({ tipo: "guardar", campo: SITEF_CAMPO.nsuSitef });
    expect(acaoSitef(21, 0, 0, 0, "1:A vista;2:Parcelado;", "Forma")).toMatchObject({ tipo: "perguntar", pergunta: { tipo: "menu", texto: "Forma", opcoes: [{ valor: "1" }, { valor: "2" }] } });
    expect(acaoSitef(20, 0, 0, 0, "Confirma?", "")).toMatchObject({ pergunta: { tipo: "sim_nao" } });
    expect(acaoSitef(30, 500, 4, 8, "Senha", "")).toMatchObject({ pergunta: { tipo: "senha", oculto: true, min: 4, max: 8 } });
    expect(acaoSitef(50, 0, 0, 0, "QRDATA", "")).toEqual({ tipo: "qrcode", texto: "QRDATA" });
    expect(respostaSitef({ tipo: "sim_nao", texto: "" }, "sim")).toBe("0");
    expect(respostaSitef({ tipo: "valor", texto: "" }, "1234")).toBe("12,34");
  });

  it("resultado aprovado sempre pede FinalizaFuncao", () => {
    const campos = new Map<number, string[]>([
      [SITEF_CAMPO.nsuSitef, ["123456"]],
      [SITEF_CAMPO.autorizacao, ["AUT1"]],
      [SITEF_CAMPO.modalidade, ["0200"]],
      [SITEF_CAMPO.comprovanteCliente, ["L1", "L2"]],
    ]);
    const r = resultadoSitef(campos, SITEF_RET.OK);
    expect(r).toMatchObject({ aprovada: true, forma: "credito", nsu: "123456", autorizacao: "AUT1", comprovanteCliente: "L1\nL2", precisaConfirmar: true });
    expect(resultadoSitef(new Map(), 13).mensagem).toContain("negada");
  });
});

describe("TEF discado (troca de arquivos)", () => {
  it("arquivo de venda e leitura da resposta aprovada", () => {
    const req = pedidoTefDial({ operacao: "venda", valor: 2590, forma: "credito", referencia: "venda-0001" }, "42");
    expect(req.startsWith("000-000 = CRT\r\n001-000 = 42\r\n")).toBe(true);
    expect(req).toContain("003-000 = 2590");
    expect(req.endsWith("999-999 = 0\r\n")).toBe(true);
    const resp = ["000-000 = CRT", "001-000 = 42", "009-000 = 0", "010-000 = REDE", "011-000 = 10", "012-000 = 556677", "013-000 = AB12", "027-000 = FIN01", "040-000 = VISA", "712-001 = VIA CLIENTE", "712-002 = OBRIGADO", "714-001 = VIA LOJA", "999-999 = 0"].join("\r\n");
    const r = resultadoTefDial(lerTefDial(resp));
    expect(r).toMatchObject({ aprovada: true, forma: "credito", nsu: "556677", autorizacao: "AB12", bandeira: "VISA", rede: "REDE", comprovanteCliente: "VIA CLIENTE\nOBRIGADO", comprovanteLoja: "VIA LOJA", precisaConfirmar: true });
    expect(r.confirmacao).toEqual({ rede: "REDE", nsu: "556677", finalizacao: "FIN01" });
  });

  it("negada e cancelamento com a transação original", () => {
    expect(resultadoTefDial(lerTefDial("009-000 = 5\n030-000 = CARTAO RECUSADO")).aprovada).toBe(false);
    expect(resultadoTefDial(lerTefDial("009-000 = 5\n030-000 = CARTAO RECUSADO")).mensagem).toBe("CARTAO RECUSADO");
    const cnc = pedidoTefDial({ operacao: "cancelamento", valor: 2590, referencia: "x", original: { nsu: "556677", data: "09122026", valor: 2590, rede: "REDE" } }, "43");
    expect(cnc).toContain("000-000 = CNC");
    expect(cnc).toContain("012-000 = 556677");
  });
});
