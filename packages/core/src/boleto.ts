/**
 * Boleto pelo banco do lojista via API NeXT (spec 72 §6): monta o INI no layout do ACBrBoleto (o que a NeXT recebe em
 * EnviarBoleto/BoletoGerarPDF/GerarRemessa) e lê o INI de retorno das consultas. Regras do layout: seções entre
 * colchetes, um Campo=Valor por linha, datas dd/MM/yyyy, decimais com vírgula, títulos [Titulo1], [Titulo2]...
 * Regra de pago (doc da NeXT, vale para todos os bancos): ValorPago > 0 com DataCredito ou DataBaixa preenchida.
 */

export interface CedenteBoleto {
  nome: string;
  documento: string;
  logradouro?: string;
  numero?: string;
  bairro?: string;
  cidade?: string;
  uf?: string;
  cep?: string;
  complemento?: string;
  codigoCedente?: string;
  convenio?: string;
  modalidade?: string;
  carteira?: string;
  chavePix?: string | null;
  /** Tipo da chave na NeXT (1 e-mail, 2 CPF, 3 CNPJ, 4 celular, 5 aleatória). */
  tipoChavePix?: number;
}

export interface ContaBoleto {
  agencia: string;
  digitoAgencia?: string;
  conta: string;
  digitoConta?: string;
}

export interface SacadoBoleto {
  nome: string;
  documento: string;
  logradouro: string;
  numero: string;
  bairro: string;
  cidade: string;
  uf: string;
  cep: string;
  complemento?: string;
  email?: string | null;
}

export interface TituloBoleto {
  /** Número do documento (nosso controle). */
  numeroDocumento: string;
  /** Seu número (id interno, até 15). */
  seuNumero: string;
  /** Centavos. */
  valor: number;
  /** AAAA-MM-DD */
  vencimento: string;
  emissao: string;
  /** % de multa após o vencimento. */
  multaPct?: number;
  /** % de juros ao mês (vira valor ao dia). */
  jurosMesPct?: number;
  parcela?: number;
  totalParcelas?: number;
  mensagens?: string[];
  sacado: SacadoBoleto;
  nossoNumero?: string;
  especie?: string;
}

const dmy = (iso: string) => {
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
};
const virgula = (centavos: number) => (centavos / 100).toFixed(2).replace(".", ",");
const pct = (n: number) => n.toFixed(2).replace(".", ",");
const so = (s: string | undefined | null) => (s ?? "").replace(/\D/g, "");
/** Texto seguro para o INI: sem quebra de linha nem "=" no começo, sem acento problemático no Windows-1252. */
const limpo = (s: string | undefined | null, max = 60) =>
  (s ?? "")
    .replace(/[\r\n]+/g, " ")
    .replace(/[|]/g, "/")
    .trim()
    .slice(0, max);

