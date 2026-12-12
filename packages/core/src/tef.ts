/**
 * TEF com pinpad (spec 87): o que é comum aos três motores (PayGo pela API ControlPay, PayGo pela DLL PGWebLib e SiTef
 * pela DLL CliSiTef). O PDV só conhece este vocabulário: uma transação que mostra mensagens, faz perguntas ao operador,
 * termina aprovada/negada e, se aprovada, precisa ser confirmada (depois da nota) ou desfeita.
 */

export const PROVEDORES_TEF = ["paygo_api", "paygo_dll", "sitef_dll", "tef_dial"] as const;
export type ProvedorTef = (typeof PROVEDORES_TEF)[number];

export const NOME_PROVEDOR_TEF: Record<ProvedorTef, string> = {
  paygo_api: "PayGo (ControlPay, pela internet)",
  paygo_dll: "PayGo (PGWebLib, no computador do caixa)",
  sitef_dll: "SiTef (CliSiTef, no computador do caixa)",
  tef_dial: "Outro TEF por troca de arquivos (TEF discado)",
};

/** Motores que só existem no app instalado (falam com a DLL do computador do caixa). */
export const TEF_LOCAL: readonly ProvedorTef[] = ["paygo_dll", "sitef_dll", "tef_dial"];

/** instalacao: primeira vez do caixa no TEF (ponto de captura e senha técnica que o fornecedor manda). */
export type OperacaoTef = "venda" | "cancelamento" | "administrativa" | "instalacao";
export type FormaTef = "credito" | "debito" | "voucher" | "pix" | "qualquer";
/** à vista; parcelado pela loja (sem juros para o cliente); parcelado pelo emissor (com juros); pré-datado. */
export type FinanciamentoTef = "avista" | "loja" | "emissor" | "predatado";

export interface PedidoTef {
  operacao: OperacaoTef;
  /** Centavos (venda e cancelamento). */
  valor?: number;
  forma?: FormaTef;
  parcelas?: number;
  financiamento?: FinanciamentoTef;
  /** Referência do Gesthor (id da transação), vai como documento fiscal/referência para o TEF. */
  referencia: string;
  /** Cancelamento: dados da transação original. */
  original?: { nsu: string; data: string; valor: number; autorizacao?: string | null; hora?: string | null; rede?: string | null };
}

export type TipoPergunta = "menu" | "texto" | "numero" | "valor" | "data" | "sim_nao" | "senha" | "codigo_barras";

export interface PerguntaTef {
  /** Muda a cada pergunta: o PDV responde a esta, e uma resposta atrasada não vale para a próxima. */
  id: string;
  tipo: TipoPergunta;
  texto: string;
  opcoes?: { valor: string; texto: string }[];
  inicial?: string | null;
  min?: number | null;
  max?: number | null;
  /** Valor mínimo/máximo (tipo valor, em centavos). */
  valorMin?: number | null;
  valorMax?: number | null;
  oculto?: boolean;
  mascara?: string | null;
  podeVazio?: boolean;
}

export type StatusTef =
  | "andamento" // conversando com o TEF/pinpad
  | "pergunta" // esperando o operador responder
  | "aprovada" // autorizada: falta confirmar (depois da nota) ou desfazer
  | "confirmada"
  | "desfeita"
  | "negada"
  | "cancelada" // o operador desistiu antes de autorizar
  | "erro";

export const STATUS_FINAL_TEF: readonly StatusTef[] = ["confirmada", "desfeita", "negada", "cancelada", "erro"];

export interface ResultadoTef {
  aprovada: boolean;
  mensagem: string;
  nsu?: string | null;
  nsuHost?: string | null;
  autorizacao?: string | null;
  bandeira?: string | null;
  rede?: string | null;
  forma?: FormaTef | null;
  parcelas?: number | null;
  valor?: number | null;
  /** AAAAMMDDhhmmss quando o TEF informa. */
  momento?: string | null;
  comprovanteCliente?: string | null;
  comprovanteLoja?: string | null;
  comprovanteReduzido?: string | null;
  /** Se a transação precisa de confirmação (PayGo: PWINFO_CNFREQ). */
  precisaConfirmar: boolean;
  /** Dados opacos do motor para confirmar/desfazer depois (inclusive após queda de energia). */
  confirmacao?: Record<string, string> | null;
}

/** Por que a transação foi desfeita (o PayGo pede o motivo; os outros ignoram). */
export type MotivoDesfazer = "operador" | "nota" | "impressao" | "comunicacao" | "energia" | "abortada" | "outro";

/* ------------------------------------------------------------------------------------------------------------- */
/* PayGo PGWebLib: constantes do PGWebLib.h oficial (v4.1.50) */

export const PWRET = {
  OK: 0,
  FROMHOSTPENDTRN: -2599,
  INVPARAM: -2499,
  NOTINST: -2498,
  MOREDATA: -2497,
  NODATA: -2496,
  DISPLAY: -2495,
  INVCALL: -2494,
  NOTHING: -2493,
  BUFOVFLW: -2492,
  CANCEL: -2491,
  TIMEOUT: -2490,
  PPNOTFOUND: -2489,
  TRNNOTINIT: -2488,
  DLLNOTINIT: -2487,
  FALLBACK: -2486,
  WRITERR: -2485,
  PPCOMERR: -2484,
  NOMANDATORY: -2483,
} as const;

