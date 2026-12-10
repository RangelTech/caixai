/**
 * Pagar fornecedores pelo banco (spec 72 §10, PagFor): o Gesthor monta a remessa CNAB 240 de pagamentos (boleto, Pix por
 * chave e TED) no layout INI da API NeXT (ACBrPagFor), o lojista sobe no internet banking e aprova; o retorno do banco
 * dá baixa nas contas pagas. Validado no gerador real da NeXT (Itaú, 01/12/2026): 3 lotes A+B / A+B Pix / J+J52.
 */
import { normalizarChavePix } from "./pix.js";

/** Bancos aceitos pela NeXT no PagFor (pagfor/ListaBancos). */
export const BANCOS_PAGFOR: readonly { numero: string; nome: string }[] = [
  { numero: "001", nome: "Banco do Brasil" },
  { numero: "033", nome: "Santander" },
  { numero: "041", nome: "Banrisul" },
  { numero: "077", nome: "Banco Inter" },
  { numero: "085", nome: "Ailos" },
  { numero: "104", nome: "Caixa Econômica Federal" },
  { numero: "133", nome: "Cresol" },
  { numero: "136", nome: "Unicred" },
  { numero: "237", nome: "Bradesco" },
  { numero: "341", nome: "Itaú" },
  { numero: "422", nome: "Safra" },
  { numero: "748", nome: "Sicredi" },
  { numero: "756", nome: "Sicoob" },
];

export type FormaPagFor = "boleto" | "pix" | "ted";

export interface FavorecidoConta {
  banco: string;
  agencia: string;
  agenciaDv?: string;
  conta: string;
  contaDv: string;
}

export interface PagamentoPagFor {
  /** Até 20 caracteres; volta no retorno para dar baixa. */
  seuNumero: string;
  forma: FormaPagFor;
  /** Centavos. */
  valor: number;
  /** AAAA-MM-DD. */
  data: string;
  nome: string;
  /** CPF/CNPJ do favorecido (só dígitos). */
  documento: string;
  /** boleto: linha digitável ou código de barras. */
  linha?: string;
  /** boleto: vencimento AAAA-MM-DD (do título). */
  vencimento?: string;
  /** pix: chave. */
  pixChave?: string;
  /** ted: conta do favorecido. */
  conta?: FavorecidoConta;
  mensagem?: string;
}

const dmy = (iso: string) => iso.split("-").reverse().join("/");
const brl = (c: number) => (c / 100).toFixed(2).replace(".", ",");
const so = (s: string) => s.replace(/\D/g, "");
const txt = (s: string, n: number) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\w\s.,/-]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase()
    .slice(0, n);

/** Tipo da chave no CNAB (Febraban): 01 telefone, 02 e-mail, 03 CPF/CNPJ, 04 aleatória. */
const TIPO_CHAVE: Record<string, string> = { telefone: "01", email: "02", cpf: "03", cnpj: "03", aleatoria: "04" };

/** Forma de lançamento Febraban do pagamento. */
export function formaLancamento(p: Pick<PagamentoPagFor, "forma" | "linha" | "conta">, bancoPagador: string): string {
  if (p.forma === "pix") return "45";
  if (p.forma === "boleto") return so(p.linha ?? "").slice(0, 3) === bancoPagador ? "30" : "31";
  return p.conta?.banco === bancoPagador ? "01" : "41";
}

/** O que falta para o pagamento entrar na remessa (texto para a tela), vazio = ok. */
export function faltaParaPagar(p: PagamentoPagFor): string[] {
  const f: string[] = [];
  if (p.valor <= 0) f.push("valor");
  if (!p.nome.trim()) f.push("nome do favorecido");
  if (p.forma === "boleto") {
    if (!lerLinhaDigitavel(p.linha ?? "")) f.push("linha digitável do boleto");
  } else if (p.forma === "pix") {
    if (!normalizarChavePix(p.pixChave ?? "")) f.push("chave Pix válida");
  } else {
    const c = p.conta;
    if (!c || !/^\d{3}$/.test(c.banco) || !so(c.agencia) || !so(c.conta) || !c.contaDv) f.push("banco, agência e conta com dígito");
    if (![11, 14].includes(so(p.documento).length)) f.push("CPF/CNPJ do favorecido");
  }
  return f;
}

export interface RemessaPagFor {
  banco: string;
  nomeBanco: string;
  /** Número sequencial da remessa (NSA). */
  sequencia: number;
  /** Momento de geração (ms). */
  agora: number;
  /** Quem paga (a empresa): vai no segmento J52 dos boletos. */
  pagador?: { documento: string; nome: string };
  pagamentos: PagamentoPagFor[];
}