/** Dia seguinte (AAAA-MM-DD). */
function diaSeguinte(iso: string): string {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** INI completo (cedente, conta, banco e títulos) no layout do ACBrBoleto. */
export function montarIniBoleto(o: { cedente: CedenteBoleto; conta: ContaBoleto; banco: { numero: string; tipoCobranca: number; /** layout do arquivo de remessa (medido na NeXT: CNAB=0 gera 240, CNAB=1 gera 400) */ cnab?: 240 | 400 }; titulos: TituloBoleto[] }): string {
  const c = o.cedente;
  const doc = so(c.documento);
  const linhas: string[] = [
    "[Cedente]",
    `Nome=${limpo(c.nome)}`,
    `CNPJCPF=${doc}`,
    `Logradouro=${limpo(c.logradouro)}`,
    `Numero=${limpo(c.numero, 10)}`,
    `Bairro=${limpo(c.bairro, 40)}`,
    `Cidade=${limpo(c.cidade, 40)}`,
    `CEP=${so(c.cep)}`,
    `Complemento=${limpo(c.complemento, 40)}`,
    `UF=${limpo(c.uf, 2).toUpperCase()}`,
    "RespEmis=0",
    `TipoPessoa=${doc.length === 14 ? 1 : 0}`,
    `CodigoCedente=${limpo(c.codigoCedente, 20)}`,
    "LayoutBol=0",
    "CaracTitulo=0",
    "TipoCarteira=0",
    "TipoDocumento=0",
    `Modalidade=${limpo(c.modalidade, 10)}`,
    `Convenio=${limpo(c.convenio, 20)}`,
    `PIX.TipoChavePix=${c.chavePix ? (c.tipoChavePix ?? 0) : 0}`,
    `PIX.Chave=${c.chavePix ?? ""}`,
    "",
    "[Conta]",
    `Conta=${so(o.conta.conta)}`,
    `DigitoConta=${limpo(o.conta.digitoConta, 2)}`,
    `Agencia=${so(o.conta.agencia)}`,
    `DigitoAgencia=${limpo(o.conta.digitoAgencia, 2)}`,
    "",
    "[Banco]",
    `Numero=${so(o.banco.numero)}`,
    `CNAB=${o.banco.cnab === 240 ? 0 : 1}`,
    `TipoCobranca=${o.banco.tipoCobranca}`,
    "",
  ];
  o.titulos.forEach((t, i) => {
    const n = i + 1;
    const s = t.sacado;
    const sdoc = so(s.documento);
    const jurosDia = t.jurosMesPct ? Math.round((t.valor * t.jurosMesPct) / 100 / 30) : 0;
    linhas.push(
      `[Titulo${n}]`,
      `NumeroDocumento=${limpo(t.numeroDocumento, 15)}`,
      `NossoNumero=${limpo(t.nossoNumero, 20)}`,
      `Carteira=${limpo(c.carteira, 5)}`,
      `ValorDocumento=${virgula(t.valor)}`,
      `Vencimento=${dmy(t.vencimento)}`,
      `DataDocumento=${dmy(t.emissao)}`,
      `DataProcessamento=${dmy(t.emissao)}`,
      // sem juros, nada de código de mora (o banco recusa o "isento" em alguns layouts — medido na API NeXT em 30/11)
      ...(jurosDia > 0 ? [`ValorMoraJuros=${virgula(jurosDia)}`, `DataMoraJuros=${dmy(diaSeguinte(t.vencimento))}`, "CodigoMora=1"] : []),
      ...(t.multaPct ? [`PercentualMulta=${pct(t.multaPct)}`, `DataMulta=${dmy(diaSeguinte(t.vencimento))}`, "MultaValorFixo=0"] : []),
      "LocalPagamento=Pagável em qualquer banco ou pelo Pix até o vencimento",
      `Especie=${t.especie ?? "DM"}`,
      "EspecieMod=R$",
      `Sacado.NomeSacado=${limpo(s.nome)}`,
      `Sacado.CNPJCPF=${sdoc}`,
      `Sacado.Pessoa=${sdoc.length === 14 ? 1 : 0}`,
      `Sacado.Logradouro=${limpo(s.logradouro)}`,
      `Sacado.Numero=${limpo(s.numero, 10)}`,
      `Sacado.Bairro=${limpo(s.bairro, 40)}`,
      `Sacado.Complemento=${limpo(s.complemento, 40)}`,
      `Sacado.Cidade=${limpo(s.cidade, 40)}`,
      `Sacado.UF=${limpo(s.uf, 2).toUpperCase()}`,
      `Sacado.CEP=${so(s.cep)}`,
      `Sacado.Email=${limpo(s.email, 80)}`,
      `Mensagem=${(t.mensagens ?? []).map((m) => limpo(m, 80)).join("|")}`,
      "Aceite=1", // no ACBr 0 = Sim, 1 = Não
      `Parcela=${t.parcela ?? 1}`,
      `TotalParcelas=${t.totalParcelas ?? 1}`,
      `SeuNumero=${limpo(t.seuNumero, 15)}`,
      "TipoImpressao=1",
      "TipoDesconto=0",
      "",
    );
  });
  return linhas.join("\r\n");
}

/** Lê um INI ("[Secao]" + "Campo=Valor") em { secao: { campo: valor } }. Aceita também o objeto já lido (REST). */
export function lerIni(t: string | Record<string, Record<string, unknown>> | null | undefined): Record<string, Record<string, string>> {
  if (!t) return {};
  if (typeof t === "object") {
    const r: Record<string, Record<string, string>> = {};
    for (const [s, v] of Object.entries(t)) if (v && typeof v === "object") r[s] = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x == null ? "" : String(x)]));
    return r;
  }
  const r: Record<string, Record<string, string>> = {};
  let atual = "";
  for (const bruta of t.split(/\r?\n/)) {
    const l = bruta.trim();
    if (!l || l.startsWith(";")) continue;
    const m = /^\[(.+)\]$/.exec(l);
    if (m) {
      atual = m[1]!;
      r[atual] ??= {};
      continue;
    }
    const i = l.indexOf("=");
    if (i > 0 && atual) r[atual]![l.slice(0, i).trim()] = l.slice(i + 1).trim();
  }
  return r;
}