export const PWOPER = {
  INSTALL: 0x01,
  PARAMUPD: 0x02,
  REPRINT: 0x10,
  RPTTRUNC: 0x11,
  RPTDETAIL: 0x12,
  REPRINTNTRANSACTION: 0x13,
  COMMTEST: 0x14,
  RPTSUMMARY: 0x15,
  ADMIN: 0x20,
  SALE: 0x21,
  SALEVOID: 0x22,
  VERSION: 0xfc,
  CONFIG: 0xfd,
} as const;

export const PWINFO = {
  OPERATION: 0x02,
  POSID: 0x11,
  AUTNAME: 0x15,
  AUTVER: 0x16,
  AUTDEV: 0x17,
  MERCHCNPJCPF: 0x1c,
  AUTCAP: 0x24,
  TOTAMNT: 0x25,
  CURRENCY: 0x26,
  CURREXP: 0x27,
  FISCALREF: 0x28,
  CARDTYPE: 0x29,
  PRODUCTNAME: 0x2a,
  DATETIME: 0x31,
  REQNUM: 0x32,
  AUTHSYST: 0x35,
  VIRTMERCH: 0x36,
  AUTMERCHID: 0x38,
  FINTYPE: 0x3b,
  INSTALLMENTS: 0x3c,
  INSTALLMDATE: 0x3d,
  RESULTMSG: 0x42,
  CNFREQ: 0x43,
  AUTLOCREF: 0x44,
  AUTEXTREF: 0x45,
  AUTHCODE: 0x46,
  AUTRESPCODE: 0x47,
  AUTDATETIME: 0x48,
  CARDNAME: 0x4b,
  RCPTFULL: 0x52,
  RCPTMERCH: 0x53,
  RCPTCHOLDER: 0x54,
  RCPTCHSHORT: 0x55,
  TRNORIGDATE: 0x57,
  TRNORIGNSU: 0x58,
  TRNORIGAMNT: 0x60,
  TRNORIGAUTH: 0x62,
  TRNORIGTIME: 0x73,
  CARDNAMESTD: 0xc4,
  PAYMNTTYPE: 0x1f21,
  TRANSACDESCRIPT: 0x1f40,
  AUTHPOSQRCODE: 0x1f77,
  IDLEPROCTIME: 0x7f04,
  PNDAUTHSYST: 0x7f05,
  PNDVIRTMERCH: 0x7f06,
  PNDREQNUM: 0x7f07,
  PNDAUTLOCREF: 0x7f08,
  PNDAUTEXTREF: 0x7f09,
  LIBVERSION: 0x7f21,
} as const;

export const PWCNF = {
  CNF_AUTO: 0x00000121,
  CNF_MANU_AUT: 0x00003221,
  REV_MANU_AUT: 0x00003231,
  REV_PRN_AUT: 0x00013131,
  REV_DISP_AUT: 0x00023131,
  REV_COMM_AUT: 0x00033131,
  REV_ABORT: 0x00043131,
  REV_OTHER_AUT: 0x00073131,
  REV_PWR_AUT: 0x00083131,
  REV_FISC_AUT: 0x00093131,
} as const;

export const PWDAT = {
  MENU: 1,
  TYPED: 2,
  CARDINF: 3,
  PPENTRY: 5,
  PPENCPIN: 6,
  CARDOFF: 9,
  CARDONL: 10,
  PPCONF: 11,
  BARCODE: 12,
  PPREMCRD: 13,
  PPGENCMD: 14,
  PPDATAPOSCNF: 16,
  USERAUTH: 17,
  DSPCHECKOUT: 18,
  TSTKEY: 19,
  DSPQRCODE: 20,
} as const;

/** Capacidades declaradas em PWINFO_AUTCAP: 4 (sempre) + 8 (vias separadas) + 16 (cupom reduzido) + 64 (remoção do cartão) + 128 (mensagem no checkout) + 256 (QR Code no checkout). */
export const PGWEB_AUTCAP = 4 + 8 + 16 + 64 + 128 + 256;

export const MOTIVO_PWCNF: Record<MotivoDesfazer, number> = {
  operador: PWCNF.REV_MANU_AUT,
  nota: PWCNF.REV_FISC_AUT,
  impressao: PWCNF.REV_PRN_AUT,
  comunicacao: PWCNF.REV_COMM_AUT,
  energia: PWCNF.REV_PWR_AUT,
  abortada: PWCNF.REV_ABORT,
  outro: PWCNF.REV_OTHER_AUT,
};

/**
 * Layout do struct PW_GetData (PGWebLib.h, sem #pragma pack: alinhamento natural do MSVC; Byte=1, Word=2, Uint32=4).
 * Calculado e não digitado à mão: o teste confere o tamanho total.
 */