/** INI da remessa para pagfor/GerarRemessa (a empresa e a conta de débito vêm do pagfor/Config com UsarDadosConfig=1). */
export function montarIniPagFor(r: RemessaPagFor): string {
  const d = new Date(r.agora - 3 * 3_600_000);
  const hoje = `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}/${d.getUTCFullYear()}`;
  const hora = `${hoje} ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}:00`;
  const L: string[] = ["[Geral]", `Banco=${r.banco}`, "[Registro0]", `NomeBanco=${txt(r.nomeBanco, 30)}`, "Arquivo.Codigo=1", `Arquivo.DataGeracao=${hoje}`, `Arquivo.HoraGeracao=${hora}`, `Arquivo.Sequencia=${r.sequencia}`];
  // um lote por forma de lançamento
  const lotes = new Map<string, PagamentoPagFor[]>();
  for (const p of r.pagamentos) {
    const fl = formaLancamento(p, r.banco);
    lotes.set(fl, [...(lotes.get(fl) ?? []), p]);
  }
  let n = 0;
  for (const [fl, itens] of lotes) {
    n++;
    const total = itens.reduce((s, p) => s + p.valor, 0);
    L.push(`[Lote.${n}]`, "Registro1.Servico.Operacao=C", "Registro1.Servico.TipoServico=20", `Registro1.Servico.FormaLancamento=${fl}`, `Registro5.Valor=${brl(total)}`);
    itens.forEach((p, i) => {
      const m = i + 1;
      const doc = so(p.documento);
      const tipoDoc = doc.length === 11 ? "1" : "2";
      if (p.forma === "boleto") {
        L.push(`[Lote.${n}.SegmentoJ.${m}]`, "TipoMovimento=0", "CodMovimento=00", `CodigoBarras=${so(p.linha ?? "")}`, `NomeCedente=${txt(p.nome, 30)}`, `DataVencimento=${dmy(p.vencimento ?? p.data)}`, `ValorTitulo=${brl(p.valor)}`, `DataPagamento=${dmy(p.data)}`, `ValorPagamento=${brl(p.valor)}`, `ReferenciaSacado=${p.seuNumero}`);
        const pg = r.pagador ? so(r.pagador.documento) : "";
        if (doc || pg) L.push(`[Lote.${n}.SegmentoJ.${m}.SegmentoJ52.1]`, "TipoMovimento=0", "CodMovimento=00");
        if (pg) L.push(`Pagador.Inscricao.Tipo=${pg.length === 11 ? "1" : "2"}`, `Pagador.Inscricao.Numero=${pg}`, `Pagador.Nome=${txt(r.pagador!.nome, 40)}`);
        if (doc) L.push(`Beneficiario.Inscricao.Tipo=${tipoDoc}`, `Beneficiario.Inscricao.Numero=${doc}`, `Beneficiario.Nome=${txt(p.nome, 40)}`);
        return;
      }
      L.push(`[Lote.${n}.SegmentoA.${m}]`, "TipoMovimento=0", "CodMovimento=00");
      if (p.forma === "pix") {
        const ch = normalizarChavePix(p.pixChave ?? "")!;
        L.push("Favorecido.Camara=9", "Favorecido.IDTipoTransfencia=04", `Favorecido.Nome=${txt(p.nome, 30)}`);
        if (doc) L.push(`Favorecido.Inscricao.Tipo=${tipoDoc}`, `Favorecido.Inscricao.Numero=${doc}`);
        L.push(`Credito.SeuNumero=${p.seuNumero}`, `Credito.DataPagamento=${dmy(p.data)}`, `Credito.ValorPagamento=${brl(p.valor)}`);
        L.push(`[Lote.${n}.SegmentoA.${m}.SegmentoB.1]`, `PixTipoChave=${TIPO_CHAVE[ch.tipo]}`, `PixChave=${ch.chave}`, `PixMensagem=${txt(p.mensagem ?? "", 60)}`);
        if (doc) L.push(`Inscricao.Tipo=${tipoDoc}`, `Inscricao.Numero=${doc}`);
        return;
      }
      const c = p.conta!;
      L.push(`Favorecido.Camara=${fl === "01" ? "0" : "18"}`, `Favorecido.Banco=${c.banco}`, `Favorecido.ContaCorrente.Agencia.Codigo=${so(c.agencia)}`);
      if (c.agenciaDv) L.push(`Favorecido.ContaCorrente.Agencia.DV=${c.agenciaDv}`);
      L.push(`Favorecido.ContaCorrente.Conta.Numero=${so(c.conta)}`, `Favorecido.ContaCorrente.Conta.DV=${c.contaDv}`, `Favorecido.Nome=${txt(p.nome, 30)}`, `Favorecido.Inscricao.Tipo=${tipoDoc}`, `Favorecido.Inscricao.Numero=${doc}`, `Credito.SeuNumero=${p.seuNumero}`, `Credito.DataPagamento=${dmy(p.data)}`, `Credito.ValorPagamento=${brl(p.valor)}`);
      if (fl === "41") L.push("CodigoTED=00005");
      L.push(`[Lote.${n}.SegmentoA.${m}.SegmentoB.1]`, `Inscricao.Tipo=${tipoDoc}`, `Inscricao.Numero=${doc}`);
    });
  }
  return `${L.join("\n")}\n`;
}

