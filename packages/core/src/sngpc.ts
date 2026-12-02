/**
 * SNGPC (ANVISA): arquivo XML da escrituração de medicamentos controlados e antimicrobianos (schema urn:sngpc-schema,
 * o mesmo do webservice antigo e da API nova sngpc-api.anvisa.gov.br). Dois arquivos:
 * - inventário (mensagemSNGPCInventario): o saldo por lote no dia em que a farmácia começa no SNGPC;
 * - movimentação (mensagemSNGPC): entradas (com a NF de compra), vendas com receita, transferências e perdas do período.
 * Regras puras; quem busca os dados é a API. A ANVISA lê o arquivo em ISO-8859-1.
 */

export type TipoReceituario = "1" | "2" | "3" | "4" | "5";

/** Receita exigida pela lista da Portaria 344/98 (campo tipoReceituarioMedicamento). */
export function receituarioDaLista(lista: string | null | undefined): TipoReceituario {
  if (lista === "ANTIMICROBIANO") return "5"; // receita de antimicrobiano em 2 vias
  if (lista === "A1" || lista === "A2" || lista === "A3") return "4"; // notificação A (amarela)
  if (lista === "B1" || lista === "B2") return "2"; // notificação B (azul)
  if (lista === "C2" || lista === "C3") return "3"; // notificação especial (retinoides, talidomida)
  return "1"; // C1, C4, C5: receita de controle especial em 2 vias
}

/** Classe terapêutica do SNGPC: 1 antimicrobiano, 2 sujeito a controle especial. */
export const classeDaLista = (lista: string | null | undefined): "1" | "2" => (lista === "ANTIMICROBIANO" ? "1" : "2");

/** Receituário que exige o número da notificação (A, B e especial). */
export const exigeNotificacao = (t: TipoReceituario) => t === "2" || t === "3" || t === "4";

export const MOTIVOS_PERDA: Record<string, string> = {
  "1": "Furto ou roubo",
  "2": "Avaria",
  "3": "Vencimento",
  "4": "Apreensão ou recolhimento pela Vigilância",
  "5": "Perda no processo",
  "6": "Coleta para controle de qualidade",
  "7": "Exclusão da Portaria 344",
  "8": "Desvio de qualidade",
  "9": "Recolhimento do fabricante",
  "10": "Devolução ao fornecedor",
};

/** Documento do comprador (st_TipoDocumento): os de pessoa física que o balcão usa. */
export const DOCUMENTOS_COMPRADOR: Record<string, string> = {
  "2": "RG (carteira de identidade)",
  "1": "Carteira de registro profissional",
  "50": "Carteira de trabalho",
  "13": "Passaporte",
  "11": "RG de estrangeiro",
};

export interface ItemSngpc {
  registroMs: string;
  lote: string;
  quantidade: number;
  /** 1 caixas, 2 frascos. */
  unidade?: "1" | "2";
}

export interface EntradaSngpc {
  nota: { numero: number; data: string; cnpjOrigem: string; cnpjDestino: string; /** 1 compra, 2 transferência */ operacao?: "1" | "2" };
  itens: (ItemSngpc & { lista: string | null })[];
  recebidoEm: string;
}

export interface VendaSngpc {
  lista: string | null;
  numeroNotificacao?: string | null;
  dataReceita: string;
  prescritor: { nome: string; registro: string; conselho: string; uf: string };
  veterinario?: boolean;
  paciente?: { nome: string; idade: number; unidadeIdade: 1 | 2; sexo: 1 | 2; cid?: string | null } | null;
  comprador: { nome: string; tipoDocumento: string; documento: string; orgao: string; uf: string };
  itens: (ItemSngpc & { usoProlongado?: boolean | null })[];
  data: string;
}

export interface TransferenciaSngpc {
  nota: { numero: number; data: string; cnpjOrigem: string; cnpjDestino: string };
  itens: ItemSngpc[];
  data: string;
}

export interface PerdaSngpc {
  motivo: string;
  itens: ItemSngpc[];
  data: string;
}