type CampoC = [nome: string, tipo: "u8" | "u16" | "u32" | "str" | "strs", tamanho?: number, linhas?: number];
const CAMPOS_GETDATA: CampoC[] = [
  ["wIdentificador", "u16"],
  ["bTipoDeDado", "u8"],
  ["szPrompt", "str", 84],
  ["bNumOpcoesMenu", "u8"],
  ["vszTextoMenu", "strs", 41, 40],
  ["vszValorMenu", "strs", 256, 40],
  ["szMascaraDeCaptura", "str", 41],
  ["bTiposEntradaPermitidos", "u8"],
  ["bTamanhoMinimo", "u8"],
  ["bTamanhoMaximo", "u8"],
  ["ulValorMinimo", "u32"],
  ["ulValorMaximo", "u32"],
  ["bOcultarDadosDigitados", "u8"],
  ["bValidacaoDado", "u8"],
  ["bAceitaNulo", "u8"],
  ["szValorInicial", "str", 41],
  ["bTeclasDeAtalho", "u8"],
  ["szMsgValidacao", "str", 84],
  ["szMsgConfirmacao", "str", 84],
  ["szMsgDadoMaior", "str", 84],
  ["szMsgDadoMenor", "str", 84],
  ["bCapturarDataVencCartao", "u8"],
  ["ulTipoEntradaCartao", "u32"],
  ["bItemInicial", "u8"],
  ["bNumeroCapturas", "u8"],
  ["szMsgPrevia", "str", 84],
  ["bTipoEntradaCodigoBarras", "u8"],
  ["bOmiteMsgAlerta", "u8"],
  ["bIniciaPelaEsquerda", "u8"],
  ["bNotificarCancelamento", "u8"],
  ["bAlinhaPelaDireita", "u8"],
];

function montarLayout() {
  const pos: Record<string, { off: number; campo: CampoC }> = {};
  let off = 0;
  let maiorAlin = 1;
  for (const campo of CAMPOS_GETDATA) {
    const [nome, tipo, tam = 0, linhas = 1] = campo;
    const alin = tipo === "u16" ? 2 : tipo === "u32" ? 4 : 1;
    maiorAlin = Math.max(maiorAlin, alin);
    off = Math.ceil(off / alin) * alin;
    pos[nome] = { off, campo };
    off += tipo === "u8" ? 1 : tipo === "u16" ? 2 : tipo === "u32" ? 4 : tipo === "str" ? tam : tam * linhas;
  }
  return { pos, tamanho: Math.ceil(off / maiorAlin) * maiorAlin };
}
export const LAYOUT_GETDATA = montarLayout();
/** Quantos PW_GetData o Gesthor reserva por chamada de PW_iExecTransac (a doc sugere 9). */
export const PGWEB_MAX_PARAM = 9;

export interface GetData {
  wIdentificador: number;
  bTipoDeDado: number;
  szPrompt: string;
  bNumOpcoesMenu: number;
  vszTextoMenu: string[];
  vszValorMenu: string[];
  szMascaraDeCaptura: string;
  bTiposEntradaPermitidos: number;
  bTamanhoMinimo: number;
  bTamanhoMaximo: number;
  ulValorMinimo: number;
  ulValorMaximo: number;
  bOcultarDadosDigitados: number;
  bValidacaoDado: number;
  bAceitaNulo: number;
  szValorInicial: string;
  bTeclasDeAtalho: number;
  szMsgValidacao: string;
  szMsgConfirmacao: string;
  szMsgDadoMaior: string;
  szMsgDadoMenor: string;
  bCapturarDataVencCartao: number;
  ulTipoEntradaCartao: number;
  bItemInicial: number;
  bNumeroCapturas: number;
  szMsgPrevia: string;
  bTipoEntradaCodigoBarras: number;
  bOmiteMsgAlerta: number;
  bIniciaPelaEsquerda: number;
  bNotificarCancelamento: number;
  bAlinhaPelaDireita: number;
}

/** A PGWebLib fala Latin-1 (ASCII 20h-7Eh nos campos; mensagens podem trazer acento). */
function lerTexto(b: Uint8Array, off: number, tam: number): string {
  let fim = off;
  while (fim < off + tam && b[fim] !== 0) fim++;
  let s = "";
  for (let i = off; i < fim; i++) s += String.fromCharCode(b[i]!);
  return s;
}

/** Lê o i-ésimo PW_GetData de um buffer devolvido pela PW_iExecTransac. */
export function lerGetData(buf: Uint8Array, indice = 0): GetData {
  const base = indice * LAYOUT_GETDATA.tamanho;
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const r: Record<string, unknown> = {};
  for (const [nome, { off, campo }] of Object.entries(LAYOUT_GETDATA.pos)) {
    const [, tipo, tam = 0, linhas = 1] = campo;
    const o = base + off;
    if (tipo === "u8") r[nome] = buf[o];
    else if (tipo === "u16") r[nome] = dv.getUint16(o, true);
    else if (tipo === "u32") r[nome] = dv.getUint32(o, true);
    else if (tipo === "str") r[nome] = lerTexto(buf, o, tam);
    else r[nome] = Array.from({ length: linhas }, (_, i) => lerTexto(buf, o + i * tam, tam));
  }
  return r as unknown as GetData;
}