/** "1.234,56" ou "1234,56" -> centavos. */
export function centavosDoIni(v: string | undefined): number {
  if (!v) return 0;
  const n = Number(v.replace(/\./g, "").replace(",", "."));
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

/** "dd/MM/yyyy" -> "AAAA-MM-DD" (ou null). */
export function dataDoIni(v: string | undefined): string | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(v ?? "");
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}

export interface TituloRetorno {
  nossoNumero: string;
  seuNumero: string;
  numeroDocumento: string;
  valorPago: number;
  dataCredito: string | null;
  estado: string;
  pago: boolean;
}

/** Títulos do INI de retorno ([TITULORETORNO n]). Pago = ValorPago > 0 com DataCredito ou DataBaixa. */
export function titulosDoRetorno(ini: Record<string, Record<string, string>>): TituloRetorno[] {
  return Object.entries(ini)
    .filter(([s]) => /^TITULORETORNO/i.test(s))
    .map(([, v]) => {
      const valorPago = centavosDoIni(v.ValorPago);
      const dataCredito = dataDoIni(v.DataCredito) ?? dataDoIni(v.DataBaixa);
      return {
        nossoNumero: (v.NossoNumero ?? "").trim(),
        seuNumero: (v.SeuNumero ?? "").trim(),
        numeroDocumento: (v.NumeroDocumento ?? "").trim(),
        valorPago,
        dataCredito,
        estado: v.EstadoTituloCobranca ?? "",
        pago: valorPago > 0 && !!dataCredito,
      };
    });
}

/** O que falta no cadastro do cliente para registrar o boleto (o banco recusa sem isso). */
export function faltaParaBoleto(s: Partial<SacadoBoleto>): string[] {
  const falta: string[] = [];
  const doc = so(s.documento);
  if (doc.length !== 11 && doc.length !== 14) falta.push("CPF/CNPJ");
  if (!s.logradouro?.trim()) falta.push("endereço");
  if (!s.numero?.trim()) falta.push("número");
  if (!s.bairro?.trim()) falta.push("bairro");
  if (!s.cidade?.trim()) falta.push("cidade");
  if (!/^[A-Z]{2}$/i.test(s.uf ?? "")) falta.push("UF");
  if (so(s.cep).length !== 8) falta.push("CEP");
  return falta;
}

// ---------------- boleto por arquivo (CNAB): remessa e retorno ----------------