/** Linha digitável (47) ou código de barras (44) de boleto bancário: banco, valor e vencimento. Concessionária (48) não. */
export function lerLinhaDigitavel(bruta: string, hojeIso?: string): { barras: string; banco: string; valor: number; vencimento: string | null } | null {
  const d = so(bruta);
  let barras: string;
  if (d.length === 47) barras = d.slice(0, 4) + d[32] + d.slice(33, 47) + d.slice(4, 9) + d.slice(10, 20) + d.slice(21, 31);
  else if (d.length === 44 && d[0] !== "8") barras = d;
  else return null;
  // DV geral do código de barras (módulo 11)
  const sem = barras.slice(0, 4) + barras.slice(5);
  let s = 0;
  let peso = 2;
  for (let i = sem.length - 1; i >= 0; i--) {
    s += Number(sem[i]) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const r = 11 - (s % 11);
  const dv = r === 0 || r === 10 || r === 11 ? 1 : r;
  if (Number(barras[4]) !== dv) return null;
  const fator = Number(barras.slice(5, 9));
  const valor = Number(barras.slice(9, 19));
  return { barras, banco: barras.slice(0, 3), valor, vencimento: fator ? vencimentoDoFator(fator, hojeIso) : null };
}

/** Fator de vencimento: base 07/10/1997; reiniciou em 1000 no dia 22/02/2025 — escolhe a data mais perto de hoje. */
function vencimentoDoFator(fator: number, hojeIso?: string): string {
  const DIA = 86_400_000;
  const a = Date.UTC(1997, 9, 7) + fator * DIA;
  const b = fator >= 1000 ? Date.UTC(2025, 1, 22) + (fator - 1000) * DIA : a;
  const ref = hojeIso ? Date.parse(`${hojeIso}T12:00:00Z`) : Date.now();
  return new Date(Math.abs(a - ref) <= Math.abs(b - ref) ? a : b).toISOString().slice(0, 10);
}

export type SituacaoPagFor = "pago" | "agendado" | "rejeitado";

/** Ocorrência do retorno: 00 = efetuado; BD/BE/BF = inclusão/alteração aceita (agendado); o resto é rejeição. */
export function situacaoPagFor(codigo: string): SituacaoPagFor {
  const c = codigo.trim().toUpperCase();
  if (c === "00") return "pago";
  if (["BD", "BE", "BF", "BG"].includes(c)) return "agendado";
  return "rejeitado";
}

/** Avisos do retorno lido pela NeXT (pagfor/LerRetorno -> [Registro0.Aviso.n]). */
export function avisosDoRetornoPagFor(ini: Record<string, Record<string, string>>): { seuNumero: string; codigo: string; mensagem: string; situacao: SituacaoPagFor }[] {
  return Object.entries(ini)
    .filter(([k]) => /^Registro0\.Aviso\.\d+$/.test(k))
    .sort(([a], [b]) => Number(a.split(".").pop()) - Number(b.split(".").pop()))
    .map(([, v]) => ({ seuNumero: (v.SeuNumero ?? "").trim(), codigo: (v.CodigoRetorno ?? "").trim(), mensagem: (v.MensagemRetorno ?? "").trim(), situacao: situacaoPagFor(v.CodigoRetorno ?? "") }))
    .filter((x) => x.seuNumero);
}

/** SeuNumero do título (20 caracteres, cabe no CNAB e volta no retorno). */
export const seuNumeroDe = (tituloId: string) => tituloId.replace(/-/g, "").slice(-20).toUpperCase();