/** Escreve um PW_GetData (para a DLL de teste e para os testes). */
export function escreverGetData(buf: Uint8Array, indice: number, d: Partial<GetData>): void {
  const base = indice * LAYOUT_GETDATA.tamanho;
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const texto = (o: number, tam: number, s: string) => {
    for (let i = 0; i < tam; i++) buf[o + i] = i < s.length && i < tam - 1 ? s.charCodeAt(i) & 0xff : 0;
  };
  for (const [nome, { off, campo }] of Object.entries(LAYOUT_GETDATA.pos)) {
    const v = (d as Record<string, unknown>)[nome];
    if (v === undefined) continue;
    const [, tipo, tam = 0, linhas = 1] = campo;
    const o = base + off;
    if (tipo === "u8") buf[o] = Number(v);
    else if (tipo === "u16") dv.setUint16(o, Number(v), true);
    else if (tipo === "u32") dv.setUint32(o, Number(v), true);
    else if (tipo === "str") texto(o, tam, String(v));
    else for (let i = 0; i < linhas; i++) texto(o + i * tam, tam, (v as string[])[i] ?? "");
  }
}

/** Mensagem da PGWebLib (maiúsculas, quebra 0Dh) para a tela do PDV. */
export const textoPgweb = (s: string) => s.replace(/\r\n?/g, "\n").trim();

/** Parâmetros fixos de toda transação + os da operação (PW_iAddParam). */
export function parametrosPgweb(p: PedidoTef, app: { nome: string; versao: string; empresa: string; cnpj?: string | null }): [number, string][] {
  const ps: [number, string][] = [
    [PWINFO.AUTNAME, app.nome],
    [PWINFO.AUTVER, app.versao],
    [PWINFO.AUTDEV, app.empresa],
    [PWINFO.AUTCAP, String(PGWEB_AUTCAP)],
  ];
  if (app.cnpj) ps.push([PWINFO.MERCHCNPJCPF, app.cnpj.replace(/\D/g, "")]);
  if (p.operacao === "administrativa" || p.operacao === "instalacao") return ps;
  ps.push([PWINFO.CURRENCY, "986"], [PWINFO.CURREXP, "2"]);
  if (p.valor != null) ps.push([PWINFO.TOTAMNT, String(p.valor)]);
  ps.push([PWINFO.FISCALREF, p.referencia.replace(/[^0-9A-Za-z]/g, "").slice(-12)]);
  if (p.operacao === "venda") {
    const tipo = p.forma === "credito" ? 1 : p.forma === "debito" ? 2 : p.forma === "voucher" ? 4 : null;
    if (p.forma === "pix") ps.push([PWINFO.PAYMNTTYPE, "8"]);
    else if (tipo) ps.push([PWINFO.CARDTYPE, String(tipo)]);
    if (p.forma === "credito" || p.forma === "debito") {
      const fin = p.financiamento ?? ((p.parcelas ?? 1) > 1 ? "loja" : "avista");
      ps.push([PWINFO.FINTYPE, String({ avista: 1, emissor: 2, loja: 4, predatado: 8 }[fin])]);
      if ((p.parcelas ?? 1) > 1) ps.push([PWINFO.INSTALLMENTS, String(p.parcelas)]);
    }
  }
  if (p.operacao === "cancelamento" && p.original) {
    ps.push([PWINFO.TRNORIGNSU, p.original.nsu], [PWINFO.TRNORIGDATE, p.original.data], [PWINFO.TRNORIGAMNT, String(p.original.valor)]);
    if (p.original.autorizacao) ps.push([PWINFO.TRNORIGAUTH, p.original.autorizacao]);
    if (p.original.hora) ps.push([PWINFO.TRNORIGTIME, p.original.hora]);
    if (p.original.rede) ps.push([PWINFO.AUTHSYST, p.original.rede]);
  }
  return ps;
}

export function operacaoPgweb(o: OperacaoTef): number {
  return o === "venda" ? PWOPER.SALE : o === "cancelamento" ? PWOPER.SALEVOID : o === "instalacao" ? PWOPER.INSTALL : PWOPER.ADMIN;
}

/**
 * O que fazer com um pedido de captura da PGWebLib. "operador" = perguntar no PDV e devolver com PW_iAddParam;
 * "pinpad" = chamar a função PW_iPPxxx(indice) e girar PW_iPPEventLoop; "mostrar" = só exibir e seguir.
 */
export type AcaoCaptura =
  | { tipo: "operador"; pergunta: Omit<PerguntaTef, "id">; valorMenu?: string[] }
  | { tipo: "pinpad"; funcao: "GetCard" | "GetPIN" | "GetData" | "GoOnChip" | "FinishChip" | "ConfirmData" | "RemoveCard" | "GenericCMD" | "PositiveConfirmation" | "TestKey" }
  | { tipo: "mostrar"; texto: string }
  | { tipo: "qrcode"; texto: string };