/** Bancos para boleto por arquivo (remessa/retorno CNAB pela NeXT): código p_TipoCobranca do arquivo e layout padrão. */
export const BANCOS_CNAB: readonly { numero: string; nome: string; tipoCobranca: number; layout: 240 | 400 }[] = [
  { numero: "001", nome: "Banco do Brasil", tipoCobranca: 1, layout: 240 },
  { numero: "033", nome: "Santander", tipoCobranca: 2, layout: 240 },
  { numero: "104", nome: "Caixa Econômica Federal", tipoCobranca: 3, layout: 240 },
  { numero: "237", nome: "Bradesco", tipoCobranca: 5, layout: 400 },
  { numero: "341", nome: "Itaú", tipoCobranca: 6, layout: 400 },
  { numero: "748", nome: "Sicredi", tipoCobranca: 8, layout: 240 },
  { numero: "756", nome: "Sicoob", tipoCobranca: 9, layout: 240 },
  { numero: "041", nome: "Banrisul", tipoCobranca: 10, layout: 240 },
  { numero: "021", nome: "Banestes", tipoCobranca: 11, layout: 400 },
  { numero: "004", nome: "Banco do Nordeste", tipoCobranca: 13, layout: 400 },
  { numero: "070", nome: "BRB", tipoCobranca: 14, layout: 400 },
  { numero: "422", nome: "Safra", tipoCobranca: 17, layout: 400 },
  { numero: "085", nome: "Ailos (Cecred)", tipoCobranca: 19, layout: 240 },
  { numero: "136", nome: "Unicred", tipoCobranca: 23, layout: 400 },
  { numero: "133", nome: "Cresol", tipoCobranca: 38, layout: 240 },
  { numero: "336", nome: "C6 Bank", tipoCobranca: 40, layout: 400 },
  { numero: "077", nome: "Inter", tipoCobranca: 42, layout: 400 },
];

export interface OcorrenciaRetorno {
  nossoNumero: string;
  seuNumero: string;
  valorPago: number;
  dataCredito: string | null;
  /** Texto da ocorrência do banco (ex.: "Liquidação normal", "Entrada confirmada", "Entrada rejeitada"). */
  ocorrencia: string;
  tipo: "pago" | "confirmado" | "rejeitado" | "baixado" | "outro";
}

/**
 * Lê o retorno CNAB já convertido em INI pela NeXT (LerRetorno). Tolerante aos nomes: o título vem em [Titulo n] ou
 * [TITULORETORNO n]; o valor em ValorPago/ValorRecebido; a data em DataCredito/DataBaixa/DataOcorrencia; a ocorrência em
 * OcorrenciaOriginal.Descricao / OcorrenciaOriginal.TipoOcorrencia / EstadoTituloCobranca. Pago = valor > 0 com data.
 */
export function ocorrenciasDoRetorno(ini: Record<string, Record<string, string>>): OcorrenciaRetorno[] {
  return Object.entries(ini)
    .filter(([s, v]) => /^(TITULO|TITULORETORNO)\d*/i.test(s) && !!(v.NossoNumero ?? v.SeuNumero))
    .map(([, v]) => {
      const valorPago = centavosDoIni(v.ValorPago || v.ValorRecebido);
      const dataCredito = dataDoIni(v.DataCredito) ?? dataDoIni(v.DataBaixa) ?? (valorPago > 0 ? dataDoIni(v.DataOcorrencia) : null);
      const ocorrencia = (v["OcorrenciaOriginal.Descricao"] || v["OcorrenciaOriginal.TipoOcorrencia"] || v.EstadoTituloCobranca || v.DescricaoOcorrencia || "").trim();
      const o = ocorrencia.toLowerCase();
      const tipo: OcorrenciaRetorno["tipo"] =
        valorPago > 0 && dataCredito ? "pago" : /rejeit/.test(o) ? "rejeitado" : /confirm|registrad|entrada/.test(o) ? "confirmado" : /baix/.test(o) ? "baixado" : "outro";
      return { nossoNumero: (v.NossoNumero ?? "").trim(), seuNumero: (v.SeuNumero ?? "").trim(), valorPago, dataCredito, ocorrencia, tipo };
    });
}