export interface MovimentacaoSngpc {
  cnpj: string;
  cpfTransmissor: string;
  inicio: string;
  fim: string;
  entradas: EntradaSngpc[];
  vendas: VendaSngpc[];
  transferencias: TransferenciaSngpc[];
  perdas: PerdaSngpc[];
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const so = (s: string) => s.replace(/\D/g, "");
const tag = (n: string, v: string | number) => `<${n}>${esc(String(v))}</${n}>`;
const corta = (s: string, n: number) => s.trim().slice(0, n);

function med(nome: string, i: ItemSngpc, antes = ""): string {
  return `<${nome}>${antes}${tag("registroMSMedicamento", so(i.registroMs))}${tag("numeroLoteMedicamento", corta(i.lote, 20))}${tag("quantidadeMedicamento", Math.round(i.quantidade))}${tag("unidadeMedidaMedicamento", i.unidade ?? "1")}</${nome}>`;
}

function nota(nome: string, n: EntradaSngpc["nota"], operacao: string): string {
  return `<${nome}>${tag("numeroNotaFiscal", n.numero)}${tag("tipoOperacaoNotaFiscal", operacao)}${tag("dataNotaFiscal", n.data)}${tag("cnpjOrigem", so(n.cnpjOrigem))}${tag("cnpjDestino", so(n.cnpjDestino))}</${nome}>`;
}

/** XML de movimentação do período (mensagemSNGPC). */
export function xmlMovimentacao(m: MovimentacaoSngpc): string {
  const ent = m.entradas
    .map((e) => `<entradaMedicamentos>${nota("notaFiscalEntradaMedicamento", e.nota, e.nota.operacao ?? "1")}${e.itens.map((i) => med("medicamentoEntrada", i, tag("classeTerapeutica", classeDaLista(i.lista)))).join("")}${tag("dataRecebimentoMedicamento", e.recebidoEm)}</entradaMedicamentos>`)
    .join("");
  const ven = m.vendas
    .map((v) => {
      const tipo = receituarioDaLista(v.lista);
      const pac = v.paciente ? `<pacienteMedicamento>${tag("nome", corta(v.paciente.nome, 100))}${tag("idade", v.paciente.idade)}${tag("unidadeIdade", v.paciente.unidadeIdade)}${tag("sexo", v.paciente.sexo)}${tag("cid", corta(v.paciente.cid ?? "", 4))}</pacienteMedicamento>` : "";
      const itens = v.itens
        .map((i) => `<medicamentoVenda>${tag("usoProlongado", i.usoProlongado == null ? "" : i.usoProlongado ? "S" : "N")}${tag("registroMSMedicamento", so(i.registroMs))}${tag("numeroLoteMedicamento", corta(i.lote, 20))}${tag("quantidadeMedicamento", Math.round(i.quantidade))}${tag("unidadeMedidaMedicamento", i.unidade ?? "1")}</medicamentoVenda>`)
        .join("");
      return (
        `<saidaMedicamentoVendaAoConsumidor>${tag("tipoReceituarioMedicamento", tipo)}` +
        // o schema exige o campo; receita sem notificação (controle especial, antimicrobiano) vai "0", como no exemplo da ANVISA
        tag("numeroNotificacaoMedicamento", v.numeroNotificacao ? corta(v.numeroNotificacao, 10) : "0") +
        tag("dataPrescricaoMedicamento", v.dataReceita) +
        `<prescritorMedicamento>${tag("nomePrescritor", corta(v.prescritor.nome, 100))}${tag("numeroRegistroProfissional", corta(v.prescritor.registro, 30))}${tag("conselhoProfissional", v.prescritor.conselho)}${tag("UFConselho", v.prescritor.uf)}</prescritorMedicamento>` +
        tag("usoMedicamento", v.veterinario ? "2" : "1") +
        `<compradorMedicamento>${tag("nomeComprador", corta(v.comprador.nome, 100))}${tag("tipoDocumento", v.comprador.tipoDocumento)}${tag("numeroDocumento", corta(v.comprador.documento, 30))}${tag("orgaoExpedidor", v.comprador.orgao)}${tag("UFEmissaoDocumento", v.comprador.uf)}</compradorMedicamento>` +
        pac +
        itens +
        `${tag("dataVendaMedicamento", v.data)}</saidaMedicamentoVendaAoConsumidor>`
      );
    })
    .join("");
  const tra = m.transferencias.map((t) => `<saidaMedicamentoTransferencia>${nota("notaFiscalTransferenciaMedicamento", t.nota, "2")}${t.itens.map((i) => med("medicamentoTransferencia", i)).join("")}${tag("dataTransferenciaMedicamento", t.data)}</saidaMedicamentoTransferencia>`).join("");
  const per = m.perdas.map((p) => `<saidaMedicamentoPerda>${tag("motivoPerdaMedicamento", p.motivo)}${p.itens.map((i) => med("medicamentoPerda", i)).join("")}${tag("dataPerdaMedicamento", p.data)}</saidaMedicamentoPerda>`).join("");
  return (
    `<?xml version="1.0" encoding="ISO-8859-1"?><mensagemSNGPC xmlns="urn:sngpc-schema">` +
    `<cabecalho>${tag("cnpjEmissor", so(m.cnpj))}${tag("cpfTransmissor", so(m.cpfTransmissor))}${tag("dataInicio", m.inicio)}${tag("dataFim", m.fim)}</cabecalho>` +
    `<corpo><medicamentos>${ent}${ven}${tra}${per}</medicamentos><insumos></insumos></corpo></mensagemSNGPC>`
  );
}

/** XML do inventário inicial (mensagemSNGPCInventario): o saldo de cada lote controlado no dia. */
export function xmlInventario(o: { cnpj: string; cpfTransmissor: string; data: string; itens: (ItemSngpc & { lista: string | null })[] }): string {
  const itens = o.itens.filter((i) => i.quantidade > 0).map((i) => `<entradaMedicamentos>${med("medicamentoEntrada", i, tag("classeTerapeutica", classeDaLista(i.lista)))}</entradaMedicamentos>`).join("");
  return (
    `<?xml version="1.0" encoding="ISO-8859-1"?><mensagemSNGPCInventario xmlns="urn:sngpc-schema">` +
    `<cabecalho>${tag("cnpjEmissor", so(o.cnpj))}${tag("cpfTransmissor", so(o.cpfTransmissor))}${tag("data", o.data)}</cabecalho>` +
    `<corpo><medicamentos>${itens}</medicamentos><insumos></insumos></corpo></mensagemSNGPCInventario>`
  );
}

/** Bytes em ISO-8859-1 (o que a ANVISA lê): caractere fora do Latin-1 vira "?". */
export function latin1(xml: string): Uint8Array {
  const b = new Uint8Array(xml.length);
  for (let i = 0; i < xml.length; i++) {
    const c = xml.charCodeAt(i);
    b[i] = c < 256 ? c : 63;
  }
  return b;
}

/** O que falta para a venda ir ao SNGPC (mostrado antes de enviar, por linha). */
export function pendenciasVenda(v: VendaSngpc): string[] {
  const f: string[] = [];
  const tipo = receituarioDaLista(v.lista);
  if (exigeNotificacao(tipo) && !v.numeroNotificacao) f.push("número da notificação da receita");
  if (!v.comprador.documento || !v.comprador.tipoDocumento) f.push("documento de quem comprou");
  if (!v.comprador.orgao) f.push("órgão expedidor do documento");
  if (!/^[A-Z]{2}$/.test(v.comprador.uf)) f.push("UF do documento");
  if (v.lista === "ANTIMICROBIANO" && !v.paciente) f.push("idade e sexo do paciente (antimicrobiano)");
  for (const i of v.itens) {
    if (!/^1\d{12,13}$/.test(so(i.registroMs))) f.push("registro do medicamento na ANVISA");
    if (!i.lote) f.push("lote");
  }
  return [...new Set(f)];
}

/** Situação do envio a partir da resposta da ANVISA (ResponseMessage). */
export function lerRespostaSngpc(r: unknown): { ok: boolean; mensagem: string; hash: string | null } {
  const o = (r ?? {}) as { sucess?: boolean; success?: boolean; result?: { message?: string | null; statusCode?: number; retorno?: unknown } };
  const ret = o.result?.retorno;
  const hash = typeof ret === "string" ? ret : ret && typeof ret === "object" && "hash" in ret ? String((ret as { hash: unknown }).hash) : null;
  return { ok: !!(o.sucess ?? o.success), mensagem: o.result?.message ?? "", hash };
}