export function acaoCaptura(d: GetData): AcaoCaptura {
  const prompt = textoPgweb(d.szPrompt);
  const tamanhos = { min: d.bTamanhoMinimo || null, max: d.bTamanhoMaximo || null };
  switch (d.bTipoDeDado) {
    case PWDAT.MENU: {
      const n = Math.min(d.bNumOpcoesMenu, 40);
      const opcoes = Array.from({ length: n }, (_, i) => ({ valor: String(i), texto: textoPgweb(d.vszTextoMenu[i] ?? "") }));
      return { tipo: "operador", pergunta: { tipo: "menu", texto: prompt || "Escolha uma opção", opcoes, inicial: n ? String(Math.min(d.bItemInicial, n - 1)) : null }, valorMenu: d.vszValorMenu.slice(0, n) };
    }
    case PWDAT.TYPED:
    case PWDAT.USERAUTH: {
      // a máscara com "@" e vírgula é valor monetário; só dígitos = número
      const ehValor = /[,.]@@$/.test(d.szMascaraDeCaptura) || (d.ulValorMaximo > 0 && /valor/i.test(prompt));
      const ehData = /^@@\/@@\/@@(@@)?$/.test(d.szMascaraDeCaptura);
      const tipo = d.bTipoDeDado === PWDAT.USERAUTH || d.bOcultarDadosDigitados ? "senha" : ehValor ? "valor" : ehData ? "data" : d.bTiposEntradaPermitidos === 1 ? "numero" : "texto";
      return {
        tipo: "operador",
        pergunta: { tipo, texto: prompt, inicial: d.szValorInicial || null, ...tamanhos, valorMin: d.ulValorMinimo || null, valorMax: d.ulValorMaximo || null, oculto: !!d.bOcultarDadosDigitados || d.bTipoDeDado === PWDAT.USERAUTH, mascara: d.szMascaraDeCaptura || null, podeVazio: !!d.bAceitaNulo },
      };
    }
    case PWDAT.BARCODE:
      return { tipo: "operador", pergunta: { tipo: "codigo_barras", texto: prompt || "Leia ou digite o código de barras", ...tamanhos, podeVazio: !!d.bAceitaNulo } };
    case PWDAT.CARDINF:
      // 1 = só digitado: o operador digita o número do cartão; senão o pinpad lê
      return d.ulTipoEntradaCartao === 1 ? { tipo: "operador", pergunta: { tipo: "numero", texto: prompt || "Digite o número do cartão", ...tamanhos } } : { tipo: "pinpad", funcao: "GetCard" };
    case PWDAT.PPENTRY:
      return { tipo: "pinpad", funcao: "GetData" };
    case PWDAT.PPENCPIN:
      return { tipo: "pinpad", funcao: "GetPIN" };
    case PWDAT.CARDOFF:
      return { tipo: "pinpad", funcao: "GoOnChip" };
    case PWDAT.CARDONL:
      return { tipo: "pinpad", funcao: "FinishChip" };
    case PWDAT.PPCONF:
      return { tipo: "pinpad", funcao: "ConfirmData" };
    case PWDAT.PPREMCRD:
      return { tipo: "pinpad", funcao: "RemoveCard" };
    case PWDAT.PPGENCMD:
      return { tipo: "pinpad", funcao: "GenericCMD" };
    case PWDAT.PPDATAPOSCNF:
      return { tipo: "pinpad", funcao: "PositiveConfirmation" };
    case PWDAT.TSTKEY:
      return { tipo: "pinpad", funcao: "TestKey" };
    case PWDAT.DSPCHECKOUT:
      return { tipo: "mostrar", texto: prompt };
    case PWDAT.DSPQRCODE:
      return { tipo: "qrcode", texto: prompt };
    default:
      return { tipo: "operador", pergunta: { tipo: "texto", texto: prompt || `Dado ${d.bTipoDeDado}`, ...tamanhos } };
  }
}

/** Converte a resposta do operador no valor que a PGWebLib espera (menu = vszValorMenu; valor = centavos). */
export function respostaPgweb(acao: Extract<AcaoCaptura, { tipo: "operador" }>, resposta: string): string {
  if (acao.pergunta.tipo === "menu") return acao.valorMenu?.[Number(resposta)] ?? resposta;
  if (acao.pergunta.tipo === "valor") return String(Math.round(Number(resposta)));
  if (acao.pergunta.tipo === "data") return resposta.replace(/\D/g, "");
  return resposta;
}

/** Bandeira/forma a partir dos dados da PGWebLib (CARDTYPE de saída: 1 crédito, 2 débito, 4 voucher). */
export function resultadoPgweb(info: Partial<Record<keyof typeof PWINFO, string>>, retorno: number): ResultadoTef {
  const tipo = Number(info.CARDTYPE ?? 0);
  const forma: FormaTef | null = info.PAYMNTTYPE === "8" ? "pix" : tipo & 1 ? "credito" : tipo & 2 ? "debito" : tipo & 4 ? "voucher" : null;
  const parc = Number(info.INSTALLMENTS ?? 0) || null;
  return {
    aprovada: retorno === PWRET.OK,
    mensagem: textoPgweb(info.RESULTMSG ?? (retorno === PWRET.OK ? "TRANSACAO APROVADA" : "TRANSACAO NAO REALIZADA")),
    nsu: info.AUTLOCREF ?? null,
    nsuHost: info.AUTEXTREF ?? null,
    autorizacao: info.AUTHCODE ?? null,
    bandeira: info.CARDNAMESTD ?? info.CARDNAME ?? null,
    rede: info.AUTHSYST ?? null,
    forma,
    parcelas: parc,
    valor: info.TOTAMNT ? Number(info.TOTAMNT) : null,
    momento: info.AUTDATETIME ?? info.DATETIME ?? null,
    comprovanteCliente: info.RCPTCHOLDER ? textoPgweb(info.RCPTCHOLDER) : null,
    comprovanteLoja: info.RCPTMERCH ? textoPgweb(info.RCPTMERCH) : null,
    comprovanteReduzido: info.RCPTCHSHORT ? textoPgweb(info.RCPTCHSHORT) : null,
    precisaConfirmar: info.CNFREQ === "1",
    confirmacao: { reqnum: info.REQNUM ?? "", locref: info.AUTLOCREF ?? "", extref: info.AUTEXTREF ?? "", virtmerch: info.VIRTMERCH ?? "", authsyst: info.AUTHSYST ?? "" },
  };
}

/** Campos lidos com PW_iGetResult depois de cada PW_iExecTransac. */
export const CAMPOS_RESULTADO_PGWEB: (keyof typeof PWINFO)[] = [
  "RESULTMSG", "CNFREQ", "REQNUM", "AUTLOCREF", "AUTEXTREF", "VIRTMERCH", "AUTHSYST", "AUTHCODE", "CARDNAME", "CARDNAMESTD",
  "CARDTYPE", "PAYMNTTYPE", "INSTALLMENTS", "TOTAMNT", "DATETIME", "AUTDATETIME", "RCPTCHOLDER", "RCPTMERCH", "RCPTCHSHORT",
];

/* ------------------------------------------------------------------------------------------------------------- */
/* PayGo ControlPay (API): status da intenção de venda e formas de pagamento */

/** Formas do ControlPay (doc "Valores de status, IDs e tipos"). */
export const CONTROLPAY_FORMA: Record<FormaTef, number> = { qualquer: 20, credito: 21, debito: 22, voucher: 23, pix: 25 };

/** intencaoVendaStatus.id -> situação do Gesthor (doc "Transacional", enum das intenções de venda, lida em 09/12/2026). */
export function statusControlPay(id: number): StatusTef {
  switch (id) {
    case 10: // Creditado (pagamento aprovado)
      return "aprovada";
    case 5: // Pendente (criada, sem fluxo de pagamento ainda)
    case 6: // Em pagamento
    case 18: // Cancelamento iniciado
    case 19: // Em cancelamento
      return "andamento";
    case 15: // Expirado (o PayGo Windows não respondeu em 15 s)
      return "cancelada";
    case 20: // Cancelado
      return "desfeita";
    case 25: // Pagamento recusado
      return "negada";
    default:
      return "andamento";
  }
}

/** "R$ 12,34" -> "12,34" (o ControlPay recebe valorTotalVendido como texto com vírgula). */
export const valorControlPay = (centavos: number) => (centavos / 100).toFixed(2).replace(".", ",");

/* ------------------------------------------------------------------------------------------------------------- */
/* Fiserv CliSiTef: rotinas IniciaFuncaoSiTefInterativo / ContinuaFuncaoSiTefInterativo */

/** Funções (Modalidade) do IniciaFuncaoSiTefInterativo usadas pelo Gesthor. */
export const SITEF_FUNCAO = { generica: 0, cheque: 1, debito: 2, credito: 3, pix: 122, administrativa: 110, cancelamento: 200, reimpressao: 112 } as const;

export function funcaoSitef(p: PedidoTef): number {
  if (p.operacao === "administrativa" || p.operacao === "instalacao") return SITEF_FUNCAO.administrativa;
  if (p.operacao === "cancelamento") return SITEF_FUNCAO.cancelamento;
  return p.forma === "credito" ? SITEF_FUNCAO.credito : p.forma === "debito" ? SITEF_FUNCAO.debito : p.forma === "pix" ? SITEF_FUNCAO.pix : SITEF_FUNCAO.generica;
}

/** Valor do SiTef: texto com vírgula ("12,34"). */
export const valorSitef = (centavos: number) => (centavos / 100).toFixed(2).replace(".", ",");

/** Retornos do ContinuaFuncaoSiTefInterativo. */
export const SITEF_RET = { OK: 0, CONTINUA: 10000 } as const;

/** TipoCampo (comando 0) que o Gesthor guarda. */
export const SITEF_CAMPO = {
  comprovanteCliente: 121,
  comprovanteLoja: 122,
  tipoCartao: 132,
  nsuSitef: 133,
  nsuHost: 134,
  autorizacao: 135,
  rede: 131,
  bandeira: 156,
  parcelas: 505,
  dataHora: 105,
  modalidade: 100,
} as const;

/** O que fazer com cada comando do loop do CliSiTef. */
export type AcaoSitef =
  | { tipo: "guardar"; campo: number }
  | { tipo: "mensagem"; texto: string; para: "operador" | "cliente" | "ambos" }
  | { tipo: "limpar" }
  | { tipo: "titulo"; texto: string }
  | { tipo: "perguntar"; pergunta: Omit<PerguntaTef, "id"> }
  | { tipo: "aguardar_tecla"; texto: string }
  | { tipo: "checar_cancelamento" }
  | { tipo: "qrcode"; texto: string }
  | { tipo: "ignorar" };

/** Menu do CliSiTef: "1:Crédito;2:Débito;" */
export function menuSitef(buffer: string): { valor: string; texto: string }[] {
  return buffer
    .split(";")
    .map((x) => x.trim())
    .filter(Boolean)
    .map((x) => {
      const i = x.indexOf(":");
      return i < 0 ? { valor: x, texto: x } : { valor: x.slice(0, i), texto: x.slice(i + 1) };
    });
}

export function acaoSitef(comando: number, tipoCampo: number, min: number, max: number, buffer: string, tituloAtual: string): AcaoSitef {
  const texto = buffer.trim();
  const tam = { min: min || null, max: max || null };
  switch (comando) {
    case 0:
      return { tipo: "guardar", campo: tipoCampo };
    case 1:
      return { tipo: "mensagem", texto, para: "operador" };
    case 2:
      return { tipo: "mensagem", texto, para: "cliente" };
    case 3:
      return { tipo: "mensagem", texto, para: "ambos" };
    case 4:
      return { tipo: "titulo", texto };
    case 11:
    case 12:
    case 13:
    case 14:
    case 16:
      return { tipo: "limpar" };
    case 15:
      return { tipo: "titulo", texto };
    case 20:
      return { tipo: "perguntar", pergunta: { tipo: "sim_nao", texto: texto || tituloAtual } };
    case 21:
    case 42:
      return { tipo: "perguntar", pergunta: { tipo: "menu", texto: tituloAtual || "Escolha uma opção", opcoes: menuSitef(texto) } };
    case 22:
      return { tipo: "aguardar_tecla", texto };
    case 23:
      return { tipo: "checar_cancelamento" };
    case 29:
      return { tipo: "ignorar" };
    case 30:
      return { tipo: "perguntar", pergunta: { tipo: tipoCampo === 500 || tipoCampo === 501 ? "senha" : "texto", texto: texto || tituloAtual, ...tam, oculto: tipoCampo === 500 || tipoCampo === 501 } };
    case 31:
    case 32:
    case 33:
      return { tipo: "perguntar", pergunta: { tipo: "texto", texto: texto || tituloAtual, ...tam } };
    case 34:
      return { tipo: "perguntar", pergunta: { tipo: "valor", texto: texto || tituloAtual, ...tam } };
    case 35:
      return { tipo: "perguntar", pergunta: { tipo: "codigo_barras", texto: texto || tituloAtual, ...tam } };
    case 41:
      return { tipo: "perguntar", pergunta: { tipo: "senha", texto: texto || tituloAtual, ...tam, oculto: true } };
    case 50:
      return { tipo: "qrcode", texto };
    case 51:
      return { tipo: "limpar" };
    default:
      return { tipo: "ignorar" };
  }
}

/** Resposta do operador no formato do CliSiTef (sim/não: "0" sim, "1" não; valor: "12,34"). */
export function respostaSitef(p: Omit<PerguntaTef, "id">, resposta: string): string {
  if (p.tipo === "sim_nao") return resposta === "sim" || resposta === "0" ? "0" : "1";
  if (p.tipo === "valor") return valorSitef(Math.round(Number(resposta)));
  return resposta;
}

export function resultadoSitef(campos: Map<number, string[]>, retorno: number): ResultadoTef {
  const um = (c: number) => campos.get(c)?.[0] ?? null;
  const todos = (c: number) => campos.get(c)?.join("\n") ?? null;
  const tipo = um(SITEF_CAMPO.tipoCartao);
  const mod = um(SITEF_CAMPO.modalidade) ?? "";
  // modalidade "XXYY": 01 = débito, 02 = crédito (tabela de modalidades do CliSiTef)
  const forma: FormaTef | null = mod.startsWith("02") ? "credito" : mod.startsWith("01") ? "debito" : mod.startsWith("03") ? "voucher" : null;
  return {
    aprovada: retorno === SITEF_RET.OK,
    mensagem: retorno === SITEF_RET.OK ? "Transação aprovada" : retorno > 0 ? `Transação negada (${retorno})` : `Transação não realizada (${retorno})`,
    nsu: um(SITEF_CAMPO.nsuSitef),
    nsuHost: um(SITEF_CAMPO.nsuHost),
    autorizacao: um(SITEF_CAMPO.autorizacao),
    bandeira: um(SITEF_CAMPO.bandeira) ?? tipo,
    rede: um(SITEF_CAMPO.rede),
    forma,
    parcelas: Number(um(SITEF_CAMPO.parcelas) ?? 0) || null,
    momento: um(SITEF_CAMPO.dataHora),
    comprovanteCliente: todos(SITEF_CAMPO.comprovanteCliente),
    comprovanteLoja: todos(SITEF_CAMPO.comprovanteLoja),
    // no SiTef toda transação aprovada fica pendente até FinalizaFuncaoSiTefInterativo
    precisaConfirmar: retorno === SITEF_RET.OK,
    confirmacao: null,
  };
}

/* ------------------------------------------------------------------------------------------------------------- */
/* TEF discado (troca de arquivos): o PDV grava INTPOS.001 em REQ e o gerenciador padrão (PayGo Windows e outros GPs)
   responde em RESP. Linhas "CCC-SSS = valor". Campos pela especificação TEF Discado (os mesmos que o ACBr usa);
   conferir com o manual do GP na certificação. */

export const TEFDIAL_CAMPO = {
  comando: "000-000",
  identificacao: "001-000",
  documento: "002-000",
  valor: "003-000",
  moeda: "004-000",
  status: "009-000",
  rede: "010-000",
  tipoTransacao: "011-000",
  nsu: "012-000",
  autorizacao: "013-000",
  parcelas: "018-000",
  dataHora: "022-000",
  finalizacao: "027-000",
  linhasComprovante: "028-000",
  mensagemOperador: "030-000",
  bandeira: "040-000",
  nsuHost: "043-000",
  viaCliente: "712-000",
  viaLoja: "714-000",
  fim: "999-999",
} as const;

/** Comandos do TEF discado: ATV (o GP está ativo?), CRT (venda), CNC (cancelamento), CNF (confirmar), NCN (desfazer), ADM. */
export type ComandoTefDial = "ATV" | "CRT" | "CNC" | "CNF" | "NCN" | "ADM";

export function arquivoTefDial(comando: ComandoTefDial, id: string, extra: Record<string, string> = {}): string {
  const linhas: [string, string][] = [[TEFDIAL_CAMPO.comando, comando], [TEFDIAL_CAMPO.identificacao, id], ...Object.entries(extra)];
  linhas.push([TEFDIAL_CAMPO.fim, "0"]);
  return linhas.map(([k, v]) => `${k} = ${v}`).join(FIM_LINHA) + FIM_LINHA;
}
const FIM_LINHA = String.fromCharCode(13, 10);

/** Pedido do Gesthor no arquivo do TEF discado. */
export function pedidoTefDial(p: PedidoTef, id: string): string {
  if (p.operacao === "administrativa" || p.operacao === "instalacao") return arquivoTefDial("ADM", id);
  const extra: Record<string, string> = { [TEFDIAL_CAMPO.documento]: p.referencia.replace(/[^0-9A-Za-z]/g, "").slice(-12), [TEFDIAL_CAMPO.valor]: String(p.valor ?? 0), [TEFDIAL_CAMPO.moeda]: "0" };
  if (p.operacao === "cancelamento" && p.original) {
    extra[TEFDIAL_CAMPO.rede] = p.original.rede ?? "";
    extra[TEFDIAL_CAMPO.nsu] = p.original.nsu;
    extra[TEFDIAL_CAMPO.dataHora] = p.original.data;
    return arquivoTefDial("CNC", id, extra);
  }
  return arquivoTefDial("CRT", id, extra);
}

/** Lê o arquivo de resposta; campos repetidos (as linhas do comprovante "029-001", "029-002"...) vêm em ordem. */
export function lerTefDial(texto: string): Map<string, string> {
  const m = new Map<string, string>();
  for (const l of texto.split(String.fromCharCode(10)).map((x) => x.replace(String.fromCharCode(13), ""))) {
    const i = l.indexOf("=");
    if (i < 0) continue;
    m.set(l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^"|"$/g, ""));
  }
  return m;
}

/** Linhas de um comprovante que vem quebrado em "712-001", "712-002"... (ou no bloco 029). */
function linhasTefDial(m: Map<string, string>, prefixo: string): string | null {
  const ls = [...m.entries()].filter(([k]) => k.startsWith(`${prefixo}-`) && k !== `${prefixo}-000`).sort(([a], [b]) => a.localeCompare(b)).map(([, v]) => v);
  return ls.length ? ls.join(String.fromCharCode(10)) : null;
}

export function resultadoTefDial(m: Map<string, string>): ResultadoTef {
  const aprovada = m.get(TEFDIAL_CAMPO.status) === "0";
  const tipo = (m.get(TEFDIAL_CAMPO.tipoTransacao) ?? "").trim();
  // tipo de transação: 10-19 crédito à vista/parcelado, 20-29 débito, 70-79 voucher (tabela da especificação)
  const n = Number(tipo);
  const forma: FormaTef | null = n >= 10 && n < 20 ? "credito" : n >= 20 && n < 30 ? "debito" : n >= 70 && n < 80 ? "voucher" : null;
  const geral = linhasTefDial(m, "029");
  return {
    aprovada,
    mensagem: m.get(TEFDIAL_CAMPO.mensagemOperador) ?? (aprovada ? "Transação aprovada" : "Transação não realizada"),
    nsu: m.get(TEFDIAL_CAMPO.nsu) ?? null,
    nsuHost: m.get(TEFDIAL_CAMPO.nsuHost) ?? null,
    autorizacao: m.get(TEFDIAL_CAMPO.autorizacao) ?? null,
    bandeira: m.get(TEFDIAL_CAMPO.bandeira) ?? null,
    rede: m.get(TEFDIAL_CAMPO.rede) ?? null,
    forma,
    parcelas: Number(m.get(TEFDIAL_CAMPO.parcelas) ?? 0) || null,
    valor: m.get(TEFDIAL_CAMPO.valor) ? Number(m.get(TEFDIAL_CAMPO.valor)) : null,
    momento: m.get(TEFDIAL_CAMPO.dataHora) ?? null,
    comprovanteCliente: linhasTefDial(m, "712") ?? geral,
    comprovanteLoja: linhasTefDial(m, "714") ?? geral,
    // aprovada no TEF discado sempre pede CNF (ou NCN) depois do cupom
    precisaConfirmar: aprovada,
    confirmacao: aprovada ? { rede: m.get(TEFDIAL_CAMPO.rede) ?? "", nsu: m.get(TEFDIAL_CAMPO.nsu) ?? "", finalizacao: m.get(TEFDIAL_CAMPO.finalizacao) ?? "" } : null,
  };
}
